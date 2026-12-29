import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { loadProjectEnvironment } from '../prisma/env.js';
import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.js';
import { createFeishuDelegatedContext } from './feishu/context.js';
import { personalWork, setFollow } from './personal-work.js';
import { testParentId } from './test-placement.js';

loadProjectEnvironment();
const prisma = new PrismaClient();
beforeEach(async () => { await resetAndSeed(prisma); });
afterAll(async () => { await resetAndSeed(prisma); await prisma.$disconnect(); });

it('isolates both directions of requests and private reminders without changing the work', async () => {
  const team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
  const guest = await prisma.user.create({ data: { name: 'Reader', email: 'reader@example.test', globalRole: 'GUEST' } });
  const membership = await prisma.teamMembership.create({ data: { userId: guest.id, teamId: team.id, role: 'VIEWER' } });
  const a = { ...await createFeishuDelegatedContext(prisma, admin), authMode: 'session' as const };
  const b = { ...await createFeishuDelegatedContext(prisma, guest), authMode: 'session' as const };
  const ids = await Promise.all(['one', 'two'].map(key => testParentId(prisma, team.id, 'test/' + key)));
  const issueId = ids[0]!;
  for (const [i, id] of ids.entries()) {
    const userId = i ? guest.id : admin.id;
    const root = await prisma.comment.create({ data: { issueId: id, userId, body: 'Question' } });
    await prisma.agentRequest.create({ data: {
      workId: id, requestedByActorId: userId, targetActorId: i ? admin.id : guest.id,
      rootCommentId: root.id, body: 'Please check', deadlineAt: new Date(Date.now() + 60000),
    } });
  }
  const pending = await prisma.agentRequest.findFirstOrThrow({ where: { workId: issueId } });
  await prisma.comment.create({ data: { issueId, userId: guest.id, parentCommentId: pending.rootCommentId, body: 'Checking' } });
  await prisma.comment.create({ data: { issueId, userId: guest.id, body: 'Unrelated' } });
  expect((await personalWork(a, { view: 'waiting' })).nodes[0]?.response).toBe('Checking');
  const snapshot = await prisma.issue.findUniqueOrThrow({ where: { id: issueId } });
  expect((await personalWork(a, { view: 'waiting' })).nodes.map(row => row.id)).toEqual([issueId]);
  expect((await personalWork(b, { view: 'delegated' })).nodes.map(row => row.id)).toEqual([ids[1]]);
  const other = await prisma.user.create({ data: { name: 'Another', globalRole: 'ADMIN', email: 'another@example.test' } });
  await prisma.agentRequest.create({ data: {
    workId: issueId, requestedByActorId: admin.id, targetActorId: other.id,
    rootCommentId: pending.rootCommentId, body: 'Please also check', deadlineAt: new Date(Date.now() + 60000),
  } });
  const both = await personalWork(a, { view: 'waiting', team: team.key });
  expect(both.nodes).toHaveLength(2);
  expect(both.nodes.find(item => item.target === 'Reader')?.response).toBe('Checking');
  expect(both.nodes.find(item => item.target === 'Another')?.response).toBeUndefined();
  await prisma.agentRequest.updateMany({ where: { workId: issueId }, data: { state: 'INPUT_REQUIRED' } });
  expect((await personalWork(a, { view: 'waiting' })).nodes).toHaveLength(0);
  const answer = await prisma.comment.create({ data: {
    issueId, userId: other.id, parentCommentId: pending.rootCommentId, body: 'Admin answer',
  } });
  await prisma.agentRequest.update({ where: { id: pending.id }, data: { answeredCommentId: answer.id } });
  const responses = async () => (await personalWork(a, { view: 'delegated' })).nodes;
  expect((await responses()).find(item => item.target === 'Reader')?.response).toBe('Admin answer');
  expect((await responses()).find(item => item.target === 'Another')?.response).toBeUndefined();
  await prisma.comment.create({ data: {
    issueId, userId: guest.id, parentCommentId: pending.rootCommentId, body: 'Update', createdAt: new Date(+answer.createdAt + 1000),
  } });
  expect((await responses()).find(item => item.target === 'Reader')?.response).toBe('Update');
  const top = await prisma.comment.create({ data: {
    issueId, userId: guest.id, body: 'Top-level answer', createdAt: new Date(+answer.createdAt + 2000),
  } });
  await prisma.agentRequest.update({ where: { id: pending.id }, data: { answeredCommentId: top.id } });
  expect((await responses()).find(item => item.target === 'Reader')?.response).toBe('Top-level answer');
  const requests = await personalWork(a, { view: 'delegated', first: 1 });
  await prisma.agentRequest.update({ where: { id: requests.nodes[0]!.rowId }, data: { updatedAt: new Date(0) } });
  expect((await personalWork(a, { view: 'delegated', after: requests.next! })).nodes.some(
    item => item.rowId !== requests.nodes[0]!.rowId,
  )).toBe(true);
  await expect(personalWork(a, { view: 'following', after: 'bad' })).rejects.toThrow();
  for (const id of ids) await setFollow(a, { issueId: id, action: 'follow' });
  const first = await personalWork(a, { view: 'following', first: 1 });
  const last = await personalWork(a, { view: 'following', first: 1, after: first.next! });
  expect(new Set([...first.nodes, ...last.nodes].map(i => i.id))).toEqual(new Set(ids));
  expect(last.next).toBeNull();
  expect((await personalWork(b, { view: 'following' })).nodes).toHaveLength(0);
  await setFollow(b, { issueId, action: 'tomorrow' });
  await prisma.personalFollow.updateMany({ where: { userId: guest.id }, data: { revisitAt: new Date(0) } });
  expect((await personalWork(b, { view: 'due' })).dueCount).toBe(1);
  expect((await personalWork(a, { view: 'count' })).dueCount).toBe(0);
  await setFollow(b, { issueId, action: 'week' });
  expect((await personalWork(b, { view: 'count' })).dueCount).toBe(0);
  await setFollow(a, { issueId, action: 'remove' });
  expect((await personalWork(b, { view: 'following' })).nodes).toHaveLength(1);
  await prisma.personalFollow.updateMany({ where: { userId: guest.id }, data: { revisitAt: new Date(0) } });
  await prisma.teamMembership.delete({ where: { id: membership.id } });
  expect((await personalWork(b, { view: 'following' })).nodes).toHaveLength(0);
  for (const view of ['delegated', 'waiting', 'following', 'due', 'count']) {
    expect(await personalWork(b, { view, team: team.key })).toMatchObject({ nodes: [], dueCount: 0 });
  }
  await expect(setFollow(b, { issueId, action: 'follow' })).rejects.toThrow();
  expect(await prisma.issue.findUniqueOrThrow({ where: { id: issueId } })).toEqual(snapshot);
});
