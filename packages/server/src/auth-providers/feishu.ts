/**
 * The Feishu (Lark) sign-in line, as an auth provider.
 *
 * Feishu's in-house app web login: the browser goes to `accounts.feishu.cn`,
 * the person confirms, Feishu calls back with a `code`, and the server trades
 * that code for the person's own profile.
 *
 *   ① POST accounts.<domain>/oauth/v3/token              — app credentials + code → user token
 *   ② GET  /authen/v1/user_info                          — user token → the person
 *   ③ POST /auth/v3/tenant_access_token/internal         — app credentials → app token
 *   ④ GET  /contact/v3/users/:union_id                   — app token → directory email
 *
 * `union_id` is the identity: it is stable across every app of the same
 * developer, so one Feishu person is one Involute person. `open_id` is per-app
 * and is deliberately not used as the subject.
 *
 * The workspace keys people by email (docs/permissions.md §1), so the address
 * decides which account a person opens. The organisation mailbox
 * (`enterprise_email`) comes first, from `user_info` or else from the
 * directory record. The contact address (`email`) is not verified by Feishu,
 * so it counts only with `FEISHU_TRUST_CONTACT_EMAIL=true`; a person who has
 * nothing else is refused with `email_unverified`. A person with no address at
 * all is refused with `email_required`. The guide says both plainly.
 */

import {
  DEFAULT_FEISHU_DOMAIN,
  FeishuClient,
  feishuAccountsBase,
  feishuApiBase,
  pickFeishuEmail,
  type FeishuDirectoryUser,
} from '../feishu/client.js';
import { SignInRefusedError } from '../workspace-access.js';
import type { AuthProvider, AuthProviderProfile } from './types.js';

export interface FeishuConfiguration {
  appId: string | null;
  appSecret: string | null;
  redirectUri: string | null;
  /** Extra OAuth scopes to request; empty asks for the app's defaults. */
  scopes: string[];
  /** `feishu.cn` (default) or `larksuite.com` for the international edition. */
  domain?: string | null;
  /** Whether the contact address, which Feishu does not verify, may sign a person in. */
  trustContactEmail?: boolean;
}

const FEISHU_FETCH_TIMEOUT_MS = 10_000;

interface FeishuUserTokenResponse {
  access_token?: string;
  code?: number;
  error?: string;
  error_description?: string;
  msg?: string;
}

interface FeishuUserInfoResponse {
  code?: number;
  msg?: string;
  data?: {
    avatar_url?: string;
    email?: string;
    enterprise_email?: string;
    name?: string;
    en_name?: string;
    open_id?: string;
    union_id?: string;
  };
}

export function isFeishuConfigured(configuration: FeishuConfiguration): boolean {
  return Boolean(configuration.appId && configuration.appSecret && configuration.redirectUri);
}

export function createFeishuAuthProvider(configuration: FeishuConfiguration): AuthProvider {
  return {
    id: 'feishu',
    name: '飞书',
    label: '飞书登录',
    isConfigured: () => isFeishuConfigured(configuration),
    buildAuthorizationUrl: (state) => {
      if (!isFeishuConfigured(configuration)) {
        throw new Error('Feishu sign-in is not configured.');
      }

      const url = new URL(
        `${feishuAccountsBase(configuration.domain ?? DEFAULT_FEISHU_DOMAIN)}/open-apis/authen/v1/authorize`,
      );
      url.searchParams.set('client_id', configuration.appId!);
      url.searchParams.set('redirect_uri', configuration.redirectUri!);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('state', state);

      if (configuration.scopes.length > 0) {
        url.searchParams.set('scope', configuration.scopes.join(' '));
      }

      return url.toString();
    },
    completeSignIn: (code) => exchangeFeishuCodeForUserProfile(code, configuration),
  };
}

export async function exchangeFeishuCodeForUserProfile(
  code: string,
  configuration: FeishuConfiguration,
): Promise<AuthProviderProfile> {
  if (!isFeishuConfigured(configuration)) {
    throw new Error('Feishu sign-in is not configured.');
  }

  const apiBase = feishuApiBase(configuration.domain);

  const tokenResponse = await fetch(`${feishuAccountsBase(configuration.domain)}/oauth/v3/token`, {
    signal: AbortSignal.timeout(FEISHU_FETCH_TIMEOUT_MS),
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      client_id: configuration.appId,
      client_secret: configuration.appSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: configuration.redirectUri,
    }),
  });

  const tokenPayload = (await readJson(tokenResponse)) as FeishuUserTokenResponse;

  if (
    !tokenResponse.ok ||
    (tokenPayload.code !== undefined && tokenPayload.code !== 0) ||
    !tokenPayload.access_token
  ) {
    const reason = tokenPayload.error_description ?? tokenPayload.msg ?? tokenPayload.error;
    throw new Error(
      `Feishu token exchange failed${reason ? `: ${reason}` : ` (status ${tokenResponse.status})`}.`,
    );
  }

  const userResponse = await fetch(`${apiBase}/open-apis/authen/v1/user_info`, {
    signal: AbortSignal.timeout(FEISHU_FETCH_TIMEOUT_MS),
    headers: { authorization: `Bearer ${tokenPayload.access_token}` },
  });

  const userPayload = (await readJson(userResponse)) as FeishuUserInfoResponse;

  if (!userResponse.ok || (userPayload.code !== undefined && userPayload.code !== 0)) {
    throw new Error(
      `Feishu user info request failed${
        userPayload.msg ? `: ${userPayload.msg}` : ` (status ${userResponse.status})`
      }.`,
    );
  }

  const user = userPayload.data;
  const unionId = user?.union_id?.trim();

  if (!user || !unionId) {
    throw new Error('Feishu user info response is missing union_id.');
  }

  // The organisation mailbox first, wherever it can be read; the contact
  // address of the profile last, and only when the deployment trusts it.
  let email = pickFeishuEmail(user);
  let unverified = Boolean(user.email?.trim());

  if (!email) {
    const directoryUser = await fetchFeishuDirectoryUser(configuration, unionId);
    email = directoryUser?.email ?? pickFeishuEmail(user, configuration.trustContactEmail);
    unverified ||= Boolean(directoryUser?.unverifiedEmail);
  }

  if (!email) {
    throw new SignInRefusedError(unverified ? 'email_unverified' : 'email_required');
  }

  return {
    email,
    name: user.name?.trim() || user.en_name?.trim() || email,
    picture: user.avatar_url ?? null,
    subject: unionId,
  };
}

/**
 * Read the directory record of a person by `union_id`.
 *
 * Any failure here (permission not granted, person outside the contact range,
 * network, unexpected payload) returns null so the caller can refuse with a
 * reason the guide explains instead of surfacing a provider error.
 */
async function fetchFeishuDirectoryUser(
  configuration: FeishuConfiguration,
  unionId: string,
): Promise<FeishuDirectoryUser | null> {
  try {
    const client = new FeishuClient({
      appId: configuration.appId!,
      appSecret: configuration.appSecret!,
      trustContactEmail: configuration.trustContactEmail ?? false,
      ...(configuration.domain ? { domain: configuration.domain } : {}),
    });

    return await client.getUserByUnionId(unionId);
  } catch {
    return null;
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return {};
  }
}
