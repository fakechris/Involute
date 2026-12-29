import type { Prisma } from '@prisma/client';
import { assertCanReadIssue, buildReadableIssueWhere, buildVisibleUsersWhere } from './access-control.js';
import { requireAuthentication, type GraphQLContext } from './auth.js';
import { createValidationError } from './errors.js';

function viewer(ctx: GraphQLContext) {
  const user = requireAuthentication(ctx);
  if (user.actorKind !== 'HUMAN' || user.deactivatedAt || ctx.authMode !== 'session') {
    throw createValidationError('Sign in to manage personal follow-ups.');
  }
  return user.id;
}

export async function setFollow(ctx: GraphQLContext, args: { issueId: string; action: string }) {
  const userId = viewer(ctx);
  const { issueId, action } = args;
  await assertCanReadIssue(ctx.prisma, ctx, issueId);
  const where = { userId_issueId: { userId, issueId } };
  const db = ctx.prisma.personalFollow;
  if (action === 'remove') {
    await db.deleteMany({ where: { userId, issueId } });
    return { following: false, revisitAt: null };
  }
  if (action === 'clear') {
    const changed = await db.updateMany({ where: { userId, issueId }, data: { revisitAt: null } });
    return { following: changed.count > 0, revisitAt: null };
  }
  if (!['follow', 'tomorrow', 'week'].includes(action)) throw createValidationError('Invalid follow-up.');
  const revisitAt = action === 'tomorrow' || action === 'week'
    ? new Date(Date.now() + (action === 'week' ? 7 : 1) * 86400000) : null;
  const saved = await db.upsert({
    where, create: { userId, issueId, revisitAt }, update: action === 'follow' ? {} : { revisitAt },
  });
  return { following: true, revisitAt: saved.revisitAt };
}

export interface PersonalFilter {
  view: string;
  issueId?: string | null;
  team?: string | null;
  after?: string | null;
  first?: number | null;
}

export async function personalWork(ctx: GraphQLContext, args: PersonalFilter) {
  const userId = viewer(ctx);
  const base: Prisma.IssueWhereInput = {
    AND: [buildReadableIssueWhere(ctx) ?? {}],
    ...(args.team ? { team: { key: args.team } } : {}),
    ...(args.issueId ? { id: args.issueId } : {}),
  };
  const due = { personalFollows: { some: { userId, revisitAt: { lte: new Date() } } } };
  const request: Prisma.AgentRequestWhereInput = {
    requestedByActorId: userId, targetActorId: { not: userId },
    ...(args.view === 'waiting' ? { state: { in: ['SUBMITTED', 'WORKING'] } } : {}),
  };
  const dueCount = await ctx.prisma.issue.count({ where: { AND: [base, due] } });
  if (args.view === 'count') return { dueCount, nodes: [], next: null };
  const requests = args.view === 'delegated' || args.view === 'waiting';
  if (!requests && args.view !== 'following' && args.view !== 'due') throw createValidationError('Unknown personal filter.');
  const first = Math.max(1, Math.min(args.first ?? 40, 100));
  let boundary = {};
  if (args.after != null) {
    const parts = /^(\d{1,15}):([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.exec(args.after);
    if (!parts) throw createValidationError('Invalid personal page cursor.');
    const updatedAt = new Date(Number(parts[1]));
    boundary = { OR: [{ updatedAt: { lt: updatedAt } }, { updatedAt, id: { lt: parts[2]! } }] };
  }
  const page = {
    orderBy: [{ updatedAt: 'desc' as const }, { id: 'desc' as const }],
    take: first + 1,
  };
  const work = {
    id: true, identifier: true, title: true, repository: true, priority: true, state: true,
    assigneeId: true, personalFollows: { where: { userId }, select: { revisitAt: true } },
  } as const;
  // A thread may have multiple recipients. Paginate requests, not distinct work IDs.
  const rows = requests
    ? await ctx.prisma.agentRequest.findMany({
      ...page, where: { ...request, ...boundary, work: base },
      select: {
        id: true, updatedAt: true, targetActorId: true, rootCommentId: true, createdAt: true, work: { select: work },
        answeredComment: { select: { body: true, createdAt: true, issueId: true } },
      },
    })
    : (await ctx.prisma.issue.findMany({
      ...page, where: { AND: [base, boundary, args.view === 'due' ? due : { personalFollows: { some: { userId } } }] },
      select: {
        ...work, updatedAt: true,
        comments: { where: { userId: { not: userId } }, orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, createdAt: true } },
      },
    })).map(({ comments, updatedAt, ...work }) => ({
      id: work.id, updatedAt, work, targetActorId: null, rootCommentId: null, createdAt: null,
      answeredComment: null, comment: comments[0],
    }));
  const users = await ctx.prisma.user.findMany({
    where: { AND: [buildVisibleUsersWhere(ctx) ?? {}, {
      id: { in: rows.flatMap(row => [row.work.assigneeId, row.targetActorId].filter((id): id is string => !!id)) },
    }] }, select: { id: true, name: true },
  });
  const names = new Map(users.map(user => [user.id, user.name]));
  const replies = requests ? await ctx.prisma.comment.findMany({
    where: { answeredAgentRequests: { none: {} }, OR: rows.flatMap(row => row.targetActorId ? [{
      issueId: row.work.id, parentCommentId: row.rootCommentId, userId: row.targetActorId, createdAt: { gte: row.createdAt },
    }] : []) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], distinct: ['parentCommentId', 'userId'],
    select: { body: true, createdAt: true, parentCommentId: true, userId: true },
  }) : [];
  const nodes = rows.slice(0, first).map(row => {
    const { assigneeId, personalFollows, ...issue } = row.work;
    const answer = row.answeredComment;
    // An administrator may formally answer on behalf of the recipient.
    const latest = 'comment' in row ? row.comment :
      replies.find(c => c.parentCommentId === row.rootCommentId && c.userId === row.targetActorId && c.createdAt >= row.createdAt);
    const reply = answer && answer.issueId === issue.id &&
      answer.createdAt >= row.createdAt && (!latest || answer.createdAt >= latest.createdAt) ? answer : latest;
    return {
      ...issue, rowId: row.id, owner: assigneeId && names.get(assigneeId), target: row.targetActorId && names.get(row.targetActorId),
      response: reply?.body.slice(0, 180), respondedAt: reply?.createdAt,
      following: !!personalFollows.length, revisitAt: personalFollows[0]?.revisitAt,
    };
  });
  const last = rows[first - 1];
  return { dueCount, nodes, next: rows.length > first && last ? last.updatedAt.getTime() + ':' + last.id : null };
}
