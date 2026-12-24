import { PrismaClient as PrismaClientConstructor } from '@prisma/client';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOCALE_HEADER } from '@lumenopen/involute-shared';

import { loadProjectEnvironment } from '../prisma/env.ts';
import { resetAndSeed } from '../prisma/seed-helpers.ts';
import { upsertProviderUser } from './auth-providers/identity.ts';
import { startServer, type StartedServer } from './index.ts';
import {
  deriveSetupCode,
  readWorkspaceOnboarding,
  resolveOnboardingSetup,
  verifySetupCode,
  verifySetupToken,
  signSetupToken,
  type OnboardingSetup,
} from './onboarding.ts';

loadProjectEnvironment();

const prisma = new PrismaClientConstructor();

const SETUP_CODE = 'A1B2-C3D4-E5F6-0789';
const ONBOARDING: OnboardingSetup = { mode: 'setup-code', code: SETUP_CODE, key: SETUP_CODE };

describe('the setup code (INV-3348)', () => {
  it('uses an explicit code when the deployment names one', () => {
    expect(resolveOnboardingSetup({ ONBOARDING_SETUP_CODE: ' hunter2 ' })).toEqual({
      mode: 'setup-code',
      code: 'hunter2',
      key: 'hunter2',
    });
  });

  it('derives a stable code from a deployment secret', () => {
    const first = resolveOnboardingSetup({ VIEWER_ASSERTION_SECRET: 'secret-one' });
    const second = resolveOnboardingSetup({ VIEWER_ASSERTION_SECRET: 'secret-one' });
    const other = resolveOnboardingSetup({ VIEWER_ASSERTION_SECRET: 'secret-two' });

    expect(first.mode).toBe('setup-code');
    expect(first.code).toBe(second.code);
    expect(first.code).not.toBe(other.code);
    expect(first.code).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
  });

  it('runs open when the deployment has no secret at all', () => {
    expect(resolveOnboardingSetup({})).toEqual({ mode: 'open', code: null, key: null });
  });

  it('takes the code as the operator typed it, and refuses a wrong one', () => {
    expect(verifySetupCode('a1b2-c3d4-e5f6-0789', SETUP_CODE)).toBe(true);
    expect(verifySetupCode('A1B2 C3D4 E5F6 0789', SETUP_CODE)).toBe(true);
    expect(verifySetupCode('A1B2-C3D4-E5F6-0780', SETUP_CODE)).toBe(false);
    expect(verifySetupCode('', SETUP_CODE)).toBe(false);
    expect(verifySetupCode('anything', null)).toBe(false);
  });

  it('signs a setup cookie that expires', () => {
    const token = signSetupToken(SETUP_CODE, 60);
    expect(verifySetupToken(SETUP_CODE, token)).toBe(true);
    expect(verifySetupToken('another-key', token)).toBe(false);
    expect(verifySetupToken(SETUP_CODE, signSetupToken(SETUP_CODE, -1))).toBe(false);
    expect(verifySetupToken(SETUP_CODE, 'not-a-token')).toBe(false);
  });
});

describe('the first-run guide (INV-3348)', () => {
  let server: StartedServer;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await resetAndSeed(prisma);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetAndSeed(prisma);
    // A workspace nobody has entered yet: no administrator, no onboarding.
    await prisma.user.deleteMany({ where: { globalRole: 'ADMIN' } });
    await prisma.workspaceSettings.upsert({
      where: { id: 'workspace' },
      create: { id: 'workspace', approvedDomains: [], defaultTeamIds: [], membersCanCreateTeams: false, membersCanInvite: false },
      update: { approvedDomains: [], authProvider: null, onboardedAt: null },
    });
    server = await startServer({
      appOrigin: 'http://localhost:4201',
      authProviderIds: ['google', 'dingtalk'],
      authToken: 'onboarding-test-token',
      dingTalk: {
        appKey: 'ding-app-key',
        appSecret: 'ding-app-secret',
        redirectUri: 'http://localhost:4201/auth/dingtalk/callback',
        scopes: ['corpid'],
      },
      googleOAuth: {
        clientId: 'client-id',
        clientSecret: 'client-secret',
        redirectUri: 'http://localhost:4201/auth/google/callback',
      },
      onboarding: ONBOARDING,
      port: 0,
      prisma,
    });
  });

  afterEach(async () => {
    await server.stop();
  });

  async function post(path: string, body: Record<string, unknown>, cookie?: string) {
    return fetch(`${server.url}${path}`, {
      body: JSON.stringify(body),
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
      },
      method: 'POST',
    });
  }

  it('says the workspace is waiting for its first administrator', async () => {
    const response = await fetch(`${server.url}/auth/onboarding`);
    const state = (await response.json()) as {
      initialized: boolean;
      providers: { id: string; name: string; configured: boolean }[];
      selectedProvider: string | null;
      setupRequired: boolean;
    };

    expect(state.initialized).toBe(false);
    expect(state.setupRequired).toBe(true);
    expect(state.selectedProvider).toBeNull();
    // The guide shows every account system, so the operator can see which
    // ones this deployment has credentials for.
    // Feishu is supported but this deployment neither offers nor configures it.
    expect(state.providers.map((provider) => provider.id)).toEqual(['google', 'dingtalk', 'feishu']);
    expect(state.providers.map((provider) => provider.configured)).toEqual([true, true, false]);
    expect(state.providers.map((provider) => provider.enabled)).toEqual([true, true, false]);

    const feishu = state.providers.find((provider) => provider.id === 'feishu');
    expect(feishu).toMatchObject({
      callbackUrl: 'http://localhost:4201/auth/feishu/callback',
      label: 'Sign in with Feishu',
      name: 'Feishu',
      startUrl: '/auth/feishu/start',
    });
  });

  it('answers the browser preflight, so a web app on another origin can write', async () => {
    const response = await fetch(`${server.url}/auth/onboarding/setup`, {
      headers: { origin: 'http://localhost:4201' },
      method: 'OPTIONS',
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:4201');
  });

  it('lets the web app name the language it shows on every sign-in route (INV-3475)', async () => {
    // With that header the browser asks before each of these requests; a
    // preflight that leaves it out fails the session request itself.
    for (const [path, method] of [['/auth/session', 'GET'], ['/auth/logout', 'POST'], ['/auth/onboarding/setup', 'POST']] as const) {
      const response = await fetch(`${server.url}${path}`, {
        headers: { 'access-control-request-headers': `content-type,${LOCALE_HEADER}`, 'access-control-request-method': method, origin: 'http://localhost:4201' },
        method: 'OPTIONS',
      });

      expect(response.status).toBe(204);
      expect(response.headers.get('access-control-allow-credentials')).toBe('true');
      expect(response.headers.get('access-control-allow-headers')?.toLowerCase().split(',')).toEqual(expect.arrayContaining(['content-type', 'authorization', LOCALE_HEADER]));
    }
  });

  it('refuses a wrong setup code and takes the right one', async () => {
    const wrong = await post('/auth/onboarding/setup', { code: 'NOPE' });
    expect(wrong.status).toBe(401);

    const right = await post('/auth/onboarding/setup', { code: SETUP_CODE });
    expect(right.status).toBe(200);
    expect(right.headers.get('set-cookie')).toContain('involute_onboarding=');
  });

  it('lets the operator choose the account system once the code is in', async () => {
    const refused = await post('/auth/onboarding/provider', { provider: 'dingtalk' });
    expect(refused.status).toBe(403);

    const setup = await post('/auth/onboarding/setup', { code: SETUP_CODE });
    const cookie = setup.headers.get('set-cookie')!.split(';')[0]!;

    const chosen = await post('/auth/onboarding/provider', { provider: 'dingtalk' }, cookie);
    expect(chosen.status).toBe(200);
    expect((await readWorkspaceOnboarding(prisma)).authProvider).toBe('dingtalk');
  });

  it('refuses an account system this deployment does not offer', async () => {
    await server.stop();
    server = await startServer({
      appOrigin: 'http://localhost:4201',
      authProviderIds: ['google'],
      authToken: 'onboarding-test-token',
      googleOAuth: {
        clientId: 'client-id',
        clientSecret: 'client-secret',
        redirectUri: 'http://localhost:4201/auth/google/callback',
      },
      onboarding: ONBOARDING,
      port: 0,
      prisma,
    });

    const setup = await post('/auth/onboarding/setup', { code: SETUP_CODE });
    const cookie = setup.headers.get('set-cookie')!.split(';')[0]!;

    const response = await post('/auth/onboarding/provider', { provider: 'dingtalk' }, cookie);
    expect(response.status).toBe(400);
    expect((await readWorkspaceOnboarding(prisma)).authProvider).toBeNull();
  });

  it('refuses an account system this deployment does not know', async () => {
    const setup = await post('/auth/onboarding/setup', { code: SETUP_CODE });
    const cookie = setup.headers.get('set-cookie')!.split(';')[0]!;

    const response = await post('/auth/onboarding/provider', { provider: 'wechat' }, cookie);
    expect(response.status).toBe(400);
  });

  it('tells the browser what the workspace signs in with, and that it needs an administrator', async () => {
    const session = await fetch(`${server.url}/auth/session`);
    const payload = (await session.json()) as {
      authProviders: { id: string }[];
      onboardingRequired: boolean;
      selectedProvider: string | null;
    };

    expect(payload.onboardingRequired).toBe(true);
    expect(payload.selectedProvider).toBeNull();
    expect(payload.authProviders.map((provider) => provider.id)).toEqual(['google', 'dingtalk']);
  });
});

describe('the first person to sign in (INV-3348)', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await resetAndSeed(prisma);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetAndSeed(prisma);
    await prisma.user.deleteMany({ where: { globalRole: 'ADMIN' } });
    await prisma.workspaceSettings.upsert({
      where: { id: 'workspace' },
      create: { id: 'workspace', approvedDomains: [], defaultTeamIds: [], membersCanCreateTeams: false, membersCanInvite: false },
      update: { approvedDomains: [], authProvider: null, onboardedAt: null },
    });
  });

  it('makes the first person an administrator when they proved the setup code', async () => {
    const user = await upsertProviderUser(
      prisma,
      { email: 'first@example.com', name: 'First', picture: null, subject: 'union-first' },
      { id: 'dingtalk', subject: 'union-first' },
      [],
      { firstAdminAuthorized: true },
    );

    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.globalRole).toBe('ADMIN');
    const onboarding = await readWorkspaceOnboarding(prisma);
    expect(onboarding.onboardedAt).not.toBeNull();
    expect(onboarding.authProvider).toBe('dingtalk');
  });

  it('refuses a stranger who did not prove the setup code', async () => {
    await expect(
      upsertProviderUser(
        prisma,
        { email: 'stranger@example.com', name: 'Stranger', picture: null, subject: 'union-stranger' },
        { id: 'dingtalk', subject: 'union-stranger' },
        [],
      ),
    ).rejects.toThrow(/no administrator yet/);

    expect(await prisma.user.count({ where: { email: 'stranger@example.com' } })).toBe(0);
  });

  it('refuses a sign-in through another account system once one is chosen', async () => {
    await upsertProviderUser(
      prisma,
      { email: 'first@example.com', name: 'First', picture: null, subject: 'union-first' },
      { id: 'dingtalk', subject: 'union-first' },
      [],
      { firstAdminAuthorized: true },
    );

    await expect(
      upsertProviderUser(
        prisma,
        { email: 'other@example.com', name: 'Other', picture: null, subject: 'sub-other' },
        { id: 'google', subject: 'sub-other' },
        [],
        { firstAdminAuthorized: true },
      ),
    ).rejects.toThrow(/different account system/);
  });

  it('leaves a workspace that already has an administrator to the invite-only rule', async () => {
    await prisma.user.create({
      data: { email: 'admin@example.com', globalRole: 'ADMIN', name: 'Admin' },
    });

    await expect(
      upsertProviderUser(
        prisma,
        { email: 'stranger@example.com', name: 'Stranger', picture: null, subject: 'union-stranger' },
        { id: 'dingtalk', subject: 'union-stranger' },
        [],
        { firstAdminAuthorized: true },
      ),
    ).rejects.toThrow(/invite-only/);
  });
});
