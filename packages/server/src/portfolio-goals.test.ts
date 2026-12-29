import { resolveShareScope } from './project-sharing.js';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.js';
import { loadProjectEnvironment } from '../prisma/env.js';
import { createIssue } from './issue-service.js';
import { writeActorFromViewer } from './work-service.js';
import { portfolioGoals, saveGoal } from './portfolio-goals.js';

loadProjectEnvironment();
const prisma = new PrismaClient();
beforeEach(async () => { await resetAndSeed(prisma); });
afterAll(async () => { await resetAndSeed(prisma); await prisma.$disconnect(); });

it('reports live blockers across projects, discards stale forecasts and hides a goal after partial access loss', async () => {
  const viewer = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
  const ctx = { prisma, viewer, authMode: 'session' as const };
  const team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
  const add = (title: string, parentId?: string) => createIssue(prisma, {
    title, acceptance: 'Ready', teamId: team.id, commitmentStatus: 'COMMITTED', assigneeId: viewer.id,
    ...(parentId ? { parentId, kind: 'ISSUE' as const } : { kind: 'PROJECT' as const }),
  }, writeActorFromViewer(viewer));
  const a = await add('Shipping');
  const b = await add('Billing');
  const from = await add('Parcel', a.id);
  const to = await add('Invoice', b.id);
  await prisma.workLink.create({ data: { type: 'BLOCKS', fromId: from.id, toId: to.id } });
  await saveGoal(ctx, { title: 'Joint launch', projectIds: [a.id, b.id] });
  const read = async () => (await portfolioGoals(ctx)).goals[0]!;
  const goalId = (await read()).id;
  expect((await read()).dependencies[0]?.conflict).toBeNull();
  const input = { goalId, health: 'atRisk', note: 'Waiting for parcel' };
  await saveGoal(ctx, { ...input, revision: 1, projectId: a.id, endsOn: '2020-02-10' });
  await saveGoal(ctx, { ...input, revision: 2, projectId: b.id, startsOn: '2020-02-05' });
  expect((await read()).dependencies[0]).toMatchObject({ conflict: true, overdue: true, owner: viewer.name });
  await expect(saveGoal(ctx, { ...input, revision: 2, projectId: a.id })).rejects.toThrow();
  await saveGoal(ctx, { ...input, revision: 3, projectId: b.id, startsOn: '2020-02-11', note: 'Rescheduled' });
  expect((await read()).dependencies[0]?.conflict).toBe(false);
  expect((await read()).members[1]?.note).toBe('Rescheduled');
  await prisma.goalUpdate.updateMany({ where: { goalId, projectId: a.id }, data: { createdAt: new Date(0) } });
  expect((await read()).members[0]).toMatchObject({ health: 'unknown', stale: true });
  expect((await read()).dependencies[0]?.conflict).toBeNull();
  await expect(saveGoal(ctx, { ...input, revision: 4, projectId: a.id })).rejects.toThrow();
  await prisma.issue.updateMany({ where: { id: { in: [a.id, from.id] } }, data: { assigneeId: null } });
  expect((await read()).members[0]?.owner).toBeNull();
  expect((await read()).dependencies[0]?.owner).toBeNull();
  expect((await read()).owner).toBe(viewer.name);
  const cycle = await prisma.cycle.create({ data: {
    number: 28882, teamId: team.id, name: 'Delivery window', startsAt: new Date('2020-03-01'), endsAt: new Date('2020-03-05'),
  } });
  await prisma.issue.updateMany({ where: { id: { in: [from.id, to.id] } }, data: { cycleId: cycle.id } });
  expect((await read()).dependencies[0]).toMatchObject({ conflict: true, finishFromCycle: true, startFromCycle: true });
  await prisma.workLink.deleteMany({ where: { type: 'BLOCKS', fromId: from.id, toId: to.id } });
  expect((await read()).dependencies).toHaveLength(0);
  const guest = await prisma.user.create({ data: { name: 'Reader', email: 'guest@example.test', globalRole: 'GUEST' } });
  const membership = await prisma.teamMembership.create({ data: { teamId: team.id, userId: guest.id, role: 'VIEWER' } });
  const reader = { ...ctx, viewer: guest };
  expect((await portfolioGoals(reader)).goals).toHaveLength(1);
  expect((await portfolioGoals(reader)).editableIds).toHaveLength(0);
  await expect(saveGoal(reader, { ...input, revision: 4, projectId: b.id })).rejects.toThrow();
  await prisma.teamMembership.delete({ where: { id: membership.id } });
  await prisma.workShare.create({ data: { workId: a.id, userId: guest.id } });
  const partial = { ...reader, shareScope: await resolveShareScope(prisma, guest.id) };
  const view = await portfolioGoals(partial);
  expect(view.choices.map(p => p.id)).toEqual([a.id]);
  expect(view.goals).toHaveLength(0);
  await expect(saveGoal(partial, { ...input, revision: 4, projectId: a.id })).rejects.toThrow();
});
