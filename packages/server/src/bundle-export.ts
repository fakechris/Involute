import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  buildAttachmentBundlePath,
  INVOLUTE_BUNDLE_SCHEMA_VERSION,
  type BundleAttachment,
  type BundleComment,
  type BundleEvidence,
  type BundleFieldDefinition,
  type BundleIssue,
  type BundleLabel,
  type BundleLink,
  type BundleRun,
  type BundleScope,
  type BundleTeam,
  type BundleUser,
  type BundleWorkflowState,
  type InvoluteBundlePayload,
} from '@lumenopen/involute-shared/bundle-format';
import { buildReadableIssueWhere } from './access-control.js';
import { createGraphQLContext, type GraphQLContext } from './auth.js';

type BundleAuthOptions = Omit<Parameters<typeof createGraphQLContext>[0], 'request'>;
import { getUploadsDirectory } from './uploads.js';

export interface ExportBundleOptions {
  prisma: PrismaClient;
  context: GraphQLContext;
  team?: string | undefined;
  root?: string | undefined;
  since?: Date | null | undefined;
  includeRuns?: boolean | undefined;
  sourceOrigin: string;
  uploadsDir?: string | undefined;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function computeFileSha256(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  const buf = readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Deterministic BFS over parentId and CONTAINS WorkLinks starting at `rootId`.
 * Never uses search pagination, so no `exhaustive: false` truncation can occur.
 */
async function collectSubtreeIssueIds(
  prisma: PrismaClient,
  rootId: string,
  readableWhere: Prisma.IssueWhereInput | undefined,
): Promise<string[]> {
  const visited = new Set<string>([rootId]);
  let frontier: string[] = [rootId];

  while (frontier.length > 0) {
    const [childByParent, childLinks] = await Promise.all([
      prisma.issue.findMany({
        where: readableWhere
          ? { AND: [readableWhere, { parentId: { in: frontier } }] }
          : { parentId: { in: frontier } },
        select: { id: true },
      }),
      prisma.workLink.findMany({
        where: {
          type: 'CONTAINS',
          fromId: { in: frontier },
        },
        select: { toId: true },
      }),
    ]);

    const candidateIds = new Set<string>();
    for (const row of childByParent) {
      if (!visited.has(row.id)) candidateIds.add(row.id);
    }
    const linkTargets = childLinks
      .map((l) => l.toId)
      .filter((id) => !visited.has(id) && !candidateIds.has(id));

    if (linkTargets.length > 0) {
      const readableTargets = await prisma.issue.findMany({
        where: readableWhere
          ? { AND: [readableWhere, { id: { in: linkTargets } }] }
          : { id: { in: linkTargets } },
        select: { id: true },
      });
      for (const row of readableTargets) {
        candidateIds.add(row.id);
      }
    }

    frontier = Array.from(candidateIds);
    for (const id of frontier) {
      visited.add(id);
    }
  }

  return Array.from(visited);
}

/**
 * Export a team or rooted CONTAINS subtree into an InvoluteBundle v1 payload.
 */
export async function exportInvoluteBundle(
  options: ExportBundleOptions,
): Promise<InvoluteBundlePayload> {
  const { prisma, context, since = null, includeRuns = false, sourceOrigin } = options;
  const uploadsDir = options.uploadsDir ?? getUploadsDirectory();

  if (!options.team && !options.root) {
    throw new Error('Either team or root must be provided.');
  }
  if (options.team && options.root) {
    throw new Error('Provide either team or root, not both.');
  }

  const readableWhere = buildReadableIssueWhere(context);
  const exportedAt = new Date().toISOString();

  let scope: BundleScope;
  let scopeIssueIds: string[];
  let teamId: string;
  let rootIssueId: string | null = null;

  if (options.root) {
    const rawRoot = options.root.trim();
    const rootMatcher: Prisma.IssueWhereInput = UUID_RE.test(rawRoot)
      ? { id: rawRoot }
      : { identifier: { equals: rawRoot, mode: 'insensitive' } };
    const rootIssue = await prisma.issue.findFirst({
      where: readableWhere ? { AND: [readableWhere, rootMatcher] } : rootMatcher,
      include: { team: { select: { id: true, key: true } } },
    });
    if (!rootIssue) {
      throw new Error(`Root work item "${rawRoot}" not found or not readable.`);
    }
    teamId = rootIssue.team.id;
    rootIssueId = rootIssue.id;
    scope = {
      kind: 'subtree',
      rootId: rootIssue.id,
      rootIdentifier: rootIssue.identifier,
      teamId: rootIssue.team.id,
      teamKey: rootIssue.team.key,
    };
    scopeIssueIds = await collectSubtreeIssueIds(prisma, rootIssue.id, readableWhere);
  } else {
    const rawTeam = options.team!.trim();
    const team = await prisma.team.findFirst({
      where: UUID_RE.test(rawTeam)
        ? { id: rawTeam }
        : { key: { equals: rawTeam, mode: 'insensitive' } },
    });
    if (!team) {
      throw new Error(`Team "${rawTeam}" not found.`);
    }
    teamId = team.id;
    scope = {
      kind: 'team',
      teamId: team.id,
      teamKey: team.key,
    };
    const teamIssues = await prisma.issue.findMany({
      where: readableWhere ? { AND: [readableWhere, { teamId: team.id }] } : { teamId: team.id },
      select: { id: true },
    });
    scopeIssueIds = teamIssues.map((i) => i.id);
  }

  const issueWhere: Record<string, unknown> = { id: { in: scopeIssueIds } };
  if (since) {
    issueWhere.OR = [
      { updatedAt: { gte: since } },
      ...(rootIssueId ? [{ id: rootIssueId }] : []),
    ];
  }

  const teamRows = await prisma.team.findMany({ where: { id: teamId }, orderBy: { key: 'asc' } });
  const stateRows = await prisma.workflowState.findMany({
    where: { teamId },
    orderBy: [{ position: 'asc' }, { name: 'asc' }],
  });
  const issueRows = await prisma.issue.findMany({
    where: issueWhere,
    include: {
      state: { select: { id: true, name: true, type: true } },
      labels: { select: { id: true, name: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const usedLabelIds = new Set<string>();
  for (const issue of issueRows) {
    for (const label of issue.labels) usedLabelIds.add(label.id);
  }
  const labelRows = usedLabelIds.size > 0
    ? await prisma.issueLabel.findMany({
        where: { id: { in: Array.from(usedLabelIds) } },
        orderBy: { name: 'asc' },
      })
    : [];
  const linkRows = await prisma.workLink.findMany({
    where: {
      fromId: { in: scopeIssueIds },
      toId: { in: scopeIssueIds },
      ...(since ? { createdAt: { gte: since } } : {}),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const commentRows = await prisma.comment.findMany({
    where: {
      issueId: { in: scopeIssueIds },
      ...(since ? { OR: [{ updatedAt: { gte: since } }, { createdAt: { gte: since } }] } : {}),
    },
    include: {
      user: { select: { id: true, name: true, email: true, actorKind: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const fieldDefRows = await prisma.fieldDefinition.findMany({
    where: {
      OR: [
        { scope: 'WORKSPACE' },
        { scope: 'TEAM', scopeId: teamId },
        ...(scopeIssueIds.length > 0 ? [{ scope: 'PROJECT' as const, scopeId: { in: scopeIssueIds } }] : []),
      ],
    },
    orderBy: [{ scope: 'asc' }, { key: 'asc' }, { version: 'asc' }],
  });


  const allScopeCommentIds = (
    await prisma.comment.findMany({
      where: { issueId: { in: scopeIssueIds } },
      select: { id: true },
    })
  ).map((c) => c.id);

  const attachmentRows = await prisma.attachment.findMany({
    where: {
      AND: [
        {
          OR: [
            { issueId: { in: scopeIssueIds } },
            ...(allScopeCommentIds.length > 0 ? [{ commentId: { in: allScopeCommentIds } }] : []),
          ],
        },
        ...(since ? [{ createdAt: { gte: since } }] : []),
      ],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  let runRows: Array<{
    id: string;
    publicId: string;
    workId: string;
    actorId: string | null;
    status: string;
    phase: string | null;
    summary: string | null;
    externalUrl: string | null;
    commitSha: string | null;
    pullRequestNumber: number | null;
    startedAt: Date;
    endedAt: Date | null;
    updatedAt: Date;
  }> = [];
  let evidenceRows: Array<{
    id: string;
    workId: string;
    runId: string | null;
    actorId: string | null;
    kind: string;
    url: string;
    summary: string | null;
    createdAt: Date;
    retractedAt: Date | null;
  }> = [];

  if (includeRuns && scopeIssueIds.length > 0) {
    [runRows, evidenceRows] = await Promise.all([
      prisma.workRun.findMany({
        where: {
          workId: { in: scopeIssueIds },
          ...(since ? { updatedAt: { gte: since } } : {}),
        },
        select: {
          id: true,
          publicId: true,
          workId: true,
          actorId: true,
          status: true,
          phase: true,
          summary: true,
          externalUrl: true,
          commitSha: true,
          pullRequestNumber: true,
          startedAt: true,
          endedAt: true,
          updatedAt: true,
        },
        orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.workEvidence.findMany({
        where: {
          workId: { in: scopeIssueIds },
          ...(since ? { createdAt: { gte: since } } : {}),
        },
        select: {
          id: true,
          workId: true,
          runId: true,
          actorId: true,
          kind: true,
          url: true,
          summary: true,
          createdAt: true,
          retractedAt: true,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
  }

  // Collect all referenced user IDs across issues, comments, attachments, runs, evidence
  const userIds = new Set<string>();
  for (const issue of issueRows) {
    if (issue.assigneeId) userIds.add(issue.assigneeId);
  }
  for (const c of commentRows) userIds.add(c.userId);
  for (const a of attachmentRows) userIds.add(a.uploaderId);
  for (const r of runRows) if (r.actorId) userIds.add(r.actorId);
  for (const e of evidenceRows) if (e.actorId) userIds.add(e.actorId);

  const userRows = userIds.size > 0
    ? await prisma.user.findMany({
        where: { id: { in: Array.from(userIds) } },
        select: { id: true, name: true, email: true, actorKind: true, handle: true, avatarUrl: true },
        orderBy: { email: 'asc' },
      })
    : [];

  const teams: BundleTeam[] = teamRows.map((t) => ({
    id: t.id,
    key: t.key,
    name: t.name,
  }));

  const states: BundleWorkflowState[] = stateRows.map((s) => ({
    id: s.id,
    teamId: s.teamId,
    name: s.name,
    type: s.type,
    position: s.position,
  }));

  const labels: BundleLabel[] = labelRows.map((l) => ({
    id: l.id,
    name: l.name,
  }));

  const users: BundleUser[] = userRows.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    actorKind: u.actorKind,
    handle: u.handle,
    avatarUrl: u.avatarUrl,
  }));

  const fieldDefinitions: BundleFieldDefinition[] = fieldDefRows.map((fd) => ({
    id: fd.id,
    scope: fd.scope,
    scopeId: fd.scopeId,
    key: fd.key,
    label: fd.label,
    description: fd.description,
    type: fd.type,
    options: fd.options,
    appliesTo: fd.appliesTo,
    required: fd.required,
    defaultValue: fd.defaultValue,
    searchable: fd.searchable,
    active: fd.active,
    version: fd.version,
    previousKey: fd.previousKey,
    createdAt: fd.createdAt.toISOString(),
  }));

  const issues: BundleIssue[] = issueRows.map((issue) => ({
    id: issue.id,
    identifier: issue.identifier,
    previousIdentifiers: [],
    title: issue.title,
    description: issue.description,
    priority: issue.priority,
    kind: issue.kind,
    commitmentStatus: issue.commitmentStatus,
    stateId: issue.stateId,
    stateName: issue.state.name,
    stateType: issue.state.type,
    teamId: issue.teamId,
    parentId: issue.parentId,
    assigneeId: issue.assigneeId,
    labelIds: issue.labels.map((l) => l.id),
    outcome: issue.outcome,
    scope: issue.scope,
    constraints: issue.constraints,
    acceptance: issue.acceptance,
    verification: issue.verification,
    resolution: issue.resolution,
    severity: issue.severity,
    reproducibility: issue.reproducibility,
    foundInSha: issue.foundInSha,
    impactStartedAt: issue.impactStartedAt?.toISOString() ?? null,
    detectedAt: issue.detectedAt?.toISOString() ?? null,
    mitigatedAt: issue.mitigatedAt?.toISOString() ?? null,
    resolvedAt: issue.resolvedAt?.toISOString() ?? null,
    repository: issue.repository,
    repositoryProvider: issue.repositoryProvider,
    repositoryHost: issue.repositoryHost,
    alias: issue.alias,
    supersededById: issue.supersededById,
    attributes:
      issue.attributes && typeof issue.attributes === 'object' && !Array.isArray(issue.attributes)
        ? (issue.attributes as Record<string, unknown>)
        : null,
    source: issue.source,
    createdAt: issue.createdAt.toISOString(),
    updatedAt: issue.updatedAt.toISOString(),
  }));

  const links: BundleLink[] = linkRows.map((l) => ({
    id: l.id,
    fromId: l.fromId,
    toId: l.toId,
    type: l.type,
    createdAt: l.createdAt.toISOString(),
  }));

  const comments: BundleComment[] = commentRows.map((c) => ({
    id: c.id,
    issueId: c.issueId,
    parentCommentId: c.parentCommentId,
    body: c.body,
    userId: c.userId,
    authorName: c.user.name,
    authorEmail: c.user.email,
    authorActorKind: c.user.actorKind,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  }));

  const attachments: BundleAttachment[] = attachmentRows.map((a) => {
    const isLocalUpload = a.url.startsWith('/uploads/');
    const storedName = isLocalUpload ? a.url.slice('/uploads/'.length) : null;
    const sha256 = storedName ? computeFileSha256(join(uploadsDir, storedName)) : null;
    return {
      id: a.id,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
      originalUrl: a.url,
      bundlePath: isLocalUpload ? buildAttachmentBundlePath(a.id, a.filename) : null,
      sha256,
      issueId: a.issueId,
      commentId: a.commentId,
      uploaderId: a.uploaderId,
      createdAt: a.createdAt.toISOString(),
    };
  });

  const runs: BundleRun[] = runRows.map((r) => ({
    id: r.id,
    publicId: r.publicId,
    issueId: r.workId,
    actorId: r.actorId,
    status: r.status,
    phase: r.phase,
    summary: r.summary,
    externalUrl: r.externalUrl,
    commitSha: r.commitSha,
    prNumber: r.pullRequestNumber,
    startedAt: r.startedAt.toISOString(),
    completedAt: r.endedAt?.toISOString() ?? null,
    updatedAt: r.updatedAt.toISOString(),
  }));

  const evidence: BundleEvidence[] = evidenceRows.map((e) => ({
    id: e.id,
    issueId: e.workId,
    runId: e.runId,
    actorId: e.actorId,
    kind: e.kind,
    url: e.url,
    summary: e.summary,
    createdAt: e.createdAt.toISOString(),
    retractedAt: e.retractedAt?.toISOString() ?? null,
  }));

  const payload: InvoluteBundlePayload = {
    manifest: {
      schemaVersion: INVOLUTE_BUNDLE_SCHEMA_VERSION,
      sourceOrigin,
      exportedAt,
      since: since ? since.toISOString() : null,
      includeRuns,
      scope,
      counts: {
        teams: teams.length,
        states: states.length,
        labels: labels.length,
        users: users.length,
        fieldDefinitions: fieldDefinitions.length,
        issues: issues.length,
        links: links.length,
        comments: comments.length,
        attachments: attachments.length,
        runs: runs.length,
        evidence: evidence.length,
      },
      checksums: {},
    },
    teams,
    states,
    labels,
    users,
    fieldDefinitions,
    issues,
    links,
    comments,
    attachments,
    ...(includeRuns ? { runsEvidence: { runs, evidence } } : {}),
  };

  return payload;
}

/**
 * HTTP handler for GET /api/bundle/export.
 *
 * Query params:
 *   - team=<KEY|UUID> OR root=<IDENTIFIER|UUID>
 *   - since=<ISO-8601> (optional incremental watermark)
 *   - includeRuns=true|1 (optional)
 */
export async function handleBundleExportRequest(options: {
  auth: BundleAuthOptions;
  request: IncomingMessage;
  response: ServerResponse;
  uploadsDir?: string;
}): Promise<void> {
  const { auth, request, response } = options;
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(key, value);
    else if (Array.isArray(value)) headers.set(key, value.join(', '));
  }
  const origin = `http://${request.headers.host ?? '127.0.0.1'}`;
  const fullUrl = new URL(request.url ?? '/', origin);

  const context = await createGraphQLContext({
    ...auth,
    request: new Request(fullUrl.toString(), { headers, method: 'GET' }),
  });

  if (context.authMode === 'none') {
    response.statusCode = 401;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ error: 'Authentication required.' }));
    return;
  }

  const team = fullUrl.searchParams.get('team')?.trim() || undefined;
  const root = fullUrl.searchParams.get('root')?.trim() || undefined;
  const sinceRaw = fullUrl.searchParams.get('since')?.trim() || undefined;
  const includeRunsRaw = fullUrl.searchParams.get('includeRuns')?.trim()?.toLowerCase();
  const includeRuns = includeRunsRaw === 'true' || includeRunsRaw === '1';

  let since: Date | null = null;
  if (sinceRaw) {
    const parsed = new Date(sinceRaw);
    if (Number.isNaN(parsed.getTime())) {
      response.statusCode = 400;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({ error: `Invalid "since" ISO timestamp: ${sinceRaw}` }));
      return;
    }
    since = parsed;
  }

  if ((!team && !root) || (team && root)) {
    response.statusCode = 400;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ error: 'Provide exactly one of "team" or "root" query parameters.' }));
    return;
  }

  try {
    const payload = await exportInvoluteBundle({
      prisma: auth.prisma,
      context,
      team,
      root,
      since,
      includeRuns,
      sourceOrigin: origin,
      uploadsDir: options.uploadsDir,
    });
    response.statusCode = 200;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.setHeader('cache-control', 'no-store');
    response.end(JSON.stringify(payload));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const isNotFound = message.includes('not found');
    response.statusCode = isNotFound ? 404 : 400;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ error: message }));
  }
}
