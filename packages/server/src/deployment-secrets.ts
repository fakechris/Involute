/**
 * The secrets a deployment signs with (INV-3372).
 *
 * A deployment that starts from nothing — a fresh cluster, an empty
 * environment — still has to sign API calls, sign viewer assertions, prove who
 * owns the installation in the first-run guide, and seal the credentials the
 * operator types into that guide. Before, all four had to be in the
 * environment before the server could start, which meant the person who stood
 * in front of a brand-new cluster had to prepare secrets they did not have yet.
 *
 * So the deployment makes them itself:
 *
 *   ① the environment wins, always — an operator who sets `AUTH_TOKEN` keeps
 *      exactly that token, and nothing is written to the database for it;
 *   ② otherwise the value is generated once and kept in `DeploymentSecret`, so
 *      a restart (or a second replica) finds the same value;
 *   ③ the generated values are printed in the log at start-up, because a
 *      secret nobody can read is a secret nobody can use: the setup code, the
 *      API token.
 *
 * The sealing key is the fourth one: it is what `sealSecret` uses when the
 * environment does not carry `INVOLUTE_SECRET_KEY`. It lives in the same
 * database as the values it seals, so database access means access to the
 * sealed values — an operator who needs that boundary sets `INVOLUTE_SECRET_KEY`
 * in the environment instead.
 */

import { randomBytes } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';

/** The secrets a deployment keeps for itself. */
export const DEPLOYMENT_SECRET_KEYS = [
  /** The bearer token API clients (MCP, CLI) use. */
  'authToken',
  /** The key that signs read-only viewer assertions. */
  'viewerAssertionSecret',
  /** The key the first-run guide derives its setup code from. */
  'onboardingSetupSecret',
  /** The key that seals the credentials an operator types into the guide. */
  'secretKey',
] as const;

export type DeploymentSecretKey = (typeof DEPLOYMENT_SECRET_KEYS)[number];

export interface DeploymentSecrets {
  authToken: string;
  viewerAssertionSecret: string;
  onboardingSetupSecret: string;
  secretKey: string;
}

/** The environment variable that carries each secret, when it carries one. */
const ENVIRONMENT_KEYS: Record<DeploymentSecretKey, string> = {
  authToken: 'AUTH_TOKEN',
  viewerAssertionSecret: 'VIEWER_ASSERTION_SECRET',
  onboardingSetupSecret: 'ONBOARDING_SETUP_SECRET',
  secretKey: 'INVOLUTE_SECRET_KEY',
};

/** A secret nobody set: 32 random bytes, hex encoded. */
function generateSecret(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Resolve every secret this deployment signs with: the environment first, the
 * database second, a fresh random value last.
 */
export async function ensureDeploymentSecrets(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
): Promise<DeploymentSecrets> {
  const resolved = {} as Record<DeploymentSecretKey, string>;

  for (const key of DEPLOYMENT_SECRET_KEYS) {
    const fromEnvironment = env[ENVIRONMENT_KEYS[key]]?.trim();

    if (fromEnvironment) {
      resolved[key] = fromEnvironment;
      continue;
    }

    const existing = await prisma.deploymentSecret.findUnique({ where: { key } });
    if (existing) {
      resolved[key] = existing.value;
      continue;
    }

    const generated = generateSecret();
    // Two servers starting at the same time must not end up with two
    // different tokens: the first writer wins and the other reads it back.
    await prisma.deploymentSecret.upsert({
      where: { key },
      create: { key, value: generated },
      update: {},
    });
    const stored = await prisma.deploymentSecret.findUnique({ where: { key } });
    resolved[key] = stored?.value ?? generated;
  }

  return resolved as DeploymentSecrets;
}

/** One stored secret of this deployment, when it has one. */
export async function readDeploymentSecret(
  prisma: PrismaClient,
  key: DeploymentSecretKey,
): Promise<string | null> {
  const row = await prisma.deploymentSecret.findUnique({ where: { key } });
  return row?.value ?? null;
}

/**
 * The environment `sealSecret` uses, for a process that only knows the
 * database: the environment's own key when it has one, otherwise the key the
 * deployment generated for itself.
 */
export async function resolveSealingEnvironment(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  const fromEnvironment = env.INVOLUTE_SECRET_KEY?.trim();
  if (fromEnvironment) {
    return env;
  }

  const generated = await readDeploymentSecret(prisma, 'secretKey');
  return { ...env, INVOLUTE_SECRET_KEY: generated ?? '' };
}

/**
 * The environment for `sealSecret`: the sealing key the deployment uses.
 *
 * When the environment carries `INVOLUTE_SECRET_KEY`, that key seals the
 * values; otherwise the deployment's own generated key does — and it lives in
 * the same database, which is the honest limit of that arrangement.
 */
export function sealingEnvironment(secretKey: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const fromEnvironment = env.INVOLUTE_SECRET_KEY?.trim();
  return { ...env, INVOLUTE_SECRET_KEY: fromEnvironment || secretKey };
}
