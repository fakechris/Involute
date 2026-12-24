import { SignInRefusedError, activeAdminCount } from './workspace-access.js';
import { randomBytes } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import type { ServerResponse, IncomingMessage } from 'node:http';

import { LOCALE_HEADER } from '@lumenopen/involute-shared';

import { resolveRequestAuthentication, type GraphQLContextOptions } from './auth.js';
import { saveProviderCredential } from './auth-provider-credentials.js';
import { originFromRequest } from './workspace-origin.js';
import { describeAuthProviders, providerLabel, providerName } from './auth-providers/registry.js';
import { upsertProviderUser } from './auth-providers/identity.js';
import type { AuthProvider } from './auth-providers/types.js';
import { LOCALE_HEADER_NAME, resolveServerLocale, serverTranslate, type ServerLocale } from './i18n/index.js';
import {
  ONBOARDING_SETUP_COOKIE_NAME,
  readWorkspaceOnboarding,
  serializeExpiredOnboardingCookie,
  serializeOnboardingCookie,
  signSetupToken,
  verifySetupCode,
  verifySetupToken,
  writeWorkspaceAuthProvider,
  type OnboardingSetup,
  type OnboardingState,
} from './onboarding.js';
import {
  createSession,
  deleteSession,
  OAUTH_STATE_COOKIE_NAME,
  readCookieValue,
  serializeExpiredOAuthStateCookie,
  serializeExpiredSessionCookie,
  serializeOAuthStateCookie,
  serializeSessionCookie,
  SESSION_COOKIE_NAME,
} from './session.js';

export interface AuthRouteOptions extends Omit<GraphQLContextOptions, 'request'> {
  appOrigin: string;
  /**
   * The sign-in lines, resolved per request (INV-3372): the credentials an
   * operator types into the first-run guide live in the database, so they can
   * change while the server runs.
   */
  resolveProviders: () => Promise<AuthProviderRuntime>;
  /** Called after the operator saves credentials, so the cache forgets them. */
  onProviderCredentialsChanged?: () => void;
  /**
   * Remembers the address the operator came from (INV-3372): a deployment that
   * carries no APP_ORIGIN learns it here, where the setup code proves that the
   * person in front of the browser owns the installation.
   */
  rememberOrigin?: (origin: string | null) => Promise<void>;
  /** The environment that seals the credentials the operator types in. */
  sealEnv?: NodeJS.ProcessEnv;
  /** Emails that may bootstrap an admin; the allowlist is provider-neutral. */
  adminEmails: readonly string[];
  /** The first-run guide: setup code, mode and cookie key (INV-3348). */
  onboarding: OnboardingSetup;
  request: IncomingMessage;
  response: ServerResponse;
  sessionTtlSeconds: number;
}

/** The sign-in lines, as the routes need them. */
export interface AuthProviderRuntime {
  /** The sign-in lines this deployment offers (INV-1288). */
  authProviders: readonly AuthProvider[];
  /** Every supported sign-in line, so onboarding can show what is missing. */
  allAuthProviders: readonly AuthProvider[];
}

/** The options every handler in this module works with. */
type AuthRouteContext = AuthRouteOptions & AuthProviderRuntime;

export async function handleAuthRoutes(options: AuthRouteOptions): Promise<boolean> {
  const pathname = getPathname(options.request.url);

  // Everything this module answers lives under /auth/. Everything else is the
  // API or the web app, and must not pay for resolving the sign-in lines.
  if (!pathname.startsWith('/auth/')) {
    return false;
  }

  const { authProviders, allAuthProviders } = await options.resolveProviders();
  const runtime: AuthRouteContext = { ...options, authProviders, allAuthProviders };

  if (pathname === '/auth/onboarding') {
    await handleOnboardingState(runtime);
    return true;
  }

  if (pathname === '/auth/onboarding/setup') {
    await handleOnboardingSetup(runtime);
    return true;
  }

  if (pathname === '/auth/onboarding/provider') {
    await handleOnboardingProvider(runtime);
    return true;
  }

  if (pathname === '/auth/onboarding/credentials') {
    await handleOnboardingCredentials(runtime);
    return true;
  }

  const providerRoute = matchProviderRoute(pathname, authProviders);

  if (providerRoute) {
    if (providerRoute.step === 'start') {
      await handleProviderStart(runtime, providerRoute.provider);
    } else {
      await handleProviderCallback(runtime, providerRoute.provider);
    }
    return true;
  }

  if (pathname === '/auth/session') {
    await handleSessionRequest(runtime);
    return true;
  }

  if (pathname === '/auth/logout') {
    await handleLogoutRequest(runtime);
    return true;
  }

  return false;
}

/**
 * The first-run guide (INV-3348).
 *
 * Four small endpoints, all public, because the person standing in front of a
 * fresh deployment is not signed in yet:
 *
 * - `GET  /auth/onboarding`          what state the workspace is in;
 * - `POST /auth/onboarding/setup`    check the setup code;
 * - `POST /auth/onboarding/credentials` type the account system's application
 *   details (INV-3372);
 * - `POST /auth/onboarding/provider` choose the account system.
 */
async function handleOnboardingState(options: AuthRouteContext): Promise<void> {
  const { allAuthProviders, appOrigin, onboarding, prisma, request, response } = options;

  if (request.method === 'OPTIONS') {
    respondCorsPreflight(response, appOrigin, request.headers.origin);
    return;
  }

  if (request.method !== 'GET') {
    respondJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  const workspace = await readWorkspaceOnboarding(prisma);
  const adminCount = await activeAdminCount(prisma);
  const setupVerified = isSetupVerified(options);
  const locale = requestLocale(request);

  const state: OnboardingState = {
    initialized: adminCount > 0,
    onboarded: workspace.onboardedAt !== null,
    setupRequired: onboarding.mode === 'setup-code' && !setupVerified,
    setupVerified,
    selectedProvider: workspace.authProvider,
    providers: allAuthProviders.map((provider) => ({
      id: provider.id,
      name: providerName(provider, locale),
      label: providerLabel(provider, locale),
      configured: provider.isConfigured(),
      enabled: options.authProviders.some((offered) => offered.id === provider.id),
      startUrl: `/auth/${provider.id}/start`,
      callbackUrl: `${appOrigin}/auth/${provider.id}/callback`,
    })),
  };

  respondJson(response, 200, state, buildResponseOptions(appOrigin, request.headers.origin));
}

async function handleOnboardingSetup(options: AuthRouteContext): Promise<void> {
  const { appOrigin, onboarding, request, response } = options;

  if (request.method === 'OPTIONS') {
    respondCorsPreflight(response, appOrigin, request.headers.origin);
    return;
  }

  if (request.method !== 'POST') {
    respondJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  const body = await readJsonBody(request);
  const code = typeof body.code === 'string' ? body.code : null;

  // A deployment without a signing secret runs open: there is nothing to
  // check, and the server said so in its log when it started.
  if (onboarding.mode === 'open') {
    respondJson(response, 200, { verified: true }, buildResponseOptions(appOrigin, request.headers.origin));
    return;
  }

  if (!verifySetupCode(code, onboarding.code)) {
    respondJson(
      response,
      401,
      { error: 'That setup code is not right. Read it in the server log and try again.' },
      buildResponseOptions(appOrigin, request.headers.origin),
    );
    return;
  }

  // The person proved they own this deployment, so the address they came from
  // is the address this deployment answers on (INV-3372).
  await options.rememberOrigin?.(originFromRequest(request));

  respondJson(
    response,
    200,
    { verified: true },
    {
      ...buildResponseOptions(appOrigin, request.headers.origin),
      setCookie: serializeOnboardingCookie(signSetupToken(onboarding.key ?? ''), {
        secure: isSecureOrigin(appOrigin),
      }),
    },
  );
}

async function handleOnboardingProvider(options: AuthRouteContext): Promise<void> {
  const { allAuthProviders, appOrigin, prisma, request, response } = options;

  if (request.method === 'OPTIONS') {
    respondCorsPreflight(response, appOrigin, request.headers.origin);
    return;
  }

  if (request.method !== 'POST') {
    respondJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  const body = await readJsonBody(request);
  const providerId = typeof body.provider === 'string' ? body.provider.trim() : '';
  const provider = allAuthProviders.find((candidate) => candidate.id === providerId);

  if (!provider) {
    respondJson(response, 400, { error: 'That account system is not one this deployment knows.' }, buildResponseOptions(appOrigin, request.headers.origin));
    return;
  }

  if (!provider.isConfigured()) {
    respondJson(
      response,
      400,
      { error: 'That account system is not set up on this deployment yet. Add its credentials to the server and reload this page.' },
      buildResponseOptions(appOrigin, request.headers.origin),
    );
    return;
  }

  // A deployment offers the lines it names; a line it does not offer has no
  // sign-in route, so it cannot be chosen.
  if (!options.authProviders.some((offered) => offered.id === provider.id)) {
    respondJson(
      response,
      400,
      { error: 'This deployment does not offer that account system.' },
      buildResponseOptions(appOrigin, request.headers.origin),
    );
    return;
  }

  // The choice belongs to a workspace that has nobody to administer it yet.
  const adminCount = await activeAdminCount(prisma);
  if (adminCount > 0) {
    respondJson(
      response,
      403,
      { error: 'This workspace already has an administrator. The account system is set.' },
      buildResponseOptions(appOrigin, request.headers.origin),
    );
    return;
  }

  if (!isSetupVerified(options)) {
    respondJson(
      response,
      403,
      { error: 'Enter the setup code before choosing an account system.' },
      buildResponseOptions(appOrigin, request.headers.origin),
    );
    return;
  }

  await writeWorkspaceAuthProvider(prisma, provider.id);
  respondJson(response, 200, { selectedProvider: provider.id }, buildResponseOptions(appOrigin, request.headers.origin));
}

/**
 * `POST /auth/onboarding/credentials` — the account system's own credentials
 * (INV-3372).
 *
 * The person standing in front of a brand-new deployment does not have the
 * DingTalk AppKey and AppSecret yet: the application is created *because* they
 * are setting the instance up. So they type them here, where the setup code
 * proves they own the installation.
 *
 * The secret half is sealed before it is stored; the key half is not a secret.
 * The environment still wins — a deployment that carries `DINGTALK_APP_KEY`
 * keeps using exactly that, and nothing is written to the database.
 */
async function handleOnboardingCredentials(options: AuthRouteContext): Promise<void> {
  const { appOrigin, prisma, request, response } = options;

  if (request.method === 'OPTIONS') {
    respondCorsPreflight(response, appOrigin, request.headers.origin);
    return;
  }

  if (request.method !== 'POST') {
    respondJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  const body = await readJsonBody(request);
  const providerId = typeof body.provider === 'string' ? body.provider.trim().toLowerCase() : '';
  const clientId = readString(body, 'clientId') ?? readString(body, 'appKey');
  const clientSecret = readString(body, 'clientSecret') ?? readString(body, 'appSecret');
  const redirectUri = readString(body, 'redirectUri');

  if (!providerId || !clientId || !clientSecret) {
    respondJson(
      response,
      400,
      { error: 'The application key and the application secret are both required.' },
      buildResponseOptions(appOrigin, request.headers.origin),
    );
    return;
  }

  if (!options.allAuthProviders.some((candidate) => candidate.id === providerId)) {
    respondJson(
      response,
      400,
      { error: 'That account system is not one this deployment knows.' },
      buildResponseOptions(appOrigin, request.headers.origin),
    );
    return;
  }

  // Whoever may set the credentials is the person who owns the installation:
  // the setup code proves it before the first administrator exists, and an
  // administrator proves it afterwards.
  if (!isSetupVerified(options) && !(await isAdminRequest(options))) {
    respondJson(
      response,
      403,
      { error: 'Enter the setup code before saving credentials.' },
      buildResponseOptions(appOrigin, request.headers.origin),
    );
    return;
  }

  const effectiveRedirectUri = redirectUri ?? `${appOrigin.replace(/\/$/, '')}/auth/${providerId}/callback`;

  await saveProviderCredential(
    prisma,
    { providerId, clientId, clientSecret, redirectUri: effectiveRedirectUri },
    options.sealEnv,
  );
  options.onProviderCredentialsChanged?.();

  respondJson(
    response,
    200,
    { provider: providerId, configured: true, callbackUrl: effectiveRedirectUri },
    buildResponseOptions(appOrigin, request.headers.origin),
  );
}

/** Whether this request carries the session of an administrator. */
async function isAdminRequest(options: AuthRouteContext): Promise<boolean> {
  const authentication = await resolveRequestAuthentication({
    allowAdminFallback: false,
    authToken: options.authToken ?? '',
    prisma: options.prisma,
    request: toFetchRequest(options.request, options.appOrigin),
    viewerAssertionSecret: options.viewerAssertionSecret ?? null,
  });

  return authentication.viewer?.globalRole === 'ADMIN';
}

/** One string field of a JSON body, trimmed; null when it is not a string. */
function readString(body: Record<string, unknown>, key: string): string | null {
  const value = body[key];
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Whether this browser proved the setup code (or the deployment runs open). */
function isSetupVerified(options: AuthRouteContext): boolean {
  if (options.onboarding.mode === 'open') return true;
  const cookie = readCookieValue(options.request.headers.cookie ?? null, ONBOARDING_SETUP_COOKIE_NAME);
  return verifySetupToken(options.onboarding.key, cookie);
}

/** The small JSON body these onboarding endpoints take. */
async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > 16 * 1024) break;
    chunks.push(buffer);
  }

  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * `/auth/<provider>/start` and `/auth/<provider>/callback`.
 *
 * The Google paths are exactly what they were before INV-1288 — the provider
 * id is simply no longer hardcoded.
 */
function matchProviderRoute(
  pathname: string,
  providers: readonly AuthProvider[],
): { provider: AuthProvider; step: 'start' | 'callback' } | null {
  const match = /^\/auth\/([^/]+)\/(start|callback)$/.exec(pathname);
  if (!match) {
    return null;
  }

  const provider = providers.find((candidate) => candidate.id === match[1]);
  if (!provider) {
    return null;
  }

  return { provider, step: match[2] === 'start' ? 'start' : 'callback' };
}

export function getAllowedBrowserOrigins(appOrigin: string): string[] {
  const allowedOrigins = new Set<string>([appOrigin]);

  try {
    const origin = new URL(appOrigin);
    const localHostnames = new Set(['127.0.0.1', 'localhost']);

    if (localHostnames.has(origin.hostname)) {
      for (const hostname of localHostnames) {
        const localOrigin = new URL(origin.toString());
        localOrigin.hostname = hostname;
        allowedOrigins.add(localOrigin.origin);
      }
    }
  } catch {
    return [appOrigin];
  }

  return [...allowedOrigins];
}

function getPathname(url: string | undefined): string {
  if (!url) {
    return '/';
  }

  const questionMarkIndex = url.indexOf('?');
  return questionMarkIndex === -1 ? url : url.slice(0, questionMarkIndex);
}

/** The language the browser asks for (INV-3478). */
function requestLocale(request: IncomingMessage): ServerLocale {
  const header = request.headers[LOCALE_HEADER_NAME];
  return resolveServerLocale(Array.isArray(header) ? header[0] : header);
}

async function handleProviderStart(
  options: AuthRouteContext,
  provider: AuthProvider,
): Promise<void> {
  const { appOrigin, request, response } = options;

  if (!provider.isConfigured()) {
    respondJson(response, 503, {
      error: serverTranslate(requestLocale(request), 'error.authProviderNotConfigured', {
        name: providerName(provider, requestLocale(request)),
      }),
    });
    return;
  }

  const state = randomBytes(24).toString('base64url');
  const redirectUrl = provider.buildAuthorizationUrl(state);
  const secure = isSecureOrigin(appOrigin);

  response.statusCode = 302;
  response.setHeader('Location', redirectUrl);
  response.setHeader('Set-Cookie', serializeOAuthStateCookie(state, { secure }));
  response.end();
}

async function handleProviderCallback(
  options: AuthRouteContext,
  provider: AuthProvider,
): Promise<void> {
  const { appOrigin, adminEmails, prisma, request, response, sessionTtlSeconds } = options;
  const secure = isSecureOrigin(appOrigin);
  const callbackPath = `/auth/${provider.id}/callback`;
  const callbackUrl = new URL(request.url ?? callbackPath, appOrigin);
  const code = callbackUrl.searchParams.get('code');
  const returnedState = callbackUrl.searchParams.get('state');
  const storedState = readCookieValue(request.headers.cookie ?? null, OAUTH_STATE_COOKIE_NAME);

  response.setHeader('Set-Cookie', serializeExpiredOAuthStateCookie(secure));

  if (!code || !returnedState || !storedState || storedState !== returnedState) {
    redirectToApp(response, appOrigin, 'oauth_state_invalid');
    return;
  }

  try {
    const profile = await provider.completeSignIn(code);
    const before = await readWorkspaceOnboarding(prisma);
    const user = await upsertProviderUser(
      prisma,
      profile,
      { id: provider.id, subject: profile.subject },
      adminEmails,
      // A workspace with no administrator lets the first person in become its
      // administrator — but only with the setup code in hand (INV-3348).
      { firstAdminAuthorized: isSetupVerified(options) },
    );
    const after = await readWorkspaceOnboarding(prisma);
    const becameFirstAdmin = before.onboardedAt === null && after.onboardedAt !== null;
    const session = await createSession(prisma, user.id, sessionTtlSeconds);

    response.statusCode = 302;
    // The first administrator lands on the guide, which says what to do next.
    response.setHeader('Location', becameFirstAdmin ? `${appOrigin}/onboarding` : appOrigin);
    response.setHeader('Set-Cookie', [
      serializeExpiredOAuthStateCookie(secure),
      serializeSessionCookie({
        maxAgeSeconds: Math.max(1, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000)),
        secure,
        value: session.token,
      }),
      // The guide is over: the setup code proves nothing any more.
      ...(becameFirstAdmin ? [serializeExpiredOnboardingCookie(secure)] : []),
    ]);
    response.end();
  } catch (error) {
    // Refusals say why (not invited, suspended, setup needed); anything else
    // stays generic in the browser, but the log keeps the real reason.
    console.error(
      `[auth] ${provider.id} sign-in callback failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    redirectToApp(response, appOrigin, error instanceof SignInRefusedError ? error.reason : 'oauth_callback_failed');
  }
}

async function handleSessionRequest({
  allowAdminFallback,
  appOrigin,
  authProviders,
  authToken,
  prisma,
  request,
  response,
  viewerAssertionSecret,
}: AuthRouteContext): Promise<void> {
  if (request.method === 'OPTIONS') {
    respondCorsPreflight(response, appOrigin, request.headers.origin);
    return;
  }

  const requestUrl = toFetchRequest(request, appOrigin);
  const authentication = await resolveRequestAuthentication({
    allowAdminFallback: allowAdminFallback ?? false,
    authToken,
    prisma,
    request: requestUrl,
    viewerAssertionSecret: viewerAssertionSecret ?? null,
  });

  // The workspace signs in with one account system; once it has chosen one,
  // that is the button people get (INV-3348).
  const workspace = await readWorkspaceOnboarding(prisma);
  const described = describeAuthProviders(authProviders, requestLocale(request));
  const offeredProviders = workspace.authProvider
    ? described.filter((provider) => provider.id === workspace.authProvider)
    : described;

  respondJson(
    response,
    authentication.authorized ? 200 : 401,
    {
      authMode: authentication.authMode,
      authenticated: authentication.authorized,
      // The buttons the web app shows (INV-1288). `googleOAuthConfigured` stays
      // for the public web build, which still reads it.
      authProviders: offeredProviders,
      googleOAuthConfigured: authProviders.some(
        (provider) => provider.id === 'google' && provider.isConfigured(),
      ),
      // The first-run guide (INV-3348): no administrator yet means the
      // workspace is waiting for its first one.
      onboardingRequired: (await activeAdminCount(prisma)) === 0,
      selectedProvider: workspace.authProvider,
      viewer: authentication.viewer
        ? {
            email: authentication.viewer.email,
            globalRole: authentication.viewer.globalRole,
            id: authentication.viewer.id,
            name: authentication.viewer.name,
          }
        : null,
    },
    buildResponseOptions(appOrigin, request.headers.origin),
  );
}

async function handleLogoutRequest({
  appOrigin,
  prisma,
  request,
  response,
}: AuthRouteContext): Promise<void> {
  if (request.method === 'OPTIONS') {
    respondCorsPreflight(response, appOrigin, request.headers.origin);
    return;
  }

  if (request.method !== 'POST') {
    respondJson(response, 405, { error: 'Method not allowed.' }, {
      ...buildResponseOptions(appOrigin, request.headers.origin),
    });
    return;
  }

  await deleteSession(prisma, readCookieValue(request.headers.cookie ?? null, SESSION_COOKIE_NAME));

  respondJson(response, 200, { success: true }, {
    ...buildResponseOptions(appOrigin, request.headers.origin),
    setCookie: serializeExpiredSessionCookie(isSecureOrigin(appOrigin)),
  });
}

function redirectToApp(response: ServerResponse, appOrigin: string, reason: string): void {
  const redirectUrl = new URL(appOrigin);
  redirectUrl.searchParams.set('authError', reason);
  response.statusCode = 302;
  response.setHeader('Location', redirectUrl.toString());
  response.end();
}

function respondJson(
  response: ServerResponse,
  statusCode: number,
  payload: unknown,
  options: {
    appOrigin?: string;
    requestOrigin?: string;
    setCookie?: string | string[];
  } = {},
): void {
  response.statusCode = statusCode;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Pragma', 'no-cache');

  applyCorsHeaders(response, options.appOrigin, options.requestOrigin);

  if (options.setCookie) {
    response.setHeader('Set-Cookie', options.setCookie);
  }

  response.end(JSON.stringify(payload));
}

function respondCorsPreflight(
  response: ServerResponse,
  appOrigin: string,
  requestOrigin: string | undefined,
): void {
  response.statusCode = 204;
  applyCorsHeaders(response, appOrigin, requestOrigin);
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  // The web app names the language it shows on every request (INV-3475). A
  // header left out here makes the browser refuse the request itself.
  response.setHeader('Access-Control-Allow-Headers', `Content-Type,Authorization,${LOCALE_HEADER}`);
  response.end();
}

function applyCorsHeaders(
  response: ServerResponse,
  appOrigin: string | undefined,
  requestOrigin: string | undefined,
): void {
  if (!appOrigin || !requestOrigin) {
    return;
  }

  const allowedOrigins = getAllowedBrowserOrigins(appOrigin);

  if (!allowedOrigins.includes(requestOrigin)) {
    return;
  }

  response.setHeader('Access-Control-Allow-Credentials', 'true');
  response.setHeader('Access-Control-Allow-Origin', requestOrigin);
  response.setHeader('Vary', 'Origin');
}

function isSecureOrigin(origin: string): boolean {
  try {
    return new URL(origin).protocol === 'https:';
  } catch {
    return false;
  }
}

function toFetchRequest(request: IncomingMessage, appOrigin: string): Request {
  const requestUrl = new URL(request.url ?? '/', appOrigin);
  const headerEntries: Array<[string, string]> = [];

  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'undefined') {
      continue;
    }

    if (Array.isArray(value)) {
      headerEntries.push([key, value.join(', ')]);
      continue;
    }

    headerEntries.push([key, value]);
  }

  return new Request(requestUrl, {
    headers: new Headers(headerEntries),
    method: request.method ?? 'GET',
  });
}

function buildResponseOptions(appOrigin: string, requestOrigin: string | undefined): {
  appOrigin?: string;
  requestOrigin?: string;
} {
  return requestOrigin
    ? {
        appOrigin,
        requestOrigin,
      }
    : {};
}
