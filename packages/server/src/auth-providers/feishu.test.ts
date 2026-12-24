import { afterEach, describe, expect, it, vi } from 'vitest';

import { createFeishuAuthProvider } from './feishu.ts';
import { SignInRefusedError } from '../workspace-access.ts';

const configuration = {
  appId: 'cli_app',
  appSecret: 'app-secret',
  redirectUri: 'http://localhost:4201/auth/feishu/callback',
  scopes: [] as string[],
};

describe('the Feishu sign-in line', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the person to Feishu with the state it was given', () => {
    const url = new URL(createFeishuAuthProvider(configuration).buildAuthorizationUrl('state-123'));

    expect(url.origin + url.pathname).toBe('https://accounts.feishu.cn/open-apis/authen/v1/authorize');
    expect(url.searchParams.get('client_id')).toBe('cli_app');
    expect(url.searchParams.get('redirect_uri')).toBe(configuration.redirectUri);
    expect(url.searchParams.get('state')).toBe('state-123');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.has('scope')).toBe(false);
  });

  it('asks for scopes when the deployment names them, and uses the Lark domain', () => {
    const url = new URL(
      createFeishuAuthProvider({
        ...configuration,
        domain: 'larksuite.com',
        scopes: ['contact:user.email:readonly'],
      }).buildAuthorizationUrl('s'),
    );

    expect(url.origin).toBe('https://accounts.larksuite.com');
    expect(url.searchParams.get('scope')).toBe('contact:user.email:readonly');
  });

  it('is not configured without credentials', () => {
    expect(createFeishuAuthProvider({ ...configuration, appSecret: null }).isConfigured()).toBe(false);
    expect(() =>
      createFeishuAuthProvider({ ...configuration, appSecret: null }).buildAuthorizationUrl('s'),
    ).toThrow(/not configured/);
  });

  function stubFeishu(options: {
    userInfo: Record<string, unknown>;
    token?: Record<string, unknown>;
    appToken?: Record<string, unknown>;
    directory?: Record<string, unknown>;
  }) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url === 'https://accounts.feishu.cn/oauth/v3/token') {
        return Response.json(options.token ?? { code: 0, access_token: 'user-token' });
      }
      if (url === 'https://open.feishu.cn/open-apis/authen/v1/user_info') {
        return Response.json(options.userInfo);
      }
      if (url === 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal') {
        return Response.json(options.appToken ?? { code: 0, tenant_access_token: 'app-token' });
      }
      if (url.startsWith('https://open.feishu.cn/open-apis/contact/v3/users/')) {
        return Response.json(options.directory ?? { code: 0, data: { user: { union_id: 'on-1' } } });
      }

      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('exchanges the code for the person, preferring the enterprise email', async () => {
    const fetchMock = stubFeishu({
      userInfo: {
        code: 0,
        data: {
          avatar_url: 'https://feishu.example/avatar.png',
          email: 'personal@example.com',
          enterprise_email: 'Enterprise@Example.com',
          name: '某人',
          union_id: 'on-1',
        },
      },
    });

    const profile = await createFeishuAuthProvider(configuration).completeSignIn('the-code');

    expect(profile).toEqual({
      email: 'enterprise@example.com',
      name: '某人',
      picture: 'https://feishu.example/avatar.png',
      subject: 'on-1',
    });

    const tokenCall = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(tokenCall[1].body))).toEqual({
      client_id: 'cli_app',
      client_secret: 'app-secret',
      code: 'the-code',
      grant_type: 'authorization_code',
      redirect_uri: configuration.redirectUri,
    });
  });

  it('falls back to the directory record when the profile carries no address', async () => {
    stubFeishu({
      userInfo: { code: 0, data: { name: '某人', union_id: 'on-1' } },
      directory: { code: 0, data: { user: { union_id: 'on-1', enterprise_email: 'Dir@Example.com' } } },
    });

    const profile = await createFeishuAuthProvider(configuration).completeSignIn('the-code');

    expect(profile.email).toBe('dir@example.com');
  });

  it('refuses an account with no email anywhere, with a reason the guide can show', async () => {
    stubFeishu({
      userInfo: { code: 0, data: { name: '某人', union_id: 'on-1' } },
      directory: { code: 99991672, msg: 'permission missing' },
    });

    const rejection = await createFeishuAuthProvider(configuration)
      .completeSignIn('the-code')
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(SignInRefusedError);
    expect((rejection as SignInRefusedError).reason).toBe('email_required');
  });

  describe('an address Feishu does not verify', () => {
    const contactOnly = { code: 0, data: { email: 'Boss@Example.com', name: '某人', union_id: 'on-1' } };

    it('does not sign anybody in by itself', async () => {
      stubFeishu({
        userInfo: contactOnly,
        directory: { code: 0, data: { user: { union_id: 'on-1', email: 'boss@example.com' } } },
      });

      const rejection = await createFeishuAuthProvider(configuration)
        .completeSignIn('the-code')
        .catch((error: unknown) => error);

      expect(rejection).toBeInstanceOf(SignInRefusedError);
      expect((rejection as SignInRefusedError).reason).toBe('email_unverified');
    });

    it('gives way to the organisation mailbox on the directory record', async () => {
      stubFeishu({
        userInfo: contactOnly,
        directory: { code: 0, data: { user: { union_id: 'on-1', enterprise_email: 'dir@example.com' } } },
      });

      const profile = await createFeishuAuthProvider(configuration).completeSignIn('the-code');

      expect(profile.email).toBe('dir@example.com');
    });

    it('counts when the deployment says its organisation controls it', async () => {
      stubFeishu({ userInfo: contactOnly });

      const profile = await createFeishuAuthProvider({ ...configuration, trustContactEmail: true }).completeSignIn(
        'the-code',
      );

      expect(profile.email).toBe('boss@example.com');
    });
  });

  it('exchanges the code at the Lark accounts domain when asked', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url === 'https://accounts.larksuite.com/oauth/v3/token') {
        return Response.json({ code: 0, access_token: 'user-token' });
      }
      if (url === 'https://open.larksuite.com/open-apis/authen/v1/user_info') {
        return Response.json({ code: 0, data: { enterprise_email: 'a@example.com', name: 'A', union_id: 'on-1' } });
      }

      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const profile = await createFeishuAuthProvider({ ...configuration, domain: 'larksuite.com' }).completeSignIn('c');

    expect(profile.subject).toBe('on-1');
  });

  it('says why the token exchange failed', async () => {
    stubFeishu({
      token: { code: 20063, error: 'invalid_grant', error_description: 'code expired' },
      userInfo: {},
    });

    await expect(createFeishuAuthProvider(configuration).completeSignIn('old')).rejects.toThrow(
      /token exchange failed: code expired/,
    );
  });

  it('refuses a profile with no union id', async () => {
    stubFeishu({ userInfo: { code: 0, data: { email: 'a@example.com', name: 'A' } } });

    await expect(createFeishuAuthProvider(configuration).completeSignIn('c')).rejects.toThrow(
      /missing union_id/,
    );
  });
});
