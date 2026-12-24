import type { WorkKind } from '../work/types';

import { translate, type PlainMessageKey } from './messages';
import { getLocale, type Locale } from './locale';

const PRIORITY_MESSAGE: Record<number, PlainMessageKey> = {
  0: 'priority.none',
  1: 'priority.urgent',
  2: 'priority.high',
  3: 'priority.medium',
  4: 'priority.low',
};

/** A priority in the language the app shows: 0 reads as "No priority"; a number the app does not know reads as "Priority 7". */
export function priorityLabel(priority: number | null | undefined, locale: Locale = getLocale()): string {
  if (priority === null || priority === undefined) return translate(locale, 'priority.none');
  const key = PRIORITY_MESSAGE[priority];
  return key ? translate(locale, key) : translate(locale, 'priority.named', { value: priority });
}

const KIND_MESSAGE: Record<WorkKind, PlainMessageKey> = {
  ISSUE: 'kind.issue',
  EPIC: 'kind.epic',
  MILESTONE: 'kind.milestone',
  DECISION: 'kind.decision',
  PROJECT: 'kind.project',
};

/** A kind of work in the language the app shows; one the app does not know reads as the server named it. */
export function kindLabel(kind: string | null | undefined, locale: Locale = getLocale()): string {
  const key = kind ? KIND_MESSAGE[kind as WorkKind] : undefined;
  return key ? translate(locale, key) : (kind ?? '');
}

const KIND_BADGE_MESSAGE: Record<WorkKind, PlainMessageKey> = {
  ISSUE: 'kindBadge.issue',
  EPIC: 'kindBadge.epic',
  MILESTONE: 'kindBadge.milestone',
  DECISION: 'kindBadge.decision',
  PROJECT: 'kindBadge.project',
};

/** A kind of work as a card's badge spells it: in capitals in English. */
export function kindBadgeLabel(kind: string | null | undefined, locale: Locale = getLocale()): string {
  const key = kind ? KIND_BADGE_MESSAGE[kind as WorkKind] : undefined;
  return key ? translate(locale, key) : (kind ?? '');
}

const TYPE_MESSAGE: Record<string, PlainMessageKey> = {
  bug: 'workType.bug',
  feature: 'workType.feature',
  improvement: 'workType.improvement',
  research: 'workType.research',
  incident: 'workType.incident',
};

/** A Type label (Bug, Feature, …) in the language the app shows, whatever its case; a name that is no Type reads as written. */
export function workTypeLabel(type: string | null | undefined, locale: Locale = getLocale()): string {
  if (!type) return '';
  const key = TYPE_MESSAGE[type.trim().toLowerCase()];
  return key ? translate(locale, key) : type;
}
