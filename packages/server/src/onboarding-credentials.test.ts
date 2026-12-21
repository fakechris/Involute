import { PrismaClient as PrismaClientConstructor } from '@prisma/client';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { loadProjectEnvironment } from '../prisma/env.ts';
import { resetAndSeed } from '../prisma/seed-helpers.ts';
import { startServer, type StartedServer } from './index.ts';

loadProjectEnvironment();

const prisma = new PrismaClientConstructor();

const SETUP_CODE = 'A1B2-C3D4-E5F6-0789';

/**
 * INV-3372: the first-run guide asks for the account system's application
 * details, because the person standing in front of a brand-new deployment
 * does not have them yet.
 */
describe('the guide asks for the application details (INV-3372)', () => {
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
      onboarding: { mode: 'setup-code', code: SETUP_CODE, key: SETUP_CODE },
      port: 0,
      prisma,
    });
  });

  afterEach(async () => {
    await server.stop();
  });

  const post = async (path: string, body: Record<string, unknown>, cookie?: string) => {
    const response = await fetch(`${server.url}${path}`, {
      body: JSON.stringify(body),
      headers: {
        ...(cookie ? { cookie } : {}),
        'content-type': 'application/json',
      },
      method: 'POST',
    });
    return response;
  };

  it('shows the line as offered but not ready, with the address to register', async () => {
    const response = await fetch(`${server.url}/auth/onboarding`);
    const state = (await response.json()) as {
      providers: Array<{ id: string; configured: boolean; enabled: boolean; callbackUrl: string }>;
    };

    const dingTalk = state.providers.find((provider) => provider.id === 'dingtalk');
    expect(dingTalk?.enabled).toBe(true);
    expect(dingTalk?.configured).toBe(false);
    expect(dingTalk?.callbackUrl).toBe('http://10.20.30.40:30421/auth/dingtalk/callback');
  });

  it('refuses the details from a browser that did not prove the setup code', async () => {
    const response = await post('/auth/onboarding/credentials', {
      provider: 'dingtalk',
      clientId: 'the-app-key',
      clientSecret: 'the-app-secret',
    });

    expect(response.status).toBe(403);
    expect(await prisma.authProviderCredential.count()).toBe(0);
  });

  it('takes the details once the setup code is proven, and the line becomes ready', async () => {
    const setup = await post('/auth/onboarding/setup', { code: SETUP_CODE });
    expect(setup.status).toBe(200);
    const cookie = setup.headers.get('set-cookie')?.split(';')[0] ?? '';

    const saved = await post(
      '/auth/onboarding/credentials',
      { provider: 'dingtalk', clientId: 'the-app-key', clientSecret: 'the-app-secret' },
      cookie,
    );

    expect(saved.status).toBe(200);
    const payload = (await saved.json()) as { configured: boolean; callbackUrl: string };
    expect(payload.configured).toBe(true);
    expect(payload.callbackUrl).toBe('http://10.20.30.40:30421/auth/dingtalk/callback');

    const row = await prisma.authProviderCredential.findUniqueOrThrow({ where: { providerId: 'dingtalk' } });
    expect(row.clientId).toBe('the-app-key');
    expect(row.clientSecret).not.toContain('the-app-secret');

    const state = (await (await fetch(`${server.url}/auth/onboarding`)).json()) as {
      providers: Array<{ id: string; configured: boolean }>;
    };
    expect(state.providers.find((provider) => provider.id === 'dingtalk')?.configured).toBe(true);
  });

  it('refuses details for an account system it does not know', async () => {
    const setup = await post('/auth/onboarding/setup', { code: SETUP_CODE });
    const cookie = setup.headers.get('set-cookie')?.split(';')[0] ?? '';

    const response = await post(
      '/auth/onboarding/credentials',
      { provider: 'wechat', clientId: 'key', clientSecret: 'secret' },
      cookie,
    );

    expect(response.status).toBe(400);
  });
});
