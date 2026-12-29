import type { Issue } from '@prisma/client';
import { buildVisibleUsersWhere } from './access-control.js';
import type { GraphQLContext } from './auth.js';
import { assertDeliveryExecution } from './delivery-grant.js';
import { snapshotContract } from './evidence-contract.js';
import { executorVisibleState, parseExecutorReceipt } from './executor-protocol.js';

// Only project facts for a readable execution. Never turn a receipt into acceptance.
export async function deliveryProof(ctx: GraphQLContext, issue: Issue) {
  const db = ctx.prisma;
  const binding = await assertDeliveryExecution(db, issue).catch(() => null);
  if (!binding || issue.supersededById || issue.commitmentStatus !== 'COMMITTED') return null;
  const { unit, policy, grant } = binding;
  const ownerId = issue.assigneeId ?? unit.executorActorId ?? binding.work.assigneeId;
  const [run, dispatch, owner] = await Promise.all([
    db.workRun.findFirst({ where: { workId: issue.id }, include: { claim: { select: { id: true, actorId: true, workId: true, leaseUntil: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
    db.executorDispatch.findUnique({
      where: { workId_grantRevision: { workId: issue.id, grantRevision: grant.revision } },
      include: { effects: { orderBy: [{ startedAt: 'desc' }, { id: 'desc' }] }, receipts: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] } },
    }),
    ownerId ? db.user.findFirst({ where: { AND: [buildVisibleUsersWhere(ctx) ?? {}, {
      id: ownerId,
    }] }, select: { name: true } }) : null,
  ]);
  const responsible = owner?.name ?? null;
  const current = run && run.status !== 'FAILED' && !run.executionRevokedAt && run.repository === issue.repository &&
    run.contractRevision === snapshotContract(issue).contractRevision;
  const facts = { responsible, repository: issue.repository, pr: current ? run.pullRequestNumber : null, head: current ? run.commitSha : null };
  const active = current && dispatch && dispatch.runId === run.id && dispatch.rootId === binding.work.id &&
    dispatch.executorActorId === unit.executorActorId && run.actorId === dispatch.executorActorId &&
    (dispatch.state === 'DELIVERED' || (executorVisibleState(dispatch) === 'RUNNING' && run.claim &&
      run.claim.id === run.claimId && run.claim.workId === issue.id && run.claim.actorId === dispatch.executorActorId &&
      run.claim.leaseUntil > new Date()));
  function observation(action: string, environment: string | null) {
    if (!active || !run || !dispatch || !facts.head || !facts.pr) return null;
    const attempts = dispatch.effects.filter(e => e.generation === dispatch.generation && e.action === action &&
      e.environment === environment && e.startedAt);
    const effect = attempts[0];
    if (!effect?.startedAt || effect.startedAt < run.startedAt || effect.pullRequestNumber !== facts.pr || effect.startedAt?.getTime() === attempts[1]?.startedAt?.getTime()) return null;
    const entry = dispatch.receipts.find(r => r.generation === dispatch.generation && r.actorId === dispatch.executorActorId &&
      r.runId === run.id && r.effectId === effect.id);
    const pending = { effect, value: null };
    if (!entry) return pending;
    try {
      const value = parseExecutorReceipt(entry.payload);
      if (value.repository !== facts.repository || value.commitSha !== facts.head || value.pullRequestNumber !== facts.pr ||
          value.environment !== environment || Date.parse(value.observedAt) < effect.startedAt.getTime() ||
          Date.parse(value.observedAt) > Date.now()) return pending;
      return { effect, value };
    } catch { return pending; }
  }
  const merge = observation('merge', null);
  const merged = merge && merge.effect.commitSha === facts.head && merge.effect.state === 'OBSERVED' ? merge.value?.mergedSha ?? null : null;
  const environments = (unit.actions.includes('deploy') ? policy.environments : []).map(environment => {
    const deployment = observation('deploy', environment);
    const expected = deployment?.effect.commitSha ?? null;
    const measured = deployment?.value?.deployedSha ?? null;
    const observedAt = deployment?.value?.observedAt ?? null;
    const mismatch = !!measured && (measured !== expected || measured !== (merged ?? facts.head));
    return { environment, expected, measured, observedAt, mismatch };
  });
  return { ...facts, merged, environments, stale: !!run && (!current || (!!dispatch && !active)) };
}
