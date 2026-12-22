import { PrismaClient as PrismaClientConstructor } from '@prisma/client';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProjectEnvironment } from '../prisma/env.ts';
import { resetAndSeed } from '../prisma/seed-helpers.ts';
import { startServer, type StartedServer } from './index.ts';

loadProjectEnvironment();

const prisma = new PrismaClientConstructor();

const SETUP_CODE = 'A1B2-C3D4-E5F6-0789';

/**
 * INV-3411: the sign-in callback says why a sign-in was refused. A person
 * whose DingTalk account has neither an enterprise nor a personal email
 * comes back to the guide with `authError=email_required`, not the generic
 * `oauth_callback_failed`.
 */
describe('the DingTalk callback says why it refused (INV-3411)', () => {
  let server: StartedServer;
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await resetAndSeed(prisma);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetAndSeed(prisma);
    await prisma.deploymentSecret.deleteMany({});
    await prisma.authProviderCredential.deleteMany({});
    await prisma.workspaceSettings.upsert({
      where: { id: 'workspace' },
      create: { id: 'workspace' },
      update: { appOrigin: null, authProvider: null, onboardedAt: null },
    });

    server = await startServer({
      appOrigin: 'http://10.20.30.40:30421',
      authProviderIds: ['dingtalk'],
      dingTalk: {
        appKey: 'the-app-key',
        appSecret: 'the-app-secret',
        redirectUri: 'http://10.20.30.40:30421/auth/dingtalk/callback',
        scopes: ['openid', 'corpid'],
      },
      onboarding: { mode: 'setup-code', code: SETUP_CODE, key: SETUP_CODE },
      port: 0,
      prisma,
    });
  });

  afterEach(async () => {
    await server.stop();
    vi.unstubAllGlobals();
  });

  function stubDingTalk(me: Record<string, unknown>) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);

        if (url.startsWith(server.url)) {
          return realFetch(input, init);
        }
        if (url === 'https://api.dingtalk.com/v1.0/oauth2/userAccessToken') {
          return Response.json({ accessToken: 'access-token' });
        }
        if (url === 'https://api.dingtalk.com/v1.0/contact/users/me') {
          return Response.json(me);
        }
        if (url === 'https://api.dingtalk.com/v1.0/oauth2/accessToken') {
          return Response.json({ accessToken: 'app-token' });
        }
        if (url.startsWith('https://oapi.dingtalk.com/topapi/user/getbyunionid')) {
          return Response.json({ errcode: 0, result: { userid: 'user-1' } });
        }
        if (url.startsWith('https://oapi.dingtalk.com/topapi/v2/user/get')) {
          return Response.json({ errcode: 0, result: { org_email: '' } });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
  }

  async function startFlow(): Promise<{ state: string; cookie: string }> {
    const start = await realFetch(`${server.url}/auth/dingtalk/start`, { redirect: 'manual' });
    expect(start.status).toBe(302);
    const location = new URL(start.headers.get('location') ?? '');
    const state = location.searchParams.get('state') ?? '';
    const cookie = start.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect(state).not.toBe('');
    expect(cookie).not.toBe('');
    return { state, cookie };
  }

  it('redirects to the guide with email_required when the account has no email at all', async () => {
    const { state, cookie } = await startFlow();
    stubDingTalk({ code: '0', nick: '某人', unionId: 'union-no-email' });

    const callback = await realFetch(
      `${server.url}/auth/dingtalk/callback?code=the-code&state=${encodeURIComponent(state)}`,
      { headers: { cookie }, redirect: 'manual' },
    );

    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('http://10.20.30.40:30421/?authError=email_required');
    expect(await prisma.userIdentity.count({ where: { provider: 'dingtalk' } })).toBe(0);
  });

  it('keeps the generic reason for anything else', async () => {
    const { state, cookie } = await startFlow();
    stubDingTalk({ code: '0', nick: '某人', unionId: 'union-broken' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);

        if (url.startsWith(server.url)) {
          return realFetch(input, init);
        }
        if (url === 'https://api.dingtalk.com/v1.0/oauth2/userAccessToken') {
          return Response.json({ code: 'invalidParameter.code', message: 'bad code' }, { status: 400 });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const callback = await realFetch(
      `${server.url}/auth/dingtalk/callback?code=the-code&state=${encodeURIComponent(state)}`,
      { headers: { cookie }, redirect: 'manual' },
    );

    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('http://10.20.30.40:30421/?authError=oauth_callback_failed');
  });
});
