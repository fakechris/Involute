import type { Issue, Team, User } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { sweepExpiredClaims } from './claim-expiry.ts';
import { claimWork } from './claim-service.ts';
import { createIssue } from './issue-service.ts';
import { reportRun } from './run-service-report.ts';

loadProjectEnvironment();
const prisma = new PrismaClient();

describe('expired claims are swept (INV-991)', () => {
  let team: Team;
  let admin: User;
  let agent: User;
  let owner: User;
  let work: Issue;
  const asAgent = () => ({ actorId: agent.id, actorKind: 'AGENT' as const, surface: 'mcp' as const });

  beforeEach(async () => {
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    owner = await prisma.user.create({ data: { email: 'owner@example.com', name: 'Owner', actorKind: 'HUMAN' } });
    agent = await prisma.user.create({ data: { email: 'bot@agents.local', name: 'Bot', actorKind: 'AGENT', ownerId: owner.id } });
    await prisma.teamMembership.create({ data: { teamId: team.id, userId: agent.id, role: 'EDITOR' } });
    const ready = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type: 'UNSTARTED' } });
    work = await createIssue(prisma, { teamId: team.id, title: 'Silent agent', stateId: ready.id, assigneeId: admin.id, acceptance: 'done' });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('releases the lease, fails its run, returns the work to Ready and tells owner, holder and its owner', async () => {
    const { claimToken } = await claimWork(prisma, work.id, {}, asAgent());
    const { run } = await reportRun(prisma, { workId: work.id, status: 'running', summary: 'working', claimToken }, asAgent());
    expect((await prisma.issue.findUniqueOrThrow({ where: { id: work.id }, include: { state: true } })).state.type).toBe('STARTED');
    const past = new Date(Date.now() - 30 * 60_000);
    await prisma.workClaim.update({ where: { workId: work.id }, data: { leaseUntil: past } });

    expect(await sweepExpiredClaims(prisma)).toBe(1);

    expect(await prisma.workClaim.count({ where: { workId: work.id } })).toBe(0);
    expect(await prisma.workRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ status: 'FAILED' });
    expect((await prisma.workRun.findUniqueOrThrow({ where: { id: run.id } })).summary).toMatch(/Lease expired 30 min ago/);
    const after = await prisma.issue.findUniqueOrThrow({ where: { id: work.id }, include: { state: true } });
    expect(after.state.type).toBe('UNSTARTED');
    expect(after.revision).toBeGreaterThan(work.revision);
    const audit = await prisma.workAudit.findFirstOrThrow({ where: { workId: work.id }, orderBy: { createdAt: 'desc' } });
    expect(audit.reason).toMatch(/Lease expired/);
    const event = await prisma.eventOutbox.findFirstOrThrow({ where: { type: 'work.claim_expired' } });
    expect((event.payload as { data: { expiredActorId: string; closedRuns: number; returnedToReady: boolean } }).data).toMatchObject({ expiredActorId: agent.id, closedRuns: 1, returnedToReady: true });
    const notified = await prisma.notification.findMany({ where: { type: 'work.claim_expired' } });
    expect(notified.map((note) => note.userId).sort()).toEqual([admin.id, agent.id, owner.id].sort());
    expect(notified[0]!.payload).toMatchObject({ identifier: work.identifier, overdueMinutes: 30 });

    // Nothing left to sweep; the agent's old run is dead; the work can be claimed again.
    expect(await sweepExpiredClaims(prisma)).toBe(0);
    await expect(reportRun(prisma, { workId: work.id, runId: run.id, status: 'running', summary: 'back', claimToken }, asAgent())).rejects.toThrow();
    await expect(claimWork(prisma, work.id, {}, asAgent())).resolves.toBeTruthy();
  });

  it('leaves live leases alone and keeps a Review state a PR already reached', async () => {
    await claimWork(prisma, work.id, {}, asAgent());
    expect(await sweepExpiredClaims(prisma)).toBe(0);
    expect(await prisma.workClaim.count({ where: { workId: work.id } })).toBe(1);

    const review = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type: 'REVIEW' } });
    await prisma.issue.update({ where: { id: work.id }, data: { stateId: review.id } });
    await prisma.workClaim.update({ where: { workId: work.id }, data: { leaseUntil: new Date(Date.now() - 60_000) } });
    expect(await sweepExpiredClaims(prisma)).toBe(1);
    expect((await prisma.issue.findUniqueOrThrow({ where: { id: work.id }, include: { state: true } })).state.type).toBe('REVIEW');
    expect(await prisma.workClaim.count({ where: { workId: work.id } })).toBe(0);
  });

  describe('the same agent coming back picks its run up again (INV-2333)', () => {
    const lapse = async (minutes = 7 * 60) => {
      await prisma.workClaim.update({ where: { workId: work.id }, data: { leaseUntil: new Date(Date.now() - minutes * 60_000) } });
      expect(await sweepExpiredClaims(prisma)).toBe(1);
    };

    it('reopens the run the sweep failed, under a new token, and audits the gap', async () => {
      const first = await claimWork(prisma, work.id, {}, asAgent());
      const { run } = await reportRun(prisma, { workId: work.id, status: 'running', summary: 'halfway', claimToken: first.claimToken }, asAgent());
      await lapse();
      expect((await prisma.workRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe('FAILED');

      const back = await claimWork(prisma, work.id, {}, asAgent());

      expect(back.resumedRun).toMatchObject({ id: run.id, publicId: run.publicId });
      expect(back.resumedRun!.lapsedMinutes).toBeGreaterThanOrEqual(0);
      expect(back.claimToken).not.toBe(first.claimToken);
      const reopened = await prisma.workRun.findUniqueOrThrow({ where: { id: run.id } });
      expect(reopened).toMatchObject({ status: 'RUNNING', endedAt: null, executionRevokedAt: null, claimId: back.claim.id });
      const audit = await prisma.workAudit.findFirstOrThrow({ where: { workId: work.id }, orderBy: { createdAt: 'desc' } });
      expect(audit.reason).toMatch(new RegExp(`${run.publicId} resumed by the same agent`));

      // The old token is dead; the new one finishes the same run.
      await expect(reportRun(prisma, { workId: work.id, status: 'running', claimToken: first.claimToken }, asAgent())).rejects.toThrow();
      const done = await reportRun(prisma, { workId: work.id, status: 'completed', summary: 'finished', claimToken: back.claimToken, followups: { noneReason: 'nothing left' } }, asAgent());
      expect(done.run.id).toBe(run.id);
      expect(await prisma.workRun.count({ where: { workId: work.id } })).toBe(1);
    });

    it('resumes a run still open under its own expired claim, before any sweep', async () => {
      const first = await claimWork(prisma, work.id, {}, asAgent());
      const { run } = await reportRun(prisma, { workId: work.id, status: 'running', claimToken: first.claimToken }, asAgent());
      await prisma.workClaim.update({ where: { workId: work.id }, data: { leaseUntil: new Date(Date.now() - 60_000) } });

      const back = await claimWork(prisma, work.id, {}, asAgent());

      expect(back.resumedRun?.id).toBe(run.id);
      expect((await prisma.workRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe('RUNNING');
    });

    it('leaves the run failed when another agent takes the work', async () => {
      const first = await claimWork(prisma, work.id, {}, asAgent());
      const { run } = await reportRun(prisma, { workId: work.id, status: 'running', claimToken: first.claimToken }, asAgent());
      await lapse();
      const other = await prisma.user.create({ data: { email: 'other@agents.local', name: 'Other', actorKind: 'AGENT', ownerId: owner.id } });
      await prisma.teamMembership.create({ data: { teamId: team.id, userId: other.id, role: 'EDITOR' } });

      const taken = await claimWork(prisma, work.id, {}, { actorId: other.id, actorKind: 'AGENT', surface: 'mcp' });

      expect(taken.resumedRun).toBeNull();
      expect((await prisma.workRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe('FAILED');
    });

    it('starts a new run when the contract changed meanwhile, or the gap is past 72 hours', async () => {
      const first = await claimWork(prisma, work.id, {}, asAgent());
      const { run } = await reportRun(prisma, { workId: work.id, status: 'running', claimToken: first.claimToken }, asAgent());
      await lapse();
      await prisma.issue.update({ where: { id: work.id }, data: { acceptance: 'a different contract' } });
      expect((await claimWork(prisma, work.id, {}, asAgent())).resumedRun).toBeNull();
      expect((await prisma.workRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe('FAILED');
    });

    it('does not resume after the 72-hour window', async () => {
      const first = await claimWork(prisma, work.id, {}, asAgent());
      const { run } = await reportRun(prisma, { workId: work.id, status: 'running', claimToken: first.claimToken }, asAgent());
      await lapse();
      await prisma.workRun.update({ where: { id: run.id }, data: { endedAt: new Date(Date.now() - 73 * 60 * 60_000) } });
      expect((await claimWork(prisma, work.id, {}, asAgent())).resumedRun).toBeNull();
    });
  });
});
