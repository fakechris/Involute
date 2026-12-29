import { loadWorkProjects, type WorkProject } from './work-project.js';
import { buildReadableIssueWhere, buildVisibleUsersWhere } from './access-control.js';
import { requireAuthentication, type GraphQLContext } from './auth.js';
import { createValidationError } from './errors.js';
import { executorVisibleState } from './executor-protocol.js';
import { runPresence } from './run-staleness.js';
import { assertDeliveryExecution } from './delivery-grant.js';

type Activity = {
  workId: string; identifier: string; title: string; project: WorkProject | null;
  actorId: string; actor: string; reason: string; detail: string | null; at: Date;
  acknowledgedAt: Date | null; requestId: string | null; external: boolean;
};

export async function agentActivity(ctx: GraphQLContext, after?: string | null) {
  const viewer = requireAuthentication(ctx);
  if (viewer.actorKind !== 'HUMAN' || viewer.deactivatedAt || ctx.authMode !== 'session') throw createValidationError('Sign in to review agent activity.');
  if (after != null && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(after)) throw createValidationError('Invalid activity cursor.');
  const db = ctx.prisma;
  const input = { state: 'INPUT_REQUIRED' as const, targetActor: { actorKind: 'AGENT' as const } };
  const page = await db.issue.findMany({
    where: { AND: [buildReadableIssueWhere(ctx) ?? {}, {
      commitmentStatus: 'COMMITTED', supersededById: null, ...(after ? { id: { gt: after } } : {}),
      state: { type: { notIn: ['COMPLETED', 'CANCELED'] } },
      OR: [{ deliveryRootId: { not: null } }, { agentRequests: { some: input } },
        { runs: { some: { actor: { actorKind: 'AGENT' }, status: { not: 'COMPLETED' } } } }],
    }] },
    orderBy: { id: 'asc' }, take: 101,
    select: {
      id: true, identifier: true, title: true, kind: true, parentId: true, deliveryRootId: true, deliveryGrantRevision: true,
      claim: { select: { id: true, actorId: true, leaseUntil: true } },
      runs: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: {
        id: true, status: true, lastActivityAt: true, actorId: true, summary: true, phase: true, claimId: true, executionRevokedAt: true,
      } },
      agentRequests: { where: input, select: { id: true, targetActorId: true, updatedAt: true } },
    },
  });
  const works = page.slice(0, 100);
  const projects = await loadWorkProjects(db, works, buildReadableIssueWhere(ctx));
  const dispatches = await db.executorDispatch.findMany({
    where: { workId: { in: works.map(w => w.id) } },
    include: { effects: { where: { state: 'STARTED' }, select: { generation: true } } },
  });
  const ids = new Set(dispatches.map(d => d.executorActorId));
  for (const w of works) {
    if (w.runs[0]?.actorId) ids.add(w.runs[0].actorId);
    for (const r of w.agentRequests) ids.add(r.targetActorId);
  }
  const agents = await db.user.findMany({ where: { AND: [buildVisibleUsersWhere(ctx) ?? {}, {
    id: { in: [...ids] }, actorKind: 'AGENT',
  }] }, select: { id: true, name: true, handle: true } });
  const names = new Map(agents.map(a => [a.id, a.name || a.handle]));
  const nodes: Activity[] = [];
  const now = new Date();
  for (const w of works) {
    const base = { workId: w.id, identifier: w.identifier, title: w.title, project: projects.get(w.id) ?? null };
    for (const r of w.agentRequests) {
      const actor = names.get(r.targetActorId);
      if (actor) nodes.push({ ...base, actorId: r.targetActorId, actor, reason: 'input', requestId: r.id,
        at: r.updatedAt, detail: null, external: false, acknowledgedAt: null });
    }
    const run = w.runs[0];
    const d = dispatches.find(row => row.workId === w.id && row.grantRevision === w.deliveryGrantRevision && row.rootId === w.deliveryRootId);
    const actorId = d?.executorActorId ?? run?.actorId;
    const actor = actorId && names.get(actorId);
    if (!actorId || !actor) continue;
    if (w.deliveryRootId) {
      const task = await db.issue.findUniqueOrThrow({ where: { id: w.id } });
      const grant = await assertDeliveryExecution(db, task).catch(() => null);
      if (!grant || (d && grant.unit.executorActorId !== actorId)) continue;
    }
    const leased = run && !run.executionRevokedAt && w.claim && w.claim.id === run.claimId &&
      w.claim.actorId === actorId && w.claim.leaseUntil > now;
    if (w.claim && w.claim.leaseUntil > now && (w.claim.actorId !== actorId ||
        (run && w.claim.id !== run.claimId && d?.state !== 'QUEUED'))) continue;
    if (d?.runId && d.runId !== run?.id) continue;
    const ack = d && d.stopAcknowledgedGeneration === d.generation ? d.stopAcknowledgedAt : null;
    let reason: string;
    if (d?.state === 'DELIVERED') continue;
    if (ack) reason = d?.effects.some(e => e.generation === d.generation) ? 'uncertain' : 'stopped';
    else if (d?.state === 'STOP_REQUESTED') reason = 'stopping';
    else if (d?.state === 'STOPPED') reason = d.runId ? 'unconfirmed' : 'canceled';
    else if (d?.state === 'QUEUED') reason = 'queued';
    else if (d?.state === 'EXHAUSTED') reason = 'exhausted';
    else if (d && executorVisibleState(d, now) === 'UNKNOWN') reason = 'lost';
    else if (!run || run.status === 'COMPLETED') continue;
    else if (!leased || run.status === 'FAILED') reason = 'lost';
    else if (run.status === 'BLOCKED') reason = 'blocked';
    else if (run.status === 'QUEUED') reason = 'queued';
    else reason = runPresence(run, now);
    const bound = run && !run.executionRevokedAt && (!d || d.runId === run.id) && run.actorId === actorId;
    nodes.push({ ...base, actor, actorId, reason, requestId: null, external: !!d, acknowledgedAt: ack,
      at: bound && (!d || run.lastActivityAt > d.updatedAt) ? run.lastActivityAt : d?.updatedAt ?? run?.lastActivityAt ?? now,
      detail: bound ? (run.summary || run.phase)?.slice(0, 300) ?? null : null });
  }
  return { nodes, next: page.length > 100 ? works.at(-1)?.id : null };
}
