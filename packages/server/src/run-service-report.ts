import { assertDeliveryExecution } from './delivery-grant.js';
import { checkReportedCommit, commitNotInRepositoryMessage } from './commit-check.js';
import { expectsCodeLinks } from './delivery-links.js';
import { resolveEffectiveRepository } from './work-activity-timeline.js';
import { effectiveProvider } from './repository-identity.js';
import { assertExecutionAuthority, assertWorkToken } from './work-execution.js';
import { LATE_RUN_REFUSED_MESSAGE, lateRunAllowance, lateRunReason } from './late-run.js';
import { snapshotContract, SHA_PATTERN } from './evidence-contract.js';
import type { Issue, PrismaClient, WorkClaim, WorkRun } from '@prisma/client';

import { enqueueWorkEvent } from './inv11-hooks.js';
import {
  completeWorkIdempotency,
  hashIdempotencyRequest,
  reserveWorkIdempotency,
} from './idempotency.js';
import { projectWorkNotifications } from './notification-service.js';
import {
  createNotFoundError,
  createValidationError,
  WORK_CLAIM_REQUIRES_ACTOR_MESSAGE,
  WORK_IDEMPOTENCY_CONFLICT_MESSAGE,
  WORK_IDEMPOTENCY_RESULT_UNAVAILABLE_MESSAGE,
  WORK_RUN_NOT_FOUND_MESSAGE,
  WORK_RUN_REQUIRES_ACTIVE_CLAIM_MESSAGE,
  WORK_RUN_ACTOR_MISMATCH_MESSAGE,
  WORK_RUN_TERMINAL_MESSAGE,
  WORK_RUN_TERMINAL_REPLAY_MESSAGE,
  WORK_RUN_TRANSITION_INVALID_MESSAGE,
  WORK_RUN_CONFLICT_MESSAGE,
  WORK_RUN_COMMIT_AND_NO_COMMIT_CONFLICT_MESSAGE,
  WORK_RUN_COMMIT_OR_REASON_REQUIRED_MESSAGE,
  WORK_RUN_NO_COMMIT_REASON_BLANK_MESSAGE,
  WORK_RUN_NO_COMMIT_REASON_NOT_COMPLETED_MESSAGE,
  WORK_REVIEW_STATE_MISSING_MESSAGE,
  INCIDENT_REVIEW_NEEDS_RESOLVED_MESSAGE,
} from './errors.js';
import { isIncidentWork } from './labels.js';
import { recordWorkAudit, selectIssueSnapshot, type WriteActor } from './work-service.js';
import { attachDecisionReceipt } from './decision-receipt.js';
import { assertScheduleRound } from './work-schedule.js';
import {
  followupsJson,
  followupsRequired,
  linkFollowups,
  RUN_FOLLOWUPS_MISSING_MESSAGE,
  RUN_FOLLOWUPS_NOT_COMPLETED_MESSAGE,
} from './run-followups.js';
import {
  ALLOWED_RUN_TRANSITIONS,
  TERMINAL_RUN_STATUSES,
  type DatabaseClient,
  type ReportRunInput,
  eventTypeForRun,
  findRun,
  nextRunPublicId,
  parseRunStatus,
  requireWork,
} from './run-service-shared.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function reportRun(
  prisma: PrismaClient,
  input: ReportRunInput,
  actor: WriteActor,
): Promise<{ run: WorkRun; work: Issue; followupsMissing: boolean; commitUnverified: boolean }> {
  if (input.followups && String(input.status ?? '').toUpperCase() !== 'COMPLETED') throw createValidationError(RUN_FOLLOWUPS_NOT_COMPLETED_MESSAGE);
  let noCommitReason: string | null = null;
  if (input.noCommitReason !== undefined && input.noCommitReason !== null) {
    if (String(input.status ?? '').toUpperCase() !== 'COMPLETED') throw createValidationError(WORK_RUN_NO_COMMIT_REASON_NOT_COMPLETED_MESSAGE);
    const trimmed = input.noCommitReason.trim();
    if (!trimmed) throw createValidationError(WORK_RUN_NO_COMMIT_REASON_BLANK_MESSAGE);
    if (input.commitSha) throw createValidationError(WORK_RUN_COMMIT_AND_NO_COMMIT_CONFLICT_MESSAGE);
    noCommitReason = trimmed;
  }
  if (input.commitSha != null && !SHA_PATTERN.test(input.commitSha)) throw createValidationError('commitSha must be a lowercase full 40-character Git SHA');
  if (input.pullRequestNumber != null && (!Number.isSafeInteger(input.pullRequestNumber) || input.pullRequestNumber < 1)) throw createValidationError('pullRequestNumber must be a positive integer');
  const actorId = actor.actorId;
  if (!actorId) throw createValidationError(WORK_CLAIM_REQUIRES_ACTOR_MESSAGE);

  // A reported commit must exist in the work's repository (INV-2334): GitHub
  // saying it does not refuses the report; no answer records it with a warning.
  // Checked before the transaction, which must not wait on the network.
  let commitUnverified = false;
  if (input.commitSha) {
    const target = await requireWork(prisma, input.workId);
    const provider = effectiveProvider(target.repositoryProvider);
    const check = target.repository
      ? await checkReportedCommit(prisma, target.repository, input.commitSha, { provider, host: target.repositoryHost })
      : 'unknown';
    if (check === 'missing') throw createValidationError(commitNotInRepositoryMessage(input.commitSha, target.repository!, provider));
    commitUnverified = check === 'unknown';
  }

  const reported = await prisma.$transaction(async (transaction) => {
    const initial = await requireWork(transaction, input.workId);
    await transaction.$queryRaw`SELECT id FROM "Issue" WHERE id = ${initial.id}::uuid FOR UPDATE`;
    const work = await requireWork(transaction, initial.id);
    await assertExecutionAuthority(transaction, actor, work, 'report');
    if (!['FAILED', 'BLOCKED'].includes(String(input.status ?? 'RUNNING').toUpperCase())) await assertDeliveryExecution(transaction, work);
    let idempotencyId: string | null = null;
    if (input.idempotencyKey) {
      const reservation = await reserveWorkIdempotency(transaction, {
        actor,
        key: input.idempotencyKey,
        operation: 'run_report',
        requestHash: hashIdempotencyRequest({ ...input, idempotencyKey: null }),
        teamId: work.teamId,
      });
      if (!reservation.created) {
        if (reservation.record.workId !== work.id) {
          throw createValidationError(WORK_IDEMPOTENCY_CONFLICT_MESSAGE);
        }
        if (!reservation.record.resultId) {
          throw createValidationError(WORK_IDEMPOTENCY_RESULT_UNAVAILABLE_MESSAGE);
        }
        const replayed = await transaction.workRun.findUnique({
          where: { id: reservation.record.resultId },
        });
        if (!replayed || replayed.workId !== work.id) {
          throw createValidationError(WORK_IDEMPOTENCY_RESULT_UNAVAILABLE_MESSAGE);
        }
        if (actor.actorKind === 'AGENT') {
          assertWorkToken(replayed.executionTokenHash, input.claimToken);
          if (replayed.executionRevokedAt) throw createValidationError('This execution claim has been superseded.');
        }
        const freshWork = await transaction.issue.findUniqueOrThrow({ where: { id: work.id } });
        return { run: replayed, work: freshWork, followupsMissing: false };
      }
      idempotencyId = reservation.record.id;
    }

    const status = parseRunStatus(input.status);
    // A completed run says what it leaves behind (INV-1231); warned until the
    // transition date, refused after.
    const followupsMissing = status === 'COMPLETED' && !input.followups;
    if (followupsMissing && followupsRequired()) throw createValidationError(RUN_FOLLOWUPS_MISSING_MESSAGE);
    const followupsData = status === 'COMPLETED' && input.followups ? { followups: followupsJson(input.followups) } : {};
    // A scheduled round (INV-1582): checked against the item's schedule, stored on the run.
    const scheduleRound = input.scheduleRound ?? null;
    if (scheduleRound !== null) await assertScheduleRound(transaction, work.id, scheduleRound);
    const scheduleData = scheduleRound !== null ? { scheduleRound } : {};
    const isTerminalStatus = Boolean(status && TERMINAL_RUN_STATUSES.includes(status));
    let run = input.runId ? await findRun(transaction, input.runId, work.id) : null;
    let activeClaim: WorkClaim | null = null;
    // A completed run filed after the claim expired and a PR moved the work to Review (INV-1704).
    let late: { expiredAt: Date; staleClaimId: string | null } | null = null;

    // Constraint 3: Cross-scope runId must hard-fail if runId actually exists on another work or actor
    if (input.runId && !run) {
      const isInputUuid = UUID_PATTERN.test(input.runId);
      const crossRun = await transaction.workRun.findFirst({
        where: {
          OR: [
            { publicId: input.runId },
            ...(isInputUuid ? [{ id: input.runId }] : []),
          ],
        },
      });
      if (crossRun) {
        if (crossRun.workId !== work.id) {
          throw createValidationError(
            `Work run '${input.runId}' belongs to a different work item (${crossRun.workId}).`,
          );
        }
        if (crossRun.actorId !== actorId) {
          throw createValidationError(WORK_RUN_ACTOR_MISMATCH_MESSAGE);
        }
      }
    }

    // 2. Resolve Active Claim or Idempotent Completed Run
    if (!run) {
      // Check if input.runId was mistakenly passed as the claim ID
      if (input.runId && UUID_PATTERN.test(input.runId)) {
        const claimMatch = await transaction.workClaim.findFirst({
          where: {
            actorId,
            id: input.runId,
            workId: work.id,
            ...(isTerminalStatus && actor.actorKind !== 'AGENT' ? {} : { leaseUntil: { gt: new Date() } }),
          },
        });
        if (claimMatch) {
          activeClaim = claimMatch;
        }
      }

      if (!activeClaim) {
        activeClaim = await transaction.workClaim.findFirst({
          where: {
            actorId,
            workId: work.id,
            ...(isTerminalStatus && actor.actorKind !== 'AGENT' ? {} : { leaseUntil: { gt: new Date() } }),
          },
        });
      }

      if (activeClaim) {
        // Constraint 4: Row-level lock on WorkClaim to guarantee serialization under concurrent requests
        await transaction.$queryRaw`SELECT id FROM "WorkClaim" WHERE id = ${activeClaim.id}::uuid FOR UPDATE`;

        // Constraint 1: Check for existing open run under this claimId
        const openRun = await transaction.workRun.findFirst({
          where: {
            claimId: activeClaim.id,
            status: { in: ['QUEUED', 'RUNNING', 'BLOCKED'] },
          },
          orderBy: { startedAt: 'desc' },
        });

        if (openRun) {
          // Rebind to open run under this claim!
          run = openRun;
        }
      } else {
        // No active claim and no run found by id. There used to be a fallback
        // here that returned the actor's most recent COMPLETED run for any
        // "completed" report — which meant a report carrying a new key and a
        // new receipt or SHA succeeded, registered the key, and dropped its
        // content before the terminal guard was ever reached. A proven
        // replay (same key, same content) already returned above; nothing
        // else is a replay (INV-595 follow-up).
        if (input.runId) {
          throw createNotFoundError(WORK_RUN_NOT_FOUND_MESSAGE);
        }
        late = status === 'COMPLETED' ? await lateRunAllowance(transaction, work, actorId) : null;
        if (!late) {
          const inReview = (await transaction.workflowState.findUnique({ where: { id: work.stateId }, select: { type: true } }))?.type === 'REVIEW';
          throw createValidationError(inReview && status === 'COMPLETED' ? LATE_RUN_REFUSED_MESSAGE : WORK_RUN_REQUIRES_ACTIVE_CLAIM_MESSAGE);
        }
      }
    }

    // A late run has no live lease to prove; its holder was checked above.
    if (actor.actorKind === 'AGENT' && !late) {
      assertWorkToken(run?.executionTokenHash ?? activeClaim?.executionTokenHash ?? null, input.claimToken);
      if (run?.executionRevokedAt) throw createValidationError('This execution claim has been superseded.');
    }
    const effectiveCommitSha = input.commitSha !== undefined ? input.commitSha : (run?.commitSha ?? null);
    if (noCommitReason && effectiveCommitSha) {
      throw createValidationError(WORK_RUN_COMMIT_AND_NO_COMMIT_CONFLICT_MESSAGE);
    }
    // INV-3509: a completed delivery on a code repository must name its commit
    // (or explicitly state why there is none), rather than leaving the commit
    // in free-form comments or relying on unrelated evidence rows.
    if (status === 'COMPLETED' && scheduleRound === null && !effectiveCommitSha && !noCommitReason) {
      const withLabels = await transaction.issue.findUnique({
        where: { id: work.id },
        select: { id: true, parentId: true, kind: true, repository: true, repositoryProvider: true, repositoryHost: true, labels: { select: { name: true } } },
      });
      if (withLabels) {
        const effectiveRepo = withLabels.repository ?? (await resolveEffectiveRepository(transaction, withLabels))?.repository ?? null;
        if (expectsCodeLinks({ kind: withLabels.kind, repository: effectiveRepo, labels: withLabels.labels })) {
          throw createValidationError(WORK_RUN_COMMIT_OR_REASON_REQUIRED_MESSAGE);
        }
      }
    }
    const isNew = !run;
    if (!run) {
      if (!activeClaim && !late) throw createValidationError(WORK_RUN_REQUIRES_ACTIVE_CLAIM_MESSAGE);
      const publicId = await nextRunPublicId(transaction);
      const frozen = snapshotContract(work);
      run = await transaction.workRun.create({
        data: {
          actorId,
          executionTokenHash: activeClaim?.executionTokenHash ?? null,
          executionId: activeClaim?.executionId ?? null,
          baseRevision: work.revision,
          contractRevision: frozen.contractRevision,
          acceptanceDigest: frozen.acceptanceDigest,
          contractSnapshot: JSON.parse(JSON.stringify(frozen.contractSnapshot)),
          claimSnapshotId: activeClaim?.id ?? null,
          repository: work.repository,
          commitSha: input.commitSha ?? null,
          noCommitReason,
          pullRequestNumber: input.pullRequestNumber ?? null,
          claimId: activeClaim?.id ?? null,
          externalUrl: input.externalUrl ?? null,
          phase: input.phase ?? null,
          publicId,
          lastActivityAt: new Date(),
          status: status ?? 'RUNNING',
          summary: input.summary ?? null,
          ...followupsData,
          ...scheduleData,
          workId: work.id,
          ...(status && TERMINAL_RUN_STATUSES.includes(status) ? { endedAt: new Date() } : {}),
        },
      });
    } else {
      if (run.actorId !== actorId) {
        throw createValidationError(WORK_RUN_ACTOR_MISMATCH_MESSAGE);
      }
      if (TERMINAL_RUN_STATUSES.includes(run.status)) {
        // A proven replay (same idempotencyKey, identical request hash) has
        // already returned above. Anything that reaches here — a keyless
        // re-report, or a keyed one carrying a new receipt, summary, SHA, PR
        // or phase — is not provably the same request, and the server does
        // not keep the original to compare "looks the same" field by field.
        // Refuse; never accept and silently drop the content (INV-595).
        if (status && status !== run.status) {
          throw createValidationError(WORK_RUN_TERMINAL_MESSAGE);
        }
        throw createValidationError(WORK_RUN_TERMINAL_REPLAY_MESSAGE);
      }

      // Agents must still hold a live lease at every write, including terminal reports.
      // Human historical reporting retains its previous expiry behavior.
      if (!activeClaim) {
        if (!run.claimId) throw createValidationError(WORK_RUN_REQUIRES_ACTIVE_CLAIM_MESSAGE);
        activeClaim = await transaction.workClaim.findFirst({
          where: {
            actorId,
            id: run.claimId,
            workId: work.id,
            ...(isTerminalStatus && actor.actorKind !== 'AGENT' ? {} : { leaseUntil: { gt: new Date() } }),
          },
        });
        if (!activeClaim) throw createValidationError(WORK_RUN_REQUIRES_ACTIVE_CLAIM_MESSAGE);
      }
      if (status && status !== run.status && !ALLOWED_RUN_TRANSITIONS[run.status].includes(status)) {
        throw createValidationError(WORK_RUN_TRANSITION_INVALID_MESSAGE);
      }
      const targetChanged = (input.commitSha !== undefined && input.commitSha !== run.commitSha) ||
        (input.pullRequestNumber !== undefined && input.pullRequestNumber !== run.pullRequestNumber);
      const update = await transaction.workRun.updateMany({
        where: { id: run.id, updatedAt: run.updatedAt },
        data: {
          ...(status ? { status } : {}),
          ...(input.commitSha !== undefined ? { commitSha: input.commitSha } : {}),
          ...(noCommitReason !== null ? { noCommitReason } : {}),
          ...(input.pullRequestNumber !== undefined ? { pullRequestNumber: input.pullRequestNumber } : {}),
          ...(input.phase !== undefined ? { phase: input.phase } : {}),
          ...(input.summary !== undefined ? { summary: input.summary } : {}),
          ...(input.externalUrl !== undefined ? { externalUrl: input.externalUrl } : {}),
          ...followupsData,
          ...scheduleData,
          // Any report is the executor doing something (INV-996).
          lastActivityAt: new Date(),
          staleNotifiedAt: null,
          ...(status && TERMINAL_RUN_STATUSES.includes(status) ? { endedAt: new Date() } : {}),
          ...(status === 'COMPLETED' ? { claimId: null } : {}),
        },
      });
      if (update.count !== 1) throw createValidationError(WORK_RUN_CONFLICT_MESSAGE);
      run = await transaction.workRun.findUniqueOrThrow({ where: { id: run.id } });
      if (targetChanged) await transaction.workEvidence.updateMany({ where: { runId: run.id, verificationNextAt: { not: null } }, data: { verificationNextAt: new Date() } });
    }

    if (late) {
      // The lease the sweep has not removed yet goes now; the audit says this run came late.
      if (late.staleClaimId) await transaction.workClaim.deleteMany({ where: { id: late.staleClaimId } });
      await recordWorkAudit(transaction, {
        actor: { ...actor, reason: lateRunReason(run.publicId, late.expiredAt) },
        after: selectIssueSnapshot(work),
        before: selectIssueSnapshot(work),
        workId: work.id,
      });
    }

    const eventType = eventTypeForRun(isNew, run.status, input.decisionRequested);
    let eventId: string | null = null;
    if (eventType) {
      const enqueued = await enqueueWorkEvent(transaction, {
        payload: {
          runId: run.id,
          publicId: run.publicId,
          status: run.status,
          phase: run.phase,
          summary: run.summary,
          externalUrl: run.externalUrl,
        },
        type: eventType,
        workId: work.id,
        workIdentifier: work.identifier,
      });
      eventId = enqueued.id;
    }

    // A receipt attaches to the audit *this* report writes — the state
    // transition, if there was one. Not every report writes one.
    let nextWork = work;
    let transitionAuditId: string | null = null;
    if (run.status === 'RUNNING') {
      ({ auditId: transitionAuditId, work: nextWork } = await moveToInProgress(transaction, work, actor));
    } else if (run.status === 'COMPLETED') {
      if (input.followups) await linkFollowups(transaction, input.followups, work.id, actorId);
      // A scheduled round ends where it began: the item stays in its state for the next round (INV-1582).
      if (run.scheduleRound === null) ({ auditId: transitionAuditId, work: nextWork } = await moveToInReview(transaction, work, actor));
      if (activeClaim) {
        await transaction.workClaim.deleteMany({ where: { id: activeClaim.id } });
      }
    }

    // Human gate: when an attempt finishes (or explicitly asks for a
    // decision), the human assignee — or the team owners — learns that a
    // decision is theirs to make. Projected in-transaction so notifications
    // can never lag or drift from the work state they describe.
    if (eventId && (eventType === 'decision.requested' || eventType === 'run.completed')) {
      await projectWorkNotifications(transaction, {
        eventId,
        payload: {
          externalUrl: run.externalUrl,
          phase: run.phase,
          publicId: run.publicId,
          summary: run.summary,
        },
        type: eventType,
        work,
      });
    }

    if (idempotencyId) {
      await completeWorkIdempotency(transaction, idempotencyId, work.id, run.id);
    }

    // Return the row after the Review transition and shadow evaluation.
    const freshWork = await transaction.issue.findUniqueOrThrow({ where: { id: nextWork.id } });
    if (input.receipt) {
      if (!transitionAuditId) {
        throw createValidationError(RUN_RECEIPT_NEEDS_AUDIT_MESSAGE);
      }
      await attachDecisionReceipt(transaction, { auditId: transitionAuditId, receipt: input.receipt });
    }
    return { run, work: freshWork, followupsMissing };
  });
  return { ...reported, commitUnverified };
}

export const RUN_RECEIPT_NEEDS_AUDIT_MESSAGE =
  'This report changed nothing audited, so there is no write for a receipt to explain. Attach the receipt to the report that moves the work (e.g. status: completed), or to the answer/proposal it belongs to.';

export async function moveToInProgress(
  prisma: DatabaseClient,
  work: Issue,
  actor: WriteActor,
): Promise<{ auditId: string | null; work: Issue }> {
  const currentState = await prisma.workflowState.findUnique({
    where: { id: work.stateId },
    select: { type: true },
  });

  if (!currentState || (currentState.type !== 'UNSTARTED' && currentState.type !== 'BACKLOG')) {
    return { auditId: null, work };
  }

  const startedState = await prisma.workflowState.findFirst({
    where: {
      teamId: work.teamId,
      type: 'STARTED',
    },
    orderBy: { position: 'asc' },
    select: { id: true },
  });

  if (!startedState) {
    return { auditId: null, work };
  }

  const transition = await prisma.issue.updateMany({
    where: { id: work.id, stateId: work.stateId },
    data: {
      stateId: startedState.id,
    },
  });

  if (transition.count === 1) {
    const updated = await prisma.issue.findUniqueOrThrow({ where: { id: work.id } });
    // The move to In Progress was the one state transition that left no
    // audit row: a work item could start with nobody named as starting it.
    const auditId = await recordWorkAudit(prisma, {
      actor,
      after: selectIssueSnapshot(updated),
      before: selectIssueSnapshot(work),
      workId: work.id,
    });
    return { auditId, work: updated };
  }

  return { auditId: null, work };
}

export async function moveToInReview(
  prisma: DatabaseClient,
  work: Issue,
  actor: WriteActor,
): Promise<{ auditId: string | null; work: Issue }> {
  const currentState = await prisma.workflowState.findUnique({
    where: { id: work.stateId },
    select: { type: true },
  });

  if (!currentState || currentState.type === 'REVIEW' || currentState.type === 'COMPLETED' || currentState.type === 'CANCELED') {
    return { auditId: null, work };
  }

  const reviewState = await prisma.workflowState.findFirst({
    where: {
      teamId: work.teamId,
      type: 'REVIEW',
    },
    orderBy: { position: 'asc' },
    select: { id: true },
  });

  if (!reviewState) throw createValidationError(WORK_REVIEW_STATE_MISSING_MESSAGE);
  // An incident reaches Review once resolved (INV-1125): its run completes after resolvedAt is set.
  if (!work.resolvedAt && (await isIncidentWork(prisma, work.id))) {
    throw createValidationError(INCIDENT_REVIEW_NEEDS_RESOLVED_MESSAGE);
  }

  // Optimistic guard: only the first concurrent COMPLETED reporter wins the
  // REVIEW transition. Losers re-read; if the work already moved to a terminal
  // review state they become idempotent no-ops instead of double-incrementing
  // revision and emitting a duplicate work.review_submitted event.
  const transition = await prisma.issue.updateMany({
    where: { id: work.id, revision: work.revision, stateId: work.stateId },
    data: {
      revision: { increment: 1 },
      stateId: reviewState.id,
    },
  });
  if (transition.count !== 1) {
    const fresh = await prisma.issue.findUniqueOrThrow({ where: { id: work.id } });
    const freshState = await prisma.workflowState.findUnique({
      where: { id: fresh.stateId },
      select: { type: true },
    });
    if (freshState && (freshState.type === 'REVIEW' || freshState.type === 'COMPLETED' || freshState.type === 'CANCELED')) {
      return { auditId: null, work: fresh };
    }
    throw createValidationError(WORK_RUN_CONFLICT_MESSAGE);
  }
  const updated = await prisma.issue.findUniqueOrThrow({ where: { id: work.id } });
  const auditId = await recordWorkAudit(prisma, {
    actor,
    after: selectIssueSnapshot(updated),
    before: selectIssueSnapshot(work),
    workId: work.id,
  });
  await enqueueWorkEvent(prisma, {
    payload: { fromRevision: work.revision, toRevision: updated.revision },
    type: 'work.review_submitted',
    workId: work.id,
    workIdentifier: work.identifier,
  });
  return { auditId, work: updated };
}
