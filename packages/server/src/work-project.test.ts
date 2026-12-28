import type { Issue, PrismaClient, Team, User } from '@prisma/client';
import { PrismaClient as PrismaClientConstructor } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { startServer, type StartedServer } from './index.ts';
import { createIssue } from './issue-service.ts';
import { createSession } from './session.js';
import { loadWorkProjects } from './work-project.ts';
import { writeActorFromViewer } from './work-service.ts';

// INV-1918: a project without a repository is found through the hierarchy, and
// INV-791: work moves to another project from the editor.
loadProjectEnvironment();
const prisma: PrismaClient = new PrismaClientConstructor();

describe('the project work sits under', () => {
  let team: Team;
  let human: User;
  let server: StartedServer;
  let bound: Issue;
  let unbound: Issue;
  let milestone: Issue;
  let deep: Issue;

  beforeAll(async () => { await prisma.$connect(); });
  afterAll(async () => { await resetAndSeed(prisma); await prisma.$disconnect(); });
  beforeEach(async () => {
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    human = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    server = await startServer({ allowAdminFallback: true, prisma, authToken: 'unused-static-token', port: 0 });
    const actor = writeActorFromViewer(human, 'test');
    const add = (input: Partial<Parameters<typeof createIssue>[1]> & { title: string }) =>
      createIssue(prisma, { teamId: team.id, commitmentStatus: 'COMMITTED', acceptance: 'a', ...input }, actor);
    bound = await add({ title: 'Shop', kind: 'PROJECT', repository: 'acme/shop' });
    unbound = await add({ title: 'Loyalty programme', kind: 'PROJECT' });
    milestone = await add({ title: 'Points', kind: 'MILESTONE', parentId: unbound.id });
    const epic = await add({ title: 'Earning', kind: 'EPIC', parentId: milestone.id });
    const issue = await add({ title: 'Earn on refund', parentId: epic.id });
    const sub = await add({ title: 'Partial refund', parentId: issue.id });
    // Five levels below the project: deeper than a fixed chain of parents would look.
    deep = await add({ title: 'Rounding', parentId: sub.id });
  });
  afterEach(async () => { await server.stop(); });

  async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const session = await createSession(prisma, human.id, 3600);
    const response = await fetch(`${server.url}/graphql`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `involute_session=${session.token}` }, body: JSON.stringify({ query, variables }) });
    const body = await response.json() as { data: T; errors?: unknown };
    expect(body.errors, JSON.stringify(body.errors)).toBeUndefined();
    return body.data;
  }
  const titles = async (filter: Record<string, unknown>) =>
    (await gql<{ issues: { nodes: Array<{ title: string }> } }>('query($filter: IssueFilter) { issues(first: 50, filter: $filter) { nodes { title } } }', { filter }))
      .issues.nodes.map((node) => node.title).sort();
  const move = (id: string, input: Record<string, unknown>) =>
    gql<{ issueUpdate: { success: boolean; message: string | null } }>('mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success message } }', { id, input })
      .then((data) => data.issueUpdate);

  it('filters to a project without a repository, and to any item, at every depth', async () => {
    expect(await titles({ under: unbound.identifier })).toEqual(['Earn on refund', 'Earning', 'Loyalty programme', 'Partial refund', 'Points', 'Rounding']);
    expect(await titles({ under: unbound.id, kind: 'MILESTONE' })).toEqual(['Points']);
    expect(await titles({ and: [{ under: milestone.identifier }], kind: 'ISSUE' })).toEqual(['Earn on refund', 'Partial refund', 'Rounding']);
    expect(await titles({ under: 'INV-99999' })).toEqual([]);
    const counts = await gql<{ issueStateCounts: Array<{ count: number }> }>('query($filter: IssueFilter) { issueStateCounts(filter: $filter) { stateId count } }', { filter: { under: unbound.identifier } });
    expect(counts.issueStateCounts.reduce((sum, row) => sum + row.count, 0)).toBe(6);
  });

  it('offers a member of two teams only the projects of the team asked for', async () => {
    const other = await prisma.team.create({ data: { key: 'OPS', name: 'Platform', states: { create: { name: 'Backlog', type: 'BACKLOG', position: 0 } } } });
    const member = await prisma.user.create({ data: { email: 'member@example.test', name: 'Member' } });
    await prisma.teamMembership.createMany({ data: [team.id, other.id].map((teamId) => ({ teamId, userId: member.id, role: 'EDITOR' as const })) });
    await createIssue(prisma, { teamId: other.id, commitmentStatus: 'COMMITTED', acceptance: 'a', title: 'Order service', kind: 'PROJECT', repository: 'acme/orders' }, writeActorFromViewer(human, 'test'));
    // An administrator reads every team, so only a member shows the difference.
    human = member;
    const data = await gql<{ projectSummary: { projects: Array<{ name: string }>; projectsWithoutRepository: Array<{ name: string }> } }>(
      'query($team: TeamFilter) { projectSummary(teamFilter: $team) { projects { name } projectsWithoutRepository { name } } }',
      { team: { key: { eq: team.key } } },
    );
    const names = [...data.projectSummary.projects, ...data.projectSummary.projectsWithoutRepository].map((project) => project.name);
    expect(names).toContain('Loyalty programme');
    expect(names).not.toContain('Order service');
  });

  it('names the project on each item and counts its work in the project list', async () => {
    const data = await gql<{
      issues: { nodes: Array<{ title: string; workProject: { title: string; repository: string | null } | null }> };
      projectSummary: { projectsWithoutRepository: Array<{ name: string; totalCount: number }> };
    }>('query { issues(first: 50, filter: { commitmentStatus: COMMITTED }) { nodes { title workProject { title repository } } } projectSummary { projectsWithoutRepository { name totalCount } } }');
    const byTitle = new Map(data.issues.nodes.map((node) => [node.title, node.workProject]));
    expect(byTitle.get('Rounding')).toEqual({ title: 'Loyalty programme', repository: null });
    expect(byTitle.get('Loyalty programme')).toEqual({ title: 'Loyalty programme', repository: null });
    expect(byTitle.get('Shop')).toEqual({ title: 'Shop', repository: 'acme/shop' });
    expect(data.projectSummary.projectsWithoutRepository).toContainEqual({ name: 'Loyalty programme', totalCount: 6 });
  });

  it('leaves out a project the reader may not see', async () => {
    const seen = await loadWorkProjects(prisma, [deep], { id: { not: unbound.id } });
    expect(seen.has(deep.id)).toBe(false);
  });

  it('counts bugs under the project they sit in when there is no repository', async () => {
    const actor = writeActorFromViewer(human, 'test');
    const bug = await prisma.issueLabel.findFirst({ where: { name: { equals: 'Bug', mode: 'insensitive' } } }) ?? await prisma.issueLabel.create({ data: { name: 'Bug' } });
    const file = (title: string, parentId: string, repository?: string) =>
      createIssue(prisma, { teamId: team.id, title, parentId, commitmentStatus: 'COMMITTED', acceptance: 'a', labelIds: [bug.id], ...(repository ? { repository } : {}) }, actor);
    await file('Points lost', milestone.id);
    await file('Cart empties', bound.id, 'acme/shop');
    const { bugSummary } = await gql<{ bugSummary: { byRepository: unknown[] } }>('query { bugSummary { byRepository { repository project { identifier title } openCount closedCount } } }');
    expect(bugSummary.byRepository).toEqual([
      { repository: 'acme/shop', project: null, openCount: 1, closedCount: 0 },
      { repository: null, project: { identifier: unbound.identifier, title: 'Loyalty programme' }, openCount: 1, closedCount: 0 },
    ]);
  });

  it('moves work to a project named by its identifier, there and back, with its sub-issues', async () => {
    const parent = await prisma.issue.findFirstOrThrow({ where: { title: 'Earn on refund' } });
    const place = async (id: string) => prisma.issue.findUniqueOrThrow({ where: { id }, select: { parentId: true, repository: true, repositoryHost: true } });

    expect(await move(parent.id, { parentId: bound.identifier, repository: 'acme/shop', cascadeRepository: true })).toEqual({ success: true, message: null });
    expect(await place(parent.id)).toEqual({ parentId: bound.id, repository: 'acme/shop', repositoryHost: bound.repositoryHost });
    expect((await place(deep.id)).repository).toBe('acme/shop');
    const links = await prisma.workLink.findMany({ where: { type: 'CONTAINS', toId: parent.id }, select: { fromId: true } });
    expect(links).toEqual([{ fromId: bound.id }]);

    expect(await move(parent.id, { parentId: unbound.identifier, repository: null, cascadeRepository: true })).toEqual({ success: true, message: null });
    expect(await place(parent.id)).toEqual({ parentId: unbound.id, repository: null, repositoryHost: null });
    expect((await place(deep.id)).repository).toBeNull();
  });

  it('moves work from another code host into a project saved before hosts were recorded', async () => {
    const actor = writeActorFromViewer(human, 'test');
    const hosted = await createIssue(prisma, { teamId: team.id, commitmentStatus: 'COMMITTED', acceptance: 'a', title: 'Warehouse', kind: 'PROJECT', repository: 'group/warehouse', repositoryProvider: 'gitlab', repositoryHost: 'gitlab.example.test' }, actor);
    const issue = await createIssue(prisma, { teamId: team.id, commitmentStatus: 'COMMITTED', acceptance: 'a', title: 'Scan shelves', parentId: hosted.id, repository: 'group/warehouse', repositoryProvider: 'gitlab', repositoryHost: 'gitlab.example.test' }, actor);
    await prisma.issue.update({ where: { id: bound.id }, data: { repositoryProvider: null, repositoryHost: null } });

    expect(await move(issue.id, { parentId: bound.identifier, repository: 'acme/shop', cascadeRepository: true })).toEqual({ success: true, message: null });
    expect(await prisma.issue.findUniqueOrThrow({ where: { id: issue.id }, select: { parentId: true, repository: true, repositoryProvider: true, repositoryHost: true } }))
      .toEqual({ parentId: bound.id, repository: 'acme/shop', repositoryProvider: 'github', repositoryHost: 'github.com' });
  });

  it('says so when the place to move to is not there', async () => {
    const answer = await move(deep.id, { parentId: 'INV-99999' });
    expect(answer.success).toBe(false);
    expect(answer.message).toBeTruthy();
  });
});
