import { DEFAULT_LOCALE, getLocale, translate, type Locale, type PlainMessageKey } from '../i18n';

export interface CommitBlocker {
  code: string;
  message: string;
}

const BLOCKER_MESSAGE: Record<string, PlainMessageKey> = {
  SUPERSEDED: 'candidates.blocker.superseded',
  PENDING_DELIVERY_CHANGE: 'candidates.blocker.pendingDeliveryChange',
  MISSING_PARENT: 'candidates.blocker.missingParent',
  PARENT_REJECTED: 'candidates.blocker.parentRejected',
  MISSING_ACCEPTANCE: 'candidates.blocker.missingAcceptance',
  BUG_PRIORITY: 'candidates.blocker.bugPriority',
  NO_READY_STATE: 'candidates.blocker.noReadyState',
};

// The server names the fields inside its English sentence; nothing else carries them.
const MISSING_FIELDS = /^Fill the required fields? (.*) before this work is committed\.$/;

/**
 * Why a candidate cannot be committed yet (commit-blockers.ts names each reason
 * with a stable code). Placement uses the UI instructions. For other reasons English keeps the server message and another
 * language says the same from the code. A code the app does not know, or fields
 * it cannot find, falls back to the server's words.
 */
export function commitBlockerText(blocker: CommitBlocker, locale: Locale = getLocale()): string {
  if (blocker.code === 'MISSING_PARENT') return translate(locale, 'candidates.blocker.missingParent');
  if (locale === DEFAULT_LOCALE) return blocker.message;
  if (blocker.code === 'MISSING_FIELDS') {
    const fields = MISSING_FIELDS.exec(blocker.message)?.[1];
    if (fields) return translate(locale, 'candidates.blocker.missingFields', { fields });
  }
  const key = BLOCKER_MESSAGE[blocker.code];
  return key ? translate(locale, key) : blocker.message;
}
