import { SECTIONS } from './attention-text';
import type { AttentionItemNode } from './types';

/**
 * Every decision in Needs you has its own address (INV-1092): `/todo/INV-20`
 * is the one to make first on that work, in the order the list shows the
 * kinds. Another one on the same work, and one that is not about work, go by
 * their own id.
 */
type Addressed = Pick<AttentionItemNode, 'id' | 'kind'> & { work: { id: string; identifier: string } | null };

const KIND_ORDER = SECTIONS.map(({ kind }) => kind);

export const NEEDS_YOU_PATH = '/todo';

export function decisionPath(ref: string): string {
  return `${NEEDS_YOU_PATH}/${encodeURIComponent(ref)}`;
}

/** The decision an address names: by the work's identifier or id (emails use the id, which never changes), or its own id. */
export function findDecision<T extends Addressed>(items: T[], ref: string): T | null {
  const own = items.find((item) => item.id === ref);
  if (own) return own;
  const wanted = ref.toLowerCase();
  const onWork = items.filter((item) => item.work && (item.work.id === ref || item.work.identifier.toLowerCase() === wanted));
  return [...onWork].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))[0] ?? null;
}

/**
 * Whether nothing further down the queue could take this address: it is the
 * decision's own id, or the kind that comes first on its work.
 */
export function isFirstOnWork(item: Addressed, ref: string): boolean {
  return item.id === ref || item.kind === KIND_ORDER[0];
}

export function decisionRef<T extends Addressed>(item: T, items: T[]): string {
  if (item.work && findDecision(items, item.work.identifier)?.id === item.id) return item.work.identifier;
  return item.id;
}

/** Where a notification leads: the decision it still asks for, else what happened on the work. Null when it has nowhere of its own. */
export function notificationPath(notification: { type: string; actionable?: boolean; resolvedAt?: string | null; work: { id: string; identifier: string } | null }): string | null {
  const { work } = notification;
  const asks = Boolean(notification.actionable && !notification.resolvedAt);
  if (work) return asks ? decisionPath(work.identifier) : `/work/${work.id}`;
  return asks || notification.type === 'attention.digest' ? NEEDS_YOU_PATH : null;
}
