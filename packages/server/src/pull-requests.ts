import type { Prisma, PrismaClient } from '@prisma/client';
import {
  mergeRequestUrl,
  parseCodeHostEvidenceUrl,
  resolveCodeHostIdentity,
  type CodeHostProvider,
} from '@lumenopen/involute-shared';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/**
 * The pull requests a work item names (INV-1703), one entry per PR. Two
 * sources say a PR belongs to the work: evidence pointing at a GitHub pull
 * request or GitLab merge request URL — the webhook writes one when the PR
 * opens and another when it merges — and a run bound to `pullRequestNumber`.
 * They are folded into one entry per PR: merged when any evidence says
 * "(Merged in <sha>)", open when only the opening is known, linked when only
 * a run names it. GitLab merge requests are listed here too (INV-3494).
 */

export type PullRequestState = 'MERGED' | 'OPEN' | 'LINKED';

export interface PullRequestSummary {
  repository: string;
  number: number;
  url: string;
  title: string | null;
  state: PullRequestState;
  mergeSha: string | null;
  updatedAt: Date;
}

const SUMMARY = /^(?:GitHub PR #\d+|GitLab MR !\d+): (.*?)(?: \(Merged(?: in ([0-9a-f]{7,40}))?\))?$/;

interface EvidenceRow {
  url: string;
  summary: string | null;
  createdAt: Date;
  retractedAt: Date | null;
}

interface RunRow {
  repository: string | null;
  pullRequestNumber: number | null;
  updatedAt: Date;
}

export interface PullRequestIdentity {
  repositoryProvider?: string | null | undefined;
  repositoryHost?: string | null | undefined;
}

export function summarizePullRequests(
  workRepository: string | null,
  runs: RunRow[],
  evidence: EvidenceRow[],
  identity: PullRequestIdentity = {},
): PullRequestSummary[] {
  const workIdentity = resolveCodeHostIdentity({
    repository: workRepository,
    repositoryProvider: identity.repositoryProvider,
    repositoryHost: identity.repositoryHost,
  });
  const fallback: { provider: CodeHostProvider; host: string } = workIdentity
    ? { provider: workIdentity.provider, host: workIdentity.host }
    : { provider: 'github', host: 'github.com' };
  const byKey = new Map<string, PullRequestSummary>();
  const entry = (
    repository: string,
    number: number,
    at: Date,
    hostIdentity: { provider: CodeHostProvider; host: string },
    url?: string,
  ): PullRequestSummary => {
    const key = `${hostIdentity.provider}|${hostIdentity.host.toLowerCase()}|${repository.toLowerCase()}#${number}`;
    let found = byKey.get(key);
    if (!found) {
      found = {
        repository,
        number,
        url: url ?? mergeRequestUrl({ provider: hostIdentity.provider, host: hostIdentity.host, path: repository }, number),
        title: null,
        state: 'LINKED',
        mergeSha: null,
        updatedAt: at,
      };
      byKey.set(key, found);
    }
    if (at > found.updatedAt) found.updatedAt = at;
    return found;
  };
  for (const item of evidence) {
    if (item.retractedAt) continue;
    const ref = parseCodeHostEvidenceUrl(item.url);
    if (!ref || ref.type !== 'pr') continue;
    const pr = entry(ref.repository, Number(ref.id), item.createdAt, { provider: ref.provider, host: ref.host }, ref.url);
    const parsed = item.summary ? SUMMARY.exec(item.summary.trim()) : null;
    if (parsed?.[1] && !pr.title) pr.title = parsed[1];
    const merged = Boolean(item.summary && /\(Merged(?: in [0-9a-f]{7,40})?\)$/.test(item.summary.trim()));
    if (merged) {
      pr.state = 'MERGED';
      pr.mergeSha = parsed?.[2] ?? pr.mergeSha;
    } else if (pr.state === 'LINKED') {
      pr.state = 'OPEN';
    }
  }
  for (const run of runs) {
    const repository = run.repository ?? workRepository;
    if (!repository || !run.pullRequestNumber) continue;
    entry(repository, run.pullRequestNumber, run.updatedAt, fallback);
  }
  return [...byKey.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.number - a.number);
}

export async function loadPullRequests(
  prisma: DatabaseClient,
  works: Array<{ id: string; repository: string | null; repositoryProvider?: string | null; repositoryHost?: string | null }>,
): Promise<Map<string, PullRequestSummary[]>> {
  const ids = works.map((work) => work.id);
  const result = new Map<string, PullRequestSummary[]>(ids.map((id) => [id, []]));
  if (!ids.length) return result;
  const [evidence, runs] = await Promise.all([
    prisma.workEvidence.findMany({
      where: {
        workId: { in: ids },
        retractedAt: null,
        OR: [{ url: { contains: '/pull/' } }, { url: { contains: '/merge_requests/' } }],
      },
      select: { workId: true, url: true, summary: true, createdAt: true, retractedAt: true },
    }),
    prisma.workRun.findMany({ where: { workId: { in: ids }, pullRequestNumber: { not: null } }, select: { workId: true, repository: true, pullRequestNumber: true, updatedAt: true } }),
  ]);
  for (const work of works) {
    result.set(
      work.id,
      summarizePullRequests(
        work.repository,
        runs.filter((run) => run.workId === work.id),
        evidence.filter((item) => item.workId === work.id),
        { repositoryProvider: work.repositoryProvider, repositoryHost: work.repositoryHost },
      ),
    );
  }
  return result;
}

/**
 * One read for every Issue.pullRequests asked in the same tick (a board asks
 * for hundreds), instead of one per card.
 */
export function pullRequestBatcher(prisma: DatabaseClient) {
  let pending: Array<{
    work: { id: string; repository: string | null; repositoryProvider?: string | null; repositoryHost?: string | null };
    resolve: (value: PullRequestSummary[]) => void;
    reject: (error: unknown) => void;
  }> = [];
  return (work: { id: string; repository: string | null; repositoryProvider?: string | null; repositoryHost?: string | null }): Promise<PullRequestSummary[]> =>
    new Promise((resolve, reject) => {
      pending.push({ work, resolve, reject });
      if (pending.length > 1) return;
      queueMicrotask(() => {
        const batch = pending;
        pending = [];
        loadPullRequests(prisma, batch.map((item) => item.work)).then(
          (map) => batch.forEach((item) => item.resolve(map.get(item.work.id) ?? [])),
          (error: unknown) => batch.forEach((item) => item.reject(error)),
        );
      });
    });
}
