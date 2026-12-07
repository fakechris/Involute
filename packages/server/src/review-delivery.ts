import type { Prisma, PrismaClient } from '@prisma/client';

import { loadPullRequests } from './pull-requests.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/**
 * What work in Review carries for the person who reviews it (INV-2813): a
 * finished agent run, a commit or pull request, and whether it merged. The
 * board shows it as icons on each In Review card, so missing pieces stand out
 * without opening the work. Null for work in any other state.
 */
export interface ReviewDelivery {
  /** A run on it has completed. */
  completedRun: boolean;
  /** A run named a commit or a pull request, or a pull request is linked. */
  commit: boolean;
  /** One of its pull requests has merged. */
  merged: boolean;
}

export async function loadReviewDeliveries(prisma: DatabaseClient, ids: readonly string[]): Promise<Map<string, ReviewDelivery | null>> {
  const result = new Map<string, ReviewDelivery | null>(ids.map((id) => [id, null]));
  if (ids.length === 0) return result;
  const inReview = await prisma.issue.findMany({
    where: { id: { in: [...ids] }, state: { type: 'REVIEW' } },
    select: { id: true, repository: true },
  });
  if (inReview.length === 0) return result;
  const reviewIds = inReview.map((work) => work.id);
  const [runs, pullRequests] = await Promise.all([
    prisma.workRun.findMany({
      where: { workId: { in: reviewIds }, OR: [{ status: 'COMPLETED' }, { commitSha: { not: null } }, { pullRequestNumber: { not: null } }] },
      select: { workId: true, status: true, commitSha: true, pullRequestNumber: true },
    }),
    loadPullRequests(prisma, inReview),
  ]);
  for (const work of inReview) {
    const own = runs.filter((run) => run.workId === work.id);
    const prs = pullRequests.get(work.id) ?? [];
    result.set(work.id, {
      completedRun: own.some((run) => run.status === 'COMPLETED'),
      commit: own.some((run) => Boolean(run.commitSha) || run.pullRequestNumber !== null) || prs.length > 0,
      merged: prs.some((pr) => pr.state === 'MERGED'),
    });
  }
  return result;
}

/** One read for every Issue.reviewDelivery asked in the same tick (a board asks for hundreds). */
export function reviewDeliveryBatcher(prisma: DatabaseClient) {
  let pending: Array<{ id: string; resolve: (value: ReviewDelivery | null) => void; reject: (error: unknown) => void }> = [];
  return (id: string): Promise<ReviewDelivery | null> =>
    new Promise((resolve, reject) => {
      pending.push({ id, resolve, reject });
      if (pending.length > 1) return;
      queueMicrotask(() => {
        const batch = pending;
        pending = [];
        loadReviewDeliveries(prisma, [...new Set(batch.map((item) => item.id))]).then(
          (map) => batch.forEach((item) => item.resolve(map.get(item.id) ?? null)),
          (error: unknown) => batch.forEach((item) => item.reject(error)),
        );
      });
    });
}
