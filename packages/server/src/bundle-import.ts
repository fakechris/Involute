import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  ActorKind,
  AutonomyScope,
  BugReproducibility,
  CommitmentStatus,
  FieldDefinition,
  FieldType,
  IssueSeverity,
  Prisma,
  PrismaClient,
  WorkflowState,
  WorkflowStateType,
  WorkEvidenceKind,
  WorkKind,
  WorkLinkType,
  WorkResolution,
  WorkRunStatus,
} from '@prisma/client';
import {
  validateBundlePayload,
  type BundleIssue,
  type InvoluteBundlePayload,
} from '@lumenopen/involute-shared/bundle-format';
import { createGraphQLContext } from './auth.js';
import { recordAttributeWrite } from './field-definitions.js';
import { allocateNextIssueIdentifier } from './identifier-alias.js';
import { syncContainsFromParentId } from './link-service.js';
import { storeUpload } from './uploads.js';

type BundleAuthOptions = Omit<Parameters<typeof createGraphQLContext>[0], 'request'>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BundleImportMode = 'full' | 'delta';

export interface ImportBundleOptions {
  prisma: PrismaClient;
  bundle: InvoluteBundlePayload;
  /** Base64-encoded attachment file contents keyed by `att.bundlePath` (e.g. `attachments/<id>-<name>`). */
  attachmentsByPath?: Record<string, string> | undefined;
  targetTeam: string;
  under?: string | null | undefined;
  userMap?: Record<string, string> | undefined;
  mode?: BundleImportMode | undefined;
  preserveNumbers?: boolean | undefined;
  dryRun?: boolean | undefined;
  actorId?: string | null | undefined;
}

export interface BundleImportSummary {
  batchId: string | null;
  dryRun: boolean;
  mode: BundleImportMode;
  sourceOrigin: string;
  targetTeamKey: string;
  targetParentIdentifier: string | null;
  counts: {
    issuesCreated: number;
    issuesUpdated: number;
    linksCreated: number;
    commentsCreated: number;
    attachmentsUploaded: number;
    fieldDefinitionsCreated: number;
    deactivatedUsersCreated: number;
    aliasesRegistered: number;
    runsImported: number;
    evidenceImported: number;
  };
  identifierMap: Record<string, string>;
  warnings: string[];
}

export interface RollbackBatchResult {
  batchId: string;
  status: 'ROLLED_BACK';
  deleted: {
    issues: number;
    comments: number;
    links: number;
    attachments: number;
    aliases: number;
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rewrite only exact `/uploads/...` paths present in `urlMap`, leaving external links untouched.
 */
export function rewriteUploadUrls(text: string | null | undefined, urlMap: Map<string, string>): string | null {
  if (text == null) return null;
  if (urlMap.size === 0) return text;
  let result = text;
  for (const [oldUrl, newUrl] of urlMap.entries()) {
    if (!oldUrl || oldUrl === newUrl) continue;
    result = result.replace(new RegExp(escapeRegExp(oldUrl), 'g'), newUrl);
  }
  return result;
}

function rewriteJsonUploadUrls(value: unknown, urlMap: Map<string, string>): unknown {
  if (value == null || urlMap.size === 0) return value;
  if (typeof value === 'string') return rewriteUploadUrls(value, urlMap);
  if (Array.isArray(value)) return value.map((item) => rewriteJsonUploadUrls(item, urlMap));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = rewriteJsonUploadUrls(v, urlMap);
    }
    return out;
  }
  return value;
}

function sortIssuesTopologically(issues: BundleIssue[]): BundleIssue[] {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: BundleIssue[] = [];

  const visit = (issue: BundleIssue) => {
    if (visited.has(issue.id) || visiting.has(issue.id)) return;
    visiting.add(issue.id);
    if (issue.parentId && byId.has(issue.parentId)) {
      visit(byId.get(issue.parentId)!);
    }
    visiting.delete(issue.id);
    visited.add(issue.id);
    ordered.push(issue);
  };

  for (const issue of issues) visit(issue);
  return ordered;
}

function mapStateForTarget(
  targetStates: WorkflowState[],
  sourceStateName: string,
  sourceStateType: string,
): WorkflowState {
  const byName = targetStates.find(
    (s) => s.name.trim().toLowerCase() === sourceStateName.trim().toLowerCase(),
  );
  if (byName) return byName;

  const byType = targetStates.find((s) => s.type === (sourceStateType as WorkflowStateType));
  if (byType) return byType;

  return targetStates.find((s) => s.type === 'UNSTARTED') ?? targetStates[0]!;
}

function extractIdentifierNumber(identifier: string): number | null {
  const match = /-(\d+)$/.exec(identifier.trim());
  if (!match) return null;
  const num = Number.parseInt(match[1]!, 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function normalizeActorKind(value: string): ActorKind {
  if (value === 'AGENT' || value === 'SERVICE' || value === 'HUMAN') return value;
  return 'HUMAN';
}

/**
 * Privileged Admin Bundle Importer (INV-3492).
 *
 * Bypasses everyday agent guardrails to faithfully restore Done/Canceled states,
 * contract fields, timestamps, full WorkLink graphs, 1-level comment threads,
 * WORK_REF/USER_REF FieldDefinitions + FieldValueIndex, deactivated historical
 * authors, and re-stored `/uploads/*` attachments.
 */
export async function importInvoluteBundle(
  options: ImportBundleOptions,
): Promise<BundleImportSummary> {
  const {
    prisma,
    bundle,
    attachmentsByPath = {},
    targetTeam: rawTargetTeam,
    under: rawUnder,
    userMap = {},
    mode = 'full',
    preserveNumbers: requestedPreserveNumbers = false,
    dryRun = false,
    actorId = null,
  } = options;

  const validation = validateBundlePayload(bundle);
  if (!validation.valid) {
    throw new Error(`Invalid InvoluteBundle v1 payload: ${validation.errors.join('; ')}`);
  }

  const targetTeam = await prisma.team.findFirst({
    where: UUID_RE.test(rawTargetTeam.trim())
      ? { id: rawTargetTeam.trim() }
      : { key: { equals: rawTargetTeam.trim(), mode: 'insensitive' } },
    include: { states: { orderBy: { position: 'asc' } } },
  });
  if (!targetTeam) {
    throw new Error(`Target team "${rawTargetTeam}" not found.`);
  }
  if (targetTeam.states.length === 0) {
    throw new Error(`Target team "${targetTeam.key}" has no workflow states.`);
  }

  let targetParent: { id: string; identifier: string; teamId: string } | null = null;
  if (rawUnder?.trim()) {
    const u = rawUnder.trim();
    const found = await prisma.issue.findFirst({
      where: UUID_RE.test(u)
        ? { id: u }
        : { identifier: { equals: u, mode: 'insensitive' } },
      select: { id: true, identifier: true, teamId: true },
    });
    if (!found) {
      throw new Error(`Target parent "${rawUnder}" not found.`);
    }
    if (found.teamId !== targetTeam.id) {
      throw new Error(
        `Target parent "${found.identifier}" belongs to a different team than "${targetTeam.key}".`,
      );
    }
    targetParent = found;
  }

  const existingTeamIssueCount = await prisma.issue.count({
    where: { teamId: targetTeam.id },
  });

  const warnings: string[] = [];
  let preserveNumbers = Boolean(requestedPreserveNumbers);
  if (preserveNumbers && (existingTeamIssueCount > 0 || targetParent !== null)) {
    warnings.push(
      `--preserve-numbers disabled because target team ${targetTeam.key} is non-empty (${existingTeamIssueCount} existing issues) or --under was specified; auto-renumbering enabled.`,
    );
    preserveNumbers = false;
  }

  const sourceOrigin = bundle.manifest.sourceOrigin || 'unknown-origin';
  const orderedIssues = sortIssuesTopologically(bundle.issues);

  // Load prior mappings for delta mode idempotency
  const existingMappings = await prisma.importMapping.findMany({
    where: { sourceOrigin },
  });
  const mappedIssueIds = new Map<string, { newId: string; newIdentifier: string | null }>();
  const mappedCommentIds = new Map<string, string>();
  const mappedAttachmentIds = new Map<string, string>();
  const mappedLinkIds = new Map<string, string>();
  for (const m of existingMappings) {
    if (m.entityType === 'ISSUE') mappedIssueIds.set(m.oldId, { newId: m.newId, newIdentifier: m.newIdentifier });
    else if (m.entityType === 'COMMENT') mappedCommentIds.set(m.oldId, m.newId);
    else if (m.entityType === 'ATTACHMENT') mappedAttachmentIds.set(m.oldId, m.newId);
    else if (m.entityType === 'LINK') mappedLinkIds.set(m.oldId, m.newId);
  }

  // Pre-resolve users (dry-run and real run share the exact same resolution logic)
  const existingUsers = await prisma.user.findMany({
    select: { id: true, email: true, name: true, actorKind: true },
  });
  const userByEmail = new Map(existingUsers.map((u) => [u.email.toLowerCase(), u]));
  const userById = new Map(existingUsers.map((u) => [u.id, u]));

  const resolvedUserIds = new Map<string, string>();
  const usersToCreateDeactivated: Array<{
    oldId: string;
    name: string;
    email: string;
    actorKind: ActorKind;
    avatarUrl: string | null;
  }> = [];

  for (const bu of bundle.users) {
    const explicitTarget = userMap[bu.email] ?? userMap[bu.email.toLowerCase()] ?? userMap[bu.id];
    if (explicitTarget) {
      const targetUser = UUID_RE.test(explicitTarget)
        ? userById.get(explicitTarget)
        : userByEmail.get(explicitTarget.toLowerCase());
      if (targetUser) {
        resolvedUserIds.set(bu.id, targetUser.id);
        continue;
      }
      warnings.push(`user-map target "${explicitTarget}" for ${bu.email} not found; falling back.`);
    }

    const byEmail = userByEmail.get(bu.email.toLowerCase());
    if (byEmail) {
      resolvedUserIds.set(bu.id, byEmail.id);
      continue;
    }

    usersToCreateDeactivated.push({
      oldId: bu.id,
      name: bu.name,
      email: bu.email,
      actorKind: normalizeActorKind(bu.actorKind),
      avatarUrl: bu.avatarUrl,
    });
  }

  // Dry-run preview path: zero DB writes
  if (dryRun) {
    let issuesCreated = 0;
    let issuesUpdated = 0;
    const previewIdentifierMap: Record<string, string> = {};
    let nextNum = targetTeam.nextIssueNumber;

    for (const issue of orderedIssues) {
      const existing = mode === 'delta' ? mappedIssueIds.get(issue.id) : undefined;
      if (existing) {
        issuesUpdated += 1;
        previewIdentifierMap[issue.identifier] = existing.newIdentifier ?? issue.identifier;
      } else {
        issuesCreated += 1;
        const oldNum = preserveNumbers ? extractIdentifierNumber(issue.identifier) : null;
        const previewId = oldNum
          ? `${targetTeam.key}-${oldNum}`
          : `${targetTeam.key}-${nextNum++}`;
        previewIdentifierMap[issue.identifier] = previewId;
      }
    }

    const commentsCreated = bundle.comments.filter(
      (c) => !(mode === 'delta' && mappedCommentIds.has(c.id)),
    ).length;
    const attachmentsUploaded = bundle.attachments.filter(
      (a) => !(mode === 'delta' && mappedAttachmentIds.has(a.id)) && Boolean(a.bundlePath && attachmentsByPath[a.bundlePath]),
    ).length;
    const linksCreated = bundle.links.filter(
      (l) => l.type !== 'CONTAINS' && !(mode === 'delta' && mappedLinkIds.has(l.id)),
    ).length;

    return {
      batchId: null,
      dryRun: true,
      mode,
      sourceOrigin,
      targetTeamKey: targetTeam.key,
      targetParentIdentifier: targetParent?.identifier ?? null,
      counts: {
        issuesCreated,
        issuesUpdated,
        linksCreated,
        commentsCreated,
        attachmentsUploaded,
        fieldDefinitionsCreated: bundle.fieldDefinitions.length,
        deactivatedUsersCreated: usersToCreateDeactivated.length,
        aliasesRegistered: issuesCreated,
        runsImported: bundle.runsEvidence?.runs.length ?? 0,
        evidenceImported: bundle.runsEvidence?.evidence.length ?? 0,
      },
      identifierMap: previewIdentifierMap,
      warnings,
    };
  }

  // Create ImportBatch record
  const batch = await prisma.importBatch.create({
    data: {
      sourceType: 'INVOLUTE',
      sourceOrigin,
      targetTeamId: targetTeam.id,
      targetParentId: targetParent?.id ?? null,
      status: 'RUNNING',
      actorId,
      options: {
        mode,
        preserveNumbers,
        under: targetParent?.identifier ?? null,
      } as Prisma.InputJsonValue,
    },
  });

  try {
    // 1. Create deactivated historical users for unmatched authors
    let deactivatedUsersCreated = 0;
    for (const pending of usersToCreateDeactivated) {
      const existing = await prisma.user.findUnique({ where: { email: pending.email } });
      if (existing) {
        resolvedUserIds.set(pending.oldId, existing.id);
        continue;
      }
      const createdUser = await prisma.user.create({
        data: {
          name: pending.name,
          email: pending.email,
          actorKind: pending.actorKind,
          avatarUrl: pending.avatarUrl,
          handle: null,
          deactivatedAt: new Date(),
        },
      });
      resolvedUserIds.set(pending.oldId, createdUser.id);
      deactivatedUsersCreated += 1;
    }

    const fallbackUploaderId =
      actorId ??
      existingUsers[0]?.id ??
      Array.from(resolvedUserIds.values())[0];

    // 2. Ensure labels exist
    const labelMap = new Map<string, string>();
    for (const bl of bundle.labels) {
      const existing = await prisma.issueLabel.findFirst({
        where: { name: { equals: bl.name, mode: 'insensitive' } },
      });
      if (existing) {
        labelMap.set(bl.id, existing.id);
      } else {
        const created = await prisma.issueLabel.create({ data: { name: bl.name } });
        labelMap.set(bl.id, created.id);
      }
    }

    // 3. Topological creation / delta update of Issues
    const issueIdMap = new Map<string, string>();
    const identifierMap: Record<string, string> = {};
    for (const [oldId, info] of mappedIssueIds.entries()) {
      issueIdMap.set(oldId, info.newId);
    }

    let issuesCreated = 0;
    let issuesUpdated = 0;
    let aliasesRegistered = 0;
    let highestPreservedNumber = targetTeam.nextIssueNumber - 1;

    for (const issue of orderedIssues) {
      const targetState = mapStateForTarget(targetTeam.states, issue.stateName, issue.stateType);
      const mappedAssigneeId = issue.assigneeId ? (resolvedUserIds.get(issue.assigneeId) ?? null) : null;
      const mappedLabelIds = issue.labelIds
        .map((id) => labelMap.get(id))
        .filter((id): id is string => Boolean(id));

      const mappedParentId = issue.parentId
        ? (issueIdMap.get(issue.parentId) ?? targetParent?.id ?? null)
        : (targetParent?.id ?? null);

      const existingMapping = mode === 'delta' ? mappedIssueIds.get(issue.id) : undefined;
      if (existingMapping) {
        const existingIssue = await prisma.issue.findUnique({
          where: { id: existingMapping.newId },
          select: { id: true, identifier: true, revision: true },
        });
        if (existingIssue) {
          await prisma.$transaction(async (tx) => {
            await tx.issue.update({
              where: { id: existingIssue.id },
              data: {
                title: issue.title,
                description: issue.description,
                priority: issue.priority,
                kind: issue.kind as WorkKind,
                commitmentStatus: issue.commitmentStatus as CommitmentStatus,
                stateId: targetState.id,
                assigneeId: mappedAssigneeId,
                parentId: mappedParentId,
                outcome: issue.outcome,
                scope: issue.scope,
                constraints: issue.constraints,
                acceptance: issue.acceptance,
                verification: issue.verification,
                resolution: (issue.resolution as WorkResolution | null) ?? null,
                severity: (issue.severity as IssueSeverity | null) ?? null,
                reproducibility: (issue.reproducibility as BugReproducibility | null) ?? null,
                foundInSha: issue.foundInSha,
                impactStartedAt: issue.impactStartedAt ? new Date(issue.impactStartedAt) : null,
                detectedAt: issue.detectedAt ? new Date(issue.detectedAt) : null,
                mitigatedAt: issue.mitigatedAt ? new Date(issue.mitigatedAt) : null,
                resolvedAt: issue.resolvedAt ? new Date(issue.resolvedAt) : null,
                repository: issue.repository,
                repositoryProvider: issue.repositoryProvider,
                repositoryHost: issue.repositoryHost,
                alias: issue.alias,
                source: issue.source,
                labels: { set: mappedLabelIds.map((id) => ({ id })) },
                updatedAt: new Date(issue.updatedAt),
              },
            });
            await syncContainsFromParentId(tx, existingIssue.id, mappedParentId);
            await tx.workAudit.create({
              data: {
                workId: existingIssue.id,
                revision: existingIssue.revision,
                actorKind: 'SERVICE',
                actorId,
                surface: 'bundle-import',
                reason: `Delta bundle import (${sourceOrigin}, batch ${batch.id})`,
                after: {
                  batchId: batch.id,
                  mode: 'delta',
                  oldIdentifier: issue.identifier,
                  newIdentifier: existingIssue.identifier,
                } as Prisma.InputJsonValue,
              },
            });
          });
          issueIdMap.set(issue.id, existingIssue.id);
          identifierMap[issue.identifier] = existingIssue.identifier;
          issuesUpdated += 1;
          continue;
        }
      }

      // Create new issue in target team
      const createdIssue = await prisma.$transaction(async (tx) => {
        let newIdentifier: string | null = null;
        if (preserveNumbers) {
          const oldNum = extractIdentifierNumber(issue.identifier);
          if (oldNum !== null) {
            const candidate = `${targetTeam.key}-${oldNum}`;
            const [issueHit, aliasHit] = await Promise.all([
              tx.issue.findFirst({
                where: { identifier: { equals: candidate, mode: 'insensitive' } },
                select: { id: true },
              }),
              tx.issueIdentifierAlias.findFirst({
                where: { identifier: { equals: candidate, mode: 'insensitive' } },
                select: { id: true },
              }),
            ]);
            if (!issueHit && !aliasHit) {
              newIdentifier = candidate;
              if (oldNum > highestPreservedNumber) highestPreservedNumber = oldNum;
            }
          }
        }
        if (!newIdentifier) {
          newIdentifier = await allocateNextIssueIdentifier(tx, targetTeam.id);
        }

        const created = await tx.issue.create({
          data: {
            identifier: newIdentifier,
            title: issue.title,
            description: issue.description,
            priority: issue.priority,
            kind: issue.kind as WorkKind,
            commitmentStatus: issue.commitmentStatus as CommitmentStatus,
            stateId: targetState.id,
            teamId: targetTeam.id,
            parentId: mappedParentId,
            assigneeId: mappedAssigneeId,
            outcome: issue.outcome,
            scope: issue.scope,
            constraints: issue.constraints,
            acceptance: issue.acceptance,
            verification: issue.verification,
            resolution: (issue.resolution as WorkResolution | null) ?? null,
            severity: (issue.severity as IssueSeverity | null) ?? null,
            reproducibility: (issue.reproducibility as BugReproducibility | null) ?? null,
            foundInSha: issue.foundInSha,
            impactStartedAt: issue.impactStartedAt ? new Date(issue.impactStartedAt) : null,
            detectedAt: issue.detectedAt ? new Date(issue.detectedAt) : null,
            mitigatedAt: issue.mitigatedAt ? new Date(issue.mitigatedAt) : null,
            resolvedAt: issue.resolvedAt ? new Date(issue.resolvedAt) : null,
            repository: issue.repository,
            repositoryProvider: issue.repositoryProvider,
            repositoryHost: issue.repositoryHost,
            alias: issue.alias,
            source: issue.source,
            createdAt: new Date(issue.createdAt),
            updatedAt: new Date(issue.updatedAt),
            ...(mappedLabelIds.length > 0 ? { labels: { connect: mappedLabelIds.map((id) => ({ id })) } } : {}),
          },
          select: { id: true, identifier: true, revision: true },
        });

        await syncContainsFromParentId(tx, created.id, mappedParentId);

        // Register IssueIdentifierAlias if old identifier differs and does not collide with active work
        const normalizedOldId = issue.identifier.trim().toUpperCase();
        if (normalizedOldId !== created.identifier.toUpperCase()) {
          const [activeCollision, aliasCollision] = await Promise.all([
            tx.issue.findFirst({
              where: { identifier: { equals: normalizedOldId, mode: 'insensitive' } },
              select: { id: true, identifier: true },
            }),
            tx.issueIdentifierAlias.findFirst({
              where: { identifier: { equals: normalizedOldId, mode: 'insensitive' } },
              select: { id: true, identifier: true },
            }),
          ]);
          if (activeCollision || aliasCollision) {
            warnings.push(
              `Skipped IssueIdentifierAlias for "${normalizedOldId}" -> "${created.identifier}" because "${normalizedOldId}" already belongs to an existing work item or alias; mapping retained in ImportMapping.`,
            );
          } else {
            await tx.issueIdentifierAlias.create({
              data: {
                identifier: normalizedOldId,
                issueId: created.id,
                sourceType: 'IMPORT',
                sourceOrigin,
              },
            });
            aliasesRegistered += 1;
          }
        }

        await tx.importMapping.upsert({
          where: {
            sourceOrigin_entityType_oldId: {
              sourceOrigin,
              entityType: 'ISSUE',
              oldId: issue.id,
            },
          },
          create: {
            batchId: batch.id,
            sourceOrigin,
            entityType: 'ISSUE',
            oldId: issue.id,
            newId: created.id,
            oldIdentifier: issue.identifier,
            newIdentifier: created.identifier,
          },
          update: {
            batchId: batch.id,
            newId: created.id,
            oldIdentifier: issue.identifier,
            newIdentifier: created.identifier,
          },
        });

        await tx.workAudit.create({
          data: {
            workId: created.id,
            revision: created.revision,
            actorKind: 'SERVICE',
            actorId,
            surface: 'bundle-import',
            reason: `Imported from ${sourceOrigin} (${issue.identifier} -> ${created.identifier}, batch ${batch.id})`,
            after: {
              batchId: batch.id,
              mode,
              oldIdentifier: issue.identifier,
              newIdentifier: created.identifier,
            } as Prisma.InputJsonValue,
          },
        });

        return created;
      });

      issueIdMap.set(issue.id, createdIssue.id);
      identifierMap[issue.identifier] = createdIssue.identifier;
      issuesCreated += 1;
    }

    if (preserveNumbers && highestPreservedNumber >= targetTeam.nextIssueNumber) {
      await prisma.team.update({
        where: { id: targetTeam.id },
        data: { nextIssueNumber: highestPreservedNumber + 1 },
      });
    }

    // 4. Re-store attachments and build exact oldUrl -> newUrl map
    const urlMap = new Map<string, string>();
    const pendingCommentAttachmentLinks: Array<{ newAttachmentId: string; oldCommentId: string }> = [];
    let attachmentsUploaded = 0;

    for (const att of bundle.attachments) {
      if (mode === 'delta' && mappedAttachmentIds.has(att.id)) {
        const existingAtt = await prisma.attachment.findUnique({
          where: { id: mappedAttachmentIds.get(att.id)! },
          select: { url: true },
        });
        if (existingAtt) urlMap.set(att.originalUrl, existingAtt.url);
        continue;
      }

      const b64 = att.bundlePath ? attachmentsByPath[att.bundlePath] : undefined;
      if (!b64) {
        if (att.bundlePath) {
          warnings.push(`Attachment binary missing for ${att.id} (${att.bundlePath}); skipped upload.`);
        }
        continue;
      }

      const uploaderId = resolvedUserIds.get(att.uploaderId) ?? fallbackUploaderId;
      if (!uploaderId) {
        warnings.push(`No uploader available for attachment ${att.id}; skipped.`);
        continue;
      }
      const mappedIssueId = att.issueId ? (issueIdMap.get(att.issueId) ?? null) : null;

      const createdAtt = await storeUpload(prisma, {
        filename: att.filename,
        mimeType: att.mimeType,
        content: b64,
        encoding: 'base64',
        uploaderId,
        issueId: mappedIssueId,
        commentId: null,
      });

      urlMap.set(att.originalUrl, createdAtt.url);
      if (att.commentId) {
        pendingCommentAttachmentLinks.push({
          newAttachmentId: createdAtt.id,
          oldCommentId: att.commentId,
        });
      }

      await prisma.importMapping.upsert({
        where: {
          sourceOrigin_entityType_oldId: {
            sourceOrigin,
            entityType: 'ATTACHMENT',
            oldId: att.id,
          },
        },
        create: {
          batchId: batch.id,
          sourceOrigin,
          entityType: 'ATTACHMENT',
          oldId: att.id,
          newId: createdAtt.id,
        },
        update: {
          batchId: batch.id,
          newId: createdAtt.id,
        },
      });
      attachmentsUploaded += 1;
    }

    // 5. Comments (root comments first, then 1-level replies) with URL rewrite & original timestamps
    const rootComments = bundle.comments.filter((c) => !c.parentCommentId);
    const replyComments = bundle.comments.filter((c) => Boolean(c.parentCommentId));
    const orderedComments = [...rootComments, ...replyComments];
    const commentIdMap = new Map<string, string>(mappedCommentIds);
    let commentsCreated = 0;

    for (const c of orderedComments) {
      if (mode === 'delta' && commentIdMap.has(c.id)) continue;
      const mappedIssueId = issueIdMap.get(c.issueId);
      const mappedUserId = resolvedUserIds.get(c.userId) ?? fallbackUploaderId;
      if (!mappedIssueId || !mappedUserId) continue;

      const mappedParentCommentId = c.parentCommentId
        ? (commentIdMap.get(c.parentCommentId) ?? null)
        : null;
      const rewrittenBody = rewriteUploadUrls(c.body, urlMap) ?? c.body;

      const createdComment = await prisma.comment.create({
        data: {
          issueId: mappedIssueId,
          userId: mappedUserId,
          parentCommentId: mappedParentCommentId,
          body: rewrittenBody,
          createdAt: new Date(c.createdAt),
          updatedAt: new Date(c.updatedAt),
        },
      });

      commentIdMap.set(c.id, createdComment.id);
      await prisma.importMapping.upsert({
        where: {
          sourceOrigin_entityType_oldId: {
            sourceOrigin,
            entityType: 'COMMENT',
            oldId: c.id,
          },
        },
        create: {
          batchId: batch.id,
          sourceOrigin,
          entityType: 'COMMENT',
          oldId: c.id,
          newId: createdComment.id,
        },
        update: {
          batchId: batch.id,
          newId: createdComment.id,
        },
      });
      commentsCreated += 1;
    }

    // Back-link comment-scoped attachments
    for (const pending of pendingCommentAttachmentLinks) {
      const newCommentId = commentIdMap.get(pending.oldCommentId);
      if (newCommentId) {
        await prisma.attachment.update({
          where: { id: pending.newAttachmentId },
          data: { commentId: newCommentId },
        });
      }
    }

    // 6. Phase 2: Remap FieldDefinitions, Issue.description/capture/supersededById/attributes & rebuild FieldValueIndex
    const createdOrMatchedDefs: FieldDefinition[] = [];
    let fieldDefinitionsCreated = 0;

    for (const fd of bundle.fieldDefinitions) {
      let targetScopeId = fd.scopeId;
      if (fd.scope === 'TEAM') {
        targetScopeId = targetTeam.id;
      } else if (fd.scope === 'PROJECT') {
        const mappedProjectId = issueIdMap.get(fd.scopeId);
        if (!mappedProjectId) continue;
        targetScopeId = mappedProjectId;
      }

      const existingDef = await prisma.fieldDefinition.findFirst({
        where: {
          scope: fd.scope as AutonomyScope,
          scopeId: targetScopeId,
          key: fd.key,
          active: true,
        },
      });

      if (existingDef) {
        createdOrMatchedDefs.push(existingDef);
      } else {
        const createdDef = await prisma.fieldDefinition.create({
          data: {
            scope: fd.scope as AutonomyScope,
            scopeId: targetScopeId,
            key: fd.key,
            label: fd.label,
            description: fd.description,
            type: fd.type as FieldType,
            ...(fd.options != null ? { options: fd.options as Prisma.InputJsonValue } : {}),
            appliesTo: fd.appliesTo as Prisma.InputJsonValue,
            required: fd.required,
            ...(fd.defaultValue != null ? { defaultValue: fd.defaultValue as Prisma.InputJsonValue } : {}),
            searchable: fd.searchable,
            active: fd.active,
            version: fd.version,
            previousKey: fd.previousKey,
            createdById: actorId,
          },
        });
        createdOrMatchedDefs.push(createdDef);
        fieldDefinitionsCreated += 1;
      }
    }

    const fieldTypeByKey = new Map<string, FieldDefinition>(
      createdOrMatchedDefs.map((d) => [d.key, d]),
    );

    const remapRefValue = (defType: FieldType, val: unknown): unknown => {
      if (val == null) return val;
      if (Array.isArray(val)) return val.map((item) => remapRefValue(defType, item));
      if (typeof val !== 'string') return val;

      if (defType === 'WORK_REF') {
        if (issueIdMap.has(val)) return issueIdMap.get(val)!;
        if (identifierMap[val]) return identifierMap[val]!;
        return val;
      }
      if (defType === 'USER_REF') {
        if (resolvedUserIds.has(val)) return resolvedUserIds.get(val)!;
        return val;
      }
      return val;
    };

    for (const issue of orderedIssues) {
      const newIssueId = issueIdMap.get(issue.id);
      if (!newIssueId) continue;

      const rewrittenDescription = rewriteUploadUrls(issue.description, urlMap);
      const mappedSupersededById = issue.supersededById
        ? (issueIdMap.get(issue.supersededById) ?? null)
        : null;

      let remappedAttributes: Record<string, unknown> | undefined;
      const changedKeys: string[] = [];

      if (issue.attributes && Object.keys(issue.attributes).length > 0) {
        remappedAttributes = {};
        for (const [key, value] of Object.entries(issue.attributes)) {
          const def = fieldTypeByKey.get(key);
          remappedAttributes[key] = def ? remapRefValue(def.type, value) : value;
          changedKeys.push(key);
        }
      }

      const currentRow = await prisma.issue.findUnique({
        where: { id: newIssueId },
        select: { capture: true },
      });
      const rewrittenCapture = currentRow?.capture
        ? rewriteJsonUploadUrls(currentRow.capture, urlMap)
        : undefined;

      await prisma.issue.update({
        where: { id: newIssueId },
        data: {
          description: rewrittenDescription,
          supersededById: mappedSupersededById,
          ...(remappedAttributes ? { attributes: remappedAttributes as Prisma.InputJsonValue } : {}),
          ...(rewrittenCapture !== undefined ? { capture: rewrittenCapture as Prisma.InputJsonValue } : {}),
          updatedAt: new Date(issue.updatedAt),
        },
      });

      if (remappedAttributes && changedKeys.length > 0) {
        await recordAttributeWrite(prisma, newIssueId, {
          attributes: remappedAttributes as Parameters<typeof recordAttributeWrite>[2]['attributes'],
          changed: changedKeys,
          definitions: createdOrMatchedDefs,
        });
      }
    }

    // 7. Phase 2: Create all non-CONTAINS WorkLink edges
    let linksCreated = 0;
    for (const link of bundle.links) {
      if (link.type === 'CONTAINS') continue;
      if (mode === 'delta' && mappedLinkIds.has(link.id)) continue;

      const fromId = issueIdMap.get(link.fromId);
      const toId = issueIdMap.get(link.toId);
      if (!fromId || !toId || fromId === toId) continue;

      const existingLink = await prisma.workLink.findUnique({
        where: {
          fromId_toId_type: {
            fromId,
            toId,
            type: link.type as WorkLinkType,
          },
        },
      });
      if (existingLink) continue;

      const createdLink = await prisma.workLink.create({
        data: {
          fromId,
          toId,
          type: link.type as WorkLinkType,
          actorId,
          createdAt: new Date(link.createdAt),
        },
      });
      await prisma.importMapping.upsert({
        where: {
          sourceOrigin_entityType_oldId: {
            sourceOrigin,
            entityType: 'LINK',
            oldId: link.id,
          },
        },
        create: {
          batchId: batch.id,
          sourceOrigin,
          entityType: 'LINK',
          oldId: link.id,
          newId: createdLink.id,
        },
        update: {
          batchId: batch.id,
          newId: createdLink.id,
        },
      });
      linksCreated += 1;
    }

    // 8. Optional read-only WorkRun & WorkEvidence import (never migrate active WorkClaim or active RUNNING state)
    let runsImported = 0;
    let evidenceImported = 0;
    if (bundle.runsEvidence) {
      const runIdMap = new Map<string, string>();
      for (const r of bundle.runsEvidence.runs) {
        const mappedIssueId = issueIdMap.get(r.issueId);
        if (!mappedIssueId) continue;
        const safeStatus: WorkRunStatus =
          r.status === 'RUNNING' || r.status === 'QUEUED'
            ? 'COMPLETED'
            : (r.status as WorkRunStatus);
        const importedPublicId = `IMP-${randomUUID().slice(0, 8).toUpperCase()}`;
        const createdRun = await prisma.workRun.create({
          data: {
            publicId: importedPublicId,
            workId: mappedIssueId,
            actorId: r.actorId ? (resolvedUserIds.get(r.actorId) ?? null) : null,
            status: safeStatus,
            phase: r.phase,
            summary: r.summary,
            externalUrl: r.externalUrl,
            commitSha: r.commitSha,
            pullRequestNumber: r.prNumber,
            startedAt: new Date(r.startedAt),
            endedAt: r.completedAt ? new Date(r.completedAt) : new Date(r.updatedAt),
          },
        });
        runIdMap.set(r.id, createdRun.id);
        runsImported += 1;
      }

      for (const e of bundle.runsEvidence.evidence) {
        const mappedIssueId = issueIdMap.get(e.issueId);
        if (!mappedIssueId) continue;
        const rewrittenUrl = rewriteUploadUrls(e.url, urlMap) ?? e.url;
        await prisma.workEvidence.create({
          data: {
            workId: mappedIssueId,
            runId: e.runId ? (runIdMap.get(e.runId) ?? null) : null,
            actorId: e.actorId ? (resolvedUserIds.get(e.actorId) ?? null) : null,
            kind: e.kind as WorkEvidenceKind,
            url: rewrittenUrl,
            summary: e.summary,
            createdAt: new Date(e.createdAt),
            retractedAt: e.retractedAt ? new Date(e.retractedAt) : null,
          },
        });
        evidenceImported += 1;
      }
    }

    const summary: BundleImportSummary = {
      batchId: batch.id,
      dryRun: false,
      mode,
      sourceOrigin,
      targetTeamKey: targetTeam.key,
      targetParentIdentifier: targetParent?.identifier ?? null,
      counts: {
        issuesCreated,
        issuesUpdated,
        linksCreated,
        commentsCreated,
        attachmentsUploaded,
        fieldDefinitionsCreated,
        deactivatedUsersCreated,
        aliasesRegistered,
        runsImported,
        evidenceImported,
      },
      identifierMap,
      warnings,
    };

    await prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        status: 'APPLIED',
        completedAt: new Date(),
        summary: summary as unknown as Prisma.InputJsonValue,
      },
    });

    return summary;
  } catch (error) {
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        status: 'FAILED',
        summary: {
          error: error instanceof Error ? error.message : String(error),
        } as Prisma.InputJsonValue,
      },
    }).catch(() => {});
    throw error;
  }
}

/**
 * Safely roll back an applied ImportBatch.
 * Refuses rollback if any imported issue received subsequent business writes
 * (comments, runs, claims, or edits) after the batch completed.
 */
export async function rollbackImportBatch(options: {
  prisma: PrismaClient;
  batchId: string;
}): Promise<RollbackBatchResult> {
  const { prisma, batchId } = options;
  const batch = await prisma.importBatch.findUnique({
    where: { id: batchId },
    include: { mappings: true },
  });
  if (!batch) {
    throw new Error(`ImportBatch "${batchId}" not found.`);
  }
  if (batch.status === 'ROLLED_BACK') {
    throw new Error(`ImportBatch "${batchId}" has already been rolled back.`);
  }

  const issueIds = batch.mappings.filter((m) => m.entityType === 'ISSUE').map((m) => m.newId);
  const commentIds = batch.mappings.filter((m) => m.entityType === 'COMMENT').map((m) => m.newId);
  const linkIds = batch.mappings.filter((m) => m.entityType === 'LINK').map((m) => m.newId);
  const attachmentIds = batch.mappings.filter((m) => m.entityType === 'ATTACHMENT').map((m) => m.newId);

  // Guard: ensure no subsequent business writes occurred on imported issues after batch.completedAt
  if (issueIds.length > 0 && batch.completedAt) {
    const cutoff = new Date(batch.completedAt.getTime() + 1000);
    const [extraComments, extraClaims, modifiedIssues] = await Promise.all([
      prisma.comment.findMany({
        where: {
          issueId: { in: issueIds },
          ...(commentIds.length > 0 ? { id: { notIn: commentIds } } : {}),
        },
        select: { issueId: true },
        take: 5,
      }),
      prisma.workClaim.findMany({
        where: { workId: { in: issueIds } },
        select: { workId: true },
        take: 5,
      }),
      prisma.issue.findMany({
        where: {
          id: { in: issueIds },
          updatedAt: { gt: cutoff },
        },
        select: { identifier: true },
        take: 5,
      }),
    ]);

    if (extraComments.length > 0 || extraClaims.length > 0 || modifiedIssues.length > 0) {
      const reasons: string[] = [];
      if (modifiedIssues.length > 0) {
        reasons.push(`modified issues: ${modifiedIssues.map((i) => i.identifier).join(', ')}`);
      }
      if (extraComments.length > 0) {
        reasons.push(`${extraComments.length} post-import comment(s)`);
      }
      if (extraClaims.length > 0) {
        reasons.push(`${extraClaims.length} active/post-import claim(s)`);
      }
      throw new Error(
        `Refusing to roll back batch ${batchId}: subsequent business writes detected (${reasons.join('; ')}).`,
      );
    }
  }

  const deleted = await prisma.$transaction(async (tx) => {
    const delAttachments = attachmentIds.length > 0
      ? (await tx.attachment.deleteMany({ where: { id: { in: attachmentIds } } })).count
      : 0;
    const delComments = commentIds.length > 0
      ? (await tx.comment.deleteMany({ where: { id: { in: commentIds } } })).count
      : 0;
    const delLinks = linkIds.length > 0
      ? (await tx.workLink.deleteMany({ where: { id: { in: linkIds } } })).count
      : 0;
    const delAliases = issueIds.length > 0
      ? (await tx.issueIdentifierAlias.deleteMany({ where: { issueId: { in: issueIds } } })).count
      : 0;
    const delIssues = issueIds.length > 0
      ? (await tx.issue.deleteMany({ where: { id: { in: issueIds } } })).count
      : 0;

    await tx.importMapping.deleteMany({ where: { batchId: batch.id } });
    await tx.importBatch.update({
      where: { id: batch.id },
      data: {
        status: 'ROLLED_BACK',
        rolledBackAt: new Date(),
      },
    });

    return {
      issues: delIssues,
      comments: delComments,
      links: delLinks,
      attachments: delAttachments,
      aliases: delAliases,
    };
  });

  return {
    batchId: batch.id,
    status: 'ROLLED_BACK',
    deleted,
  };
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function requireAdminOrTokenAuth(
  auth: BundleAuthOptions,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<{ actorId: string | null } | null> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(key, value);
    else if (Array.isArray(value)) headers.set(key, value.join(', '));
  }
  const origin = `http://${request.headers.host ?? '127.0.0.1'}`;
  const context = await createGraphQLContext({
    ...auth,
    request: new Request(`${origin}${request.url ?? '/'}`, { headers, method: request.method ?? 'POST' }),
  });

  if (context.authMode === 'none') {
    response.statusCode = 401;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ error: 'Authentication required.' }));
    return null;
  }

  const isPrivileged =
    context.authMode === 'token' ||
    (context.viewer?.globalRole === 'ADMIN' && context.viewer.actorKind === 'HUMAN');
  if (!isPrivileged) {
    response.statusCode = 403;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ error: 'Workspace Admin or privileged server token required for bundle import/rollback.' }));
    return null;
  }

  return { actorId: context.viewer?.id ?? null };
}

/**
 * HTTP handler for POST /api/bundle/import.
 */
export async function handleBundleImportRequest(options: {
  auth: BundleAuthOptions;
  request: IncomingMessage;
  response: ServerResponse;
}): Promise<void> {
  const { auth, request, response } = options;
  const principal = await requireAdminOrTokenAuth(auth, request, response);
  if (!principal) return;

  try {
    const body = (await readJsonBody(request)) as {
      bundle?: InvoluteBundlePayload;
      attachmentsByPath?: Record<string, string>;
      targetTeam?: string;
      under?: string | null;
      userMap?: Record<string, string>;
      mode?: BundleImportMode;
      preserveNumbers?: boolean;
      dryRun?: boolean;
    };

    if (!body.bundle || !body.targetTeam) {
      response.statusCode = 400;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({ error: 'Request body must include "bundle" and "targetTeam".' }));
      return;
    }

    const summary = await importInvoluteBundle({
      prisma: auth.prisma,
      bundle: body.bundle,
      attachmentsByPath: body.attachmentsByPath,
      targetTeam: body.targetTeam,
      under: body.under,
      userMap: body.userMap,
      mode: body.mode,
      preserveNumbers: body.preserveNumbers,
      dryRun: body.dryRun,
      actorId: principal.actorId,
    });

    response.statusCode = 200;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify(summary));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    response.statusCode = 400;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ error: message }));
  }
}

/**
 * HTTP handler for POST /api/bundle/rollback.
 */
export async function handleBundleRollbackRequest(options: {
  auth: BundleAuthOptions;
  request: IncomingMessage;
  response: ServerResponse;
}): Promise<void> {
  const { auth, request, response } = options;
  const principal = await requireAdminOrTokenAuth(auth, request, response);
  if (!principal) return;

  try {
    const body = (await readJsonBody(request)) as { batchId?: string };
    if (!body.batchId) {
      response.statusCode = 400;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({ error: 'Request body must include "batchId".' }));
      return;
    }

    const result = await rollbackImportBatch({
      prisma: auth.prisma,
      batchId: body.batchId,
    });

    response.statusCode = 200;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify(result));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    response.statusCode = message.includes('not found') ? 404 : 409;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ error: message }));
  }
}
