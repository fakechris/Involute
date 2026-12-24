import type { IssueSeverity, NotificationRecordItem } from '../board/types';
import { formatDuration, formatDate, priorityLabel, stateLabel, t, type PlainMessageKey } from '../i18n';
import { resolutionLabel } from './resolution';
import { severityLabel } from '../board/severity';

/**
 * What a notification says, read from its structured payload (INV-3477): the
 * server stores the facts — which field, how long, whose duplicate — and the
 * page says them in the language the app shows. A payload that carries only an
 * English `summary` (an agent's own words, an operations alert) is shown as it
 * is.
 */

type Payload = Record<string, unknown>;

/** A message's own words: a non-blank string, or nothing. */
function words(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

/** The words joined the way the app lists things, or nothing when there are none. */
function joined(parts: Array<string | null>): string | null {
  const present = parts.filter((part): part is string => part !== null);
  return present.length > 0 ? present.join(' · ') : null;
}

/** How a notification that asked for a decision was settled. */
const RESOLUTION_MESSAGE: Record<string, PlainMessageKey> = {
  committed: 'activity.resolution.how.committed',
  declined: 'activity.resolution.how.declined',
  decided: 'activity.resolution.how.decided',
  accepted: 'activity.resolution.how.accepted',
  rejected: 'activity.resolution.how.rejected',
  approved: 'activity.resolution.how.approved',
  returned: 'activity.resolution.how.returned',
  answered: 'activity.resolution.how.answered',
  replied: 'activity.resolution.how.replied',
  withdrawn: 'activity.resolution.how.withdrawn',
  expired: 'activity.resolution.how.expired',
  're-enabled': 'activity.resolution.how.reenabled',
};

/** What became of a notification that asked for a decision, and who settled it. */
export function resolutionText(item: Pick<NotificationRecordItem, 'actionable' | 'resolvedAt' | 'resolution' | 'resolvedBy'>): string | null {
  if (!item.actionable || !item.resolvedAt) return null;
  const key = item.resolution ? RESOLUTION_MESSAGE[item.resolution] : undefined;
  // A resolution the app does not know is still said, as it is named.
  const how = key
    ? t(key)
    : item.resolution
      ? item.resolution.charAt(0).toUpperCase() + item.resolution.slice(1)
      : t('activity.resolution.how.decided');
  const who = item.resolvedBy?.name ?? item.resolvedBy?.email;
  return who ? t('activity.resolution.by', { how, who }) : how;
}

/** A review decision in words, not its enum value; a returned item says so even without a note. */
function decisionText(decision: unknown): string | null {
  if (decision === 'ACCEPTED') return t('activity.decision.accepted');
  if (decision === 'REJECTED') return t('activity.decision.rejected');
  return typeof decision === 'string' && decision ? t('activity.decision.unknown', { decision: decision.toLowerCase() }) : null;
}

function minutes(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

/** A bug's or an incident's severity in words; an unknown one is named as it is. */
function severity(value: unknown): string | null {
  return typeof value === 'string' && value ? severityLabel(value as IssueSeverity) : null;
}

/** How long is left or how long it ran over: "5h" / "5 小时". */
function span(value: unknown): string {
  return formatDuration(typeof value === 'number' && Number.isFinite(value) ? Math.abs(value) : 0);
}

/** The candidates an agent proposed in one go, in words. */
function proposedBatch(payload: Payload): string {
  const items = Array.isArray(payload.items) ? payload.items as Array<Record<string, unknown>> : [];
  const identifiers = list(items.map((entry) => entry.identifier));
  const shown = identifiers.slice(0, 5).join(', ') + (identifiers.length > 5 ? '…' : '');
  return t.plural('activity.batch.proposed', identifiers.length, { identifiers: shown });
}

/**
 * What each type says from its own fields. `undefined` means "say what the
 * payload's `summary` / `message` / `reason` / `decision` says"; `null` means
 * "this one has nothing more to say than its name".
 */
const NOTICE: Record<string, (payload: Payload) => string | null | undefined> = {
  'work.accepted': (payload) => words(payload.reason) ?? null,
  'work.rejected': (payload) => joined([
    typeof payload.resolution === 'string' ? resolutionLabel(payload.resolution.toUpperCase()) : null,
    words(payload.reason),
  ]),
  'work.review_rejected': (payload) => words(payload.reason) ?? decisionText(payload.decision),
  'work.claim_expired': (payload) => t('activity.notice.claimExpired', { minutes: minutes(payload.overdueMinutes) })
    + t.plural('activity.notice.closedRuns', minutes(payload.closedRuns))
    + (payload.returnedToReady ? t('activity.notice.returnedToReady') : ''),
  'work.claim_released': (payload) => words(payload.reason) ?? null,
  'work.scheduled_run': (payload) => (typeof payload.round === 'number' ? t('activity.notice.scheduledRound', { round: payload.round }) : undefined),
  'agent.request_handed_off': (payload) => words(payload.body) ?? null,
  'agent.request_expired': (payload) => words(payload.advice) ?? words(payload.reason) ?? null,
  'needinfo.requested': (payload) => words(payload.question) ?? null,
  'bug.reported': (payload) => joined([
    severity(payload.severity),
    typeof payload.priority === 'number' ? priorityLabel(payload.priority) : null,
    payload.triage ? t('activity.notice.inTriage') : null,
  ]),
  'bug.sla_at_risk': (payload) => t('sla.left', { duration: span(payload.remainingMs) }),
  'bug.sla_breached': (payload) => t('sla.breached', { duration: span(payload.remainingMs) }),
  'incident.declared': (payload) => joined([
    severity(payload.severity),
    typeof payload.priority === 'number' ? priorityLabel(payload.priority) : null,
  ]),
  'incident.follow_up_at_risk': (payload) => followUp(payload, 'followUp.dueIn'),
  'incident.follow_up_overdue': (payload) => followUp(payload, 'followUp.overdue'),
  'incident.closable': (payload) => (typeof payload.lastFollowUpIdentifier === 'string'
    ? t('activity.notice.lastFollowUp', { identifier: payload.lastFollowUpIdentifier }) + (payload.postmortemRequired ? t('activity.notice.postmortemRequired') : '')
    : undefined),
  'research.closable': (payload) => (typeof payload.lastDerivedIdentifier === 'string'
    ? t('activity.notice.lastDerived', { identifier: payload.lastDerivedIdentifier })
    : undefined),
  'review.overdue': (payload) => (typeof payload.waitingSince === 'string'
    ? t('activity.notice.reviewOverdue', { date: formatDate(payload.waitingSince), days: minutes(payload.waitDays), threshold: minutes(payload.thresholdDays) })
    : undefined),
  'run.stale': (payload) => (typeof payload.publicId === 'string'
    ? t('activity.notice.runStale', { run: payload.publicId, minutes: minutes(payload.silentMinutes) })
    : undefined),
  'contract.amendment_proposed': (payload) => joined([
    list(payload.fields).length > 0 ? t('activity.notice.fields', { fields: list(payload.fields).join(', ') }) : null,
    words(payload.reason),
  ]),
  'contract.amendment_accepted': (payload) => words(payload.note) ?? null,
  'contract.amendment_rejected': (payload) => words(payload.note) ?? null,
  'delivery.proposed': (payload) => words(payload.reason) ?? null,
  'delivery.approved': (payload) => words(payload.note) ?? words(payload.reason) ?? null,
  'delivery.declined': (payload) => words(payload.note) ?? words(payload.reason) ?? null,
  'executor.exhausted': (payload) => words(payload.feedback) ?? null,
  'webhook.disabled': (payload) => t.plural('activity.notice.webhookDisabled', minutes(payload.consecutiveFailures), { target: words(payload.label) ?? words(payload.url) ?? '' }),
  'comment.mentioned': (payload) => words(payload.excerpt) ?? null,
  'duplicate.marked': (payload) => (typeof payload.duplicateIdentifier === 'string' && typeof payload.originalIdentifier === 'string'
    ? t(payload.closed ? 'activity.notice.duplicateClosed' : 'activity.notice.duplicateMarked', { duplicate: payload.duplicateIdentifier, original: payload.originalIdentifier })
    : undefined),
  'duplicate.original_changed': (payload) => (typeof payload.originalIdentifier === 'string'
    ? t('activity.notice.originalChanged', {
      original: payload.originalIdentifier,
      duplicates: list(payload.duplicates).join(', '),
      state: typeof payload.stateName === 'string' ? stateName(payload) : '',
    })
    : undefined),
  'attention.digest': (payload) => typeof payload.total === 'number'
    ? t('activity.notice.digest', { total: payload.total }) + (typeof payload.overdue === 'number' && payload.overdue > 0 ? t('activity.notice.digestOverdue', { count: payload.overdue }) : '')
    : undefined,
};

function stateName(payload: Payload): string {
  // A state the team renamed stays as it is named; a default name follows the language.
  return stateLabel({ name: payload.stateName as string, type: typeof payload.stateType === 'string' ? payload.stateType : undefined });
}

function followUp(payload: Payload, message: 'followUp.dueIn' | 'followUp.overdue'): string {
  const incidents = list(payload.incidents);
  return t(message, { duration: span(payload.remainingMs) }) + (incidents.length > 0 ? t('followUp.from', { identifiers: incidents.join(', ') }) : '');
}

/**
 * The body of a notification: its own fields first, then whatever sentence the
 * payload carries, then nothing. A proposed batch is named by its items.
 */
export function notificationSummary(item: Pick<NotificationRecordItem, 'type' | 'payload'>): string | null {
  const payload = item.payload;
  if (!payload) return null;
  if (Array.isArray(payload.items)) return proposedBatch(payload);
  const own = NOTICE[item.type]?.(payload);
  if (own !== undefined) return own;
  return words(payload.summary) ?? words(payload.message) ?? words(payload.reason) ?? decisionText(payload.decision);
}
