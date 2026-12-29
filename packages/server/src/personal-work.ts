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
    ...buildReadableIssueWhere(ctx),
    ...(args.team ? { team: { key: args.team } } : {}),
    ...(args.issueId ? { id: args.issueId } : {}),
  };
  const due = { personalFollows: { some: { userId, revisitAt: { lte: new Date() } } } };
  const request: Prisma.AgentRequestWhereInput = {
    requestedByActorId: userId, targetActorId: { not: userId },
    ...(args.view === 'waiting' ? { state: { in: ['SUBMITTED', 'WORKING'] } } : {}),
  };
  const filters: Record<string, Prisma.IssueWhereInput> = {
    delegated: { agentRequests: { some: request } },
    waiting: { agentRequests: { some: request } },
    following: { personalFollows: { some: { userId } } },
    due,
  };
  const dueCount = await ctx.prisma.issue.count({ where: { AND: [base, due] } });
  if (args.view === 'count') return { dueCount, nodes: [], next: null };
  if (!Object.hasOwn(filters, args.view)) throw createValidationError('Unknown personal filter.');
  const first = Math.max(1, Math.min(args.first ?? 40, 100));
  const rows = await ctx.prisma.issue.findMany({
    where: { AND: [base, filters[args.view]!] },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: first + 1, ...(args.after ? { cursor: { id: args.after }, skip: 1 } : {}),
    select: {
      id: true, identifier: true, title: true, repository: true, priority: true, state: true,
      assigneeId: true,
      personalFollows: { where: { userId }, select: { revisitAt: true } },
      agentRequests: {
        where: request, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 1,
        select: {
          targetActorId: true,
          answeredComment: { select: { body: true, createdAt: true } },
          rootComment: { select: { replies: {
            where: { userId: { not: userId } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1,
            select: { body: true, createdAt: true },
          } } },
        },
      },
      comments: { where: { userId: { not: userId } }, orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, createdAt: true } },
    },
  });
  const users = await ctx.prisma.user.findMany({
    where: { AND: [buildVisibleUsersWhere(ctx) ?? {}, {
      id: { in: rows.flatMap(row => [...(row.assigneeId ? [row.assigneeId] : []), ...row.agentRequests.map(r => r.targetActorId)]) },
    }] }, select: { id: true, name: true },
  });
  const names = new Map(users.map(user => [user.id, user.name]));
  const nodes = rows.slice(0, first).map(({ assigneeId, agentRequests, comments, personalFollows, ...issue }) => {
    const latest = agentRequests[0];
    const reply = args.view === 'delegated' || args.view === 'waiting'
      ? latest?.answeredComment ?? latest?.rootComment.replies[0] : comments[0];
    return {
      ...issue, owner: assigneeId && names.get(assigneeId), target: latest && names.get(latest.targetActorId),
      response: reply?.body.slice(0, 180), respondedAt: reply?.createdAt,
      following: !!personalFollows.length, revisitAt: personalFollows[0]?.revisitAt,
    };
  });
  return { dueCount, nodes, next: rows.length > first ? nodes.at(-1)?.id : null };
}
