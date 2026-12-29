import type { Prisma } from '@prisma/client';
import { shareScopeIssueWhere } from './project-sharing.js';
import { assertCanWriteIssue, buildReadableIssueWhere, buildVisibleUsersWhere } from './access-control.js';
import { requireAuthentication, type GraphQLContext } from './auth.js';
import { createValidationError } from './errors.js';
import { loadWorkProjects } from './work-project.js';

const week = 7 * 86400000;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const unavailable = () => createValidationError('Goal unavailable or changed. Refresh the project list.');
function person(ctx: GraphQLContext) {
  const user = requireAuthentication(ctx);
  if (ctx.authMode !== 'session' || user.actorKind !== 'HUMAN' || user.deactivatedAt) throw unavailable();
  return user.id;
}
function day(value?: string | null) {
  if (!value) return null;
  const time = Date.parse(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw createValidationError('Choose a valid calendar date.');
  }
  return value;
}
export type GoalInput = {
  title?: string | null; projectIds?: string[] | null; goalId?: string | null; revision?: number | null;
  reviewedStale?: boolean | null; projectId?: string | null; health?: string | null; note?: string | null; startsOn?: string | null; endsOn?: string | null;
};
export async function saveGoal(ctx: GraphQLContext, input: GoalInput) {
  const user = person(ctx);
  const db = ctx.prisma;
  if (input.goalId != null && !uuid.test(input.goalId)) throw unavailable();
  const goal = input.goalId ? await db.portfolioGoal.findUnique({ where: { id: input.goalId } }) : null;
  if (input.goalId && (!goal || goal.revision !== input.revision)) throw unavailable();
  const ids = goal?.projectIds ?? [...new Set(input.projectIds)];
  if (ids.length < 2 || ids.length > 20 || !ids.every(id => uuid.test(id))) throw createValidationError('Choose 2 to 20 projects.');
  const readable = buildReadableIssueWhere(ctx) ?? {};
  const projects = await db.issue.findMany({
    where: { AND: [readable, { id: { in: ids }, commitmentStatus: 'COMMITTED', kind: 'PROJECT', supersededById: null }] },
    select: { id: true, migrationFrozenAt: true },
  });
  if (projects.length !== ids.length) throw unavailable();
  for (const project of projects) {
    if (goal && project.id !== input.projectId) continue;
    if (project.migrationFrozenAt) throw unavailable();
    await assertCanWriteIssue(db, ctx, project.id);
  }
  if (!goal) {
    const title = input.title?.trim();
    if (!title || title.length > 160) throw createValidationError('Use a goal title of up to 160 characters.');
    await db.portfolioGoal.create({ data: { title, projectIds: ids, ownerId: user } });
    return;
  }
  const { projectId, health } = input;
  const note = input.note?.trim();
  const startsOn = day(input.startsOn);
  const endsOn = day(input.endsOn);
  if (!projectId || !ids.includes(projectId) || !health || !['onTrack', 'atRisk', 'offTrack', 'unknown'].includes(health) ||
      !note || note.length > 2000 || (startsOn && endsOn && startsOn > endsOn)) throw createValidationError('Check the project, health, dates and update text.');
  await db.$transaction(async tx => {
    const last = await tx.goalUpdate.findFirst({ where: { goalId: goal.id, projectId }, orderBy: { revision: 'desc' } });
    if (last && Date.now() - last.createdAt.getTime() >= week && !input.reviewedStale) throw unavailable();
    const result = await tx.portfolioGoal.updateMany({ where: { id: goal.id, revision: goal.revision }, data: { revision: { increment: 1 } } });
    if (!result.count) throw unavailable();
    await tx.goalUpdate.create({ data: {
      goalId: goal.id, projectId, revision: goal.revision + 1, authorId: user, health, note, startsOn, endsOn,
    } });
  });
}

export async function portfolioGoals(ctx: GraphQLContext) {
  const userId = person(ctx);
  return ctx.prisma.$transaction(db => readPortfolio(db, ctx, userId), { isolationLevel: 'RepeatableRead' });
}

async function readPortfolio(db: Prisma.TransactionClient, ctx: GraphQLContext, userId: string) {
  const readable = buildReadableIssueWhere(ctx) ?? {};
  const choices = await db.issue.findMany({
    where: { AND: [readable, { kind: 'PROJECT', commitmentStatus: 'COMMITTED', supersededById: null }] },
    select: { id: true, title: true, identifier: true, repository: true, assigneeId: true },
    orderBy: [{ title: 'asc' }, { id: 'asc' }],
  });
  const shared = ctx.shareScope && shareScopeIssueWhere(ctx.shareScope, 'write');
  const editable = await db.issue.findMany({
    where: { id: { in: choices.map(p => p.id) }, migrationFrozenAt: null, team: { archivedAt: null },
      ...(ctx.viewer?.globalRole === 'ADMIN' || ctx.isTrustedSystem ? {} : { OR: [
        { team: { memberships: { some: { userId, role: { in: ['EDITOR', 'OWNER'] } } } } }, ...(shared ? [shared] : []),
      ] }),
    }, select: { id: true },
  });
  const editableIds = editable.map(p => p.id);
  const projects = new Map(choices.map(p => [p.id, p]));
  // A shared title or note can name any member. Never reveal a partial goal.
  const goals = (await db.portfolioGoal.findMany({
    where: { projectIds: { hasSome: [...projects.keys()] } }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
  })).filter(g => g.projectIds.every(id => projects.has(id)));
  if (!goals.length) return { choices, editableIds, goals: [] };
  const updates = await db.goalUpdate.findMany({
    where: { goalId: { in: goals.map(g => g.id) } }, orderBy: { revision: 'desc' }, distinct: ['goalId', 'projectId'],
  });
  const current = new Map(updates.map(u => [u.goalId + u.projectId, u]));
  const open = { AND: [readable, { commitmentStatus: 'COMMITTED' as const, supersededById: null,
    state: { type: { notIn: ['COMPLETED' as const, 'CANCELED' as const] } } }] };
  const select = { id: true, kind: true, title: true, identifier: true, parentId: true, assigneeId: true,
    cycle: { select: { startsAt: true, endsAt: true } } } as const;
  const links = await db.workLink.findMany({
    where: { type: 'BLOCKS', from: open, to: open }, select: { from: { select }, to: { select } },
  });
  const placement = await loadWorkProjects(db, links.flatMap(l => [l.from, l.to]), readable);
  const ids = [...goals.map(g => g.ownerId), ...updates.map(u => u.authorId), ...choices.map(p => p.assigneeId), ...links.map(l => l.from.assigneeId)];
  const users = await db.user.findMany({
    where: { AND: [buildVisibleUsersWhere(ctx) ?? {}, { id: { in: ids.filter((id): id is string => !!id) } }] },
    select: { id: true, name: true },
  });
  const names = new Map(users.map(u => [u.id, u.name]));
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  return { choices, editableIds, goals: goals.map(goal => {
    const members = goal.projectIds.map(id => {
      const project = projects.get(id)!;
      const latest = current.get(goal.id + id);
      const stale = !!latest && now - latest.createdAt.getTime() >= week;
      return { project, owner: project.assigneeId ? names.get(project.assigneeId) : null, stale,
        health: !latest || stale ? 'unknown' : latest.health, note: latest?.note, author: latest && names.get(latest.authorId),
        at: latest?.createdAt, startsOn: latest?.startsOn, endsOn: latest?.endsOn };
    });
    const dependencies = links.flatMap(({ from, to }) => {
      const source = members.find(m => m.project.id === placement.get(from.id)?.id);
      const target = members.find(m => m.project.id === placement.get(to.id)?.id);
      if (!source || !target || source === target) return [];
      const finish = from.cycle?.endsAt.toISOString().slice(0, 10) ?? (source.stale ? null : source.endsOn);
      const start = to.cycle?.startsAt.toISOString().slice(0, 10) ?? (target.stale ? null : target.startsOn);
      return [{ from, to, finish, start, owner: from.assigneeId ? names.get(from.assigneeId) : null,
        conflict: from.cycle && to.cycle ? from.cycle.endsAt > to.cycle.startsAt : finish && start ? finish > start : null,
        overdue: from.cycle ? from.cycle.endsAt.getTime() < now : finish ? finish < today : null,
        finishFromCycle: !!from.cycle, startFromCycle: !!to.cycle }];
    });
    return { id: goal.id, title: goal.title, revision: goal.revision, owner: names.get(goal.ownerId), members, dependencies };
  }) };
}
