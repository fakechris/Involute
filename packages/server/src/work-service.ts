import type { ActorKind, Issue, Prisma, PrismaClient, User } from '@prisma/client';

import { notifyDuplicateReporters } from './duplicate-notes.js';
import { createValidationError, WORK_REVISION_CONFLICT_MESSAGE } from './errors.js';
import { recordReopenIfAny } from './work-reopen.js';

export interface WriteActor {
  agentCredentialId?: string | null;
  actorId?: string | null;
  actorKind: ActorKind;
  reason?: string | null;
  sessionId?: string | null;
  sourceMessageId?: string | null;
  surface?: string | null;
}

export const INTERNAL_WRITE_ACTOR: WriteActor = {
  actorKind: 'SERVICE',
  surface: 'internal',
};

export function writeActorFromViewer(viewer: User | null, surface = 'graphql'): WriteActor {
  return {
    actorId: viewer?.id ?? null,
    actorKind: viewer?.actorKind ?? 'SERVICE',
    surface,
  };
}

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

export async function claimIssueRevision(
  prisma: DatabaseClient,
  id: string,
  expectedRevision: number,
): Promise<void> {
  const result = await prisma.issue.updateMany({
    where: { id, revision: expectedRevision },
    data: { revision: { increment: 1 } },
  });

  if (result.count !== 1) {
    throw createValidationError(WORK_REVISION_CONFLICT_MESSAGE);
  }
}

const ISSUE_SNAPSHOT_SELECT = {
  attributes: true,
  supersededById: true,
  deliveryRootId: true,
  deliveryUnitKey: true,
  deliveryGrantRevision: true,
  acceptance: true,
  assigneeId: true,
  commitmentStatus: true,
  constraints: true,
  cycleId: true,
  description: true,
  id: true,
  identifier: true,
  kind: true,
  outcome: true,
  parentId: true,
  priority: true,
  severity: true,
  reproducibility: true,
  foundInSha: true,
  projectId: true,
  repository: true,
  repositoryProvider: true,
  repositoryHost: true,
  resolution: true,
  impactStartedAt: true,
  detectedAt: true,
  mitigatedAt: true,
  resolvedAt: true,
  revision: true,
  scope: true,
  stateId: true,
  title: true,
  verification: true,
} as const;

export type IssueSnapshot = Prisma.IssueGetPayload<{ select: typeof ISSUE_SNAPSHOT_SELECT }>;

export function snapshotIssue(issue: IssueSnapshot): Prisma.InputJsonValue {
  return {
    attributes: (issue.attributes ?? {}) as Prisma.InputJsonValue,
    supersededById: issue.supersededById,
    deliveryRootId: issue.deliveryRootId,
    deliveryUnitKey: issue.deliveryUnitKey,
    deliveryGrantRevision: issue.deliveryGrantRevision,
    acceptance: issue.acceptance,
    assigneeId: issue.assigneeId,
    commitmentStatus: issue.commitmentStatus,
    constraints: issue.constraints,
    cycleId: issue.cycleId,
    description: issue.description,
    id: issue.id,
    identifier: issue.identifier,
    kind: issue.kind,
    outcome: issue.outcome,
    parentId: issue.parentId,
    priority: issue.priority,
    severity: issue.severity,
    reproducibility: issue.reproducibility,
    foundInSha: issue.foundInSha,
    projectId: issue.projectId,
    repository: issue.repository,
    repositoryProvider: issue.repositoryProvider,
    repositoryHost: issue.repositoryHost,
    resolution: issue.resolution,
    // INV-1125: ISO strings in the audit JSON, so a moved timestamp keeps its old value.
    impactStartedAt: issue.impactStartedAt?.toISOString() ?? null,
    detectedAt: issue.detectedAt?.toISOString() ?? null,
    mitigatedAt: issue.mitigatedAt?.toISOString() ?? null,
    resolvedAt: issue.resolvedAt?.toISOString() ?? null,
    revision: issue.revision,
    scope: issue.scope,
    stateId: issue.stateId,
    title: issue.title,
    verification: issue.verification,
  };
}

export async function recordWorkAudit(
  prisma: DatabaseClient,
  input: {
    actor?: WriteActor | null;
    after: IssueSnapshot;
    before?: IssueSnapshot | null;
    /** For request events: which claim generation the acting execution held (INV-587). */
    claimGeneration?: number | null;
    workId: string;
  },
): Promise<string> {
  const actor = input.actor ?? INTERNAL_WRITE_ACTOR;
  const data: Prisma.WorkAuditUncheckedCreateInput = {
    actorId: actor.actorId ?? null,
    actorKind: actor.actorKind,
    after: snapshotIssue(input.after),
    ...(input.claimGeneration === undefined || input.claimGeneration === null
      ? {}
      : { claimGeneration: input.claimGeneration }),
    reason: actor.reason ?? null,
    revision: input.after.revision,
    sessionId: actor.sessionId ?? null,
    sourceMessageId: actor.sourceMessageId ?? null,
    surface: actor.surface ?? null,
    workId: input.workId,
  };

  if (input.before) {
    data.before = snapshotIssue(input.before);
  }

  // Return the id so a receipt can be attached to *this* row. "The latest
  // audit of the work" is not the same thing under concurrency: another
  // execution's row can commit in between and the receipt would inherit its
  // identity (INV-591).
  const created = await prisma.workAudit.create({ data, select: { id: true } });
  // Every state change is audited here, whatever surface made it, so this is
  // where the reporters of its duplicates hear about it (INV-1124).
  if (input.before && input.before.stateId !== input.after.stateId) {
    await notifyDuplicateReporters(prisma, { workId: input.workId, auditId: created.id, toStateId: input.after.stateId, actorId: actor.actorId });
    // Same reason: a terminal → open move is counted as a reopen here (INV-1120).
    await recordReopenIfAny(prisma, { workId: input.workId, auditId: created.id, fromStateId: input.before.stateId, toStateId: input.after.stateId });
  }
  return created.id;
}

export function selectIssueSnapshot(issue: Issue): IssueSnapshot {
  return {
    attributes: issue.attributes,
    supersededById: issue.supersededById,
    deliveryRootId: issue.deliveryRootId,
    deliveryUnitKey: issue.deliveryUnitKey,
    deliveryGrantRevision: issue.deliveryGrantRevision,
    acceptance: issue.acceptance,
    assigneeId: issue.assigneeId,
    commitmentStatus: issue.commitmentStatus,
    constraints: issue.constraints,
    cycleId: issue.cycleId,
    description: issue.description,
    id: issue.id,
    identifier: issue.identifier,
    kind: issue.kind,
    outcome: issue.outcome,
    parentId: issue.parentId,
    priority: issue.priority,
    severity: issue.severity,
    reproducibility: issue.reproducibility,
    foundInSha: issue.foundInSha,
    projectId: issue.projectId,
    repository: issue.repository,
    repositoryProvider: issue.repositoryProvider,
    repositoryHost: issue.repositoryHost,
    resolution: issue.resolution,
    impactStartedAt: issue.impactStartedAt,
    detectedAt: issue.detectedAt,
    mitigatedAt: issue.mitigatedAt,
    resolvedAt: issue.resolvedAt,
    revision: issue.revision,
    scope: issue.scope,
    stateId: issue.stateId,
    title: issue.title,
    verification: issue.verification,
  };
}
