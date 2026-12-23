import type { Team } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { createIssue } from './issue-service.ts';
import { resolveRepoRoute, type RepoRoute } from './github-repo-routes.ts';
import type { GitLabMergeRequest } from './gitlab-api.ts';
import { GitLabApiError } from './gitlab-api.ts';
import {
  GITLAB_SYNC_SKIP_PREFIX,
  gitlabSyncSkipKey,
  gitlabSyncWatermarkKey,
  reconcileAllGitLabRepos,
  reconcileGitLabRepo,
  resumeGitLabRepoSync,
  type GitLabApiClient,
} from './gitlab-sync.ts';

loadProjectEnvironment();
const prisma = new PrismaClient();
const host = 'github.91jinrong.com';
const repository = 'caiwu/cangkuyi';
const at = (iso: string) => new Date(iso);

class MockGitLabApiClient implements GitLabApiClient {
  public mrs: GitLabMergeRequest[] = [];
  public calls: Array<{ repository: string; host: string | undefined; since: Date }> = [];
  public failures: Record<string, Error> = {};

  async fetchMergeRequestsSince(route: RepoRoute, since: Date): Promise<GitLabMergeRequest[]> {
    this.calls.push({ repository: route.repository, host: route.host, since });
    if (this.failures[route.repository]) throw this.failures[route.repository];
    return this.mrs.filter((mr) => new Date(mr.updated_at).getTime() >= since.getTime());
  }
}

function mr(overrides: Partial<GitLabMergeRequest> = {}): GitLabMergeRequest {
  return {
    id: 500,
    iid: 4,
    project_id: 77,
    title: 'Fix something',
    state: 'opened',
    web_url: `https://${host}/${repository}/-/merge_requests/4`,
    merge_commit_sha: null,
    sha: 'a'.repeat(40),
    source_branch: 'feat/fix',
    target_branch: 'main',
    updated_at: '2026-12-21T01:00:00.000Z',
    ...overrides,
  };
}

describe('GitLab watermark reconciliation (INV-3494)', () => {
  let team: Team;
  let route: RepoRoute;
  let issueId: string;

  beforeEach(async () => {
    await prisma.gitLabConnection.deleteMany();
    await prisma.syncDeadLetter.deleteMany();
    await prisma.syncWatermark.deleteMany();
    await prisma.webhookEventLog.deleteMany();
    await prisma.workEvidence.deleteMany();
    await prisma.workAudit.deleteMany();
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    const project = await createIssue(prisma, {
      teamId: team.id,
      kind: 'PROJECT',
      title: 'Cangkuyi',
      repository,
      repositoryProvider: 'gitlab',
      repositoryHost: host,
    });
    const issue = await createIssue(prisma, {
      teamId: team.id,
      title: 'Fix something',
      parentId: project.id,
      repository,
      repositoryProvider: 'gitlab',
      repositoryHost: host,
    });
    issueId = issue.id;
    const resolved = await resolveRepoRoute(prisma, repository, { provider: 'gitlab', host });
    if (!resolved) throw new Error('route not built');
    route = resolved;
  });

  afterAll(async () => {
    await prisma.gitLabConnection.deleteMany();
    await prisma.syncDeadLetter.deleteMany();
    await prisma.syncWatermark.deleteMany();
    await prisma.$disconnect();
  });

  it('keys watermarks and dead letters by host and path', () => {
    expect(gitlabSyncWatermarkKey(route)).toBe(`gitlab_sync_${host}/${repository}`.toLowerCase());
    expect(gitlabSyncSkipKey(route)).toBe(`${GITLAB_SYNC_SKIP_PREFIX}${host}/${repository}`.toLowerCase());
  });

  it('advances the watermark when nothing changed', async () => {
    const client = new MockGitLabApiClient();
    const initial = at('2026-12-20T00:00:00.000Z');
    const result = await reconcileGitLabRepo({ prisma, repoRoute: route, gitlabClient: client, forceWatermark: initial });
    expect(result.totalFetched).toBe(0);
    expect(result.processedCount).toBe(0);
    expect(result.watermarkAfter.getTime()).toBeGreaterThan(initial.getTime());
    const saved = await prisma.syncWatermark.findUniqueOrThrow({ where: { key: gitlabSyncWatermarkKey(route) } });
    expect(saved.watermark.toISOString()).toBe(result.watermarkAfter.toISOString());
  });

  it('processes an opened MR, moving the work to In Review with evidence', async () => {
    const issue = await prisma.issue.findUniqueOrThrow({ where: { id: issueId } });
    const client = new MockGitLabApiClient();
    client.mrs = [mr({
      title: `Fix something [${issue.identifier}]`,
      source_branch: `feat/${issue.identifier}-fix`,
      updated_at: '2026-12-21T01:00:00.000Z',
    })];
    const result = await reconcileGitLabRepo({
      prisma,
      repoRoute: route,
      gitlabClient: client,
      forceWatermark: at('2026-12-20T00:00:00.000Z'),
    });
    expect(result.processedCount).toBe(1);
    expect(result.errorCount).toBe(0);
    expect(result.watermarkAfter.toISOString()).toBe('2026-12-21T01:00:00.000Z');
    const updated = await prisma.issue.findUniqueOrThrow({ where: { id: issueId }, include: { state: true } });
    expect(updated.state.type).toBe('REVIEW');
    const evidence = await prisma.workEvidence.findFirstOrThrow({ where: { workId: issueId, kind: 'PR' } });
    expect(evidence.summary).toBe(`GitLab MR !4: Fix something [${issue.identifier}]`);
  });

  it('holds the watermark at an unquarantined failure and quarantines after three attempts', async () => {
    const client = new MockGitLabApiClient();
    client.mrs = [mr({ updated_at: '2026-12-21T01:00:00.000Z' })];
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = async () => { throw new Error('poisoned MR'); };
    const options = { prisma, repoRoute: route, gitlabClient: client, forceWatermark: at('2026-12-20T00:00:00.000Z'), processMergeRequestEvent: failing };

    const first = await reconcileGitLabRepo(options);
    expect(first.errorCount).toBe(1);
    expect(first.watermarkAfter.toISOString()).toBe('2026-12-21T01:00:00.000Z');

    const second = await reconcileGitLabRepo(options);
    expect(second.errorCount).toBe(1);
    expect(second.deadLetteredRefs).toEqual(['mr#4']);

    const third = await reconcileGitLabRepo(options);
    expect(third.errorCount).toBe(1);
    const dead = await prisma.syncDeadLetter.findUniqueOrThrow({
      where: { repository_itemRef: { repository: `${host}/${repository}`.toLowerCase(), itemRef: 'mr#4' } },
    });
    expect(dead.attempts).toBe(3);

    // Quarantined: skipped from then on without counting as an error; the cursor
    // stays where the low-watermark rule left it (same as the GitHub engine).
    const fourth = await reconcileGitLabRepo(options);
    expect(fourth.skippedDeadLetterCount).toBe(1);
    expect(fourth.processedCount).toBe(0);
    expect(fourth.errorCount).toBe(0);
    expect(fourth.watermarkAfter.toISOString()).toBe('2026-12-20T00:00:00.000Z');
    log.mockRestore();
  });

  it('scans only GitLab routes and honours the 404 skip marker until a webhook resumes it', async () => {
    // A GitHub project on the same team must not be sent to the GitLab client.
    await createIssue(prisma, { teamId: team.id, kind: 'PROJECT', title: 'GitHub one', repository: 'fakechris/Involute' });
    const client = new MockGitLabApiClient();
    client.failures[repository] = new GitLabApiError(404, 'Not found');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const first = await reconcileAllGitLabRepos(prisma, client);
    expect(first).toEqual([]);
    expect(client.calls.map((call) => call.repository)).toEqual([repository]);
    const skipKey = gitlabSyncSkipKey(route);
    expect(await prisma.syncWatermark.findUnique({ where: { key: skipKey } })).not.toBeNull();

    client.calls = [];
    await reconcileAllGitLabRepos(prisma, client);
    expect(client.calls).toHaveLength(0);

    expect(await resumeGitLabRepoSync(prisma, repository, host)).toBe(true);
    expect(await prisma.syncWatermark.findUnique({ where: { key: skipKey } })).toBeNull();
    warn.mockRestore();
  });
});
