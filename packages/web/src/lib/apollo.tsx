import {
  ApolloClient,
  HttpLink,
  InMemoryCache,
} from '@apollo/client';
import { ApolloProvider } from '@apollo/client/react';
import { CombinedGraphQLErrors, ServerError, ServerParseError } from '@apollo/client/errors';
import { setContext } from '@apollo/client/link/context';
import { ErrorLink } from '@apollo/client/link/error';
import { RetryLink } from '@apollo/client/link/retry';
import type { PropsWithChildren } from 'react';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { VIEWER_ASSERTION_HEADER } from '@lumenopen/involute-shared';
import { localeHeaders } from '../i18n';
import { newestAnswerLink } from './newest-answer';
import { rateLimitRetryAfterSeconds, reportRateLimited } from './rate-limit';
import { readLocalStorageValue } from './storage';

const DEFAULT_GRAPHQL_URL = import.meta.env.DEV
  ? 'http://localhost:4200/graphql'
  : '/graphql';
const LOCAL_STORAGE_AUTH_KEYS = ['involute.authToken', 'involuteAuthToken'] as const;
const LOCAL_STORAGE_GRAPHQL_URL_KEYS = ['involute.graphqlUrl', 'involuteGraphqlUrl'] as const;
const LOCAL_STORAGE_VIEWER_ASSERTION_KEYS = [
  'involute.viewerAssertion',
  'involuteViewerAssertion',
] as const;
const DEFAULT_AUTH_TOKEN = 'changeme-set-your-token';
const GRAPHQL_URL_OVERRIDE_QUERY_PARAM = 'involuteApiUrl';
const ALLOWED_RUNTIME_GRAPHQL_HOSTS = new Set(['127.0.0.1', 'localhost']);

export type AuthTokenSource = 'env' | 'localStorage' | 'dev-default' | 'missing';
export type GraphqlUrlSource = 'query-param' | 'localStorage' | 'env' | 'default';

export function getAuthTokenDetails(): {
  token: string | null;
  source: AuthTokenSource;
} {
  const envToken = import.meta.env.VITE_INVOLUTE_AUTH_TOKEN;

  if (typeof envToken === 'string' && envToken.length > 0) {
    return {
      token: envToken,
      source: 'env',
    };
  }

  if (typeof window !== 'undefined') {
    for (const storageKey of LOCAL_STORAGE_AUTH_KEYS) {
      const configuredToken = readLocalStorageValue(storageKey);

      if (configuredToken) {
        return {
          token: configuredToken,
          source: 'localStorage',
        };
      }
    }
  }

  const isDev = Boolean(import.meta.env.DEV);

  if (isDev) {
    return {
      token: DEFAULT_AUTH_TOKEN,
      source: 'dev-default',
    };
  }

  return {
    token: null,
    source: 'missing',
  };
}

export function getAuthToken(): string | null {
  return getAuthTokenDetails().token;
}

export function getGraphqlUrl(): string {
  if (typeof window !== 'undefined') {
    const runtimeUrl = resolveRuntimeGraphqlUrlOverride();

    if (runtimeUrl) {
      return runtimeUrl.url;
    }
  }

  const envUrl = import.meta.env.VITE_INVOLUTE_GRAPHQL_URL;

  if (typeof envUrl === 'string' && envUrl.length > 0) {
    return envUrl;
  }

  return DEFAULT_GRAPHQL_URL;
}

export function getGraphqlUrlDetails(): {
  url: string;
  source: GraphqlUrlSource;
} {
  if (typeof window !== 'undefined') {
    const runtimeUrl = resolveRuntimeGraphqlUrlOverride();

    if (runtimeUrl) {
      return runtimeUrl;
    }
  }

  const envUrl = import.meta.env.VITE_INVOLUTE_GRAPHQL_URL;

  if (typeof envUrl === 'string' && envUrl.length > 0) {
    return {
      url: envUrl,
      source: 'env',
    };
  }

  return {
    url: DEFAULT_GRAPHQL_URL,
    source: 'default',
  };
}

export function isAuthenticationError(error: unknown): boolean {
  if (ServerError.is(error)) return error.statusCode === 401;
  const missingSession = (message: string) => /^(not authenticated\.?|unauthenticated)$/i.test(message.trim());
  if (CombinedGraphQLErrors.is(error)) {
    return error.errors.some(({ extensions, message }) =>
      extensions?.code === 'UNAUTHENTICATED' || (!extensions?.code && missingSession(message)),
    );
  }
  return error instanceof Error && missingSession(error.message);
}

/** The server refused a change because the viewer may only read this work (docs/permissions.md). */
export function isForbiddenError(error: unknown): boolean {
  return CombinedGraphQLErrors.is(error) && error.errors.some(({ extensions }) => extensions?.code === 'FORBIDDEN');
}

/**
 * Answers that mean "try again": the proxy or the connection failed, not the
 * request, or this session sent too much at once (429, INV-2312).
 */
const TRANSIENT_STATUS_CODES = new Set([429, 502, 503, 504, 520, 521, 522, 523, 524]);

/** The header the server counts each request under on its rate-limit diagnosis page (INV-2406). */
export const OPERATION_NAME_HEADER = 'x-involute-operation';

/** Longest wait before resending a read; a longer Retry-After shows the error instead of a frozen page. */
const MAX_RETRY_DELAY_MS = 5_000;

/**
 * How long to wait before resending a read: what a 429 asks for (Retry-After,
 * capped), otherwise a short randomised backoff.
 */
export function retryDelayMs(attempt: number, error: unknown): number {
  if (ServerError.is(error) && error.statusCode === 429) {
    const seconds = Number(error.response.headers.get('retry-after'));
    return Number.isFinite(seconds) && seconds > 0 ? Math.min(MAX_RETRY_DELAY_MS, seconds * 1_000) : 1_000;
  }
  return Math.random() * Math.min(2_000, 300 * 2 ** attempt);
}

/**
 * Whether a failed request is worth sending again (INV-2210): a read that hit a
 * dropped connection or a gateway error. Writes are never resent (they may have
 * been applied), and neither are answers the server gave on purpose — GraphQL
 * errors, sign-in or permission refusals, other HTTP statuses — or a request the
 * page cancelled.
 */
export function isRetryableReadFailure(error: unknown, operationType: string | undefined): boolean {
  if (operationType !== 'query') return false;
  if (CombinedGraphQLErrors.is(error)) return false;
  if (ServerError.is(error) || ServerParseError.is(error)) return TRANSIENT_STATUS_CODES.has(error.statusCode);
  if (error instanceof Error && error.name === 'AbortError') return false;
  return error instanceof Error;
}

export function createApolloClient(onAuthenticationError?: () => void) {
  const httpLink = new HttpLink({
    credentials: 'include',
    uri: getGraphqlUrl(),
  });

  const authLink = setContext((operation, { headers }) => {
    const token = getAuthToken();
    const viewerHeaders = getViewerHeaders();

    return {
      headers: {
        ...headers,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...viewerHeaders,
        // Names the request on the server's rate-limit diagnosis page (INV-2406).
        ...(operation.operationName ? { [OPERATION_NAME_HEADER]: operation.operationName } : {}),
        // The language the app shows, for the text the server composes (INV-3475).
        ...localeHeaders(),
      },
    };
  });

  const errorLink = new ErrorLink(({ error, operation }) => {
    // Too many requests: every page says so and counts down (INV-2406).
    const retryAfter = rateLimitRetryAfterSeconds(error);
    if (retryAfter !== null) reportRateLimited(retryAfter);
    // A write may have an unsaved draft. Escalate failed reads, not writes.
    if (operation.operationType === 'query' && isAuthenticationError(error)) onAuthenticationError?.();
  });

  const retryLink = new RetryLink({
    delay: (attempt, _operation, error) => retryDelayMs(attempt, error),
    attempts: { max: 3, retryIf: (error, operation) => isRetryableReadFailure(error, operation.operationType) },
  });

  return new ApolloClient({
    cache: new InMemoryCache({
      typePolicies: {
        Query: {
          fields: {
            // The board reads noRepositoryCount; the drawer's project picker
            // does not. Preserve that field when the picker refreshes the same
            // summary, or Apollo refetches and replaces the accumulated pages.
            projectSummary: { merge: true },
          },
        },
      },
    }),
    // A refresh right after the proxy dropped an idle connection, or a blip
    // between the browser and the edge, must not turn the page into an error:
    // reads are tried up to three times before the error is shown.
    link: newestAnswerLink().concat(errorLink).concat(retryLink).concat(authLink).concat(httpLink),
    defaultOptions: {
      // Work changes behind the reader's back (agents propose, claim and
      // report), so opening a page must not show only what was cached on the
      // last visit: show the cache at once and fetch the current state. While
      // the page stays open, cache updates do not trigger further requests.
      watchQuery: { fetchPolicy: 'cache-and-network', nextFetchPolicy: 'cache-first' },
    },
  });
}

export function getServerBaseUrl(): string {
  const graphqlUrl = toAbsoluteUrl(getGraphqlUrl());

  return graphqlUrl.origin;
}

const AuthenticationFailureContext = createContext(false);

export function useAuthenticationFailure(): boolean {
  return useContext(AuthenticationFailureContext);
}

export function AppApolloProvider({ children }: PropsWithChildren) {
  const [authenticationFailed, setAuthenticationFailed] = useState(false);
  const client = useMemo(() => createApolloClient(() => setAuthenticationFailed(true)), []);
  // After a sign-in (in this tab or another), coming back to this tab clears the
  // session-ended state and reloads what is on screen, without a page reload (INV-2146).
  useEffect(() => {
    if (!authenticationFailed) return;
    let checking = false;
    async function checkSession() {
      if (checking || document.visibilityState === 'hidden') return;
      checking = true;
      try {
        const response = await fetch(`${getServerBaseUrl()}/auth/session`, { credentials: 'include', headers: localeHeaders() });
        const session = response.ok ? ((await response.json()) as { authenticated?: boolean }) : null;
        if (session?.authenticated) {
          setAuthenticationFailed(false);
          void client.refetchQueries({ include: 'active' }).catch(() => undefined);
        }
      } catch {
        // Still signed out, or offline: try again on the next return to the tab.
      } finally {
        checking = false;
      }
    }
    window.addEventListener('focus', checkSession);
    document.addEventListener('visibilitychange', checkSession);
    return () => {
      window.removeEventListener('focus', checkSession);
      document.removeEventListener('visibilitychange', checkSession);
    };
  }, [authenticationFailed, client]);

  return (
    <ApolloProvider client={client}>
      <AuthenticationFailureContext.Provider value={authenticationFailed}>
        {children}
      </AuthenticationFailureContext.Provider>
    </ApolloProvider>
  );
}

function resolveRuntimeGraphqlUrlOverride(): {
  url: string;
  source: Extract<GraphqlUrlSource, 'query-param' | 'localStorage'>;
} | null {
  if (!import.meta.env.DEV) {
    return null;
  }

  const queryParamValue = readRuntimeGraphqlUrlQueryParam();

  if (queryParamValue && isAllowedRuntimeGraphqlUrl(queryParamValue)) {

    return {
      url: queryParamValue,
      source: 'query-param',
    };
  }

  for (const storageKey of LOCAL_STORAGE_GRAPHQL_URL_KEYS) {
    const configuredUrl = readLocalStorageValue(storageKey)?.trim();

    if (configuredUrl && isAllowedRuntimeGraphqlUrl(configuredUrl)) {
      return {
        url: configuredUrl,
        source: 'localStorage',
      };
    }
  }

  return null;
}

function readRuntimeGraphqlUrlQueryParam(): string | null {
  const search = window.location.search;

  if (!search) {
    return null;
  }

  const params = new URLSearchParams(search);
  const queryParamValue = params.get(GRAPHQL_URL_OVERRIDE_QUERY_PARAM)?.trim();

  return queryParamValue || null;
}

function isAllowedRuntimeGraphqlUrl(candidate: string): boolean {
  try {
    const url = toAbsoluteUrl(candidate);
    const allowedHosts = new Set([window.location.hostname, ...ALLOWED_RUNTIME_GRAPHQL_HOSTS]);

    return (url.protocol === 'http:' || url.protocol === 'https:') && allowedHosts.has(url.hostname);
  } catch {
    return false;
  }
}

function toAbsoluteUrl(candidate: string): URL {
  if (typeof window !== 'undefined') {
    return new URL(candidate, window.location.origin);
  }

  return new URL(candidate);
}

function getViewerHeaders(): Record<string, string> {
  const viewerAssertion = getConfiguredViewerAssertion();

  return {
    ...(viewerAssertion ? { [VIEWER_ASSERTION_HEADER]: viewerAssertion } : {}),
  };
}

export function getConfiguredViewerAssertion(): string | null {
  const envViewerAssertion = import.meta.env.VITE_INVOLUTE_VIEWER_ASSERTION;

  if (typeof envViewerAssertion === 'string' && envViewerAssertion.length > 0) {
    return envViewerAssertion;
  }

  if (typeof window === 'undefined') {
    return null;
  }

  for (const storageKey of LOCAL_STORAGE_VIEWER_ASSERTION_KEYS) {
    const viewerAssertion = readLocalStorageValue(storageKey)?.trim();

    if (viewerAssertion) {
      return viewerAssertion;
    }
  }

  return null;
}
