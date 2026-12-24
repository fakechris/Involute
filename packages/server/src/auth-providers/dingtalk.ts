/**
 * The DingTalk sign-in line (INV-1288), as an auth provider.
 *
 * DingTalk's enterprise app QR login: the browser goes to `login.dingtalk.com`,
 * the person scans, DingTalk calls back with a `code`, and the server trades
 * that code for the person's own profile.
 *
 *   ① POST /v1.0/oauth2/userAccessToken  — app credentials + code → access token
 *   ② GET  /v1.0/contact/users/me        — access token → the person
 *   ③ POST topapi/user/getbyunionid      — app token + unionId → userid
 *   ④ POST topapi/v2/user/get            — app token + userid → org_email / email
 *
 * `unionId` is the identity: it is stable across every app in the same corp,
 * so one DingTalk person is one Involute person. `openId` is per-app and is
 * deliberately not used as the subject.
 *
 * The workspace keys people by email (docs/permissions.md §1). DingTalk's
 * `contact/users/me` only carries the person's **personal** email, which most
 * enterprise members never fill in; the address the organisation actually
 * gave them lives on the directory record (`org_email`, or `email` when the
 * directory keeps one address) (INV-3411). So the directory address is read
 * first (it needs the directory permission `qyapi_get_member`) and the
 * personal one is the fallback. A person with neither is refused with
 * `email_required`, which the guide says plainly.
 *
 * Only `org_email`, the mailbox the organisation opened for the person, is
 * passed on as verified. DingTalk's documentation does not say that the other
 * two are. The directory `email` counts as verified when the deployment says
 * the organisation controls it (`DINGTALK_TRUST_DIRECTORY_EMAIL=true`); the
 * personal one never does. What an unverified address may do is the policy's
 * business (`identity.ts`): it serves people who are already linked.
 */

import { pickDingTalkEmail } from '../dingtalk/client.js';
import { SignInRefusedError } from '../workspace-access.js';
import type { AuthProvider, AuthProviderProfile } from './types.js';

export interface DingTalkConfiguration {
  appKey: string | null;
  appSecret: string | null;
  redirectUri: string | null;
  /** OAuth scopes; DingTalk's QR login asks for `corpid`. */
  scopes: string[];
  /** Whether the directory `email`, not only the company mailbox, may sign a person in for the first time. */
  trustDirectoryEmail?: boolean;
}

const DINGTALK_AUTHORIZATION_URL = 'https://login.dingtalk.com/oauth2/auth';
const DINGTALK_TOKEN_URL = 'https://api.dingtalk.com/v1.0/oauth2/userAccessToken';
const DINGTALK_USER_INFO_URL = 'https://api.dingtalk.com/v1.0/contact/users/me';
const DINGTALK_APP_TOKEN_URL = 'https://api.dingtalk.com/v1.0/oauth2/accessToken';
const DINGTALK_USER_ID_URL = 'https://oapi.dingtalk.com/topapi/user/getbyunionid';
const DINGTALK_USER_DETAIL_URL = 'https://oapi.dingtalk.com/topapi/v2/user/get';
const DINGTALK_FETCH_TIMEOUT_MS = 10_000;

interface DingTalkTokenResponse {
  accessToken?: string;
  code?: string;
  expireIn?: number;
  message?: string;
}

interface DingTalkUserResponse {
  avatarUrl?: string;
  code?: string;
  email?: string;
  message?: string;
  nick?: string;
  openId?: string;
  unionId?: string;
}

interface DingTalkAppTokenResponse {
  accessToken?: string;
  code?: string;
  message?: string;
}

interface DingTalkUserIdResponse {
  errcode?: number;
  errmsg?: string;
  result?: { userid?: string };
}

interface DingTalkUserDetailResponse {
  errcode?: number;
  errmsg?: string;
  result?: { email?: string; org_email?: string };
}

export function isDingTalkConfigured(configuration: DingTalkConfiguration): boolean {
  return Boolean(
    configuration.appKey && configuration.appSecret && configuration.redirectUri,
  );
}

export function createDingTalkAuthProvider(configuration: DingTalkConfiguration): AuthProvider {
  return {
    id: 'dingtalk',
    name: '钉钉',
    label: '钉钉登录',
    isConfigured: () => isDingTalkConfigured(configuration),
    buildAuthorizationUrl: (state) => {
      if (!isDingTalkConfigured(configuration)) {
        throw new Error('DingTalk sign-in is not configured.');
      }

      const url = new URL(DINGTALK_AUTHORIZATION_URL);
      url.searchParams.set('redirect_uri', configuration.redirectUri!);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', configuration.appKey!);
      url.searchParams.set('scope', configuration.scopes.join(' '));
      url.searchParams.set('state', state);
      url.searchParams.set('prompt', 'consent');

      return url.toString();
    },
    completeSignIn: (code) => exchangeDingTalkCodeForUserProfile(code, configuration),
  };
}

export async function exchangeDingTalkCodeForUserProfile(
  code: string,
  configuration: DingTalkConfiguration,
): Promise<AuthProviderProfile> {
  if (!isDingTalkConfigured(configuration)) {
    throw new Error('DingTalk sign-in is not configured.');
  }

  const tokenResponse = await fetch(DINGTALK_TOKEN_URL, {
    signal: AbortSignal.timeout(DINGTALK_FETCH_TIMEOUT_MS),
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      clientId: configuration.appKey,
      clientSecret: configuration.appSecret,
      code,
      grantType: 'authorization_code',
    }),
  });

  const tokenPayload = (await readJson(tokenResponse)) as DingTalkTokenResponse;

  if (!tokenResponse.ok || !tokenPayload.accessToken) {
    throw new Error(
      `DingTalk token exchange failed${
        tokenPayload.message ? `: ${tokenPayload.message}` : ` (status ${tokenResponse.status})`
      }.`,
    );
  }

  const userResponse = await fetch(DINGTALK_USER_INFO_URL, {
    signal: AbortSignal.timeout(DINGTALK_FETCH_TIMEOUT_MS),
    headers: {
      'x-acs-dingtalk-access-token': tokenPayload.accessToken,
    },
  });

  const userPayload = (await readJson(userResponse)) as DingTalkUserResponse;

  if (!userResponse.ok || (userPayload.code && userPayload.code !== '0')) {
    throw new Error(
      `DingTalk user info request failed${
        userPayload.message ? `: ${userPayload.message}` : ` (status ${userResponse.status})`
      }.`,
    );
  }

  if (!userPayload.unionId) {
    throw new Error('DingTalk user info response is missing unionId.');
  }

  // The personal email is often empty in an enterprise; the address the
  // organisation gave the person lives on the directory record (INV-3411).
  const directoryRecord = await fetchDingTalkDirectoryRecord(configuration, userPayload.unionId);
  const verifiedEmail = pickDingTalkEmail(directoryRecord, configuration.trustDirectoryEmail);
  const email =
    verifiedEmail ?? pickDingTalkEmail(directoryRecord, true) ?? normalizeEmail(userPayload.email);

  if (!email) {
    throw new SignInRefusedError('email_required');
  }

  return {
    email,
    emailVerified: verifiedEmail !== null,
    name: userPayload.nick?.trim() || email,
    picture: userPayload.avatarUrl ?? null,
    subject: userPayload.unionId,
  };
}

function normalizeEmail(value: string | undefined): string {
  return value?.trim().toLowerCase() ?? '';
}

/**
 * Read the directory addresses of a person by unionId.
 *
 * Uses the application's own access token against the directory endpoints:
 * `topapi/user/getbyunionid` resolves the userid, `topapi/v2/user/get`
 * returns the addresses on the record — `org_email`, the company mailbox,
 * and `email`, the address somebody typed in. Any failure here (permission
 * not granted, network, unexpected payload) returns an empty record so the
 * caller can fall back to the personal email from `contact/users/me`.
 */
async function fetchDingTalkDirectoryRecord(
  configuration: DingTalkConfiguration,
  unionId: string,
): Promise<{ email?: string; org_email?: string }> {
  try {
    const appTokenResponse = await fetch(DINGTALK_APP_TOKEN_URL, {
      signal: AbortSignal.timeout(DINGTALK_FETCH_TIMEOUT_MS),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        appKey: configuration.appKey,
        appSecret: configuration.appSecret,
      }),
    });
    const appTokenPayload = (await readJson(appTokenResponse)) as DingTalkAppTokenResponse;

    if (!appTokenResponse.ok || !appTokenPayload.accessToken) {
      return {};
    }

    const accessToken = encodeURIComponent(appTokenPayload.accessToken);
    const userIdResponse = await fetch(`${DINGTALK_USER_ID_URL}?access_token=${accessToken}`, {
      signal: AbortSignal.timeout(DINGTALK_FETCH_TIMEOUT_MS),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ unionid: unionId }),
    });
    const userIdPayload = (await readJson(userIdResponse)) as DingTalkUserIdResponse;
    const userId = userIdPayload.result?.userid;

    if (!userIdResponse.ok || userIdPayload.errcode !== 0 || !userId) {
      return {};
    }

    const detailResponse = await fetch(`${DINGTALK_USER_DETAIL_URL}?access_token=${accessToken}`, {
      signal: AbortSignal.timeout(DINGTALK_FETCH_TIMEOUT_MS),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ userid: userId, language: 'zh_CN' }),
    });
    const detailPayload = (await readJson(detailResponse)) as DingTalkUserDetailResponse;

    if (!detailResponse.ok || detailPayload.errcode !== 0) {
      return {};
    }

    return detailPayload.result ?? {};
  } catch {
    return {};
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return {};
  }
}
