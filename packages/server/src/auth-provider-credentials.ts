/**
 * The credentials of the account system a workspace signs in with (INV-3372).
 *
 * Before, these lived in the environment: the operator had to have the
 * DingTalk AppKey and AppSecret in hand before the server could start, and
 * write them into a Secret by hand. The person standing in front of a brand
 * new cluster has neither — the app is created *because* they are setting the
 * instance up.
 *
 * So they are typed into the first-run guide, which the setup code protects,
 * and kept in `AuthProviderCredential`. The secret half is sealed; the key
 * half is not a secret.
 *
 * The environment still wins: a deployment that carries `DINGTALK_APP_KEY` and
 * friends keeps using exactly those, and nothing is written to the database.
 */

import type { PrismaClient } from '@prisma/client';

import { resolveSealingEnvironment } from './deployment-secrets.js';
import { openSecret, sealSecret } from './secret-box.js';

export interface ProviderCredentialInput {
  providerId: string;
  /** The AppKey (or client id) of the account system's application. */
  clientId: string;
  /** The AppSecret (or client secret). Sealed before it is stored. */
  clientSecret: string;
  /** Where the account system sends the person back; null means "the default". */
  redirectUri?: string | null;
}

export interface ProviderCredential {
  providerId: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string | null;
}

/** Store (or replace) the credentials of one account system. */
export async function saveProviderCredential(
  prisma: PrismaClient,
  input: ProviderCredentialInput,
  sealEnv: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret.trim();
  const redirectUri = input.redirectUri?.trim() || null;

  if (!clientId || !clientSecret) {
    throw new Error('The application key and the application secret are both required.');
  }

  await prisma.authProviderCredential.upsert({
    where: { providerId: input.providerId },
    create: {
      providerId: input.providerId,
      clientId,
      clientSecret: sealSecret(clientSecret, sealEnv),
      redirectUri,
    },
    update: {
      clientId,
      clientSecret: sealSecret(clientSecret, sealEnv),
      redirectUri,
    },
  });
}

/** Read one account system's credentials back, unsealed. */
export async function readProviderCredential(
  prisma: PrismaClient,
  providerId: string,
  sealEnv: NodeJS.ProcessEnv = process.env,
): Promise<ProviderCredential | null> {
  const row = await prisma.authProviderCredential.findUnique({ where: { providerId } });
  if (!row) {
    return null;
  }

  return {
    providerId: row.providerId,
    clientId: row.clientId,
    clientSecret: openSecret(row.clientSecret, sealEnv),
    redirectUri: row.redirectUri,
  };
}

/** Every account system that has credentials, without the secret half. */
export async function listProviderCredentials(
  prisma: PrismaClient,
): Promise<Array<{ providerId: string; clientId: string; redirectUri: string | null }>> {
  const rows = await prisma.authProviderCredential.findMany({ orderBy: { providerId: 'asc' } });
  return rows.map((row) => ({
    providerId: row.providerId,
    clientId: row.clientId,
    redirectUri: row.redirectUri,
  }));
}

/** Forget one account system's credentials. */
export async function deleteProviderCredential(prisma: PrismaClient, providerId: string): Promise<void> {
  await prisma.authProviderCredential.deleteMany({ where: { providerId } });
}

/**
 * One account system's credentials, read with the sealing key this deployment
 * uses — the environment's own, or the one it generated for itself.
 *
 * A process that only knows the database (the organisation sync) needs this:
 * the operator typed the details into the first-run guide, not into the
 * environment.
 */
export async function resolveStoredProviderCredential(
  prisma: PrismaClient,
  providerId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ProviderCredential | null> {
  const row = await prisma.authProviderCredential.findUnique({ where: { providerId } });
  if (!row) {
    return null;
  }

  const sealEnv = await resolveSealingEnvironment(prisma, env);

  try {
    return {
      providerId: row.providerId,
      clientId: row.clientId,
      clientSecret: openSecret(row.clientSecret, sealEnv),
      redirectUri: row.redirectUri,
    };
  } catch {
    return null;
  }
}

/**
 * The credentials, kept for a moment in memory.
 *
 * They are read per request (a sign-in must use the credentials that are
 * current, not the ones from start-up), but not per row: the whole set is
 * read once and kept for a few seconds. Saving new credentials throws the
 * cache away at once.
 */
export class ProviderCredentialCache {
  private cached: Map<string, ProviderCredential> | null = null;
  private expiresAt = 0;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly sealEnv: NodeJS.ProcessEnv = process.env,
    private readonly ttlMs = 5_000,
  ) {}

  /** Forget what was read; the next read goes to the database again. */
  invalidate(): void {
    this.cached = null;
    this.expiresAt = 0;
  }

  async read(): Promise<Map<string, ProviderCredential>> {
    const now = Date.now();
    if (this.cached && now < this.expiresAt) {
      return this.cached;
    }

    const credentials = new Map<string, ProviderCredential>();
    const rows = await this.prisma.authProviderCredential.findMany();

    for (const row of rows) {
      try {
        credentials.set(row.providerId, {
          providerId: row.providerId,
          clientId: row.clientId,
          clientSecret: openSecret(row.clientSecret, this.sealEnv),
          redirectUri: row.redirectUri,
        });
      } catch {
        // A secret that cannot be opened (the sealing key changed) is treated
        // as "not configured": the guide shows what is missing, and the
        // operator types the credentials again. A server that refuses to
        // start over it would be worse.
        continue;
      }
    }

    this.cached = credentials;
    this.expiresAt = now + this.ttlMs;
    return credentials;
  }
}
