import type { WorkflowStateType } from '../board/types';

import { translate, type PlainMessageKey } from './messages';
import { DEFAULT_LOCALE, getLocale, type Locale } from './locale';

/** The message that names each type of state, as the server names them by default. */
const STATE_MESSAGE: Record<WorkflowStateType, PlainMessageKey> = {
  BACKLOG: 'state.backlog',
  UNSTARTED: 'state.ready',
  STARTED: 'state.inProgress',
  REVIEW: 'state.inReview',
  COMPLETED: 'state.done',
  CANCELED: 'state.canceled',
};

/**
 * A workflow state as a person reads it. State names are the team's data: one
 * still called by its default English name reads in the app's language, one the
 * team renamed reads as the team wrote it.
 */
export function stateLabel(state: { name: string; type?: string | null | undefined }, locale: Locale = getLocale()): string {
  const key = state.type ? STATE_MESSAGE[state.type as WorkflowStateType] : undefined;
  return key && state.name === translate(DEFAULT_LOCALE, key) ? translate(locale, key) : state.name;
}
