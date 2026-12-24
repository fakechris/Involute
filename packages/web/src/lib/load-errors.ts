import { t } from '../i18n';

import { getAuthTokenDetails, getServerBaseUrl, isAuthenticationError, isForbiddenError } from './apollo';
import { saveFailureMessage } from './rate-limit';

/**
 * The failures several pages share (INV-3524). They live here, in a module
 * rather than in a component, because the text comes from the message
 * catalogs: a `.tsx` file may not read `t` directly (a component reads its
 * messages through `useT()`, so a language switch reaches it), and the
 * ratchet only counts text a component spells out — the strings a shared
 * module holds were invisible to it.
 */

export interface BoardBootstrapErrorState {
  title: string;
  description: string;
  /** A way forward the visitor can click, when one exists (today: sign in). */
  action?: { label: string; href: string };
}

/**
 * `section` names the part of a page that failed, so several failed parts of one
 * drawer are told apart and the session notice above them is not repeated (INV-2141).
 */
export function loadErrorMessage(error: unknown, fallback?: string, section?: string): string | undefined {
  if (isAuthenticationError(error)) {
    return section ? t('common.load.sectionFailed', { section }) : t('common.load.sessionEnded');
  }
  return fallback ?? (error instanceof Error ? error.message : undefined);
}

/** What a person without edit access reads instead of "refresh and try again" (INV-2158..2161). */
export function readOnlyTeamMessage(): string {
  return t('common.readOnly.team');
}

/** The message for a failed change: no edit access, or the page's own fallback. */
export function changeErrorMessage(error: unknown, fallback: string): string {
  return isForbiddenError(error) ? readOnlyTeamMessage() : saveFailureMessage(error, fallback);
}

/**
 * Why the board could not start, and what the visitor can do about it.
 *
 * The two developer hints stay English on purpose: they name environment
 * variables and a local storage key, which a person reading the app never
 * sees (docs/design-system.md §3, rule 12).
 */
export function getBoardBootstrapErrorMessage(error: Error): BoardBootstrapErrorState {
  const message = error.message.toLowerCase();
  const { source } = getAuthTokenDetails();

  if (message.includes('not authenticated') || message.includes('unauthenticated')) {
    if (source === 'missing') {
      // Production visitors never set tokens by hand; the only thing they
      // can do is sign in, so say that and hand them the link. The token
      // hints stay for local development, where they are the real fix.
      // The sign-in callback says why it refused (docs/permissions.md §1).
      const refusal = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('authError');
      if (refusal === 'not_invited') {
        return {
          title: t('board.bootstrap.inviteOnlyTitle'),
          description: t('board.bootstrap.inviteOnlyDescription'),
          action: { label: t('board.bootstrap.inviteOnlyAction'), href: `${getServerBaseUrl()}/auth/google/start` },
        };
      }
      if (refusal === 'suspended') {
        return {
          title: t('board.bootstrap.suspendedTitle'),
          description: t('board.bootstrap.suspendedDescription'),
        };
      }
      if (!import.meta.env.DEV) {
        return {
          title: t('board.bootstrap.signInTitle'),
          description: t('board.bootstrap.signInDescription'),
          action: { label: t('board.bootstrap.signInAction'), href: `${getServerBaseUrl()}/auth/google/start` },
        };
      }

      return {
        title: 'Authentication required',
        description:
          'Sign in with Google to use the board, or set `VITE_INVOLUTE_AUTH_TOKEN` / localStorage `involute.authToken` for trusted local development.',
        action: { label: 'Sign in with Google', href: `${getServerBaseUrl()}/auth/google/start` },
      };
    }

    return {
      title: t('board.bootstrap.authFailedTitle'),
      description:
        source === 'dev-default'
          ? 'The board used the default development token, but the API rejected it. Set `VITE_INVOLUTE_AUTH_TOKEN` or store a valid token in localStorage under `involute.authToken`, then reload.'
          : t('board.bootstrap.authFailedDescription'),
    };
  }

  return {
    title: t('board.bootstrap.unavailableTitle'),
    description: t('board.bootstrap.unavailableDescription'),
  };
}
