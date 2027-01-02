import { missedSchedules } from './work-schedule.js';
import type { Issue, Prisma, PrismaClient, User } from '@prisma/client';

import { BUG_LABEL_NAME } from './bug-report.js';
import { currentTriager } from './bug-triage.js';
import { isAmendmentStale } from './contract-amendment.js';
import { createValidationError } from './errors.js';
import { serverTranslate, type ServerLocale } from './i18n/index.js';
import { WAKE_FAILURE_SHOWN_MS } from './agent-wake.js';
import { WEBHOOK_AUTO_DISABLE_THRESHOLD } from './event-outbox.js';
import { loadReviewWaits } from './review-wait.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/**
 * What a person is waiting to decide (INV-1091). Every kind is derived from
 * the live state of the thing being decided — never from notification rows
 * a person has to clear — so an item disappears for everyone the moment the
 * decision is made, and the count always equals the list.
 */
export const ATTENTION_KINDS = [
  'CONTRACT_AMENDMENT',
  'WORK_REVIEW',
  'CANDIDATE_COMMIT',
  'DELIVERY_CHANGE',
  'AGENT_REQUEST',
  'DECISION_REQUESTED',
  'OPS',
  // A scheduled item whose rounds keep firing with no run (INV-1582).
  'SCHEDULE_MISSED',
  // A team's GitHub connection that stopped working: token refused, App uninstalled (INV-1677).
  'GITHUB_DISCONNECTED',
  // An agent whose session a runner could not wake for what waits in its inbox (INV-4028).
  'AGENT_UNREACHABLE',
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

/** The decisions the item can take in place; the web queue maps each to an existing mutation. */
export type AttentionAction =
  | 'ACCEPT'
  | 'ANSWER'
  | 'APPROVE'
  | 'COMMIT'
  | 'DECLINE'
  | 'OPEN'
  | 'REJECT'
  | 'REPLY'
  | 'RESPOND'
  | 'RETURN';

export interface AttentionItem {
  /** Stable across requests: `<kind>:<subjectId>`. */
  id: string;
  kind: AttentionKind;
  /** The row that is decided: the work, amendment, change set, request, run or ops object. */
  subjectId: string;
  workId: string | null;
  /** When the wait for this decision began. */
  since: Date;
  reason: string;
  actions: AttentionAction[];
  /** Nearest EPIC or MILESTONE above the work, else its PROJECT; null when unplaced or not work. */
  groupId: string | null;
  /** Waited longer than its kind allows (INV-1094). */
  overdue: boolean;
  /** Work that BLOCKS this one and is not finished: decide it after them. */
  waitingOnIds: string[];
  /** Everything that blocked this work is finished: the decision is ready now (INV-1053 → INV-1054). */
  unblocked: boolean;
  reversibleReviewRevision?: number | null;
}

// Keep multi-page conversations on the individual review screen until the last page loads.
export const MAX_COMMENTS_CONNECTION_FIRST = 100;

const HOUR = 60 * 60_000;
/** How long each kind may wait before it is marked overdue and leads the digest (INV-1094). */
export const ATTENTION_OVERDUE_MS: Record<AttentionKind, number> = {
  AGENT_REQUEST: 4 * HOUR,
  CANDIDATE_COMMIT: 72 * HOUR,
  CONTRACT_AMENDMENT: 24 * HOUR,
  DECISION_REQUESTED: 4 * HOUR,
  DELIVERY_CHANGE: 24 * HOUR,
  OPS: 24 * HOUR,
  SCHEDULE_MISSED: 24 * HOUR,
  GITHUB_DISCONNECTED: 24 * HOUR,
  AGENT_UNREACHABLE: 24 * HOUR,
  WORK_REVIEW: 72 * HOUR,
};

export interface AttentionSummary {
  total: number;
  byKind: Array<{ kind: AttentionKind; count: number; oldestSince: Date | null }>;
}

export interface AttentionFilter {
  /** Summary and page callers only need groups and blockers after slicing. */
  deferDetails?: boolean;
  kinds?: AttentionKind[] | null | undefined;
  teamKey?: string | null | undefined;
}

// Limit each database read, never the number of decisions. The exclusive
// id boundary survives deletion of the last row between reads.
const BATCH_SIZE = 500;
type Batch = { orderBy: { id: 'asc' }; take: number };

type ReadPage<T> = (after: { id?: { gt: string } }, batch: Batch) => Promise<T[]>;

async function* scanBatches<T extends { id: string }>(read: ReadPage<T>) {
  let cursor: string | undefined;
  for (;;) {
    const page: T[] = await read(cursor ? { id: { gt: cursor } } : {}, { orderBy: { id: 'asc' }, take: BATCH_SIZE });
    yield page;
    if (page.length < BATCH_SIZE) return;
    cursor = page[page.length - 1]!.id;
  }
}

async function readBatches<T extends { id: string }>(read: ReadPage<T>): Promise<T[]> {
  const rows: T[] = [];
  for await (const page of scanBatches(read)) rows.push(...page);
  return rows;
}

const GROUP_KINDS = new Set(['EPIC', 'MILESTONE']);
const MAX_ANCESTOR_DEPTH = 10;
const BUG_WHERE: Prisma.IssueWhereInput = {
  labels: { some: { name: { equals: BUG_LABEL_NAME, mode: 'insensitive' } } },
};
const ACTIVE_RUN_STATUSES = ['QUEUED', 'RUNNING', 'BLOCKED'] as const;

type Viewer = Pick<User, 'actorKind' | 'globalRole' | 'id'>;

export interface Scope {
  now: Date;
  viewer: Viewer;
  /** The language the reasons are written in (INV-3478); English unless the request says otherwise. */
  locale: ServerLocale;
  /** Readability (team membership and project shares); undefined = no restriction. */
  readable: Prisma.IssueWhereInput | undefined;
  teamKey: string | null;
  /** The work the viewer is answerable for: the human-gate rule of resolveHumanRecipients. */
  responsible: Prisma.IssueWhereInput;
  triagerTeamIds: string[];
  rotationTeamIds: string[];
}

/**
 * The loader that reads each kind from live state (INV-1095).
 * human-surface.test.ts checks every kind has one and a test that sees it
 * appear and go once decided.
 */
export const ATTENTION_LOADERS: Record<AttentionKind, (prisma: DatabaseClient, scope: Scope) => Promise<AttentionItem[]>> = {
  AGENT_REQUEST: agentRequests,
  CANDIDATE_COMMIT: candidates,
  CONTRACT_AMENDMENT: amendments,
  DECISION_REQUESTED: decisionRequests,
  DELIVERY_CHANGE: deliveryChanges,
  OPS: opsItems,
  SCHEDULE_MISSED: scheduleMisses,
  GITHUB_DISCONNECTED: githubDisconnections,
  AGENT_UNREACHABLE: unreachableAgents,
  WORK_REVIEW: reviews,
};

/** Rounds that fire with nobody running them (INV-1582): the owner pauses the schedule or gets the agent going. */
async function scheduleMisses(prisma: DatabaseClient, scope: Scope): Promise<AttentionItem[]> {
  const schedules = await missedSchedules(prisma, visibleWork(scope, scope.responsible, { state: { type: { notIn: ['COMPLETED', 'CANCELED'] } } }));
  return schedules.map((schedule) =>
    item(
      'SCHEDULE_MISSED',
      schedule.id,
      schedule.workId,
      schedule.lastFiredAt ?? schedule.updatedAt,
      serverTranslate(scope.locale, 'attention.scheduleMissed', { count: schedule.missedRounds, identifier: schedule.work.identifier }),
      ['OPEN'],
    ),
  );
}

export async function loadAttention(
  prisma: DatabaseClient,
  viewer: Viewer | null,
  readable: Prisma.IssueWhereInput | undefined,
  filter: AttentionFilter = {},
  now = new Date(),
  // INV-3478: the reasons are written in the language of the request; the daily
  // digest and every other background job leave it English.
  locale: ServerLocale = 'en',
): Promise<AttentionItem[]> {
  // Only people decide; an agent's decisions reach it through agent_inbox.
  if (!viewer || viewer.actorKind !== 'HUMAN') return [];
  const scope = await buildScope(prisma, viewer, readable, filter.teamKey ?? null, now, locale);
  const wanted = new Set<AttentionKind>(filter.kinds?.length ? filter.kinds : ATTENTION_KINDS);
  const lists = await Promise.all(ATTENTION_KINDS.filter((kind) => wanted.has(kind)).map((kind) => ATTENTION_LOADERS[kind](prisma, scope)));
  const items = lists.flat();
  if (!filter.deferDetails) await loadAttentionDetails(prisma, items);
  for (const entry of items) entry.overdue = now.getTime() - entry.since.getTime() >= ATTENTION_OVERDUE_MS[entry.kind];
  // Longest wait first: the oldest decision is the one most likely forgotten.
  return items.sort((a, b) => a.since.getTime() - b.since.getTime() || compareIds(a.id, b.id));
}

export async function loadAttentionDetails(prisma: DatabaseClient, items: AttentionItem[]): Promise<void> {
  for (let start = 0; start < items.length; start += BATCH_SIZE) {
    const batch = items.slice(start, start + BATCH_SIZE);
    await assignGroups(prisma, batch);
    await assignBlockers(prisma, batch);
  }
}

export function summarizeAttention(items: AttentionItem[]): AttentionSummary {
  const byKind = ATTENTION_KINDS.map((kind) => {
    const ofKind = items.filter((item) => item.kind === kind);
    const oldest = ofKind.reduce<Date | null>((min, item) => (!min || item.since < min ? item.since : min), null);
    return { count: ofKind.length, kind, oldestSince: oldest };
  });
  return { byKind, total: items.length };
}

/**
 * One page of the queue. The cursor is the position (since, id) of the last
 * item seen, not an index: items vanish as they are decided, and the next
 * page must not skip the ones that slid up.
 */
export function pageAttention(items: AttentionItem[], first: number, after: string | null) {
  let start = 0;
  if (after) {
    const cursor = decodeCursor(after);
    start = items.findIndex((entry) => entry.since.getTime() > cursor.since || (entry.since.getTime() === cursor.since && compareIds(entry.id, cursor.id) > 0));
    if (start === -1) start = items.length;
  }
  const nodes = items.slice(start, start + first);
  const last = nodes.at(-1);
  return {
    nodes,
    pageInfo: { endCursor: last ? encodeCursor(last) : null, hasNextPage: start + first < items.length },
  };
}

function compareIds(a: string, b: string): number {
  return a.localeCompare(b);
}

function encodeCursor(entry: AttentionItem): string {
  return Buffer.from(JSON.stringify({ id: entry.id, since: entry.since.getTime() })).toString('base64url');
}

function decodeCursor(value: string): { id: string; since: number } {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { id?: unknown; since?: unknown };
    if (typeof parsed.id === 'string' && typeof parsed.since === 'number') return { id: parsed.id, since: parsed.since };
  } catch {
    // Fall through to the refusal below.
  }
  throw createValidationError('Invalid attention cursor.');
}

async function buildScope(
  prisma: DatabaseClient,
  viewer: Viewer,
  readable: Prisma.IssueWhereInput | undefined,
  teamKey: string | null,
  now: Date,
  locale: ServerLocale = 'en',
): Promise<Scope> {
  const memberships = await prisma.teamMembership.findMany({
    where: { userId: viewer.id },
    select: { role: true, teamId: true },
  });
  const ownedTeamIds = memberships.filter((membership) => membership.role === 'OWNER').map((membership) => membership.teamId);
  // A team with a triage rotation sends its bug candidates to this week's triager (INV-750).
  const rotationTeams = await prisma.team.findMany({
    where: { id: { in: memberships.map((membership) => membership.teamId) } },
    select: { id: true, triageRotation: true },
  });
  const rotationTeamIds: string[] = [];
  const triagerTeamIds: string[] = [];
  for (const team of rotationTeams) {
    const triager = currentTriager(team.triageRotation, now);
    if (!triager) continue;
    rotationTeamIds.push(team.id);
    if (triager === viewer.id) triagerTeamIds.push(team.id);
  }
  return {
    now,
    readable,
    locale,
    responsible: {
      OR: [
        { assigneeId: viewer.id },
        {
          AND: [
            { OR: [{ assigneeId: null }, { assignee: { is: { actorKind: { not: 'HUMAN' } } } }] },
            { teamId: { in: ownedTeamIds } },
          ],
        },
      ],
    },
    rotationTeamIds,
    teamKey,
    triagerTeamIds,
    viewer,
  };
}

/** Work the viewer can read, in the filtered team, not superseded and not snoozed. */
function visibleWork(scope: Scope, ...where: Prisma.IssueWhereInput[]): Prisma.IssueWhereInput {
  return {
    AND: [
      scope.readable ?? {},
      scope.teamKey ? { team: { is: { key: scope.teamKey } } } : {},
      { supersededById: null },
      { OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: scope.now } }] },
      ...where,
    ],
  };
}

async function candidates(prisma: DatabaseClient, scope: Scope): Promise<AttentionItem[]> {
  const decider: Prisma.IssueWhereInput = {
    OR: [
      { AND: [BUG_WHERE, { teamId: { in: scope.triagerTeamIds } }] },
      { AND: [scope.responsible, { NOT: { AND: [BUG_WHERE, { teamId: { in: scope.rotationTeamIds } }] } }] },
    ],
  };
  const rows = await readBatches((after, batch) => prisma.issue.findMany({
    where: visibleWork(
      scope, after,
      { commitmentStatus: 'CANDIDATE' },
      // Work with a pending delivery change is decided there first; commit refuses it.
      { deliveryChanges: { none: { status: 'PENDING' } } },
      decider,
    ),
    select: { createdAt: true, id: true, labels: { select: { name: true } } },
    ...batch,
  }));
  return rows.map((row) => {
    const isBug = row.labels.some((label) => label.name.toLowerCase() === BUG_LABEL_NAME.toLowerCase());
    return item('CANDIDATE_COMMIT', row.id, row.id, row.createdAt, serverTranslate(scope.locale, isBug ? 'attention.bugTriage' : 'attention.candidate'), ['COMMIT', 'REJECT']);
  });
}

async function reviews(prisma: DatabaseClient, scope: Scope): Promise<AttentionItem[]> {
  const rows = await readBatches((after, batch) => prisma.issue.findMany({
    where: visibleWork(
      scope, after,
      { commitmentStatus: 'COMMITTED', state: { type: 'REVIEW' } },
      // Implementation units are accepted with their delivery package, at the root.
      { deliveryRootId: null },
      scope.responsible,
    ),
    select: { id: true, revision: true, deliveryPackage: { select: { workId: true } }, _count: { select: { comments: true } } },
    ...batch,
  }));
  const waits = new Map<string, { since: Date; overdue: boolean }>();
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const ids = rows.slice(start, start + BATCH_SIZE).map((row) => row.id);
    for (const [id, wait] of await loadReviewWaits(prisma, ids, scope.now)) waits.set(id, wait);
  }
  return rows.flatMap((row) => {
    const wait = waits.get(row.id);
    if (!wait) return [];
    const review = item('WORK_REVIEW', row.id, row.id, wait.since, serverTranslate(scope.locale, wait.overdue ? 'attention.reviewOverdue' : 'attention.review'), ['ACCEPT', 'RETURN']);
    // Match reviewWork's undoStateId rule, including previously revoked packages.
    review.reversibleReviewRevision = row.deliveryPackage === null && row._count.comments <= MAX_COMMENTS_CONNECTION_FIRST ? row.revision : null;
    return [review];
  });
}

async function amendments(prisma: DatabaseClient, scope: Scope): Promise<AttentionItem[]> {
  const pages = scanBatches((after, batch) => prisma.contractAmendment.findMany({
    where: { ...after, status: 'PENDING', work: visibleWork(scope, { commitmentStatus: 'COMMITTED' }, scope.responsible) },
    include: { work: true },
    ...batch,
  }));
  const items: AttentionItem[] = [];
  for await (const rows of pages) {
    for (const row of rows) {
      const stale = isAmendmentStale(row, row.work);
      const reason = stale
        ? serverTranslate(scope.locale, 'attention.amendmentStale')
        : serverTranslate(scope.locale, 'attention.amendmentProposed', { reason: row.reason });
      items.push(item('CONTRACT_AMENDMENT', row.id, row.workId, row.createdAt, reason, stale ? ['REJECT'] : ['ACCEPT', 'REJECT']));
    }
  }
  return items;
}

async function deliveryChanges(prisma: DatabaseClient, scope: Scope): Promise<AttentionItem[]> {
  const rows = await readBatches((after, batch) => prisma.deliveryChangeSet.findMany({
    where: { ...after, status: 'PENDING', work: visibleWork(scope, scope.responsible) },
    select: { createdAt: true, id: true, reason: true, workId: true },
    ...batch,
  }));
  return rows.map((row) => item('DELIVERY_CHANGE', row.id, row.workId, row.createdAt, serverTranslate(scope.locale, 'attention.deliveryChangeProposed', { reason: row.reason }), ['APPROVE', 'DECLINE']));
}

async function agentRequests(prisma: DatabaseClient, scope: Scope): Promise<AttentionItem[]> {
  const rows = await readBatches((after, batch) => prisma.agentRequest.findMany({
    where: {
      ...after,
      canceledAt: null,
      work: visibleWork(scope),
      OR: [
        // The agent asked back: the person who asked must reply.
        { requestedByActorId: scope.viewer.id, state: 'INPUT_REQUIRED' },
        // A request handed to this person: they answer it.
        { targetActorId: scope.viewer.id, state: { in: ['SUBMITTED', 'WORKING'] } },
      ],
    },
    select: { body: true, createdAt: true, id: true, needInfo: true, requestedByActor: { select: { name: true } }, state: true, updatedAt: true, workId: true },
    ...batch,
  }));
  return rows.map((row) => {
    if (row.state === 'INPUT_REQUIRED') {
      return item('AGENT_REQUEST', row.id, row.workId, row.updatedAt, serverTranslate(scope.locale, row.needInfo ? 'attention.agentAskedBack' : 'attention.agentNeedsInfo'), ['REPLY']);
    }
    // A needinfo (INV-1119): any comment of yours on the work answers it too.
    if (row.needInfo) {
      const question = row.body.length > 140 ? `${row.body.slice(0, 139)}…` : row.body;
      return item('AGENT_REQUEST', row.id, row.workId, row.createdAt, serverTranslate(scope.locale, 'attention.agentNamedNeedsInfo', { actor: row.requestedByActor.name, question }), ['ANSWER']);
    }
    return item('AGENT_REQUEST', row.id, row.workId, row.createdAt, serverTranslate(scope.locale, 'attention.questionHandedToYou'), ['ANSWER']);
  });
}

/**
 * A run that asked for a decision and is still going, with no word from a
 * person on the work since. The request lives only in the outbox event and
 * the notification it projected, so the notification is where it is read
 * from; whether it is still open is decided by the run and the comments.
 */
async function decisionRequests(prisma: DatabaseClient, scope: Scope): Promise<AttentionItem[]> {
  const notifications = scanBatches((after, batch) => prisma.notification.findMany({
    where: { ...after, type: 'decision.requested', userId: scope.viewer.id, work: { is: visibleWork(scope, { state: { type: { notIn: ['COMPLETED', 'CANCELED'] } } }) } },
    select: { id: true, createdAt: true, payload: true, workId: true },
    ...batch,
  }));
  const latestByWork = new Map<string, { createdAt: Date; payload: Prisma.JsonValue }>();
  for await (const page of notifications) {
    for (const notification of page) {
      if (!notification.workId) continue;
      const previous = latestByWork.get(notification.workId);
      if (!previous || notification.createdAt >= previous.createdAt) latestByWork.set(notification.workId, notification);
    }
  }
  const open = [...latestByWork.entries()].flatMap(([workId, notification]) => {
    const payload = (notification.payload ?? {}) as { publicId?: unknown; summary?: unknown };
    return typeof payload.publicId === 'string' ? [{ notification, publicId: payload.publicId, summary: payload.summary, workId }] : [];
  });
  if (open.length === 0) return [];
  const items: AttentionItem[] = [];
  for (let start = 0; start < open.length; start += BATCH_SIZE) {
    const batch = open.slice(start, start + BATCH_SIZE);
    // Only the latest human comment per work can affect the result.
    const [runs, comments] = await Promise.all([
      prisma.workRun.findMany({
        where: { publicId: { in: batch.map((entry) => entry.publicId) }, status: { in: [...ACTIVE_RUN_STATUSES] } },
        select: { id: true, publicId: true, workId: true },
      }),
      prisma.comment.groupBy({
        by: ['issueId'],
        where: {
          createdAt: { gt: new Date(Math.min(...batch.map((entry) => entry.notification.createdAt.getTime()))) },
          issueId: { in: batch.map((entry) => entry.workId) },
          user: { actorKind: 'HUMAN' },
        },
        _max: { createdAt: true },
      }),
    ]);
    const lastComment = new Map(comments.map((row) => [row.issueId, row._max.createdAt]));
    const runByPublicId = new Map(runs.map((run) => [run.publicId, run]));
    for (const entry of batch) {
      const run = runByPublicId.get(entry.publicId);
      if (!run || run.workId !== entry.workId) continue;
      const answeredAt = lastComment.get(entry.workId);
      if (answeredAt && answeredAt > entry.notification.createdAt) continue;
      const summary = typeof entry.summary === 'string' && entry.summary.trim() ? entry.summary.trim() : '';
      items.push(item('DECISION_REQUESTED', run.id, entry.workId, entry.notification.createdAt, summary
        ? serverTranslate(scope.locale, 'attention.decisionRequestedWithSummary', { summary })
        : serverTranslate(scope.locale, 'attention.decisionRequested'), ['RESPOND']));
    }
  }
  return items;
}

/** A team's GitHub connection that stopped working waits for that team's Owners (and Admins) (INV-1677). */
async function githubDisconnections(prisma: DatabaseClient, scope: Scope): Promise<AttentionItem[]> {
  const admin = scope.viewer.globalRole === 'ADMIN';
  const owned = admin ? null : (await prisma.teamMembership.findMany({ where: { userId: scope.viewer.id, role: 'OWNER' }, select: { teamId: true } })).map((row) => row.teamId);
  if (owned && owned.length === 0) return [];
  const connections = await readBatches((after, batch) => prisma.gitHubConnection.findMany({
    where: { ...after, status: 'DISCONNECTED', ...(owned ? { teamId: { in: owned } } : {}), ...(scope.teamKey ? { team: { key: scope.teamKey } } : {}) },
    include: { team: { select: { key: true } } },
    ...batch,
  }));
  return connections.map((connection) =>
    item(
      'GITHUB_DISCONNECTED',
      connection.id,
      null,
      connection.updatedAt,
      serverTranslate(scope.locale, 'attention.githubDisconnected', {
        team: connection.team.key,
        account: connection.accountLogin,
        error: connection.lastError ? ` (${connection.lastError})` : '',
      }),
      ['OPEN'],
    ),
  );
}

/** An agent a runner could not wake waits for the person it belongs to (and Admins) (INV-4028). */
async function unreachableAgents(prisma: DatabaseClient, scope: Scope): Promise<AttentionItem[]> {
  const admin = scope.viewer.globalRole === 'ADMIN';
  const team = scope.teamKey ? await prisma.team.findUnique({ where: { key: scope.teamKey }, select: { id: true } }) : null;
  if (scope.teamKey && !team) return [];
  const failures = await readBatches((after, batch) => prisma.agentWakeFailure.findMany({
    where: {
      ...after,
      reportedAt: { gte: new Date(scope.now.getTime() - WAKE_FAILURE_SHOWN_MS) },
      ...(admin ? {} : { actor: { ownerId: scope.viewer.id } }),
      ...(team ? { teamId: team.id } : {}),
    },
    include: { actor: { select: { handle: true, name: true } } },
    ...batch,
  }));
  return failures.map((failure) =>
    item(
      'AGENT_UNREACHABLE',
      failure.id,
      null,
      failure.since,
      serverTranslate(scope.locale, 'attention.agentUnreachable', {
        agent: failure.actor.handle ? `@${failure.actor.handle}` : failure.actor.name,
        count: failure.failures,
        repository: failure.repository,
        registration: failure.registration,
        error: failure.reason ? ` (${failure.reason})` : '',
      }),
      ['OPEN'],
    ),
  );
}

async function opsItems(prisma: DatabaseClient, scope: Scope): Promise<AttentionItem[]> {
  // Operations belong to administrators and to no team.
  if (scope.viewer.globalRole !== 'ADMIN' || scope.teamKey) return [];
  const [webhooks, deadLetters] = await Promise.all([
    readBatches((after, batch) => prisma.webhookSubscription.findMany({
      // Switched off by the failure threshold, not by a person.
      where: { ...after, consecutiveFailures: { gte: WEBHOOK_AUTO_DISABLE_THRESHOLD }, enabled: false },
      select: { id: true, label: true, updatedAt: true, url: true },
      ...batch,
    })),
    readBatches((after, batch) => prisma.syncDeadLetter.findMany({
      where: after,
      select: { createdAt: true, id: true, itemRef: true, repository: true },
      ...batch,
    })),
  ]);
  return [
    ...webhooks.map((webhook) => item('OPS', webhook.id, null, webhook.updatedAt, serverTranslate(scope.locale, 'attention.opsWebhookOff', { label: webhook.label ?? webhook.url }), ['OPEN'])),
    ...deadLetters.map((letter) => item('OPS', letter.id, null, letter.createdAt, serverTranslate(scope.locale, 'attention.opsSyncStopped', { repository: letter.repository, itemRef: letter.itemRef }), ['OPEN'])),
  ];
}

function item(
  kind: AttentionKind,
  subjectId: string,
  workId: string | null,
  since: Date,
  reason: string,
  actions: AttentionAction[],
): AttentionItem {
  return { actions, groupId: null, id: `${kind}:${subjectId}`, kind, overdue: false, reason, since, subjectId, unblocked: false, waitingOnIds: [], workId };
}

/** Fill waitingOnIds / unblocked from BLOCKS links into each item's work, in one read. */
async function assignBlockers(prisma: DatabaseClient, items: AttentionItem[]): Promise<void> {
  const workIds = [...new Set(items.flatMap((entry) => (entry.workId ? [entry.workId] : [])))];
  if (workIds.length === 0) return;
  const links = await prisma.workLink.findMany({
    where: { toId: { in: workIds }, type: 'BLOCKS' },
    select: { from: { select: { id: true, state: { select: { type: true } } } }, toId: true },
  });
  const blockers = new Map<string, Array<{ id: string; done: boolean }>>();
  for (const link of links) {
    const done = link.from.state.type === 'COMPLETED' || link.from.state.type === 'CANCELED';
    blockers.set(link.toId, [...(blockers.get(link.toId) ?? []), { done, id: link.from.id }]);
  }
  for (const entry of items) {
    const of = entry.workId ? blockers.get(entry.workId) ?? [] : [];
    entry.waitingOnIds = of.filter((blocker) => !blocker.done).map((blocker) => blocker.id);
    entry.unblocked = of.length > 0 && entry.waitingOnIds.length === 0;
  }
}

/** Fill groupId by walking parents, one query per level for the whole page. */
async function assignGroups(prisma: DatabaseClient, items: AttentionItem[]): Promise<void> {
  const workIds = [...new Set(items.flatMap((entry) => (entry.workId ? [entry.workId] : [])))];
  if (workIds.length === 0) return;
  const nodes = new Map<string, Pick<Issue, 'id' | 'kind' | 'parentId'>>();
  let frontier = workIds;
  for (let depth = 0; depth <= MAX_ANCESTOR_DEPTH && frontier.length > 0; depth += 1) {
    const rows = await prisma.issue.findMany({ where: { id: { in: frontier } }, select: { id: true, kind: true, parentId: true } });
    for (const row of rows) nodes.set(row.id, row);
    frontier = [...new Set(rows.flatMap((row) => (row.parentId && !nodes.has(row.parentId) ? [row.parentId] : [])))];
  }
  const groupOf = (workId: string): string | null => {
    let project: string | null = null;
    let current = nodes.get(workId)?.parentId ?? null;
    for (let depth = 0; current && depth <= MAX_ANCESTOR_DEPTH; depth += 1) {
      const node = nodes.get(current);
      if (!node) break;
      if (GROUP_KINDS.has(node.kind)) return node.id;
      if (node.kind === 'PROJECT') project ??= node.id;
      current = node.parentId;
    }
    return project;
  };
  for (const entry of items) {
    if (entry.workId) entry.groupId = groupOf(entry.workId);
  }
}
