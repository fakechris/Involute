import { PrismaClient as PrismaClientConstructor } from '@prisma/client';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { loadProjectEnvironment } from '../prisma/env.ts';
import { resetAndSeed } from '../prisma/seed-helpers.ts';
import {
  DEPLOYMENT_SECRET_KEYS,
  ensureDeploymentSecrets,
  readDeploymentSecret,
  resolveSealingEnvironment,
} from './deployment-secrets.ts';

loadProjectEnvironment();

const prisma = new PrismaClientConstructor();

/**
 * INV-3372: a deployment that starts with an empty environment.
 *
 * The person standing in front of a brand-new cluster has no secrets to
 * prepare. The deployment makes them itself, and keeps them: a restart must
 * not change what the instance signs with.
 */
describe('the secrets a deployment keeps for itself (INV-3372)', () => {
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
  });

  it('generates every secret when the environment carries none', async () => {
    const secrets = await ensureDeploymentSecrets(prisma, {});

    for (const key of DEPLOYMENT_SECRET_KEYS) {
      expect(secrets[key]).toMatch(/^[0-9a-f]{64}$/);
    }

    expect(await prisma.deploymentSecret.count()).toBe(DEPLOYMENT_SECRET_KEYS.length);
  });

  it('keeps the same values when it starts again', async () => {
    const first = await ensureDeploymentSecrets(prisma, {});
    const second = await ensureDeploymentSecrets(prisma, {});

    expect(second).toEqual(first);
  });

  it('lets the environment win, and writes nothing for it', async () => {
    const secrets = await ensureDeploymentSecrets(prisma, {
      AUTH_TOKEN: 'token-from-the-environment',
      INVOLUTE_SECRET_KEY: 'key-from-the-environment',
    });

    expect(secrets.authToken).toBe('token-from-the-environment');
    expect(secrets.secretKey).toBe('key-from-the-environment');
    expect(await readDeploymentSecret(prisma, 'authToken')).toBeNull();
    expect(await readDeploymentSecret(prisma, 'secretKey')).toBeNull();
  });

  it('seals with the environment key when there is one, and with its own key otherwise', async () => {
    await ensureDeploymentSecrets(prisma, {});
    const withOwnKey = await resolveSealingEnvironment(prisma, {});
    expect(withOwnKey.INVOLUTE_SECRET_KEY).toMatch(/^[0-9a-f]{64}$/);

    const withEnvironmentKey = await resolveSealingEnvironment(prisma, {
      INVOLUTE_SECRET_KEY: 'key-from-the-environment',
    });
    expect(withEnvironmentKey.INVOLUTE_SECRET_KEY).toBe('key-from-the-environment');
  });
});
