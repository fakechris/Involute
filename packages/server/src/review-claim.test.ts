import type { Issue, Team, User } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { CLAIMED_IN_REVIEW_REASON, claimWork } from './claim-service.ts';
import { WORK_ALREADY_CLAIMED_MESSAGE, WORK_NOT_READY_REVIEW_MESSAGE, WORK_NOT_READY_REVIEW_RUN_IN_MESSAGE } from './errors.ts';
import { createIssue } from './issue-service.ts';
import { reportRun } from './run-service-report.ts';

loadProjectEnvironment();
const prisma = new PrismaClient();

// INV-2348: an agent opened its pull request before claiming the work; the
// webhook moved the work to In Review, where nothing could be claimed and the
// late-run rule (INV-1704) only admits an agent that held a claim. The run
// could never be recorded (lumenbox INV-2314 / PR #917).
describe('work a pull request moved to Review before anyone claimed it (INV-2348)', () => {
  let team: Team;
  let admin: User;
  let agent: User;
  let other: User;
  let work: Issue;
  const as = (user: User) => ({ actorId: user.id, actorKind: 'AGENT' as const, surface: 'mcp' as const });

  async function moveToReview(sourcePrId: string | null) {
    const review = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type: 'REVIEW' } });
    work = await prisma.issue.update({ where: { id: work.id }, data: { stateId: review.id, stateSourcePrId: sourcePrId } });
  }
  const stateType = async () => (await prisma.issue.findUniqueOrThrow({ where: { id: work.id }, include: { state: true } })).state.type;

  beforeEach(async () => {
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    agent = await prisma.user.create({ data: { email: 'doer@agents.local', name: 'Doer', actorKind: 'AGENT', ownerId: admin.id } });
    other = await prisma.user.create({ data: { email: 'other@agents.local', name: 'Other', actorKind: 'AGENT', ownerId: admin.id } });
    for (const user of [agent, other]) await prisma.teamMembership.create({ data: { teamId: team.id, userId: user.id, role: 'EDITOR' } });
    const ready = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type: 'UNSTARTED' } });
    work = await createIssue(prisma, { teamId: team.id, title: 'Export button', stateId: ready.id, assigneeId: admin.id, acceptance: 'exports' });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('can be claimed there, stays In Review, and takes the completed run', async () => {
    await moveToReview('pr-917');
    const { claimToken } = await claimWork(prisma, work.id, {}, as(agent));
    expect(await stateType()).toBe('REVIEW');
    const audit = await prisma.workAudit.findFirst({ where: { workId: work.id }, orderBy: { createdAt: 'desc' } });
    expect(audit?.reason).toBe(CLAIMED_IN_REVIEW_REASON);

    const { run } = await reportRun(prisma, { workId: work.id, status: 'completed', summary: 'Export added.', claimToken, followups: { noneReason: 'none' } }, as(agent));
    expect(run.status).toBe('COMPLETED');
    expect(await stateType()).toBe('REVIEW');

    // Its run is in: the next claim waits for the person's review.
    await expect(claimWork(prisma, work.id, {}, as(other))).rejects.toThrow(WORK_NOT_READY_REVIEW_RUN_IN_MESSAGE);
  });

  it('is refused when a person, not a pull request, put the work in Review', async () => {
    await moveToReview(null);
    await expect(claimWork(prisma, work.id, {}, as(agent))).rejects.toThrow(WORK_NOT_READY_REVIEW_MESSAGE);
  });

  it('is refused while someone else holds it', async () => {
    await moveToReview('pr-917');
    await claimWork(prisma, work.id, {}, as(other));
    await expect(claimWork(prisma, work.id, {}, as(agent))).rejects.toThrow(WORK_ALREADY_CLAIMED_MESSAGE);
  });
});
