import type { Prisma, PrismaClient } from '@prisma/client';

import { normalizeCodeHostHost, normalizeCodeHostProvider } from '@lumenopen/involute-shared';

import { instanceAppTokenSource } from './github-app.js';
import { resolveGitHubToken } from './github-credentials.js';
import { resolveGitLabAccessForRepo } from './gitlab-connections.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/**
 * Whether a reported commit exists in the work's repository (INV-2334).
 * found: GitHub returned it. missing: GitHub can see the repository and says
 * the commit is not there. unknown: no credential, or GitHub did not answer
 * clearly (rate limit, outage, a repository this credential cannot see).
 */
export type CommitCheck = 'found' | 'missing' | 'unknown';

export const COMMIT_UNVERIFIED_WARNING =
  'The commit could not be checked against GitHub (no credential for this repository, or GitHub did not answer), so it was recorded as reported. Report SHAs read from git after pushing, never typed or completed by hand (INV-2334).';

export function commitNotInRepositoryMessage(sha: string, repository: string, provider: 'github' | 'gitlab' = 'github'): string {
  const host = provider === 'gitlab' ? 'GitLab' : 'GitHub';
  return `Commit ${sha} is not in ${repository} on ${host}. Push it first, then report the full SHA that \`git rev-parse HEAD\` prints — never type or complete one by hand (INV-2334).`;
}

export function commitUnverifiedWarning(provider: 'github' | 'gitlab' = 'github'): string {
  if (provider === 'gitlab') {
    return 'The commit could not be checked against GitLab (no connection for this repository, or GitLab did not answer), so it was recorded as reported. Report SHAs read from git after pushing, never typed or completed by hand (INV-2334).';
  }
  return COMMIT_UNVERIFIED_WARNING;
}

export interface CommitCheckDeps {
  token(repository: string): Promise<string | null | undefined>;
  fetch: typeof fetch;
}

const GITHUB_HEADERS = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };

export async function classifyCommit(repository: string, sha: string, deps: CommitCheckDeps): Promise<CommitCheck> {
  try {
    const token = await deps.token(repository);
    if (!token) return 'unknown';
    const headers = { ...GITHUB_HEADERS, authorization: `Bearer ${token}` };
    const commit = await deps.fetch(`https://api.github.com/repos/${repository}/commits/${sha}`, { headers, signal: AbortSignal.timeout(5_000) });
    if (commit.ok) return 'found';
    if (commit.status !== 404 && commit.status !== 422) return 'unknown';
    // GitHub answers 404 for a repository the credential cannot see as well:
    // only a visible repository makes "no such commit" a fact.
    const repo = await deps.fetch(`https://api.github.com/repos/${repository}`, { headers, signal: AbortSignal.timeout(5_000) });
    return repo.ok ? 'missing' : 'unknown';
  } catch {
    return 'unknown';
  }
}

export interface GitLabCommitCheckDeps {
  baseUrl: string;
  token(repository: string): Promise<string | null | undefined>;
  fetch: typeof fetch;
}

/** GitLab: 404 can mean the commit is absent or the project is invisible; only a visible project makes it missing. */
export async function classifyGitLabCommit(repository: string, sha: string, deps: GitLabCommitCheckDeps): Promise<CommitCheck> {
  try {
    const token = await deps.token(repository);
    if (!token) return 'unknown';
    const headers = { accept: 'application/json', 'private-token': token };
    const base = `${deps.baseUrl.replace(/\/+$/, '')}/api/v4/projects/${encodeURIComponent(repository)}`;
    const commit = await deps.fetch(`${base}/repository/commits/${encodeURIComponent(sha)}`, { headers, signal: AbortSignal.timeout(5_000), redirect: 'error' });
    if (commit.ok) return 'found';
    if (commit.status !== 404 && commit.status !== 422) return 'unknown';
    const project = await deps.fetch(base, { headers, signal: AbortSignal.timeout(5_000), redirect: 'error' });
    return project.ok ? 'missing' : 'unknown';
  } catch {
    return 'unknown';
  }
}

let checkerOverride: ((repository: string, sha: string, provider?: 'github' | 'gitlab') => Promise<CommitCheck>) | null = null;

/** Test hook: replaces the lookup for every report until reset with null. */
export function setCommitCheckerForTests(checker: ((repository: string, sha: string, provider?: 'github' | 'gitlab') => Promise<CommitCheck>) | null): void {
  checkerOverride = checker;
}

export interface CommitIdentity {
  provider?: string | null;
  host?: string | null;
}

/** Checks a reported commit with the repository's team credential (INV-1677, INV-3494). */
export async function checkReportedCommit(
  prisma: DatabaseClient,
  repository: string,
  sha: string,
  identity?: CommitIdentity,
  options: { fetch?: typeof fetch; env?: NodeJS.ProcessEnv } = {},
): Promise<CommitCheck> {
  const provider = normalizeCodeHostProvider(identity?.provider) ?? 'github';
  if (checkerOverride) return checkerOverride(repository, sha, provider);
  const fetchImpl = options.fetch ?? fetch;
  if (provider === 'gitlab') {
    const host = normalizeCodeHostHost(identity?.host);
    if (!host) return 'unknown';
    const access = await resolveGitLabAccessForRepo(prisma, repository, host, options.env ?? process.env).catch(() => null);
    if (!access) return 'unknown';
    return classifyGitLabCommit(repository, sha, {
      baseUrl: access.baseUrl,
      token: async () => access.token,
      fetch: fetchImpl,
    });
  }
  return classifyCommit(repository, sha, {
    async token(repo) {
      const resolved = await resolveGitHubToken(prisma, repo, { app: await instanceAppTokenSource(prisma) });
      return resolved?.token ?? null;
    },
    fetch: fetchImpl,
  });
}
