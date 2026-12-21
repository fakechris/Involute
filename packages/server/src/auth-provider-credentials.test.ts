import { PrismaClient as PrismaClientConstructor } from '@prisma/client';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { loadProjectEnvironment } from '../prisma/env.ts';
import { resetAndSeed } from '../prisma/seed-helpers.ts';
import {
  listProviderCredentials,
  readProviderCredential,
  resolveStoredProviderCredential,
  saveProviderCredential,
} from './auth-provider-credentials.ts';
import { ensureDeploymentSecrets } from './deployment-secrets.ts';

loadProjectEnvironment();

const prisma = new PrismaClientConstructor();

/**
 * INV-3372: the account system's application details, typed into the
 * first-run guide instead of written into a file before the instance exists.
 */
describe('the application details an operator types in (INV-3372)', () => {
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
  });

  it('keeps the secret half sealed, never in plain text', async () => {
    const sealEnv = { INVOLUTE_SECRET_KEY: 'a-key' };

    await saveProviderCredential(
      prisma,
      {
        providerId: 'dingtalk',
        clientId: 'the-app-key',
        clientSecret: 'the-app-secret',
        redirectUri: 'http://10.20.30.40:30421/auth/dingtalk/callback',
      },
      sealEnv,
    );

    const row = await prisma.authProviderCredential.findUniqueOrThrow({ where: { providerId: 'dingtalk' } });
    expect(row.clientSecret).not.toContain('the-app-secret');
    expect(row.clientId).toBe('the-app-key');

    const read = await readProviderCredential(prisma, 'dingtalk', sealEnv);
    expect(read?.clientSecret).toBe('the-app-secret');
    expect(read?.redirectUri).toBe('http://10.20.30.40:30421/auth/dingtalk/callback');
  });

  it('replaces the details when the operator types them again', async () => {
    const sealEnv = { INVOLUTE_SECRET_KEY: 'a-key' };

    await saveProviderCredential(prisma, { providerId: 'dingtalk', clientId: 'first', clientSecret: 'one' }, sealEnv);
    await saveProviderCredential(prisma, { providerId: 'dingtalk', clientId: 'second', clientSecret: 'two' }, sealEnv);

    expect(await listProviderCredentials(prisma)).toEqual([
      { providerId: 'dingtalk', clientId: 'second', redirectUri: null },
    ]);
    expect((await readProviderCredential(prisma, 'dingtalk', sealEnv))?.clientSecret).toBe('two');
  });

  it('is readable by a process that only knows the database', async () => {
    // The organisation sync runs as a job: it knows the database, not the
    // environment the guide was typed in.
    const secrets = await ensureDeploymentSecrets(prisma, {});
    await saveProviderCredential(
      prisma,
      { providerId: 'dingtalk', clientId: 'the-app-key', clientSecret: 'the-app-secret' },
      { INVOLUTE_SECRET_KEY: secrets.secretKey },
    );

    const stored = await resolveStoredProviderCredential(prisma, 'dingtalk', {});
    expect(stored?.clientId).toBe('the-app-key');
    expect(stored?.clientSecret).toBe('the-app-secret');
  });

  it('says nothing rather than the wrong thing when the key is gone', async () => {
    await saveProviderCredential(
      prisma,
      { providerId: 'dingtalk', clientId: 'the-app-key', clientSecret: 'the-app-secret' },
      { INVOLUTE_SECRET_KEY: 'the-old-key' },
    );

    const stored = await resolveStoredProviderCredential(prisma, 'dingtalk', {
      INVOLUTE_SECRET_KEY: 'a-different-key',
    });
    expect(stored).toBeNull();
  });
});
