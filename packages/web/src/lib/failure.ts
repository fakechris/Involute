import { t, type PlainMessageKey } from '../i18n';
import { isRevisionConflict } from './refusal';

/**
 * Why a change did not go through: the server's own words, or a message the app
 * names by key, so it follows a language switch. For the queues that decide
 * work — Needs you, Candidates, In Review — and the review components.
 */
export type Failure = { key: PlainMessageKey } | { text: string } | { /** A message with a number or a name in it, worded when it is shown. */ say: () => string };

/** The server's words for a refusal; when it said nothing, the message the app names by key. */
export function refusal(message: string | null | undefined, key: PlainMessageKey): Failure {
  const text = message?.trim();
  if (isRevisionConflict(text)) return { key: 'common.save.changedMeanwhile' };
  return text ? { text } : { key };
}

export function failureText(failure: Failure | null | undefined): string | null {
  if (!failure) return null;
  if ('say' in failure) return failure.say();
  return 'key' in failure ? t(failure.key) : failure.text;
}
