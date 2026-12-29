import { t, type PlainMessageKey } from '../i18n';

import { CombinedGraphQLErrors, ServerError, ServerParseError } from '@apollo/client/errors';

import { failureText, type Failure } from './failure';
import { IssueUpdateRefused, isRevisionConflict } from './refusal';
import { getAuthTokenDetails, getServerBaseUrl, isAuthenticationError, isForbiddenError } from './apollo';
import { isRateLimitError, saveFailureMessage } from './rate-limit';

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

/** The request never got an answer: no connection, or the proxy in front of the server has none. */
export function isUnreachableError(error: unknown): boolean {
  if (ServerError.is(error) || ServerParseError.is(error)) return [502, 503, 504].includes(error.statusCode);
  return error instanceof TypeError;
}

/** The server's refusal for someone who may read a team's work but not change it, in either language. */
const TEAM_WRITE_REFUSED = /edit access to this team|编辑权限/;

/**
 * Why a change was not saved, in one place for every page, from most to least
 * certain: the server's own reason, no edit access, an ended session, too many
 * requests, no answer at all. Only when none of these is known does the page's
 * general `fallback` show; it must not name a cause it cannot know.
 */
export function changeErrorMessage(error: unknown, fallback: string): string {
  const cause = knownCause(error);
  return cause ? failureText(cause)! : saveFailureMessage(error, fallback);
}

/** The same as a failure to show later, with a fallback that names a work item. */
export function changeFailureNaming(error: unknown, fallback: 'candidates.card.blockerFailed', identifier: string): Failure {
  return { say: () => changeErrorMessage(error, t(fallback, { identifier })) };
}

/** The same, for a page that keeps the failure and words it when it shows it, so it follows a language switch. */
export function changeFailure(error: unknown, fallback: PlainMessageKey): Failure {
  return knownCause(error) ?? (isRateLimitError(error) ? { say: () => saveFailureMessage(error, '') } : { key: fallback });
}

function knownCause(error: unknown): Failure | null {
  if (error instanceof IssueUpdateRefused && error.reason) {
    return isRevisionConflict(error.reason) ? { key: 'common.save.changedMeanwhile' } : { text: error.reason };
  }
  if (isForbiddenError(error)) {
    // Not every refusal is about edit access to the team; the others say what they are about.
    const said = CombinedGraphQLErrors.is(error) ? error.errors.find(({ extensions }) => extensions?.code === 'FORBIDDEN')?.message : null;
    return said && !TEAM_WRITE_REFUSED.test(said) && !/^forbidden$/i.test(said) ? { text: said } : { key: 'common.readOnly.team' };
  }
  if (isAuthenticationError(error)) return { key: 'common.save.sessionEnded' };
  // A refusal the server threw instead of returning is still written for people.
  if (CombinedGraphQLErrors.is(error)) {
    const shown = error.errors.find(({ extensions }) => ['BAD_USER_INPUT', 'NOT_FOUND'].includes(String(extensions?.code)))?.message;
    if (shown) return isRevisionConflict(shown) ? { key: 'common.save.changedMeanwhile' } : { text: shown };
  }
  return isUnreachableError(error) ? { key: 'common.save.unreachable' } : null;
}

/**
 * Why the board could not start, and what the visitor can do about it.
 *
 * The developer hints name an environment variable and a local storage key.
 * The catalog holds their names as placeholders, because a person reading the
 * app never sees them (docs/design-system.md §3, rule 12); the names are
 * filled in here, where the module knows them.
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
        title: t('auth.authRequired'),
        description: t('auth.devHint', { env: 'VITE_INVOLUTE_AUTH_TOKEN', storage: 'involute.authToken' }),
        action: { label: t('auth.signIn.google'), href: `${getServerBaseUrl()}/auth/google/start` },
      };
    }

    return {
      title: t('board.bootstrap.authFailedTitle'),
      description:
        source === 'dev-default'
          ? t('auth.devDefaultHint', { env: 'VITE_INVOLUTE_AUTH_TOKEN', storage: 'involute.authToken' })
          : t('board.bootstrap.authFailedDescription'),
    };
  }

  return {
    title: t('board.bootstrap.unavailableTitle'),
    description: t('board.bootstrap.unavailableDescription'),
  };
}
