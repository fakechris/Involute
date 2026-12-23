import type { Issue, Team, User } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { claimWork } from './claim-service.ts';
import { classifyCommit, setCommitCheckerForTests, type CommitCheck } from './commit-check.ts';
import { createIssue } from './issue-service.ts';
import { reportRun } from './run-service-report.ts';

loadProjectEnvironment();
const prisma = new PrismaClient();
const SHA = '5d2f62bedcf933a260d34c726e0f2e4505c894c4';

function githubAnswers(commitStatus: number, repoStatus = 200) {
  return vi.fn(async (url: string | URL | Request) => {
    const path = String(url);
    return new Response('{}', { status: path.includes('/commits/') ? commitStatus : repoStatus });
  }) as unknown as typeof fetch;
}

describe('classifyCommit (INV-2334)', () => {
  const token = async () => 'tok';

  it('found when GitHub returns the commit', async () => {
    expect(await classifyCommit('o/r', SHA, { token, fetch: githubAnswers(200) })).toBe('found');
  });

  it('missing only when the repository is visible and the commit is not in it', async () => {
    expect(await classifyCommit('o/r', SHA, { token, fetch: githubAnswers(404, 200) })).toBe('missing');
    expect(await classifyCommit('o/r', SHA, { token, fetch: githubAnswers(422, 200) })).toBe('missing');
  });

  it('unknown when the credential cannot see the repository, GitHub refuses, fails, or there is no credential', async () => {
    expect(await classifyCommit('o/r', SHA, { token, fetch: githubAnswers(404, 404) })).toBe('unknown');
    expect(await classifyCommit('o/r', SHA, { token, fetch: githubAnswers(403) })).toBe('unknown');
    expect(await classifyCommit('o/r', SHA, { token, fetch: vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch })).toBe('unknown');
    const unused = githubAnswers(200);
    expect(await classifyCommit('o/r', SHA, { token: async () => null, fetch: unused })).toBe('unknown');
    expect(unused).not.toHaveBeenCalled();
  });

  it('asks GitHub with the credential, for the right repository and commit', async () => {
    const fetchMock = githubAnswers(200);
    await classifyCommit('fakechris/Involute', SHA, { token, fetch: fetchMock });
    const [url, init] = (fetchMock as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(url).toBe(`https://api.github.com/repos/fakechris/Involute/commits/${SHA}`);
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });
});

describe('run_report checks the reported commit (INV-2334)', () => {
  let team: Team;
  let agent: User;
  let work: Issue;
  const asAgent = () => ({ actorId: agent.id, actorKind: 'AGENT' as const, surface: 'mcp' as const });
  const answer = (result: CommitCheck) => setCommitCheckerForTests(async () => result);

  beforeEach(async () => {
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    const owner = await prisma.user.create({ data: { email: 'owner@example.com', name: 'Owner', actorKind: 'HUMAN' } });
    agent = await prisma.user.create({ data: { email: 'bot@agents.local', name: 'Bot', actorKind: 'AGENT', ownerId: owner.id } });
    await prisma.teamMembership.create({ data: { teamId: team.id, userId: agent.id, role: 'EDITOR' } });
    const ready = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type: 'UNSTARTED' } });
    work = await createIssue(prisma, { teamId: team.id, title: 'Ship it', stateId: ready.id, assigneeId: admin.id, acceptance: 'done' });
    work = await prisma.issue.update({ where: { id: work.id }, data: { repository: 'fakechris/Involute' } });
  });
  afterEach(() => setCommitCheckerForTests(null));
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('refuses a commit GitHub says is not in the repository, and records nothing', async () => {
    answer('missing');
    const { claimToken } = await claimWork(prisma, work.id, {}, asAgent());
    await expect(reportRun(prisma, { workId: work.id, status: 'running', commitSha: SHA, claimToken }, asAgent()))
      .rejects.toThrow(`Commit ${SHA} is not in fakechris/Involute on GitHub`);
    expect(await prisma.workRun.count({ where: { workId: work.id } })).toBe(0);
  });

  it('records a commit it could not check, and says so', async () => {
    answer('unknown');
    const { claimToken } = await claimWork(prisma, work.id, {}, asAgent());
    const reported = await reportRun(prisma, { workId: work.id, status: 'running', commitSha: SHA, claimToken }, asAgent());
    expect(reported.commitUnverified).toBe(true);
    expect(reported.run.commitSha).toBe(SHA);
  });

  it('records a commit GitHub has, and a report without a commit is not checked', async () => {
    const checker = vi.fn(async () => 'found' as const);
    setCommitCheckerForTests(checker);
    const { claimToken } = await claimWork(prisma, work.id, {}, asAgent());
    const first = await reportRun(prisma, { workId: work.id, status: 'running', summary: 'start', claimToken }, asAgent());
    expect(first.commitUnverified).toBe(false);
    expect(checker).not.toHaveBeenCalled();
    const second = await reportRun(prisma, { workId: work.id, status: 'running', commitSha: SHA, claimToken }, asAgent());
    expect(second.commitUnverified).toBe(false);
    expect(checker).toHaveBeenCalledWith('fakechris/Involute', SHA, 'github');
  });
});
