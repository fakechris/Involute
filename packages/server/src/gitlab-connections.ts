import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import type { GitLabConnection, Prisma, PrismaClient } from '@prisma/client';
import { hostOfBaseUrl, normalizeCodeHostHost, normalizeGitLabBaseUrl } from '@turnkeyai/involute-shared';

import { resolveSealingEnvironment } from './deployment-secrets.js';
import { createValidationError } from './errors.js';
import { resolveRepoRoute } from './github-repo-routes.js';
import { hasSecretKey, openSecret, sealSecret, SECRET_KEY_MISSING_MESSAGE } from './secret-box.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/**
 * A team's connections to GitLab instances (INV-3494), self-hosted or
 * gitlab.com. A team Owner (or a workspace Admin) pastes the instance base URL
 * and a read-only token from Settings → GitLab; Involute checks the token with
 * the instance's `/api/v4/user`, seals it under INVOLUTE_SECRET_KEY and keeps
 * one webhook secret per connection. The instance host never tells us which
 * product runs there, so the provider is always explicit on the work item.
 */

export const GITLAB_BASE_URL_INVALID_MESSAGE =
  'Enter the GitLab instance URL as scheme://host[:port] (for example https://gitlab.example.com). A sub-path is not supported.';
export const GITLAB_TOKEN_REFUSED_MESSAGE =
  'GitLab did not accept that token. Paste a personal or project access token with read_api (and read_repository for commit checks).';
export const GITLAB_CONNECTION_TEAM_MISMATCH_MESSAGE = 'That GitLab connection belongs to another team.';
export const GITLAB_CONNECTION_NOT_FOUND_MESSAGE = 'That GitLab connection does not exist.';
export const GITLAB_ACCOUNT_MISSING_MESSAGE = 'GitLab returned the current user without a username.';

/**
 * The environment `sealSecret` and `openSecret` use (INV-3498): the
 * environment's own key when it has one, otherwise the key this deployment
 * generated for itself (INV-3372). A deployment that never had
 * `INVOLUTE_SECRET_KEY` in its environment still has one — it lives in the
 * database next to the values it seals — so a self-hosted instance can store
 * GitLab credentials without an operator preparing a key first.
 */
export async function gitlabSealingEnv(
  prisma: DatabaseClient,
  env: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  return resolveSealingEnvironment(prisma as PrismaClient, env);
}

export function gitlabWebhookUrl(appOrigin: string): string {
  return `${appOrigin.replace(/\/$/, '')}/api/webhooks/gitlab`;
}

type FetchLike = (url: string, init: { method?: string; headers: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;
const defaultFetch: FetchLike = (url, init) => fetch(url, init);

function sameSecret(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

/**
 * Verify a pasted token with the instance and store the connection. An
 * existing connection for the same team and base URL keeps its webhook secret
 * so webhooks already configured in GitLab keep working.
 */
export async function connectGitLabToken(
  prisma: DatabaseClient,
  input: { teamId: string; baseUrl: string; token: string; userId: string },
  options: { fetch?: FetchLike; env?: NodeJS.ProcessEnv } = {},
): Promise<GitLabConnection> {
  const env = await gitlabSealingEnv(prisma, options.env ?? process.env);
  if (!hasSecretKey(env)) throw createValidationError(SECRET_KEY_MISSING_MESSAGE);
  const baseUrl = normalizeGitLabBaseUrl(input.baseUrl);
  if (!baseUrl) throw createValidationError(GITLAB_BASE_URL_INVALID_MESSAGE);
  const host = hostOfBaseUrl(baseUrl);
  if (!host) throw createValidationError(GITLAB_BASE_URL_INVALID_MESSAGE);
  const token = input.token.trim();
  if (!token) throw createValidationError(GITLAB_TOKEN_REFUSED_MESSAGE);
  const response = await (options.fetch ?? defaultFetch)(`${baseUrl}/api/v4/user`, {
    headers: { Accept: 'application/json', 'PRIVATE-TOKEN': token, 'User-Agent': 'Involute' },
  });
  if (!response.ok) throw createValidationError(`${GITLAB_TOKEN_REFUSED_MESSAGE} (HTTP ${response.status})`);
  const user = (await response.json()) as { username?: unknown };
  const accountLogin = typeof user?.username === 'string' ? user.username.trim() : '';
  if (!accountLogin) throw createValidationError(GITLAB_ACCOUNT_MISSING_MESSAGE);
  const existing = await prisma.gitLabConnection.findUnique({ where: { teamId_baseUrl: { teamId: input.teamId, baseUrl } } });
  const webhookSecretEncrypted = existing?.webhookSecretEncrypted ?? sealSecret(randomBytes(24).toString('hex'), env);
  const data = {
    host,
    accountLogin,
    tokenEncrypted: sealSecret(token, env),
    webhookSecretEncrypted,
    status: 'ACTIVE',
    lastError: null,
    lastCheckedAt: new Date(),
  };
  return prisma.gitLabConnection.upsert({
    where: { teamId_baseUrl: { teamId: input.teamId, baseUrl } },
    create: { teamId: input.teamId, baseUrl, createdById: input.userId, ...data },
    update: data,
  });
}

export async function removeGitLabConnection(
  prisma: DatabaseClient,
  input: { teamId: string; connectionId: string },
): Promise<{ removed: boolean; baseUrl?: string }> {
  const existing = await prisma.gitLabConnection.findUnique({ where: { id: input.connectionId } });
  if (!existing) return { removed: false };
  if (existing.teamId !== input.teamId) throw createValidationError(GITLAB_CONNECTION_TEAM_MISMATCH_MESSAGE);
  await prisma.gitLabConnection.delete({ where: { id: existing.id } });
  return { removed: true, baseUrl: existing.baseUrl };
}

export function openGitLabToken(connection: Pick<GitLabConnection, 'tokenEncrypted'>, env: NodeJS.ProcessEnv = process.env): string {
  return openSecret(connection.tokenEncrypted, env);
}

export function openGitLabWebhookSecret(connection: Pick<GitLabConnection, 'webhookSecretEncrypted'>, env: NodeJS.ProcessEnv = process.env): string {
  return openSecret(connection.webhookSecretEncrypted, env);
}

export async function findActiveGitLabConnection(
  prisma: DatabaseClient,
  input: { teamId: string; host: string },
): Promise<GitLabConnection | null> {
  const host = normalizeCodeHostHost(input.host);
  if (!host) return null;
  return prisma.gitLabConnection.findFirst({
    where: { teamId: input.teamId, status: 'ACTIVE', host: { equals: host, mode: 'insensitive' } },
    orderBy: { createdAt: 'asc' },
  });
}

export interface GitLabAccess {
  baseUrl: string;
  host: string;
  token: string;
  connectionId: string | null;
  teamId: string;
  teamKey: string;
}

/**
 * The credential a GitLab repository is read with: the repository's team
 * connection for that host, else a deployment-level GITLAB_TOKEN paired with
 * GITLAB_URL/GITLAB_BASE_URL naming the same host. Null when neither exists.
 */
export async function resolveGitLabAccessForRepo(
  prisma: DatabaseClient,
  repository: string,
  host: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<GitLabAccess | null> {
  const normalizedHost = normalizeCodeHostHost(host);
  if (!normalizedHost) return null;
  const sealEnv = await gitlabSealingEnv(prisma, env);
  const route = await resolveRepoRoute(prisma as PrismaClient, repository, { provider: 'gitlab', host: normalizedHost });
  if (!route) return null;
  const team = await prisma.team.findUnique({ where: { key: route.teamKey }, select: { id: true } });
  if (!team) return null;
  const connection = await findActiveGitLabConnection(prisma, { teamId: team.id, host: normalizedHost });
  if (connection && hasSecretKey(sealEnv)) {
    try {
      return {
        baseUrl: connection.baseUrl,
        host: connection.host,
        token: openGitLabToken(connection, sealEnv),
        connectionId: connection.id,
        teamId: team.id,
        teamKey: route.teamKey,
      };
    } catch {
      return null;
    }
  }
  const envToken = sealEnv.GITLAB_TOKEN?.trim();
  const envBaseUrl = normalizeGitLabBaseUrl(sealEnv.GITLAB_BASE_URL ?? sealEnv.GITLAB_URL ?? '');
  if (envToken && envBaseUrl && hostOfBaseUrl(envBaseUrl) === normalizedHost) {
    return { baseUrl: envBaseUrl, host: normalizedHost, token: envToken, connectionId: null, teamId: team.id, teamKey: route.teamKey };
  }
  return null;
}

/** Every active connection across teams, with its sealed secrets (for webhook checks). */
export async function listActiveGitLabConnections(prisma: DatabaseClient, host?: string | null): Promise<GitLabConnection[]> {
  const normalizedHost = host ? normalizeCodeHostHost(host) : null;
  return prisma.gitLabConnection.findMany({
    where: {
      status: 'ACTIVE',
      ...(normalizedHost ? { host: { equals: normalizedHost, mode: 'insensitive' } } : {}),
    },
    orderBy: { createdAt: 'asc' },
  });
}

/**
 * Match a webhook's `X-Gitlab-Token` against the deployment's
 * GITLAB_WEBHOOK_SECRET or a connection's secret (narrowed by host when the
 * payload names one). Returns the matched connection, or `{ connection: null }`
 * for the deployment-level secret; null when nothing matches.
 */
export async function verifyGitLabWebhookToken(
  prisma: DatabaseClient,
  token: string,
  host: string | null,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ connection: GitLabConnection | null; source: 'env' | 'connection' } | null> {
  if (!token || token.length > 512) return null;
  const sealEnv = await gitlabSealingEnv(prisma, env);
  const envSecret = sealEnv.GITLAB_WEBHOOK_SECRET?.trim();
  if (envSecret && sameSecret(token, envSecret)) return { connection: null, source: 'env' };
  if (!hasSecretKey(sealEnv)) return null;
  const candidates = await listActiveGitLabConnections(prisma, host);
  for (const connection of candidates) {
    try {
      if (sameSecret(token, openGitLabWebhookSecret(connection, sealEnv))) return { connection, source: 'connection' };
    } catch {
      /* a connection whose secret cannot be decrypted cannot match */
    }
  }
  return null;
}

export async function markGitLabConnectionBroken(prisma: DatabaseClient, connectionId: string, message: string): Promise<void> {
  await prisma.gitLabConnection.updateMany({
    where: { id: connectionId, status: 'ACTIVE' },
    data: { status: 'DISCONNECTED', lastError: message.slice(0, 300), lastCheckedAt: new Date() },
  });
}

export async function hasActiveGitLabConnections(prisma: DatabaseClient): Promise<boolean> {
  const count = await prisma.gitLabConnection.count({ where: { status: 'ACTIVE' } });
  return count > 0;
}

const configuredListeners = new Set<() => void>();

/** The server starts its GitLab workers when a team connects GitLab (INV-3494). */
export function onGitLabConfigured(listener: () => void): () => void {
  configuredListeners.add(listener);
  return () => configuredListeners.delete(listener);
}

export function gitlabConfigured(): void {
  for (const listener of configuredListeners) listener();
}
