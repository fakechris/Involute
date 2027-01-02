import { formatList, t, type CountPluralMessageKey, type PlainMessageKey } from '../i18n';

import type { AttentionItemNode, AttentionKind } from './types';

/**
 * The words the Needs you page shares with whatever summarizes it (INV-1092).
 * They live in a module rather than in the page because the page is a
 * component file, which reads its messages through `useT()`, and these are
 * plain functions other code calls.
 */

/** Section order: the decisions that unblock running work first. */
export const SECTIONS: Array<{ kind: AttentionKind; title: PlainMessageKey }> = [
  { kind: 'CONTRACT_AMENDMENT', title: 'attention.section.contractAmendment' },
  { kind: 'WORK_REVIEW', title: 'attention.section.workReview' },
  { kind: 'CANDIDATE_COMMIT', title: 'attention.section.candidateCommit' },
  { kind: 'DELIVERY_CHANGE', title: 'attention.section.deliveryChange' },
  { kind: 'AGENT_REQUEST', title: 'attention.section.agentRequest' },
  { kind: 'DECISION_REQUESTED', title: 'attention.section.decisionRequested' },
  { kind: 'SCHEDULE_MISSED', title: 'attention.section.scheduleMissed' },
  { kind: 'GITHUB_DISCONNECTED', title: 'attention.section.githubDisconnected' },
  { kind: 'AGENT_UNREACHABLE', title: 'attention.section.agentUnreachable' },
  { kind: 'OPS', title: 'attention.section.ops' },
];

const MINUTE = 60_000;

/** How long an item has waited, as people say it: "12m", "3h", "3d". */
export function formatWait(since: string, now = Date.now()): string {
  const ms = Math.max(0, now - new Date(since).getTime());
  if (ms >= 24 * 60 * MINUTE) return t.plural('attention.wait.days', Math.floor(ms / (24 * 60 * MINUTE)));
  if (ms >= 60 * MINUTE) return t.plural('attention.wait.hours', Math.floor(ms / (60 * MINUTE)));
  return t.plural('attention.wait.minutes', Math.max(1, Math.floor(ms / MINUTE)));
}

/** What one item of each kind is called when a pack is summarized. */
const NOUN: Record<AttentionKind, CountPluralMessageKey> = {
  AGENT_REQUEST: 'attention.noun.agentRequest',
  CANDIDATE_COMMIT: 'attention.noun.candidateCommit',
  CONTRACT_AMENDMENT: 'attention.noun.contractAmendment',
  DECISION_REQUESTED: 'attention.noun.decisionRequested',
  DELIVERY_CHANGE: 'attention.noun.deliveryChange',
  OPS: 'attention.noun.ops',
  SCHEDULE_MISSED: 'attention.noun.scheduleMissed',
  GITHUB_DISCONNECTED: 'attention.noun.githubDisconnected',
  AGENT_UNREACHABLE: 'attention.noun.agentUnreachable',
  WORK_REVIEW: 'attention.noun.workReview',
};

/** "3 candidates to commit or decline, 1 contract change to approve" in section order. */
export function packSummary(items: AttentionItemNode[]): string {
  return formatList(
    SECTIONS.flatMap(({ kind }) => {
      const count = items.filter((item) => item.kind === kind).length;
      return count ? [t.plural(NOUN[kind], count)] : [];
    }),
    undefined,
    'unit',
  );
}
