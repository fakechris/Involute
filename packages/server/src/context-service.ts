import { isDeliveryExecutionReady, deliveryLinkBlocks } from './delivery-readiness.js';
import { loadPreviousIdentifiers, normalizeIdentifierKey } from './identifier-alias.js';
import type {
  ContractAmendment,
  CommitmentStatus,
  Issue,
  Prisma,
  PrismaClient,
  User,
  WorkAudit,
  WorkClaim,
  WorkEvidence,
  EvidenceVerification,
  WorkKind,
  WorkRun,
  WorkReviewDecision,
  WorkflowStateType,
} from '@prisma/client';

import {
  ISSUE_NOT_FOUND_MESSAGE,
  WORK_NOT_READY_ACCEPTANCE_MESSAGE,
  WORK_NOT_READY_BLOCKED_MESSAGE,
  WORK_NOT_READY_LABEL_MESSAGE,
  WORK_NOT_READY_MESSAGE,
  WORK_NOT_READY_OWNER_MESSAGE,
  WORK_NOT_READY_REVIEW_MESSAGE,
  WORK_NOT_READY_REVIEW_RUN_IN_MESSAGE,
  WORK_NOT_READY_STATE_MESSAGE,
  createNotFoundError,
} from './errors.js';
import { resolveProjectScope } from './project-scope.js';
import { parseIqlOrThrow } from './iql-compile.js';
import { type AttrSort, compileIqlWhere, orderIdsByAttribute, refuseSort } from './iql-attr.js';
import type { SemanticIndex } from './embeddings/semantic-index.js';
import { searchIssues, type SearchField } from './issue-search.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/**
 * An incoming BLOCKS link whose blocker still holds the work back: committed
 * and neither Done nor Canceled. The ready queue excludes work with any such
 * link, and the board shows the same set as the card's blocked marker (INV-679).
 */
export const OPEN_BLOCKER_LINK_WHERE = {
  type: 'BLOCKS',
  from: {
    commitmentStatus: 'COMMITTED',
    supersededById: null,
    state: { type: { notIn: ['COMPLETED', 'CANCELED'] } },
  },
} satisfies Prisma.WorkLinkWhereInput;

export const READY_EXCLUDED_STATE_NAMES = ['In Progress', 'In Review', 'Done', 'Canceled'] as const;
export const READY_EXCLUDED_STATE_TYPES: WorkflowStateType[] = ['STARTED', 'REVIEW', 'COMPLETED', 'CANCELED'];
export const READY_EXCLUDED_LABELS = ['blocked', 'needs-clarification'] as const;
export const READY_PRIORITY_ORDER = [1, 2, 3, 4, 0] as const;
export const DEFAULT_READY_WORK_FIRST = 20;
export const MAX_READY_WORK_FIRST = 200;
export const MAX_CONTEXT_AUDITS = 20;
export const MAX_CONTEXT_RUNS = 10;

export interface ListReadyWorkInput {
  first?: number | null;
  /** IQL filter string (see packages/shared/src/iql.ts). */
  iql?: string | null;
  kind?: WorkKind | null;
  priority?: number | null;
  projectId?: string | null;
  repository?: string | null;
  teamKey?: string | null;
  /** Resolves `assignee:me` in IQL terms; set by the calling surface. */
  viewerId?: string | null;
}

export interface SearchWorkInput {
  /** Internal continuation state, never accepted directly from MCP arguments. */
  excludeIds?: string[];
  commitmentStatus?: CommitmentStatus | null;
  first?: number | null;
  /** IQL filter string; the plain `query` stays free-text search. */
  iql?: string | null;
  query?: string | null;
  /** Only work in this project (its repository, e.g. fakechris/Involute). */
  repository?: string | null;
  teamKey?: string | null;
  /** Resolves `assignee:me` in IQL terms; set by the calling surface. */
  viewerId?: string | null;
}

export interface WorkContextBundle {
  ancestors: Issue[];
  audits: Array<WorkAudit & { actor: User | null }>;
  blockedBy: Issue[];
  blocks: Issue[];
  claim: (WorkClaim & { actor: User }) | null;
  evidence: Array<WorkEvidence & { verifications: EvidenceVerification[] }>;
  runs: WorkRun[];
  reviewDecisions: Array<WorkReviewDecision & { reviewer: User }>;
  /** Proposed changes to the committed contract and what a person decided (INV-869), newest first. */
  contractAmendments: ContractAmendment[];
  previousIdentifiers: string[];
  work: Issue;
}

export interface ResolvedWorkLookup {
  work: Issue;
  matchedAlias: string | null;
}

export async function resolveWorkByIdOrIdentifier(
  prisma: DatabaseClient,
  id: string,
): Promise<ResolvedWorkLookup | null> {
  try {
    const byId = await prisma.issue.findUnique({
      where: { id },
    });

    if (byId) {
      return { work: byId, matchedAlias: null };
    }
  } catch {
    // Non-UUID identifiers fall through to the business-key lookup.
  }

  const normalized = normalizeIdentifierKey(id);
  const direct = await prisma.issue.findFirst({
    where: { identifier: { equals: normalized, mode: 'insensitive' } },
  });
  if (direct) {
    return { work: direct, matchedAlias: null };
  }

  const alias = await prisma.issueIdentifierAlias?.findUnique({
    where: { identifier: normalized },
    include: { issue: true },
  });
  if (alias?.issue) {
    return { work: alias.issue, matchedAlias: alias.identifier };
  }
  return null;
}

export async function findWorkByIdOrIdentifier(
  prisma: DatabaseClient,
  id: string,
): Promise<Issue | null> {
  const resolved = await resolveWorkByIdOrIdentifier(prisma, id);
  return resolved?.work ?? null;
}

export async function getWorkContext(
  prisma: DatabaseClient,
  id: string,
  readable: Prisma.IssueWhereInput = {},
): Promise<WorkContextBundle> {
  const work = await findWorkByIdOrIdentifier(prisma, id);

  if (!work) {
    throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
  }

  const [ancestors, blockedBy, blocks, audits, claim, runs, evidence, reviewDecisions, contractAmendments, previousIdentifiers] = await Promise.all([
    loadAncestors(prisma, work),
    loadLinkedIssues(prisma, work.id, 'BLOCKS', 'incoming'),
    loadLinkedIssues(prisma, work.id, 'BLOCKS', 'outgoing'),
    prisma.workAudit.findMany({
      where: { workId: work.id },
      include: { actor: true },
      orderBy: [{ createdAt: 'desc' }, { revision: 'desc' }],
      take: MAX_CONTEXT_AUDITS,
    }),
    prisma.workClaim.findUnique({
      where: { workId: work.id },
      include: { actor: true },
    }),
    prisma.workRun.findMany({
      where: { workId: work.id },
      orderBy: [{ createdAt: 'desc' }],
      take: MAX_CONTEXT_RUNS,
    }),
    prisma.workEvidence.findMany({
      where: { AND: [{ OR: [{ workId: work.id }, { supersededByWorkId: work.id }] }, { work: readable }] },
      include: { verifications: { orderBy: { createdAt: 'desc' }, take: 10 } },
      orderBy: [{ createdAt: 'desc' }],
      take: MAX_CONTEXT_RUNS,
    }),
    prisma.workReviewDecision.findMany({
      where: { workId: work.id },
      include: { reviewer: true, run: true },
      orderBy: { createdAt: 'desc' },
      take: MAX_CONTEXT_RUNS,
    }),
    prisma.contractAmendment.findMany({
      where: { workId: work.id },
      orderBy: { createdAt: 'desc' },
      take: MAX_CONTEXT_RUNS,
    }),
    loadPreviousIdentifiers(prisma, work.id),
  ]);

  return {
    ancestors,
    audits,
    blockedBy,
    blocks,
    claim,
    evidence,
    runs,
    reviewDecisions,
    contractAmendments,
    previousIdentifiers,
    work,
  };
}

export interface SearchWorkMatch {
  field: SearchField;
  snippet: string | null;
  commentId: string | null;
  /** The attachment the snippet came from, and its file name (INV-1117). */
  attachmentId: string | null;
  filename: string | null;
}

export async function searchWork(
  prisma: DatabaseClient,
  input: SearchWorkInput = {},
  readableWhere?: Prisma.IssueWhereInput,
  semantic?: SemanticIndex | null,
): Promise<Array<Issue & { match?: SearchWorkMatch }>> {
  const first = clampFirst(input.first);
  const clauses: Prisma.IssueWhereInput[] = [];

  let sort: AttrSort | null = null;
  if (input.iql?.trim()) {
    const parsed = parseIqlOrThrow(input.iql);
    const compiled = await compileIqlWhere(prisma, parsed, { viewerId: input.viewerId ?? null, readableWhere });
    if (compiled.where) {
      clauses.push(compiled.where);
    }
    sort = compiled.sort;
  }

  if (input.teamKey) {
    clauses.push({
      team: {
        is: {
          key: input.teamKey,
        },
      },
    });
  }

  if (input.commitmentStatus) {
    clauses.push({ commitmentStatus: input.commitmentStatus });
  }

  if (input.repository) {
    clauses.push({ repository: input.repository });
  }

  // Free text goes through the same ranked search as the web (INV-925).
  const query = input.query?.trim();
  if (query && sort) refuseSort({ where: undefined, sort }, 'free-text search');
  if (query) {
    const hits = await searchIssues(
      prisma,
      { query, first, where: clauses.length > 0 ? { AND: clauses } : null, ...(input.excludeIds ? { exhaustivePage: true } : {}) },
      readableWhere,
      semantic,
    );
    return hits.map(({ issue: { state: _state, ...issue }, matchedField, snippet, commentId, attachmentId, attachmentFilename }) => ({
      ...issue,
      match: { field: matchedField, snippet, commentId, attachmentId, filename: attachmentFilename },
    }));
  }

  if (readableWhere) {
    clauses.push(readableWhere);
  }

  if (sort) {
    // sort:attr.<key> (INV-1505): every match, ordered by the typed index.
    const matches = await prisma.issue.findMany({ ...(clauses.length > 0 ? { where: { AND: clauses } } : {}), select: { id: true }, orderBy: [{ updatedAt: 'desc' }, { identifier: 'asc' }] });
    const ids = (await orderIdsByAttribute(prisma, matches.map((row) => row.id), sort)).slice(0, first);
    const rows = await prisma.issue.findMany({ where: { id: { in: ids } } });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.map((id) => byId.get(id)).filter((row): row is Issue => Boolean(row));
  }

  return prisma.issue.findMany({
    ...(clauses.length > 0 ? { where: { AND: clauses } } : {}),
    orderBy: [{ updatedAt: 'desc' }, { identifier: 'asc' }],
    take: first,
  });
}

export async function listReadyWork(
  prisma: DatabaseClient,
  input: ListReadyWorkInput = {},
  readableWhere?: Prisma.IssueWhereInput,
): Promise<{ hasNextPage: boolean; nodes: Issue[] }> {
  const first = clampFirst(input.first);
  const iqlWhere = input.iql?.trim()
    ? refuseSort(await compileIqlWhere(prisma, parseIqlOrThrow(input.iql), { viewerId: input.viewerId ?? null, readableWhere }), 'ready lists (they are ordered by priority)')
    : undefined;
  const scope = await resolveProjectScope(prisma, input, readableWhere);
  const baseWhere: Prisma.IssueWhereInput = {
    AND: [readableWhere ?? {}, iqlWhere ?? {}, scope?.where ?? {}, buildReadyWorkWhere(input)],
  };
  const priorities: Array<number | 'other'> = input.priority !== undefined && input.priority !== null
    ? [input.priority]
    : [...READY_PRIORITY_ORDER, 'other'];
  const ordered: Issue[] = [];

  for (const priority of priorities) {
    const remaining = first + 1 - ordered.length;
    if (remaining <= 0) break;
    const priorityWhere: Prisma.IssueWhereInput = priority === 'other'
      ? { priority: { notIn: [...READY_PRIORITY_ORDER] } }
      : { priority };
    let cursor: string | undefined;
    for (;;) {
      const batch = await prisma.issue.findMany({
        where: combineWhere(baseWhere, priorityWhere),
        orderBy: [{ updatedAt: 'desc' }, { identifier: 'asc' }],
        take: Math.max(50, remaining), ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const work of batch) {
        if (!work.deliveryRootId || await isDeliveryExecutionReady(prisma, work)) ordered.push(work);
        if (ordered.length >= first + 1) break;
      }
      if (ordered.length >= first + 1 || batch.length < Math.max(50, remaining)) break;
      cursor = batch.at(-1)!.id;
    }
  }
  const nodes = ordered.slice(0, first);

  return {
    hasNextPage: ordered.length > first,
    nodes,
  };
}

export async function isWorkReadyForClaim(
  prisma: DatabaseClient,
  workId: string,
): Promise<boolean> {
  const work = await prisma.issue.findFirst({ where: combineWhere({ id: workId }, buildReadyWorkWhere({}, { allowStarted: true })) });
  return Boolean(work && (!work.deliveryRootId || await isDeliveryExecutionReady(prisma, work)));
}

/**
 * The first readiness rule this work fails, as a refusal that says what to do
 * (INV-808). Mirrors buildReadyWorkWhere; the generic message is the fallback
 * if the two ever drift apart.
 */
export async function explainWorkNotReady(prisma: DatabaseClient, workId: string): Promise<string> {
  const work = await prisma.issue.findUnique({
    where: { id: workId },
    select: {
      acceptance: true,
      assignee: { select: { actorKind: true } },
      labels: { select: { name: true } },
      state: { select: { type: true } },
      stateSourcePrId: true,
    },
  });
  if (!work) return WORK_NOT_READY_MESSAGE;
  if (work.state.type === 'REVIEW') {
    if (!work.stateSourcePrId) return WORK_NOT_READY_REVIEW_MESSAGE;
    if (await prisma.workRun.count({ where: { workId, status: 'COMPLETED' } })) return WORK_NOT_READY_REVIEW_RUN_IN_MESSAGE;
  }
  if (work.state.type !== 'UNSTARTED' && work.state.type !== 'STARTED') return WORK_NOT_READY_STATE_MESSAGE;
  if (work.acceptance === null) return WORK_NOT_READY_ACCEPTANCE_MESSAGE;
  if (work.assignee?.actorKind !== 'HUMAN') return WORK_NOT_READY_OWNER_MESSAGE;
  for (const link of await prisma.workLink.findMany({ where: { toId: workId, ...OPEN_BLOCKER_LINK_WHERE } })) if (await deliveryLinkBlocks(prisma, link)) return WORK_NOT_READY_BLOCKED_MESSAGE;
  if (work.labels.some((label) => (READY_EXCLUDED_LABELS as readonly string[]).includes(label.name))) return WORK_NOT_READY_LABEL_MESSAGE;
  return WORK_NOT_READY_MESSAGE;
}

export function compareReadyWork(
  left: Pick<Issue, 'identifier' | 'priority' | 'updatedAt'>,
  right: Pick<Issue, 'identifier' | 'priority' | 'updatedAt'>,
): number {
  const leftRank = readyPriorityRank(left.priority);
  const rightRank = readyPriorityRank(right.priority);

  if (leftRank !== rightRank) {
    return leftRank - rightRank;
  }

  const updatedDelta = right.updatedAt.getTime() - left.updatedAt.getTime();

  if (updatedDelta !== 0) {
    return updatedDelta;
  }

  return left.identifier.localeCompare(right.identifier);
}

function buildReadyWorkWhere(input: ListReadyWorkInput, options?: { allowStarted?: boolean }): Prisma.IssueWhereInput {
  const clauses: Prisma.IssueWhereInput[] = [
    { commitmentStatus: 'COMMITTED' },
    { supersededById: null },
    { acceptance: { not: null } },
    { assignee: { is: { actorKind: 'HUMAN' } } },
    {
      state: {
        is: {
          type: options?.allowStarted ? { in: ['UNSTARTED', 'STARTED'] } : 'UNSTARTED',
        },
      },
    },
    {
      OR: [{ deliveryRootId: { not: null } }, { incomingLinks: { none: OPEN_BLOCKER_LINK_WHERE } }],
    },
    {
      labels: {
        none: {
          name: {
            in: [...READY_EXCLUDED_LABELS],
          },
        },
      },
    },
    {
      OR: [
        { claim: null },
        {
          claim: {
            is: {
              leaseUntil: { lte: new Date() },
            },
          },
        },
      ],
    },
  ];

  if (input.kind) {
    clauses.push({ kind: input.kind });
  }

  if (input.teamKey) {
    clauses.push({
      team: {
        is: {
          key: input.teamKey,
        },
      },
    });
  }

  return { AND: clauses };
}

async function loadAncestors(prisma: DatabaseClient, work: Issue): Promise<Issue[]> {
  const ancestors: Issue[] = [];
  const visited = new Set<string>([work.id]);
  let current = work;

  while (true) {
    const parentId = await resolveContainsParentId(prisma, current);

    if (!parentId || visited.has(parentId)) {
      break;
    }

    const parent = await prisma.issue.findUnique({
      where: { id: parentId },
    });

    if (!parent) {
      break;
    }

    visited.add(parent.id);
    ancestors.push(parent);
    current = parent;
  }

  return ancestors.reverse();
}

async function resolveContainsParentId(
  prisma: DatabaseClient,
  work: Pick<Issue, 'id' | 'parentId'>,
): Promise<string | null> {
  if (work.parentId) {
    return work.parentId;
  }

  const contains = await prisma.workLink.findFirst({
    where: {
      toId: work.id,
      type: 'CONTAINS',
    },
    select: {
      fromId: true,
    },
  });

  return contains?.fromId ?? null;
}

async function loadLinkedIssues(
  prisma: DatabaseClient,
  workId: string,
  type: 'BLOCKS',
  direction: 'incoming' | 'outgoing',
): Promise<Issue[]> {
  const links = await prisma.workLink.findMany({
    where:
      direction === 'incoming'
        ? { toId: workId, type }
        : { fromId: workId, type },
    select: {
      fromId: true,
      toId: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const ids = links.map((link) => (direction === 'incoming' ? link.fromId : link.toId));

  if (ids.length === 0) {
    return [];
  }

  const issues = await prisma.issue.findMany({
    where: {
      id: { in: ids },
    },
  });
  const issuesById = new Map(issues.map((issue) => [issue.id, issue]));

  return ids
    .map((id) => issuesById.get(id))
    .filter((issue): issue is Issue => Boolean(issue));
}

function readyPriorityRank(priority: number): number {
  const index = READY_PRIORITY_ORDER.indexOf(priority as (typeof READY_PRIORITY_ORDER)[number]);
  return index === -1 ? READY_PRIORITY_ORDER.length : index;
}

function clampFirst(first: number | null | undefined): number {
  if (first === undefined || first === null || !Number.isFinite(first) || first < 1) {
    return DEFAULT_READY_WORK_FIRST;
  }

  return Math.min(Math.floor(first), MAX_READY_WORK_FIRST);
}

function combineWhere(
  left: Prisma.IssueWhereInput | undefined,
  right: Prisma.IssueWhereInput,
): Prisma.IssueWhereInput {
  if (!left) {
    return right;
  }

  return {
    AND: [left, right],
  };
}
