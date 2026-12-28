import type { RefusalNext } from '../board/types';
import { t } from '../i18n';

/**
 * The server's words when the item changed after it was read. They name the
 * protocol field (agents read the same refusal), so a person is told what
 * happened instead.
 */
export function isRevisionConflict(message: string | null | undefined): boolean {
  return Boolean(message?.includes('does not match expected_revision'));
}

/**
 * A save the server refused, with its reason and the way to do it instead.
 *
 * The class lives here rather than beside the notice that shows it, because
 * the fallback reason is written in the language the app shows (INV-3475).
 */
export class IssueUpdateRefused extends Error {
  constructor(
    readonly reason: string | null,
    readonly next: RefusalNext | null = null,
  ) {
    super(reason ?? t('common.mutation.issueUpdateRefused'));
  }
}
