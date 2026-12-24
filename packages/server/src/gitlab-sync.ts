// packages/server/src/gitlab-sync.ts (INV-3494)
//
// Watermark cursor reconciliation for GitLab merge requests, mirroring the
// GitHub engine (github-sync.ts): newest first, stop at the watermark, low
// watermark holds the cursor at the earliest unquarantined failure, poisoned
// MRs move to SyncDeadLetter after max attempts.

import type { PrismaClient } from '@prisma/client';
import { mergeRequestUrl, normalizeCodeHostHost } from '@lumenopen/involute-shared';

import {
  listAllRepoRoutes,
  routeHost,
  routeProvider,
  type RepoRoute,
} from './github-repo-routes.js';
import {
  GitLabApiError,
  listGitLabMergeRequests,
  type GitLabApiTarget,
  type GitLabMergeRequest,
} from './gitlab-api.js';
import { markGitLabConnectionBroken, resolveGitLabAccessForRepo } from './gitlab-connections.js';
import { emitOpsAlert } from './ops-alerts.js';
import { processGitLabMergeRequestEvent, type GitLabMergeRequestPayload } from './gitlab-webhook-handler.js';

export const GITLAB_SYNC_SKIP_PREFIX = 'gitlab_sync_skip_';
export const GITLAB_SYNC_SKIP_RETRY_MS = 24 * 60 * 60 * 1000;

function repoLabel(route: Pick<RepoRoute, 'repository' | 'provider' | 'host'>): string {
  const host = routeHost(route);
  return (host ? `${host}/` : '') + route.repository;
}

export function gitlabSyncWatermarkKey(route: Pick<RepoRoute, 'repository' | 'provider' | 'host'>): string {
  return `gitlab_sync_${repoLabel(route).toLowerCase()}`;
}

export function gitlabSyncSkipKey(route: Pick<RepoRoute, 'repository' | 'provider' | 'host'>): string {
  return `${GITLAB_SYNC_SKIP_PREFIX}${repoLabel(route).toLowerCase()}`;
}

function deadLetterRepository(route: Pick<RepoRoute, 'repository' | 'provider' | 'host'>): string {
  return repoLabel(route).toLowerCase();
}

export function getGitLabApiErrorStatus(error: unknown): number | undefined {
  if (error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number') {
    return (error as { status: number }).status;
  }
  if (error instanceof GitLabApiError) return error.status;
  const match = error instanceof Error ? /GitLab API error (\d{3})/.exec(error.message) : null;
  return match ? Number(match[1]) : undefined;
}

/** Clear the 404 skip marker for a repository once an authenticated webhook names it. */
export async function resumeGitLabRepoSync(
  prisma: PrismaClient,
  repository: string,
  host: string,
): Promise<boolean> {
  try {
    const normalizedHost = normalizeCodeHostHost(host);
    if (!normalizedHost) return false;
    const key = `${GITLAB_SYNC_SKIP_PREFIX}${normalizedHost.toLowerCase()}/${repository.trim().toLowerCase()}`;
    const existing = await prisma.syncWatermark.findUnique({ where: { key } });
    if (!existing) return false;
    await prisma.syncWatermark.delete({ where: { key } });
    console.log(`[gitlab-sync] Repo ${host}/${repository} reachable again via webhook; resumed periodic reconciliation.`);
    return true;
  } catch (error) {
    console.error(`[gitlab-sync] Failed to clear skip marker for ${host}/${repository}:`, error);
    return false;
  }
}

export interface GitLabApiClient {
  fetchMergeRequestsSince(route: RepoRoute, since: Date): Promise<GitLabMergeRequest[]>;
}

/**
 * REST client: resolves the team's GitLab connection (or deployment-level
 * GITLAB_TOKEN + GITLAB_BASE_URL) for each routed repository.
 */
export class DefaultGitLabApiClient implements GitLabApiClient {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly options: { fetch?: typeof fetch; env?: NodeJS.ProcessEnv } = {},
  ) {}

  async fetchMergeRequestsSince(route: RepoRoute, since: Date): Promise<GitLabMergeRequest[]> {
    const host = routeHost(route);
    const access = await resolveGitLabAccessForRepo(this.prisma, route.repository, host, this.options.env ?? process.env);
    if (!access) {
      console.debug(`[gitlab-sync] No GitLab credential for ${repoLabel(route)}; skipping.`);
      return [];
    }
    const target: GitLabApiTarget = { baseUrl: access.baseUrl, token: access.token };
    const sinceMs = since.getTime();
    const collected: GitLabMergeRequest[] = [];
    const maxPages = 10;
    for (let page = 1; page <= maxPages; page++) {
      let batch: GitLabMergeRequest[];
      try {
        batch = await listGitLabMergeRequests(
          target,
          route.repository,
          { state: 'all', updatedAfter: since, orderBy: 'updated_at', sort: 'desc', perPage: 100, page },
          { fetch: this.options.fetch },
        );
      } catch (error) {
        if (error instanceof GitLabApiError && error.status === 401 && access.connectionId) {
          await markGitLabConnectionBroken(this.prisma, access.connectionId, 'GitLab refused the credential (HTTP 401).');
        }
        throw error;
      }
      if (!Array.isArray(batch) || batch.length === 0) break;
      let reachedOlder = false;
      for (const mr of batch) {
        const updatedMs = new Date(mr.updated_at).getTime();
        if (!Number.isFinite(updatedMs)) continue;
        if (updatedMs >= sinceMs) collected.push(mr);
        else {
          reachedOlder = true;
          break;
        }
      }
      if (reachedOlder || batch.length < 100) break;
    }
    collected.sort((a, b) => new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime());
    return collected;
  }
}

export interface GitLabReconcileOptions {
  prisma: PrismaClient;
  repoRoute: RepoRoute;
  gitlabClient: GitLabApiClient;
  forceWatermark?: Date;
  defaultLookbackHours?: number;
  maxDeadLetterAttempts?: number;
  processMergeRequestEvent?: (prisma: any, payload: GitLabMergeRequestPayload) => Promise<void>;
}

export interface GitLabReconcileResult {
  repository: string;
  watermarkBefore: Date;
  watermarkAfter: Date;
  totalFetched: number;
  processedCount: number;
  skippedDeadLetterCount: number;
  errorCount: number;
  deadLetteredRefs: string[];
}

function mrToPayload(route: RepoRoute, mr: GitLabMergeRequest): GitLabMergeRequestPayload {
  const host = routeHost(route);
  const webUrl = mr.web_url ?? `https://${host}/${route.repository}`;
  const state = mr.state === 'opened' ? 'opened' : mr.state === 'merged' ? 'merged' : 'closed';
  const action = state === 'merged' ? 'merge' : state === 'opened' ? 'open' : 'close';
  return {
    object_kind: 'merge_request',
    project: { path_with_namespace: route.repository, web_url: `https://${host}/${route.repository}` },
    object_attributes: {
      id: mr.id,
      iid: mr.iid,
      title: mr.title,
      state,
      action,
      url: webUrl || mergeRequestUrl({ provider: 'gitlab', host, path: route.repository }, mr.iid),
      merge_commit_sha: mr.merge_commit_sha ?? null,
      source_branch: mr.source_branch,
      target_branch: mr.target_branch,
      updated_at: mr.updated_at,
    },
    ...(mr.author?.username ? { user: { username: mr.author.username } } : {}),
  };
}

export async function reconcileGitLabRepo(options: GitLabReconcileOptions): Promise<GitLabReconcileResult> {
  const {
    prisma,
    repoRoute,
    gitlabClient,
    forceWatermark,
    defaultLookbackHours = 24,
    maxDeadLetterAttempts = 3,
  } = options;
  const watermarkKey = gitlabSyncWatermarkKey(repoRoute);
  let watermarkBefore: Date;
  if (forceWatermark) {
    watermarkBefore = forceWatermark;
  } else {
    const existing = await prisma.syncWatermark.findUnique({ where: { key: watermarkKey } });
    watermarkBefore = existing ? existing.watermark : new Date(Date.now() - defaultLookbackHours * 3600 * 1000);
  }
  const mrs = await gitlabClient.fetchMergeRequestsSince(repoRoute, watermarkBefore);
  mrs.sort((a, b) => new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime());

  const deadRepo = deadLetterRepository(repoRoute);
  const activeDeadLetters = await prisma.syncDeadLetter.findMany({
    where: { repository: deadRepo, attempts: { gte: maxDeadLetterAttempts } },
  });
  const quarantinedRefs = new Set(activeDeadLetters.map((d) => d.itemRef));

  let processedCount = 0;
  let skippedDeadLetterCount = 0;
  let errorCount = 0;
  const deadLetteredRefs: string[] = [];
  let latestSuccessTimestamp = watermarkBefore.getTime();
  let earliestUnquarantinedFailureTimestamp: number | null = null;
  const processMr = options.processMergeRequestEvent ?? processGitLabMergeRequestEvent;

  for (const mr of mrs) {
    const itemRef = `mr#${mr.iid}`;
    const updatedMs = new Date(mr.updated_at).getTime();
    if (quarantinedRefs.has(itemRef)) {
      skippedDeadLetterCount++;
      console.warn(`[gitlab-sync] Skipping quarantined dead-letter MR !${mr.iid} on ${repoLabel(repoRoute)}`);
      continue;
    }
    try {
      await processMr(prisma, mrToPayload(repoRoute, mr));
      processedCount++;
      if (updatedMs > latestSuccessTimestamp) latestSuccessTimestamp = updatedMs;
      await prisma.syncDeadLetter.deleteMany({ where: { repository: deadRepo, itemRef } });
    } catch (error: unknown) {
      errorCount++;
      deadLetteredRefs.push(itemRef);
      const errorMessage = error instanceof Error ? error.message : String(error);
      const deadLetter = await prisma.syncDeadLetter.upsert({
        where: { repository_itemRef: { repository: deadRepo, itemRef } },
        create: { repository: deadRepo, itemRef, error: errorMessage, attempts: 1, lastFailedAt: new Date() },
        update: { error: errorMessage, attempts: { increment: 1 }, lastFailedAt: new Date() },
      });
      if (deadLetter.attempts < maxDeadLetterAttempts) {
        if (earliestUnquarantinedFailureTimestamp === null || updatedMs < earliestUnquarantinedFailureTimestamp) {
          earliestUnquarantinedFailureTimestamp = updatedMs;
        }
      }
      console.error(
        `[gitlab-sync] Poisoned MR !${mr.iid} on ${repoLabel(repoRoute)} recorded in dead letter (attempt ${deadLetter.attempts}/${maxDeadLetterAttempts}):`,
        errorMessage,
      );
      if (deadLetter.attempts >= maxDeadLetterAttempts) {
        await emitOpsAlert(prisma, {
          kind: 'gitlab_sync.dead_letter',
          summary: `GitLab Sync: MR !${mr.iid} on ${repoLabel(repoRoute)} quarantined after ${deadLetter.attempts} failed attempts`,
          details: {
            repository: deadRepo, host: routeHost(repoRoute), itemRef, mrIid: mr.iid,
            attempts: deadLetter.attempts, error: errorMessage,
          },
        }, process.env.OPS_WEBHOOK_URL?.trim() || null);
      }
    }
  }

  let watermarkAfter: Date;
  if (earliestUnquarantinedFailureTimestamp !== null) {
    watermarkAfter = new Date(earliestUnquarantinedFailureTimestamp);
  } else if (latestSuccessTimestamp > watermarkBefore.getTime()) {
    watermarkAfter = new Date(latestSuccessTimestamp);
  } else if (mrs.length === 0) {
    watermarkAfter = new Date(Date.now() - 60 * 1000);
  } else {
    watermarkAfter = watermarkBefore;
  }
  await prisma.syncWatermark.upsert({
    where: { key: watermarkKey },
    create: { key: watermarkKey, watermark: watermarkAfter },
    update: { watermark: watermarkAfter },
  });
  return {
    repository: repoRoute.repository,
    watermarkBefore,
    watermarkAfter,
    totalFetched: mrs.length,
    processedCount,
    skippedDeadLetterCount,
    errorCount,
    deadLetteredRefs,
  };
}

export async function reconcileAllGitLabRepos(
  prisma: PrismaClient,
  gitlabClient: GitLabApiClient,
  options: Partial<GitLabReconcileOptions> = {},
): Promise<GitLabReconcileResult[]> {
  const routes = (await listAllRepoRoutes(prisma)).filter((route) => routeProvider(route) === 'gitlab');
  const results: GitLabReconcileResult[] = [];
  const retryBefore = new Date(Date.now() - GITLAB_SYNC_SKIP_RETRY_MS);
  const skippedKeys = new Set(
    (await prisma.syncWatermark.findMany({
      where: { key: { startsWith: GITLAB_SYNC_SKIP_PREFIX }, watermark: { gt: retryBefore } },
      select: { key: true },
    })).map((row) => row.key),
  );
  for (const route of routes) {
    const skipKey = gitlabSyncSkipKey(route);
    if (skippedKeys.has(skipKey)) {
      console.debug(`[gitlab-sync] Skipping unreachable repo ${repoLabel(route)} (404 skip marker).`);
      continue;
    }
    try {
      results.push(await reconcileGitLabRepo({ prisma, repoRoute: route, gitlabClient, ...options }));
    } catch (error) {
      if (getGitLabApiErrorStatus(error) === 404) {
        await prisma.syncWatermark.upsert({
          where: { key: skipKey },
          create: { key: skipKey, watermark: new Date() },
          update: { watermark: new Date() },
        });
        console.warn(
          `[gitlab-sync] Repo ${repoLabel(route)} not reachable (GitLab 404). Skipping it for a day. ` +
          `Sync resumes when a webhook from this repo arrives or the day is up; delete the SyncWatermark row ` +
          `'${skipKey}' to retry sooner.`,
        );
        continue;
      }
      console.error(`[gitlab-sync] Failed to reconcile repo ${repoLabel(route)}:`, error);
    }
  }
  return results;
}

export function startGitLabSyncScheduler(
  prisma: PrismaClient,
  options: { intervalMs?: number | undefined; gitlabClient?: GitLabApiClient | undefined } = {},
): () => void {
  const intervalMs = options.intervalMs ?? 10 * 60 * 1000;
  const client = options.gitlabClient ?? new DefaultGitLabApiClient(prisma);
  let isRunning = false;
  let isStopped = false;
  let timer: NodeJS.Timeout | undefined;
  const scheduleNext = () => {
    if (isStopped) return;
    timer = setTimeout(async () => {
      if (isRunning || isStopped) {
        scheduleNext();
        return;
      }
      isRunning = true;
      try {
        await reconcileAllGitLabRepos(prisma, client);
      } catch (error) {
        console.error('[gitlab-sync] Periodic reconciliation run encountered error:', error);
      } finally {
        isRunning = false;
        scheduleNext();
      }
    }, intervalMs);
    timer?.unref?.();
  };
  scheduleNext();
  return () => {
    isStopped = true;
    if (timer) clearTimeout(timer);
  };
}
