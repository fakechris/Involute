import type { Prisma, PrismaClient } from '@prisma/client';

import { instanceAppTokenSource } from './github-app.js';
import { resolveGitHubToken } from './github-credentials.js';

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

export function commitNotInRepositoryMessage(sha: string, repository: string): string {
  return `Commit ${sha} is not in ${repository} on GitHub. Push it first, then report the full SHA that \`git rev-parse HEAD\` prints — never type or complete one by hand (INV-2334).`;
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

let checkerOverride: ((repository: string, sha: string) => Promise<CommitCheck>) | null = null;

/** Test hook: replaces the GitHub lookup for every report until reset with null. */
export function setCommitCheckerForTests(checker: ((repository: string, sha: string) => Promise<CommitCheck>) | null): void {
  checkerOverride = checker;
}

/** Checks a reported commit with the repository's team credential (INV-1677). */
export async function checkReportedCommit(prisma: DatabaseClient, repository: string, sha: string): Promise<CommitCheck> {
  if (checkerOverride) return checkerOverride(repository, sha);
  return classifyCommit(repository, sha, {
    async token(repo) {
      const resolved = await resolveGitHubToken(prisma, repo, { app: await instanceAppTokenSource(prisma) });
      return resolved?.token ?? null;
    },
    fetch,
  });
}
