import type { ActorKind, Prisma, PrismaClient, User, WorkTimelineStar } from '@prisma/client';
import { mergeRequestUrl, resolveCodeHostIdentity } from '@lumenopen/involute-shared';

import { assertCanReadIssue, assertCanWriteIssue, buildReadableIssueWhere } from './access-control.js';
import { requireAuthentication, type GraphQLContext } from './auth.js';
import { findWorkByIdOrIdentifier } from './context-service.js';
import {
  createNotFoundError,
  createValidationError,
  ISSUE_NOT_FOUND_MESSAGE,
  TIMELINE_ENTRY_KEY_REQUIRED_MESSAGE,
  TIMELINE_ENTRY_NOT_FOUND_MESSAGE,
} from './errors.js';
import { serverTranslate, type ServerMessageKey, type ServerLocale } from './i18n/index.js';

export { TIMELINE_ENTRY_KEY_REQUIRED_MESSAGE, TIMELINE_ENTRY_NOT_FOUND_MESSAGE };

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/**
 * The issue timeline (INV-1116): one time-ordered list projected from what the
 * server already records — WorkAudit rows (state, assignee, priority, placement
 * and field changes), runs (started / ended), evidence (attached / retracted)
 * and comments — each with the actor who did it. Nothing here is stored except
 * stars: a person or agent may mark any entry as a key event, which is what a
 * postmortem draft (INV-1126) reads back with `loadWorkTimeline(…, { starredOnly: true })`.
 *
 * Entries are addressed by a stable key derived from their source row, so a
 * star survives re-projection: `audit:<id>`, `run:<id>:started`,
 * `run:<id>:ended`, `evidence:<id>`, `evidence:<id>:retracted`, `comment:<id>`,
 * `needinfo:<id>`, `needinfo:<id>:closed`.
 */
export const TIMELINE_ENTRY_KINDS = [
  'CREATED',
  'STATE',
  'COMMITMENT',
  'ASSIGNEE',
  'PRIORITY',
  'PARENT',
  'FIELDS',
  'RUN_STARTED',
  'RUN_ENDED',
  'EVIDENCE',
  'EVIDENCE_RETRACTED',
  // A needinfo (INV-1119) raised, and how it closed.
  'NEEDINFO',
  'COMMENT',
] as const;
export type TimelineEntryKind = (typeof TIMELINE_ENTRY_KINDS)[number];

export interface TimelineChange {
  field: string;
  /** Display value before; null when empty or when the field is long text (description, contract). */
  from: string | null;
  to: string | null;
}

export interface TimelineStarInfo {
  starredAt: Date;
  starredBy: User;
}

export interface TimelineEntry {
  key: string;
  kind: TimelineEntryKind;
  at: Date;
  actor: User | null;
  actorKind: ActorKind | null;
  /** One line a person can read, e.g. "Moved from Ready to In Progress". */
  summary: string;
  /** Comment body, run summary, evidence summary or audit reason. */
  detail: string | null;
  url: string | null;
  changes: TimelineChange[];
  /** Work revision an audit entry recorded; null for other sources. */
  revision: number | null;
  /** Id of the audit, run, evidence or comment row the entry comes from. */
  sourceId: string;
  star: TimelineStarInfo | null;
}

export interface WorkTimeline {
  workId: string;
  identifier: string;
  entries: TimelineEntry[];
  /** True when a source had more rows than the timeline reads (TIMELINE_SOURCE_LIMIT each). */
  truncated: boolean;
}

export const TIMELINE_SOURCE_LIMIT = 1000;

const PRIORITY_MESSAGES: Record<number, ServerMessageKey> = { 0: 'priority.none', 1: 'priority.urgent', 2: 'priority.high', 3: 'priority.medium', 4: 'priority.low' };
// INV-1115: impact, apart from priority.
const SEVERITY_MESSAGES: Record<string, ServerMessageKey> = { SEV1: 'severity.sev1', SEV2: 'severity.sev2', SEV3: 'severity.sev3' };
// INV-1122: how often a bug reproduces.
const REPRODUCIBILITY_MESSAGES: Record<string, ServerMessageKey> = { ALWAYS: 'reproducibility.always', SOMETIMES: 'reproducibility.sometimes', ONCE: 'reproducibility.once' };
/** The state names the server gives by default; a team that renamed its state keeps its own name. */
const STATE_MESSAGES: Record<string, ServerMessageKey> = {
  BACKLOG: 'state.backlog',
  UNSTARTED: 'state.ready',
  STARTED: 'state.inProgress',
  REVIEW: 'state.inReview',
  COMPLETED: 'state.done',
  CANCELED: 'state.canceled',
};
const LONG_TEXT_FIELDS = new Set(['description', 'acceptance', 'scope', 'verification', 'outcome', 'constraints']);
// Audit snapshot fields the timeline reports, in the order changes are listed.
const REPORTED_FIELDS = [
  'stateId',
  'commitmentStatus',
  'assigneeId',
  'priority',
  'severity',
  'impactStartedAt',
  'detectedAt',
  'mitigatedAt',
  'resolvedAt',
  'reproducibility',
  'foundInSha',
  'parentId',
  'title',
  'kind',
  'repository',
  'cycleId',
  'supersededById',
  'description',
  'outcome',
  'scope',
  'constraints',
  'acceptance',
  'verification',
] as const;
const FIELD_MESSAGES: Record<string, ServerMessageKey> = {
  stateId: 'timeline.field.state',
  commitmentStatus: 'timeline.field.commitment',
  assigneeId: 'timeline.field.assignee',
  parentId: 'timeline.field.parent',
  cycleId: 'timeline.field.cycle',
  supersededById: 'timeline.field.supersededBy',
  foundInSha: 'timeline.field.foundIn',
  // INV-1125: incident impact timestamps.
  impactStartedAt: 'timeline.field.impactStarted',
  detectedAt: 'timeline.field.detected',
  mitigatedAt: 'timeline.field.mitigated',
  resolvedAt: 'timeline.field.resolved',
  title: 'timeline.field.title',
  description: 'timeline.field.description',
  kind: 'timeline.field.kind',
  repository: 'timeline.field.repository',
  priority: 'timeline.field.priority',
  severity: 'timeline.field.severity',
  reproducibility: 'timeline.field.reproducibility',
  acceptance: 'timeline.field.acceptance',
  scope: 'timeline.field.scope',
  verification: 'timeline.field.verification',
  outcome: 'timeline.field.outcome',
  constraints: 'timeline.field.constraints',
};

/** The name a field has in the language of the request; the raw name when the catalog has none. */
function fieldLabel(field: string, locale: ServerLocale): string {
  const key = FIELD_MESSAGES[field];
  return key ? serverTranslate(locale, key) : field;
}
const TIME_FIELDS = new Set(['impactStartedAt', 'detectedAt', 'mitigatedAt', 'resolvedAt']);

/** "2026-10-09 14:30 UTC": audit snapshots keep these as ISO strings. */
function displayTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

type Snapshot = Record<string, unknown>;

interface Lookups {
  states: Map<string, { name: string; type: string }>;
  users: Map<string, User>;
  /** Parent / superseding work the reader may see: id → identifier. */
  readableWork: Map<string, string>;
  cycles: Map<string, string>;
}

function asSnapshot(value: unknown): Snapshot | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Snapshot) : null;
}

/**
 * A workflow state as a person reads it (INV-3478): the name the server gives
 * by default reads in the language of the request, a name the team wrote
 * reads as the team wrote it.
 */
function stateLabel(state: { name: string; type: string }, locale: ServerLocale): string {
  const key = STATE_MESSAGES[state.type];
  if (!key) return state.name;
  return state.name === serverTranslate('en', key) ? serverTranslate(locale, key) : state.name;
}

function display(field: string, value: unknown, lookups: Lookups, locale: ServerLocale): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (LONG_TEXT_FIELDS.has(field)) return null;
  const text = String(value);
  if (TIME_FIELDS.has(field)) return displayTime(text);
  switch (field) {
    case 'stateId': {
      const state = lookups.states.get(text);
      return state ? stateLabel(state, locale) : serverTranslate(locale, 'timeline.value.unknownState');
    }
    case 'assigneeId': {
      const user = lookups.users.get(text);
      return user ? (user.name ?? user.email ?? serverTranslate(locale, 'timeline.value.someone')) : serverTranslate(locale, 'timeline.value.someone');
    }
    case 'priority': {
      const key = PRIORITY_MESSAGES[Number(value)];
      return key ? serverTranslate(locale, key) : text;
    }
    case 'severity': {
      const key = SEVERITY_MESSAGES[text];
      return key ? serverTranslate(locale, key) : text;
    }
    case 'reproducibility': {
      const key = REPRODUCIBILITY_MESSAGES[text];
      return key ? serverTranslate(locale, key) : text;
    }
    case 'foundInSha':
      // INV-1121: a deploy SHA, shown as its image-tag length.
      return text.slice(0, 12);
    case 'parentId':
    case 'supersededById':
      // Never name work the reader cannot read.
      return lookups.readableWork.get(text) ?? serverTranslate(locale, 'timeline.value.hiddenWork');
    case 'cycleId':
      return lookups.cycles.get(text) ?? serverTranslate(locale, 'timeline.value.cycle');
    default:
      return text;
  }
}

/**
 * One change, in one sentence, in the language of the request (INV-3478). The
 * field decides the sentence; the catalog holds the wording.
 */
function changePhrase(field: string, change: TimelineChange, rawFrom: unknown, rawTo: unknown, locale: ServerLocale): string {
  const label = fieldLabel(field, locale);
  switch (field) {
    case 'stateId': {
      const to = change.to ?? serverTranslate(locale, 'timeline.value.noState');
      return change.from
        ? serverTranslate(locale, 'timeline.change.movedFromTo', { from: change.from, to })
        : serverTranslate(locale, 'timeline.change.movedTo', { to });
    }
    case 'commitmentStatus':
      if (rawTo === 'COMMITTED') return serverTranslate(locale, 'timeline.change.committed');
      if (rawTo === 'REJECTED') return serverTranslate(locale, 'timeline.change.declined');
      if (rawTo === 'CANDIDATE') return serverTranslate(locale, 'timeline.change.returnedToCandidates');
      return serverTranslate(locale, 'timeline.change.commitmentChangedTo', { to: change.to ?? serverTranslate(locale, 'timeline.value.none') });
    case 'assigneeId':
      return change.to ? serverTranslate(locale, 'timeline.change.assignedTo', { to: change.to }) : serverTranslate(locale, 'timeline.change.unassigned');
    case 'priority':
      return serverTranslate(locale, 'timeline.change.priority', {
        from: change.from ?? serverTranslate(locale, 'priority.none'),
        to: change.to ?? serverTranslate(locale, 'priority.none'),
      });
    case 'severity':
      if (!change.to) return serverTranslate(locale, 'timeline.change.severityCleared');
      return change.from
        ? serverTranslate(locale, 'timeline.change.severityFromTo', { from: change.from, to: change.to })
        : serverTranslate(locale, 'timeline.change.severitySetTo', { to: change.to });
    case 'reproducibility':
      if (!change.to) return serverTranslate(locale, 'timeline.change.reproducibilityCleared');
      return change.from
        ? serverTranslate(locale, 'timeline.change.reproducibilityFromTo', { from: change.from, to: change.to })
        : serverTranslate(locale, 'timeline.change.reproduces', { to: change.to });
    case 'foundInSha':
      if (!change.to) return serverTranslate(locale, 'timeline.change.foundInCleared');
      return change.from
        ? serverTranslate(locale, 'timeline.change.foundInFromTo', { from: change.from, to: change.to })
        : serverTranslate(locale, 'timeline.change.foundIn', { to: change.to });
    case 'parentId':
      return change.to ? serverTranslate(locale, 'timeline.change.movedUnder', { to: change.to }) : serverTranslate(locale, 'timeline.change.removedFromParent');
    case 'impactStartedAt':
    case 'detectedAt':
    case 'mitigatedAt':
    case 'resolvedAt':
      if (!change.to) return serverTranslate(locale, 'timeline.change.clearedTime', { field: label });
      return change.from
        ? serverTranslate(locale, 'timeline.change.timeFromTo', { field: capitalize(label), from: change.from, to: change.to })
        : serverTranslate(locale, 'timeline.change.timeAt', { field: capitalize(label), to: change.to });
    default:
      if (LONG_TEXT_FIELDS.has(field)) {
        return rawFrom ? serverTranslate(locale, 'timeline.change.edited', { field: label }) : serverTranslate(locale, 'timeline.change.set', { field: label });
      }
      return change.to
        ? serverTranslate(locale, 'timeline.change.fieldSetTo', { field: capitalize(label), to: change.to })
        : serverTranslate(locale, 'timeline.change.fieldCleared', { field: label });
  }
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const KIND_FOR_FIELD: Record<string, TimelineEntryKind> = {
  stateId: 'STATE',
  commitmentStatus: 'COMMITMENT',
  assigneeId: 'ASSIGNEE',
  priority: 'PRIORITY',
  severity: 'PRIORITY',
  parentId: 'PARENT',
};

/** One audit row as a timeline entry; null when the row changed nothing the timeline reports. */
export function auditEntry(
  audit: { id: string; createdAt: Date; revision: number; actorKind: ActorKind; actor: User | null; reason: string | null; before: unknown; after: unknown },
  lookups: Lookups,
  locale: ServerLocale = 'en',
): Omit<TimelineEntry, 'star'> | null {
  const before = asSnapshot(audit.before);
  const after = asSnapshot(audit.after) ?? {};
  const base = {
    key: `audit:${audit.id}`,
    at: audit.createdAt,
    actor: audit.actor,
    actorKind: audit.actorKind,
    detail: audit.reason,
    url: null,
    revision: audit.revision,
    sourceId: audit.id,
  };
  if (!before) {
    const state = display('stateId', after.stateId, lookups, locale);
    const candidate = after.commitmentStatus === 'CANDIDATE';
    const summary = candidate
      ? state
        ? serverTranslate(locale, 'timeline.createdCandidateInState', { state })
        : serverTranslate(locale, 'timeline.createdAsCandidate')
      : state
        ? serverTranslate(locale, 'timeline.createdInState', { state })
        : serverTranslate(locale, 'timeline.created');
    return {
      ...base,
      kind: 'CREATED',
      summary,
      changes: [],
    };
  }
  const changes: TimelineChange[] = [];
  const phrases: string[] = [];
  let kind: TimelineEntryKind | null = null;
  for (const field of REPORTED_FIELDS) {
    const rawFrom = before[field] ?? null;
    const rawTo = after[field] ?? null;
    if (JSON.stringify(rawFrom) === JSON.stringify(rawTo)) continue;
    const change: TimelineChange = { field: fieldLabel(field, locale), from: display(field, rawFrom, lookups, locale), to: display(field, rawTo, lookups, locale) };
    changes.push(change);
    phrases.push(changePhrase(field, change, rawFrom, rawTo, locale));
    kind ??= KIND_FOR_FIELD[field] ?? null;
  }
  if (changes.length === 0) return null;
  return { ...base, kind: kind ?? 'FIELDS', summary: phrases.join('; '), changes };
}

/** How a request for information closed; null when it is still open. */
const NEEDINFO_CLOSED: Record<string, ServerMessageKey> = {
  COMPLETED: 'timeline.needinfo.answered',
  CANCELED: 'timeline.needinfo.withdrawn',
  FAILED: 'timeline.needinfo.lapsed',
};

/** How a run ended, in the language of the request. */
function needinfoClosed(state: string, locale: ServerLocale): ServerMessageKey | null {
  return NEEDINFO_CLOSED[state] ?? null;
}

const RUN_ENDED_MESSAGES: Record<string, ServerMessageKey> = { COMPLETED: 'timeline.run.status.completed', FAILED: 'timeline.run.status.failed', BLOCKED: 'timeline.run.status.blocked', RUNNING: 'timeline.run.status.stopped', QUEUED: 'timeline.run.status.stopped' };

function runEndedWord(status: string, locale: ServerLocale): string {
  const key = RUN_ENDED_MESSAGES[status];
  return key ? serverTranslate(locale, key) : status.toLowerCase();
}

/**
 * The repository a delivery on this work item belongs to: the item's own, or
 * the nearest ancestor's. A project owns the repository its items are fixed
 * in, so a sub-issue under a project with a repository is code work too —
 * without this, the deliveries on those items looked like they had nothing to
 * commit (INV-3501).
 */
interface RepositoryOwner {
  id: string;
  parentId: string | null;
  repository: string | null;
  repositoryProvider: string | null;
  repositoryHost: string | null;
}

/** The item's parent: the field it carries, else the CONTAINS edge that holds it. */
async function parentIdOf(prisma: DatabaseClient, item: { id: string; parentId: string | null }): Promise<string | null> {
  if (item.parentId) return item.parentId;
  const contains = await prisma.workLink.findFirst({ where: { toId: item.id, type: 'CONTAINS' }, select: { fromId: true } });
  return contains?.fromId ?? null;
}

export async function resolveEffectiveRepository(
  prisma: DatabaseClient,
  work: RepositoryOwner,
): Promise<{ repository: string; repositoryProvider: string | null; repositoryHost: string | null } | null> {
  const visited = new Set<string>();
  let current: RepositoryOwner | null = work;

  for (let depth = 0; depth < 10 && current; depth += 1) {
    if (visited.has(current.id)) return null;
    visited.add(current.id);
    if (current.repository) {
      return { repository: current.repository, repositoryProvider: current.repositoryProvider, repositoryHost: current.repositoryHost };
    }
    const parentId: string | null = await parentIdOf(prisma, current);
    if (!parentId) return null;
    current = await prisma.issue.findUnique({
      where: { id: parentId },
      select: { id: true, parentId: true, repository: true, repositoryProvider: true, repositoryHost: true },
    });
  }

  return null;
}

/**
 * The timeline of one work item, oldest first. No authorization here: callers
 * check read access first (`workTimelineFor` does). `readable` restricts which
 * linked work items may be named in entries, as getWorkContext does.
 */
export async function loadWorkTimeline(
  prisma: DatabaseClient,
  workId: string,
  options: { starredOnly?: boolean; readable?: Prisma.IssueWhereInput; locale?: ServerLocale } = {},
): Promise<WorkTimeline> {
  // INV-3478: the wording of the entries follows the language of the request.
  const locale = options.locale ?? 'en';
  const work = await prisma.issue.findUnique({
    where: { id: workId },
    select: { id: true, identifier: true, teamId: true, parentId: true, repository: true, repositoryProvider: true, repositoryHost: true },
  });
  if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
  const effectiveRepository = await resolveEffectiveRepository(prisma, work);
  const workIdentity = effectiveRepository
    ? resolveCodeHostIdentity({
        repository: effectiveRepository.repository,
        repositoryProvider: effectiveRepository.repositoryProvider,
        repositoryHost: effectiveRepository.repositoryHost,
      })
    : null;
  const take = TIMELINE_SOURCE_LIMIT + 1;
  const [audits, runs, evidence, comments, stars, needInfos] = await Promise.all([
    prisma.workAudit.findMany({ where: { workId }, include: { actor: true }, orderBy: [{ createdAt: 'asc' }, { revision: 'asc' }, { id: 'asc' }], take }),
    prisma.workRun.findMany({ where: { workId }, include: { actor: true }, orderBy: [{ startedAt: 'asc' }, { id: 'asc' }], take }),
    prisma.workEvidence.findMany({ where: { workId }, include: { actor: true, retractedBy: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take }),
    prisma.comment.findMany({ where: { issueId: workId }, include: { user: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take }),
    activeStars(prisma, workId),
    prisma.agentRequest.findMany({
      where: { needInfo: true, workId },
      include: { requestedByActor: true, targetActor: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take,
    }),
  ]);
  const truncated = [audits, runs, evidence, comments, needInfos].some((rows) => rows.length > TIMELINE_SOURCE_LIMIT);
  for (const rows of [audits, runs, evidence, comments, needInfos]) rows.splice(TIMELINE_SOURCE_LIMIT);

  const lookups = await buildLookups(prisma, audits.map((audit) => [asSnapshot(audit.before), asSnapshot(audit.after)]).flat(), options.readable);
  const entries: Array<Omit<TimelineEntry, 'star'>> = [];
  for (const audit of audits) {
    const entry = auditEntry(audit, lookups, locale);
    if (entry) entries.push(entry);
  }
  for (const run of runs) {
    entries.push({
      key: `run:${run.id}:started`,
      kind: 'RUN_STARTED',
      at: run.startedAt,
      actor: run.actor,
      actorKind: run.actor?.actorKind ?? null,
      summary: serverTranslate(locale, 'timeline.run.started', { run: run.publicId }),
      detail: null,
      url: null,
      changes: [],
      revision: null,
      sourceId: run.id,
    });
    if (run.endedAt) {
      // A delivery on a code repository that named no commit: say so where the
      // people read the work item. The server's hygiene list knows, but the
      // work page did not (INV-3501).
      const missingCommit = run.status === 'COMPLETED' && Boolean(workIdentity) && !run.commitSha;
      const commitNote = run.noCommitReason
        ? serverTranslate(locale, 'timeline.run.noCommit', { reason: run.noCommitReason })
        : missingCommit
          ? serverTranslate(locale, 'timeline.run.noCommitRecorded')
          : null;
      entries.push({
        key: `run:${run.id}:ended`,
        kind: 'RUN_ENDED',
        at: run.endedAt,
        actor: run.actor,
        actorKind: run.actor?.actorKind ?? null,
        summary: run.phase
          ? serverTranslate(locale, 'timeline.run.endedWithPhase', { run: run.publicId, status: runEndedWord(run.status, locale), phase: run.phase })
          : serverTranslate(locale, 'timeline.run.ended', { run: run.publicId, status: runEndedWord(run.status, locale) }),
        detail: [run.summary, commitNote].filter(Boolean).join(' ') || null,
        url: run.externalUrl ?? (run.pullRequestNumber && workIdentity ? mergeRequestUrl({ ...workIdentity, path: run.repository ?? effectiveRepository?.repository ?? '' }, run.pullRequestNumber) : null),
        changes: [],
        revision: null,
        sourceId: run.id,
      });
    }
  }
  for (const item of evidence) {
    entries.push({
      key: `evidence:${item.id}`,
      kind: 'EVIDENCE',
      at: item.createdAt,
      actor: item.actor,
      actorKind: item.actor?.actorKind ?? null,
      summary: serverTranslate(locale, 'timeline.evidence.attached', { kind: item.kind.toLowerCase() }),
      detail: item.summary,
      url: item.url,
      changes: [],
      revision: null,
      sourceId: item.id,
    });
    if (item.retractedAt) {
      entries.push({
        key: `evidence:${item.id}:retracted`,
        kind: 'EVIDENCE_RETRACTED',
        at: item.retractedAt,
        actor: item.retractedBy,
        actorKind: item.retractedBy?.actorKind ?? null,
        summary: serverTranslate(locale, 'timeline.evidence.retracted', { kind: item.kind.toLowerCase() }),
        detail: item.retractReason,
        url: item.url,
        changes: [],
        revision: null,
        sourceId: item.id,
      });
    }
  }
  for (const request of needInfos) {
    const target = request.targetActor.name ?? request.targetActor.email ?? 'someone';
    entries.push({
      key: `needinfo:${request.id}`,
      kind: 'NEEDINFO',
      at: request.createdAt,
      actor: request.requestedByActor,
      actorKind: request.requestedByActor.actorKind,
      summary: serverTranslate(locale, 'timeline.needinfo.asked', { target }),
      detail: request.body,
      url: null,
      changes: [],
      revision: null,
      sourceId: request.id,
    });
    const closed = needinfoClosed(request.state, locale);
    if (closed) {
      // A closed request is not written again, so updatedAt is when it closed.
      const byTarget = request.state === 'COMPLETED' || request.state === 'FAILED';
      const actor = byTarget ? request.targetActor : request.state === 'CANCELED' ? request.requestedByActor : null;
      entries.push({
        key: `needinfo:${request.id}:closed`,
        kind: 'NEEDINFO',
        at: request.canceledAt ?? request.updatedAt,
        actor,
        actorKind: actor?.actorKind ?? null,
        summary: serverTranslate(locale, closed, { target }),
        detail: request.state === 'FAILED' ? request.failureReason : null,
        url: null,
        changes: [],
        revision: null,
        sourceId: request.id,
      });
    }
  }
  for (const comment of comments) {
    entries.push({
      key: `comment:${comment.id}`,
      kind: 'COMMENT',
      at: comment.createdAt,
      actor: comment.user,
      actorKind: comment.user.actorKind,
      summary: serverTranslate(locale, comment.parentCommentId ? 'timeline.comment.replied' : 'timeline.comment.commented'),
      detail: comment.body,
      url: null,
      changes: [],
      revision: null,
      sourceId: comment.id,
    });
  }

  const order = (entry: Omit<TimelineEntry, 'star'>) => TIMELINE_ENTRY_KINDS.indexOf(entry.kind);
  entries.sort((left, right) =>
    left.at.getTime() - right.at.getTime()
    || (left.revision ?? 0) - (right.revision ?? 0)
    || order(left) - order(right)
    || left.key.localeCompare(right.key));

  const starByKey = new Map(stars.map((star) => [star.entryKey, star]));
  const projected = entries.map((entry): TimelineEntry => {
    const star = starByKey.get(entry.key);
    return { ...entry, star: star ? { starredAt: star.starredAt, starredBy: star.starredBy } : null };
  });
  return {
    workId: work.id,
    identifier: work.identifier,
    entries: options.starredOnly ? projected.filter((entry) => entry.star) : projected,
    truncated,
  };
}

function activeStars(prisma: DatabaseClient, workId: string) {
  return prisma.workTimelineStar.findMany({ where: { workId, unstarredAt: null }, include: { starredBy: true }, orderBy: { starredAt: 'asc' } });
}

async function buildLookups(prisma: DatabaseClient, snapshots: Array<Snapshot | null>, readable: Prisma.IssueWhereInput | undefined): Promise<Lookups> {
  const ids = (field: string) => [...new Set(snapshots.map((snapshot) => snapshot?.[field]).filter((value): value is string => typeof value === 'string' && value.length > 0))];
  const workIds = [...new Set([...ids('parentId'), ...ids('supersededById')])];
  const [states, users, work, cycles] = await Promise.all([
    prisma.workflowState.findMany({ where: { id: { in: ids('stateId') } }, select: { id: true, name: true, type: true } }),
    prisma.user.findMany({ where: { id: { in: ids('assigneeId') } } }),
    prisma.issue.findMany({ where: { AND: [{ id: { in: workIds } }, readable ?? {}] }, select: { id: true, identifier: true } }),
    prisma.cycle.findMany({ where: { id: { in: ids('cycleId') } }, select: { id: true, name: true, number: true } }),
  ]);
  return {
    states: new Map(states.map((state) => [state.id, { name: state.name, type: state.type }])),
    users: new Map(users.map((user) => [user.id, user])),
    readableWork: new Map(work.map((item) => [item.id, item.identifier])),
    cycles: new Map(cycles.map((cycle) => [cycle.id, cycle.name || `Cycle ${cycle.number}`])),
  };
}

async function readableWorkFor(context: GraphQLContext, idOrIdentifier: string) {
  requireAuthentication(context);
  const work = await findWorkByIdOrIdentifier(context.prisma, idOrIdentifier);
  if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
  await assertCanReadIssue(context.prisma, context, work.id);
  return work;
}

/** The timeline as the viewer may read it (GraphQL workTimeline, MCP work_timeline). */
export async function workTimelineFor(context: GraphQLContext, idOrIdentifier: string, options: { starredOnly?: boolean } = {}): Promise<WorkTimeline> {
  const work = await readableWorkFor(context, idOrIdentifier);
  const readable = buildReadableIssueWhere(context);
  return loadWorkTimeline(context.prisma, work.id, { ...options, ...(readable ? { readable } : {}), locale: context.locale ?? 'en' });
}

async function writableEntry(context: GraphQLContext, idOrIdentifier: string, entryKey: string, requireEntry: boolean) {
  const viewer = requireAuthentication(context);
  const key = entryKey?.trim() ?? '';
  if (!key) throw createValidationError(TIMELINE_ENTRY_KEY_REQUIRED_MESSAGE);
  const work = await readableWorkFor(context, idOrIdentifier);
  await assertCanWriteIssue(context.prisma, context, work.id);
  if (requireEntry) {
    const timeline = await loadWorkTimeline(context.prisma, work.id);
    if (!timeline.entries.some((item) => item.key === key)) throw createNotFoundError(TIMELINE_ENTRY_NOT_FOUND_MESSAGE);
  }
  return { viewer, work, key };
}

/**
 * Mark an entry as a key event. Needs write access to the work. Starring an
 * entry that is already starred keeps the first star (idempotent).
 */
export async function starTimelineEntry(context: GraphQLContext, idOrIdentifier: string, entryKey: string): Promise<{ workId: string; entryKey: string; star: WorkTimelineStar & { starredBy: User } }> {
  const { viewer, work, key } = await writableEntry(context, idOrIdentifier, entryKey, true);
  const existing = await context.prisma.workTimelineStar.findFirst({ where: { workId: work.id, entryKey: key, unstarredAt: null }, include: { starredBy: true } });
  if (existing) return { workId: work.id, entryKey: key, star: existing };
  try {
    const star = await context.prisma.workTimelineStar.create({ data: { workId: work.id, entryKey: key, starredById: viewer.id }, include: { starredBy: true } });
    return { workId: work.id, entryKey: key, star };
  } catch (error) {
    // A concurrent star won the partial unique index; theirs stands.
    const winner = await context.prisma.workTimelineStar.findFirst({ where: { workId: work.id, entryKey: key, unstarredAt: null }, include: { starredBy: true } });
    if (winner) return { workId: work.id, entryKey: key, star: winner };
    throw error;
  }
}

/** Remove the star. The row stays with who unstarred it and when; unstarring an unstarred entry is a no-op (removed: false). */
export async function unstarTimelineEntry(context: GraphQLContext, idOrIdentifier: string, entryKey: string): Promise<{ workId: string; entryKey: string; removed: boolean }> {
  // An entry whose source is gone (a deleted comment) can still be unstarred.
  const { viewer, work, key } = await writableEntry(context, idOrIdentifier, entryKey, false);
  const result = await context.prisma.workTimelineStar.updateMany({
    where: { workId: work.id, entryKey: key, unstarredAt: null },
    data: { unstarredAt: new Date(), unstarredById: viewer.id },
  });
  return { workId: work.id, entryKey: key, removed: result.count > 0 };
}
