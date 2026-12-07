import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { createIssue } from './issue-service.ts';
import { reviewDeliveryBatcher } from './review-delivery.ts';

loadProjectEnvironment();
const prisma = new PrismaClient();

// INV-2813: an In Review card did not say whether the work had a finished run,
// a commit, or a merged pull request; a reviewer opened each one to find out.
describe('what work in Review carries (INV-2813)', () => {
  beforeEach(async () => {
    await resetAndSeed(prisma);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('reads every card asked in one tick together, and only for work in Review', async () => {
    const team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    const review = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type: 'REVIEW' } });
    const started = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type: 'STARTED' } });
    const project = await createIssue(prisma, { teamId: team.id, title: 'acme/app', kind: 'PROJECT', repository: 'acme/app' });
    const work = async (title: string, stateId: string) => createIssue(prisma, { teamId: team.id, title, parentId: project.id, repository: 'acme/app', stateId });
    const complete = await work('Merged with a run', review.id);
    const unmerged = await work('Commit, not merged', review.id);
    const bare = await work('Nothing attached', review.id);
    const elsewhere = await work('Still in progress', started.id);
    const run = (workId: string, data: { status: 'COMPLETED' | 'RUNNING'; commitSha?: string; pullRequestNumber?: number }) =>
      prisma.workRun.create({ data: { workId, publicId: `RUN-${randomUUID()}`, repository: 'acme/app', ...data } });
    await run(complete.id, { status: 'COMPLETED', commitSha: 'a'.repeat(40), pullRequestNumber: 9 });
    await prisma.workEvidence.create({ data: { workId: complete.id, kind: 'PR', url: 'https://github.com/acme/app/pull/9', summary: 'GitHub PR #9: Fix (Merged in abc1234)' } });
    await run(unmerged.id, { status: 'RUNNING', commitSha: 'b'.repeat(40) });
    await run(elsewhere.id, { status: 'COMPLETED' });

    const read = reviewDeliveryBatcher(prisma);
    const [a, b, c, d] = await Promise.all([read(complete.id), read(unmerged.id), read(bare.id), read(elsewhere.id)]);
    expect(a).toEqual({ completedRun: true, commit: true, merged: true });
    expect(b).toEqual({ completedRun: false, commit: true, merged: false });
    expect(c).toEqual({ completedRun: false, commit: false, merged: false });
    expect(d).toBeNull();
  });
});
