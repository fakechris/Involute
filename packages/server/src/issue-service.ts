import { reserveWorkIdempotency, hashIdempotencyRequest, completeWorkIdempotency } from './idempotency.js';
import { DEFAULT_GITHUB_HOST } from '@lumenopen/involute-shared';
import { resolveRepositoryFields } from './repository-identity.js';
import { allocateNextIssueIdentifier } from './identifier-alias.js';
import { assertProjectNotFrozen } from './project-freeze.js';
import { syncAutoAcceptBugsPolicy } from './autonomy-service.js';
import { validProjectWebOrigins } from './web-origins.js';
import type { BugReproducibility, Comment, FieldDefinition, Issue, IssueSeverity, Prisma, PrismaClient, WorkflowState, WorkflowStateType, WorkResolution } from '@prisma/client';

import {
  ASSIGNEE_NOT_FOUND_MESSAGE,
  BUG_NO_BACKLOG_MESSAGE,
  WORK_CANCEL_RESOLUTION_REQUIRED_MESSAGE,
  WORK_RESOLUTION_NOT_CLOSING_MESSAGE,
  COMMENT_NOT_FOUND_MESSAGE,
  COMMENT_PARENT_ISSUE_MISMATCH_MESSAGE,
  createNotFoundError,
  createValidationError,
  ISSUE_LABEL_NOT_FOUND_MESSAGE,
  ISSUE_NOT_FOUND_MESSAGE,
  PARENT_ISSUE_CYCLE_MESSAGE,
  PARENT_ISSUE_NOT_FOUND_MESSAGE,
  PARENT_ISSUE_SELF_REFERENCE_MESSAGE,
  PARENT_ISSUE_TEAM_MISMATCH_MESSAGE,
  SNOOZE_REQUIRES_CANDIDATE_MESSAGE,
  TEAM_HAS_NO_WORKFLOW_STATES_MESSAGE,
  TEAM_NOT_FOUND_MESSAGE,
  WORKFLOW_STATE_NOT_FOUND_MESSAGE,
  WORKFLOW_STATE_TEAM_CREATE_MISMATCH_MESSAGE,
  WORKFLOW_STATE_TEAM_UPDATE_MISMATCH_MESSAGE,
  WORK_COMMIT_REQUIRES_ACCEPTANCE_MESSAGE,
  WORK_CONTRACT_UPDATE_FORBIDDEN_MESSAGE,
  WORK_UPDATE_REVIEW_REQUIRES_RUN_REPORT_MESSAGE,
  WORK_UPDATE_STARTED_REQUIRES_CLAIM_MESSAGE,
  PROJECT_ALIAS_FORMAT_MESSAGE,
  PROJECT_ALIAS_KIND_MESSAGE,
  PROJECT_ALIAS_TAKEN_MESSAGE,
  WORK_REVISION_CONFLICT_MESSAGE,
  PROJECT_NOT_FOUND_MESSAGE,
  CYCLE_NOT_FOUND_MESSAGE,
  AGENT_DESCRIPTION_REQUIRED_MESSAGE,
  INCIDENT_REVIEW_NEEDS_RESOLVED_MESSAGE,
  INCIDENT_TIMES_NOT_INCIDENT_MESSAGE,
} from './errors.js';
import { publicMessage } from './i18n/index.js';
import { assertActorCan, isAcceptStateType, sanitizeWorkTitle, validateAgentDescription } from './claim-service.js';
import { assertNoWorkLinkCycle, syncContainsFromParentId } from './link-service.js';
import { syncCommentMentions } from './mention-service.js';
import { linkMentionedWork } from './mention-links.js';
import { claimReferencedUploads } from './claim-uploads.js';
import { enqueueCommentEvents } from './comment-events.js';
import { enqueueWorkEvent } from './event-outbox.js';
import { openAgentRequestsForMentions } from './agent-request-from-mention.js';
import { answerNeedInfoByComment } from './need-info-service.js';
import { findWorkByIdOrIdentifier } from './context-service.js';
import { notifyMentionedHumans } from './mention-notifications.js';
import { assertNodeHierarchy, getContainsDescendantIds, lockWorkGraph } from './graph-integrity.js';
import { orderWorkflowStates } from './workflow-state-order.js';

export const AUTO_ACCEPT_BUGS_HUMAN_ONLY_MESSAGE = 'Only a person can turn automatic acceptance of verified bug fixes on or off.';
export const AUTO_ACCEPT_BUGS_PROJECT_ONLY_MESSAGE = 'Automatic acceptance of verified bug fixes is set on a PROJECT.';
import { writeWorkTombstone } from './work-tombstone.js';
import { writeWorkDeletion } from './work-deletion.js';
import { assertSingleType, isBugWork, isIncidentWork, isResearchWork } from './labels.js';
import { assertBugCloseReason, enqueueWorkCanceledEvent, parseWorkResolution } from './work-resolution.js';
import { assertAgentMayCloseResearch, RESEARCH_CLOSE_REASON } from './research-closure.js';
import { assertIncidentMayClose } from './incident-closure.js';
import {
  INTERNAL_WRITE_ACTOR,
  recordWorkAudit,
  claimIssueRevision,
  selectIssueSnapshot,
  type WriteActor,
} from './work-service.js';
import { resolveAttentionNotifications } from './notification-service.js';
import { parseSeverity } from './severity.js';
import { mergeIncidentTimes, readIncidentTimes } from './incident-timestamps.js';
import { parseReproducibility } from './reproducibility.js';
import { parseFoundInSha } from './found-in.js';
import { type AttributesInput, applyAttributes, readAttributes, recordAttributeWrite, reindexItem, resolveDefinitionsFor, validateAttributes, typeNameFromLabels, typeNameOf } from './field-definitions.js';

export interface CreateIssueInput {
  acceptance?: string | null;
  assigneeId?: string | null;
  commitmentStatus?: Issue['commitmentStatus'] | null;
  constraints?: string | null;
  cycleId?: string | null;
  description?: string | null;
  kind?: Issue['kind'] | null;
  labelIds?: string[] | null;
  outcome?: string | null;
  parentId?: string | null;
  priority?: number | null;
  projectId?: string | null;
  repository?: string | null;
  /** INV-3494: code host identity; resolved from repository URL when omitted. */
  repositoryProvider?: string | null;
  repositoryHost?: string | null;
  scope?: string | null;
  /** Impact, independent of priority (INV-1115). */
  severity?: IssueSeverity | null;
  /** Type: Incident impact timestamps (INV-1125); the caller has checked the order. */
  impactStartedAt?: Date | null;
  detectedAt?: Date | null;
  mitigatedAt?: Date | null;
  resolvedAt?: Date | null;
  /** How often a bug reproduces (INV-1122). */
  reproducibility?: BugReproducibility | null;
  /** Browser environment of a bug report (INV-1146), already validated. */
  capture?: Prisma.InputJsonValue | null;
  /** Deploy SHA a bug was found in (INV-1121). */
  foundInSha?: string | null;
  source?: string | null;
  stateId?: string | null;
  teamId: string;
  title: string;
  verification?: string | null;
  /** Values of field definitions (INV-1503); validated against the definitions that apply. */
  attributes?: AttributesInput | null;
}

export interface UpdateIssueInput {
  /** Partial: merged onto stored values; null clears a key (INV-1503). Not a contract field. */
  attributes?: AttributesInput | null;
  acceptance?: string | null;
  alias?: string | null;
  /** PROJECT only (INV-1146): http(s) origins its app is served from; null or [] clears. */
  webOrigins?: string[] | null;
  autoAcceptBugs?: boolean | null;
  assigneeId?: string | null;
  cascadeRepository?: boolean | null;
  constraints?: string | null;
  cycleId?: string | null;
  description?: string | null;
  expectedRevision?: number | null;
  kind?: Issue['kind'] | null;
  labelIds?: string[] | null;
  outcome?: string | null;
  parentId?: string | null;
  priority?: number | null;
  projectId?: string | null;
  /** Why the change was made; recorded on the audit row. Required to cancel a bug (INV-1118). */
  reason?: string | null;
  repository?: string | null;
  /** INV-3494: code host provider (github | gitlab) and host; see repository-identity.ts. */
  repositoryProvider?: string | null;
  repositoryHost?: string | null;
  /** Why work is closed, when moving it to a CANCELED state (INV-1118). */
  resolution?: string | null;
  scope?: string | null;
  /** SEV1–SEV3; null clears it. Never changes the SLA, which follows priority (INV-1115). */
  severity?: IssueSeverity | string | null;
  /**
   * Type: Incident only (INV-1125): Date or ISO string. Impact started and
   * detected can be moved, not cleared; mitigated and resolved take null.
   * Order is checked against the stored values.
   */
  impactStartedAt?: Date | string | null;
  detectedAt?: Date | string | null;
  mitigatedAt?: Date | string | null;
  resolvedAt?: Date | string | null;
  /** ALWAYS / SOMETIMES / ONCE; null clears it. SOMETIMES / ONCE keep a bug out of auto-accept (INV-1122). */
  reproducibility?: BugReproducibility | string | null;
  /** Deploy SHA (7–40 hex) a bug was found in; null clears it (INV-1121). */
  foundInSha?: string | null;
  snoozedUntil?: Date | null;
  stateId?: string | null;
  /** The item that replaced this one (INV-1498): identifier or UUID; null clears. Not a contract field, so an agent may set it on committed work. */
  supersededById?: string | null;
  title?: string | null;
  verification?: string | null;
}

export interface CreateCommentInput {
  idempotencyKey?: string | null;
  body: string;
  issueId: string;
  /** Reply into an existing thread. Must be a comment on the same work item. */
  parentCommentId?: string | null;
}

type WorkflowStateSelection = Pick<WorkflowState, 'id' | 'name' | 'teamId'>;
type DatabaseClient = PrismaClient | Prisma.TransactionClient;

export async function createIssue(
  prisma: PrismaClient,
  input: CreateIssueInput,
  actor: WriteActor = INTERNAL_WRITE_ACTOR,
): Promise<Issue> {
  return prisma.$transaction((transaction) => createIssueInTransaction(transaction, input, actor));
}

export async function createIssueInTransaction(
  prisma: DatabaseClient,
  input: CreateIssueInput,
  actor: WriteActor = INTERNAL_WRITE_ACTOR,
): Promise<Issue> {
  return (await createIssueWithAudit(prisma, input, actor)).issue;
}

/** Create a work item and return the id of the audit row that recorded it, for a receipt to bind to. */
export async function createIssueWithAudit(
  prisma: DatabaseClient,
  input: CreateIssueInput,
  actor: WriteActor = INTERNAL_WRITE_ACTOR,
  options: { linkMentions?: boolean } = {},
): Promise<{ auditId: string; issue: Issue }> {
  if ('$transaction' in prisma) return prisma.$transaction(tx => createIssueWithAudit(tx, input, actor, options));
  await lockWorkGraph(prisma, input.teamId);
  const team = await prisma.team.findUnique({
    where: {
      id: input.teamId,
    },
    select: {
      id: true,
    },
  });

  if (!team) {
    throw createNotFoundError(TEAM_NOT_FOUND_MESSAGE);
  }

  await assertProjectAndCycleTeam(prisma, input.teamId, input.projectId, input.cycleId);

  const state = await resolveCreateState(prisma, input.teamId, input.stateId);

  let labelConnect: Array<{ id: string }> | undefined;
  let labelNames: string[] = [];
  if (input.labelIds !== undefined && input.labelIds !== null) {
    const labelIds = [...new Set(input.labelIds)];

    if (labelIds.length > 0) {
      const labels = await prisma.issueLabel.findMany({
        where: {
          id: {
            in: labelIds,
          },
        },
        select: {
          id: true,
          name: true,
        },
      });

      if (labels.length !== labelIds.length) {
        throw createNotFoundError(ISSUE_LABEL_NOT_FOUND_MESSAGE);
      }
      assertSingleType(labels);
      labelNames = labels.map((label) => label.name);
    }

    labelConnect = labelIds.map((labelId) => ({ id: labelId }));
  }

  // Field values (INV-1503): candidates may leave required fields empty; committed work may not.
  const fields = await applyAttributes(prisma, {
    teamId: input.teamId,
    kind: input.kind ?? 'ISSUE',
    parentId: input.parentId ?? null,
    typeName: typeNameFromLabels(labelNames),
  }, input.attributes, (input.commitmentStatus ?? 'COMMITTED') === 'CANDIDATE' ? 'candidate' : 'committed');

  const repositoryFields = await resolveRepositoryFields(prisma, input.teamId, {
    ...(input.repository !== undefined ? { repository: input.repository } : {}),
    ...(input.repositoryProvider !== undefined ? { repositoryProvider: input.repositoryProvider } : {}),
    ...(input.repositoryHost !== undefined ? { repositoryHost: input.repositoryHost } : {}),
  });

  const identifier = await allocateNextIssueIdentifier(prisma, input.teamId);

  const created = await prisma.issue.create({
      data: {
        acceptance: input.acceptance ?? null,
        assigneeId: input.assigneeId ?? null,
        commitmentStatus: input.commitmentStatus ?? 'COMMITTED',
        constraints: input.constraints ?? null,
        cycleId: input.cycleId ?? null,
        description: input.description ?? null,
        identifier,
        kind: input.kind ?? 'ISSUE',
        outcome: input.outcome ?? null,
        parentId: input.parentId ?? null,
        priority: input.priority ?? 0,
        severity: parseSeverity(input.severity) ?? null,
        impactStartedAt: input.impactStartedAt ?? null,
        detectedAt: input.detectedAt ?? null,
        mitigatedAt: input.mitigatedAt ?? null,
        resolvedAt: input.resolvedAt ?? null,
        reproducibility: parseReproducibility(input.reproducibility) ?? null,
        ...(input.capture ? { capture: input.capture } : {}),
        foundInSha: parseFoundInSha(input.foundInSha) ?? null,
        projectId: input.projectId ?? null,
        repository: repositoryFields.repository,
        repositoryProvider: repositoryFields.repositoryProvider,
        repositoryHost: repositoryFields.repositoryHost,
        scope: input.scope ?? null,
        source: input.source ?? null,
        stateId: state.id,
        teamId: input.teamId,
        title: input.title,
        verification: input.verification ?? null,
        attributes: fields.attributes as Prisma.InputJsonValue,
        ...(labelConnect ? { labels: { connect: labelConnect } } : {}),
      },
    });

  // Created straight into Done, an incident meets the closing rule too (INV-1126).
  if (labelConnect?.length && (await prisma.workflowState.findUnique({ where: { id: state.id }, select: { type: true } }))?.type === 'COMPLETED') {
    await assertIncidentMayClose(prisma, created);
  }

  await syncContainsFromParentId(prisma, created.id, created.parentId, actor);
  await recordAttributeWrite(prisma, created.id, fields);
  const auditId = await recordWorkAudit(prisma, {
      actor,
      after: selectIssueSnapshot(created),
      workId: created.id,
    });
  // Callers that add their own typed links first (proposals with blocked_by)
  // link mentions afterwards, so a declared BLOCKS is not shadowed by RELATED_TO.
  if (options.linkMentions !== false) {
    await linkMentionedWork(prisma, { workId: created.id, teamId: created.teamId, texts: mentionTexts(created), actor });
  }
  await claimReferencedUploads(prisma, actor, created.id, created.description);

  return { auditId, issue: created };
}

export async function updateIssue(
  prisma: DatabaseClient,
  id: string,
  input: UpdateIssueInput,
  actor: WriteActor = INTERNAL_WRITE_ACTOR,
): Promise<Issue> {
  // Inside a caller's transaction (accepting a contract amendment, INV-869) the
  // update joins it, so the caller's own writes commit or roll back with it.
  await assertProjectNotFrozen(prisma, id);
  const inTransaction = <T>(run: (transaction: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    '$transaction' in prisma ? prisma.$transaction(run) : run(prisma);
  return inTransaction(async (transaction) => {
    const hint = await transaction.issue.findUnique({ where: { id }, select: { teamId: true } });
    if (!hint) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
    await lockWorkGraph(transaction, hint.teamId);
    // The new parent may be named by its identifier, as on create (INV-744):
    // the pickers know a project by the identifier people read.
    const nextParent = typeof input.parentId === 'string' ? await findWorkByIdOrIdentifier(transaction, input.parentId.trim()) : null;
    if (typeof input.parentId === 'string' && !nextParent) throw createNotFoundError(PARENT_ISSUE_NOT_FOUND_MESSAGE);
    if (nextParent) {
      input = { ...input, parentId: nextParent.id };
      // Moving into another project's repository keeps that project's code host,
      // so a self-hosted one is not taken for github.com.
      if (nextParent.repository && input.repository === nextParent.repository && !input.repositoryProvider && !input.repositoryHost) {
        // A project saved before code hosts were recorded has none: it is on github.com,
        // and saying so keeps the moved work from holding on to its old host.
        const provider = nextParent.repositoryProvider ?? 'github';
        input = { ...input, repositoryProvider: provider, repositoryHost: nextParent.repositoryHost ?? (provider === 'github' ? DEFAULT_GITHUB_HOST : null) };
      }
    }
    const existingIssue = await transaction.issue.findUnique({
      where: {
        id,
      },
    });

    if (!existingIssue) {
      throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
    }

    if (existingIssue.deliveryRootId && ['acceptance', 'scope', 'constraints', 'outcome', 'verification', 'repository', 'parentId', 'kind'].some((field) => Object.prototype.hasOwnProperty.call(input, field))) {
      throw createValidationError('Inherited execution contracts are changed through their delivery package in Candidates.');
    }
    if (existingIssue.supersededById && input.stateId !== undefined && input.stateId !== null) {
      // A superseded item may still be closed (INV-1498), or a person may undo
      // its cancellation (INV-1930). Agents and delivery merges cannot reopen it.
      const target = await transaction.workflowState.findUnique({ where: { id: input.stateId }, select: { type: true } });
      if (target && target.type !== 'CANCELED' && target.type !== 'COMPLETED') {
        // People can undo canceling an ordinary superseded item (INV-1930).
        // Delivery merge sources (marked by the merge, INV-2005) and agents retain the no-reopen rule.
        const current = await transaction.workflowState.findUnique({ where: { id: existingIssue.stateId }, select: { type: true } });
        if (actor.actorKind !== 'HUMAN' || current?.type !== 'CANCELED' || existingIssue.deliveryMergedAt) throw createValidationError('Change the replacement work instead of reopening a superseded item.');
      }
    }


    // Agents shape candidate work via propose, but the committed contract is
    // human-owned: once COMMITTED, acceptance/scope/verification/outcome/
    // constraints can only be rewritten by a human (via commit or human update).
    if (actor.actorKind === 'AGENT' && existingIssue.commitmentStatus === 'COMMITTED') {
      const contractFields = ['acceptance', 'constraints', 'outcome', 'scope', 'verification'] as const;
      const rewritesContract = contractFields.some(
        (field) => field in input && input[field] !== undefined,
      );
      if (rewritesContract) {
        throw createValidationError(WORK_CONTRACT_UPDATE_FORBIDDEN_MESSAGE);
      }
    }

    // Commit requires acceptance, so a later edit may not clear it.
    if (
      existingIssue.commitmentStatus === 'COMMITTED' &&
      'acceptance' in input &&
      input.acceptance !== undefined &&
      !input.acceptance?.trim()
    ) {
      throw createValidationError(WORK_COMMIT_REQUIRES_ACCEPTANCE_MESSAGE);
    }

    if (
      input.expectedRevision !== undefined &&
      input.expectedRevision !== null &&
      existingIssue.revision !== input.expectedRevision
    ) {
      throw createValidationError(WORK_REVISION_CONFLICT_MESSAGE);
    }


    await assertProjectAndCycleTeam(
      transaction,
      existingIssue.teamId,
      input.projectId,
      input.cycleId,
    );

    let nextParentId: string | null | undefined;

    const data: Prisma.IssueUpdateInput = {};
    let attributeWrite: Awaited<ReturnType<typeof applyAttributes>> | null = null;
    if ('supersededById' in input && input.supersededById !== undefined) {
      // Who replaced this item (INV-1498); a relation on the checked input.
      const replacementId = await resolveSupersededBy(transaction, existingIssue, input.supersededById);
      data.supersededBy = replacementId ? { connect: { id: replacementId } } : { disconnect: true };
      // A replacement set by hand is not a delivery merge (INV-2005): the item is listed again.
      if (replacementId !== existingIssue.supersededById) data.deliveryMergedAt = null;
    }
    // A person moving work into Done is an acceptance (INV-790): it is recorded
    // like workReview, whichever control did it (dropdown, drawer, drag, API).
    let acceptedByPerson = false;
    // An agent closing committed research (INV-912) is the one non-human Done.
    let researchClosedByAgent = false;

    const closeResolution = parseWorkResolution(input.resolution);
    const closeReason = input.reason?.trim() || null;
    // Set when this update moves the work into a CANCELED state.
    let canceledWith: WorkResolution | null = null;
    let nextStateType: WorkflowStateType | null = null;

    if ('stateId' in input && input.stateId) {
      const state = await transaction.workflowState.findUnique({
        where: {
          id: input.stateId,
        },
        select: {
          id: true,
          name: true,
          type: true,
          teamId: true,
        },
      });

      if (!state) {
        throw createNotFoundError(WORKFLOW_STATE_NOT_FOUND_MESSAGE);
      }

      if (state.teamId !== existingIssue.teamId) {
        throw createValidationError(WORKFLOW_STATE_TEAM_UPDATE_MISMATCH_MESSAGE);
      }

      if (state.type === 'COMPLETED' && state.id !== existingIssue.stateId && (existingIssue.deliveryRootId || await transaction.deliveryPackage.count({ where: { workId: existingIssue.id } }))) {
        // Say which package and where it is accepted (INV-1534), not only that it was refused.
        const root = existingIssue.deliveryRootId
          ? await transaction.issue.findUnique({ where: { id: existingIssue.deliveryRootId }, select: { identifier: true } })
          : null;
        const packageIdentifier = root?.identifier ?? existingIssue.identifier;
        throw createValidationError(
          root
            ? `${existingIssue.identifier} is part of delivery package ${root.identifier}: accept ${root.identifier} from In Review; that accepts every implementation unit together.`
            : `${existingIssue.identifier} is a delivery package: accept it from In Review; that checks every implementation unit together.`,
          // Straight to the package on In Review (INV-1535).
          { next: { label: publicMessage('next.goToInReview'), path: `/in-review?focus=${encodeURIComponent(packageIdentifier)}` } },
        );
      }

      if (isAcceptStateType(state.type)) {
        if (
          state.type === 'COMPLETED' &&
          state.id !== existingIssue.stateId &&
          actor.actorKind === 'AGENT' &&
          (await isResearchWork(transaction, existingIssue.id))
        ) {
          // The record that will stand is the one checked: a description sent with the close replaces the stored one.
          const description = input.description === undefined ? existingIssue.description : input.description;
          await assertAgentMayCloseResearch(transaction, { ...existingIssue, description }, actor);
          researchClosedByAgent = true;
        } else {
          assertActorCan(actor.actorKind, 'accept');
        }
      }

      // INV-3509: committed work enters In Progress through work_claim and
      // In Review through run_report(completed), so who is working and what
      // was delivered stay structured instead of bypassed via work_update.
      // Incidents still move to In Review via work_update(resolved_at).
      if (
        actor.actorKind === 'AGENT' &&
        existingIssue.commitmentStatus === 'COMMITTED' &&
        state.id !== existingIssue.stateId
      ) {
        if (state.type === 'STARTED') {
          throw createValidationError(WORK_UPDATE_STARTED_REQUIRES_CLAIM_MESSAGE);
        }
        if (state.type === 'REVIEW' && !(await isIncidentWork(transaction, existingIssue.id))) {
          throw createValidationError(WORK_UPDATE_REVIEW_REQUIRES_RUN_REPORT_MESSAGE);
        }
      }

      // An incident closes with its follow-ups (and, SEV1/SEV2, its postmortem),
      // whoever closes it (INV-1126). Checked against the values this update saves.
      if (state.type === 'COMPLETED' && state.id !== existingIssue.stateId) {
        const severity = parseSeverity(input.severity);
        await assertIncidentMayClose(transaction, {
          ...existingIssue,
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(severity !== undefined ? { severity } : {}),
        });
      }

      if (state.type === 'COMPLETED' && state.id !== existingIssue.stateId && actor.actorKind === 'HUMAN' && actor.actorId) {
        const current = await transaction.workflowState.findUnique({ where: { id: existingIssue.stateId }, select: { type: true } });
        acceptedByPerson = current?.type !== 'COMPLETED';
      }

      // Closing without doing it says why (INV-1118): a resolution, and a reason for a bug.
      if (state.type === 'CANCELED' && state.id !== existingIssue.stateId) {
        const current = await transaction.workflowState.findUnique({ where: { id: existingIssue.stateId }, select: { type: true } });
        if (current?.type !== 'CANCELED') {
          const claim = await transaction.workClaim.findUnique({ where: { workId: existingIssue.id } });
          if (claim && claim.leaseUntil > new Date()) throw createValidationError('This item has an active claim; release it before canceling.');
          if (!closeResolution) throw createValidationError(WORK_CANCEL_RESOLUTION_REQUIRED_MESSAGE);
          assertBugCloseReason(await isBugWork(transaction, existingIssue.id), closeReason);
          canceledWith = closeResolution;
        }
      }
      nextStateType = state.type;

      // Zero-bug (INV-750): a committed bug is fixed or declined, never parked.
      if (
        state.type === 'BACKLOG' &&
        state.id !== existingIssue.stateId &&
        existingIssue.commitmentStatus === 'COMMITTED' &&
        (await isBugWork(transaction, existingIssue.id))
      ) {
        throw createValidationError(BUG_NO_BACKLOG_MESSAGE);
      }

      data.state = {
        connect: {
          id: state.id,
        },
      };
    }

    // The resolution belongs to a canceled item: set on the way in, kept while
    // it stays canceled (it may be corrected), cleared when it is reopened.
    if (closeResolution || nextStateType) {
      const finalStateType = nextStateType ?? (await transaction.workflowState.findUnique({ where: { id: existingIssue.stateId }, select: { type: true } }))?.type;
      if (finalStateType === 'CANCELED') {
        if (closeResolution && closeResolution !== existingIssue.resolution) data.resolution = closeResolution;
      } else if (closeResolution) {
        // A rejected candidate keeps its resolution; anything else is not closing.
        throw createValidationError(WORK_RESOLUTION_NOT_CLOSING_MESSAGE);
      } else if (existingIssue.resolution && existingIssue.commitmentStatus !== 'REJECTED') {
        data.resolution = null;
      }
    }

    if ('title' in input && input.title !== undefined && input.title !== null) {
      data.title = sanitizeWorkTitle(input.title).title;
    }

    if ('description' in input) {
      if (existingIssue.commitmentStatus === 'CANDIDATE' && actor.actorKind === 'AGENT') {
        validateAgentDescription(input.description, actor);
      } else if (input.description && /^ref\s*:?\s*docs\//i.test(input.description.trim())) {
        throw createValidationError(AGENT_DESCRIPTION_REQUIRED_MESSAGE);
      }
      data.description = input.description ?? null;
    }

    if ('priority' in input && input.priority !== undefined && input.priority !== null) {
      data.priority = input.priority;
    }

    // Severity is re-judged like any field: the audit row keeps the old value (INV-1115).
    const severity = parseSeverity(input.severity);
    if (severity !== undefined) {
      data.severity = severity;
    }

    // Incident impact timestamps (INV-1125): Type: Incident only, kept in
    // order, audited like any field; In Review needs resolvedAt.
    const incidentTimes = readIncidentTimes(input);
    const touchesIncidentTimes = Object.keys(incidentTimes).length > 0;
    const entersReview = nextStateType === 'REVIEW' && existingIssue.stateId !== input.stateId;
    if (touchesIncidentTimes || entersReview) {
      const incident = await isIncidentWork(transaction, existingIssue.id);
      if (touchesIncidentTimes && !incident) throw createValidationError(INCIDENT_TIMES_NOT_INCIDENT_MESSAGE);
      if (incident) {
        const { next, changed } = mergeIncidentTimes(existingIssue, incidentTimes);
        Object.assign(data, changed);
        const finalStateType = nextStateType ?? (await transaction.workflowState.findUnique({ where: { id: existingIssue.stateId }, select: { type: true } }))?.type;
        if (finalStateType === 'REVIEW' && !next.resolvedAt) throw createValidationError(INCIDENT_REVIEW_NEEDS_RESOLVED_MESSAGE);
      }
    }

    const reproducibility = parseReproducibility(input.reproducibility);
    if (reproducibility !== undefined) {
      data.reproducibility = reproducibility;
    }

    const foundInSha = parseFoundInSha(input.foundInSha);
    if (foundInSha !== undefined) {
      data.foundInSha = foundInSha;
    }

    // Field values (INV-1503): checked against the definitions for the item's
    // Kind × Type after this update; only a write that touches attributes is checked.
    if ('attributes' in input && input.attributes !== undefined && input.attributes !== null) {
      let typeName: string | null;
      if (input.labelIds !== undefined && input.labelIds !== null) {
        const labels = await transaction.issueLabel.findMany({ where: { id: { in: input.labelIds } }, select: { name: true } });
        typeName = typeNameFromLabels(labels.map((label) => label.name));
      } else {
        typeName = await typeNameOf(transaction, existingIssue.id);
      }
      const fields = await applyAttributes(transaction, {
        id: existingIssue.id,
        teamId: existingIssue.teamId,
        kind: input.kind ?? existingIssue.kind,
        parentId: input.parentId === undefined ? existingIssue.parentId : input.parentId,
        typeName,
        existing: existingIssue.attributes,
      }, input.attributes, existingIssue.commitmentStatus === 'COMMITTED' ? 'committed' : 'candidate');
      if (fields.changed.length) {
        data.attributes = fields.attributes as Prisma.InputJsonValue;
        attributeWrite = fields;
      }
    }

    // A move, a Type change or a Kind change can change which field definitions
    // apply (INV-1523): required ones are checked (defaults filled) and the
    // item's index rows are rebuilt after the update.
    const placementChanged = input.parentId !== undefined || (input.labelIds !== undefined && input.labelIds !== null) || (input.kind !== undefined && input.kind !== null && input.kind !== existingIssue.kind);
    let reindexDefinitions: FieldDefinition[] | null = null;
    if (placementChanged) {
      let typeName: string | null;
      if (input.labelIds !== undefined && input.labelIds !== null) {
        const labels = await transaction.issueLabel.findMany({ where: { id: { in: input.labelIds } }, select: { name: true } });
        typeName = typeNameFromLabels(labels.map((label) => label.name));
      } else {
        typeName = await typeNameOf(transaction, existingIssue.id);
      }
      const subject = { id: existingIssue.id, teamId: existingIssue.teamId, kind: input.kind ?? existingIssue.kind, parentId: input.parentId === undefined ? existingIssue.parentId : input.parentId, typeName };
      reindexDefinitions = await resolveDefinitionsFor(transaction, subject);
      if (!attributeWrite) {
        const checked = validateAttributes(reindexDefinitions, readAttributes(existingIssue.attributes), {}, existingIssue.commitmentStatus === 'COMMITTED' ? 'committed' : 'candidate');
        if (checked.changed.length) data.attributes = checked.attributes as Prisma.InputJsonValue;
      }
    }

    // Snooze is candidate-pool governance: committed work has a human owner
    // and a delivery contract, so pausing it silently would be wrong.
    if ('snoozedUntil' in input) {
      if (input.snoozedUntil && existingIssue.commitmentStatus !== 'CANDIDATE') {
        throw createValidationError(SNOOZE_REQUIRES_CANDIDATE_MESSAGE);
      }
      data.snoozedUntil = input.snoozedUntil ?? null;
    }

    if ('assigneeId' in input) {
      if (input.assigneeId === null) {
        data.assignee = {
          disconnect: true,
        };
      } else if (input.assigneeId !== undefined) {
        const assignee = await transaction.user.findUnique({
          where: {
            id: input.assigneeId,
          },
          select: {
            id: true,
          },
        });

        if (!assignee) {
          throw createNotFoundError(ASSIGNEE_NOT_FOUND_MESSAGE);
        }

        data.assignee = {
          connect: {
            id: assignee.id,
          },
        };
      }
    }

    if ('labelIds' in input && input.labelIds !== null && input.labelIds !== undefined) {
      const labelIds = [...new Set(input.labelIds)];

      if (labelIds.length > 0) {
        const labels = await transaction.issueLabel.findMany({
          where: {
            id: {
              in: labelIds,
            },
          },
          select: {
            id: true,
            name: true,
          },
        });

        if (labels.length !== labelIds.length) {
          throw createNotFoundError(ISSUE_LABEL_NOT_FOUND_MESSAGE);
        }
        assertSingleType(labels);
      }

      data.labels = {
        set: labelIds.map((labelId) => ({ id: labelId })),
      };
    }

    if ('parentId' in input) {
      if (input.parentId === null) {
        nextParentId = null;
        data.parent = {
          disconnect: true,
        };
      } else if (nextParent) {
        if (nextParent.id === id) {
          throw createValidationError(PARENT_ISSUE_SELF_REFERENCE_MESSAGE);
        }

        if (nextParent.teamId !== existingIssue.teamId) {
          throw createValidationError(PARENT_ISSUE_TEAM_MISMATCH_MESSAGE);
        }

        await assertNoParentCycle(transaction, id, nextParent.id);
        await assertNoWorkLinkCycle(transaction, 'CONTAINS', nextParent.id, id);

        nextParentId = nextParent.id;
        data.parent = {
          connect: {
            id: nextParent.id,
          },
        };
      }
    }

    if ('projectId' in input) {
      if (input.projectId === null) {
        data.project = { disconnect: true };
      } else if (input.projectId !== undefined) {
        data.project = { connect: { id: input.projectId } };
      }
    }

    if ('cycleId' in input) {
      if (input.cycleId === null) {
        data.cycle = { disconnect: true };
      } else if (input.cycleId !== undefined) {
        data.cycle = { connect: { id: input.cycleId } };
      }
    }

    if ('acceptance' in input) {
      data.acceptance = input.acceptance ?? null;
    }

    if ('constraints' in input) {
      data.constraints = input.constraints ?? null;
    }

    if ('outcome' in input) {
      data.outcome = input.outcome ?? null;
    }

    if ('scope' in input) {
      data.scope = input.scope ?? null;
    }

    if ('verification' in input) {
      data.verification = input.verification ?? null;
    }

    const repositoryFieldsRequested = 'repository' in input || 'repositoryProvider' in input || 'repositoryHost' in input;
    let resolvedRepository = {
      repository: existingIssue.repository,
      repositoryProvider: existingIssue.repositoryProvider,
      repositoryHost: existingIssue.repositoryHost,
    };
    if (repositoryFieldsRequested) {
      resolvedRepository = await resolveRepositoryFields(transaction, existingIssue.teamId, {
        ...('repository' in input ? { repository: input.repository } : {}),
        ...('repositoryProvider' in input ? { repositoryProvider: input.repositoryProvider } : {}),
        ...('repositoryHost' in input ? { repositoryHost: input.repositoryHost } : {}),
      }, {
        repository: existingIssue.repository,
        repositoryProvider: existingIssue.repositoryProvider,
        repositoryHost: existingIssue.repositoryHost,
      });
      data.repository = resolvedRepository.repository;
      data.repositoryProvider = resolvedRepository.repositoryProvider;
      data.repositoryHost = resolvedRepository.repositoryHost;
    }

    if ('alias' in input) {
      data.alias = await validProjectAlias(transaction, existingIssue, input);
    }

    if ('webOrigins' in input && input.webOrigins !== undefined) {
      data.webOrigins = await validProjectWebOrigins(transaction, existingIssue, input);
    }

    if ('autoAcceptBugs' in input && input.autoAcceptBugs !== undefined && input.autoAcceptBugs !== null) {
      // A person decides whether verified fixes may close themselves (INV-1075).
      if (actor.actorKind !== 'HUMAN') throw createValidationError(AUTO_ACCEPT_BUGS_HUMAN_ONLY_MESSAGE);
      if ((('kind' in input && input.kind) || existingIssue.kind) !== 'PROJECT') throw createValidationError(AUTO_ACCEPT_BUGS_PROJECT_ONLY_MESSAGE);
      data.autoAcceptBugs = input.autoAcceptBugs;
      // The same switch, as policy: an L2 / Type Bug override on the project (INV-1488).
      await syncAutoAcceptBugsPolicy(transaction, id, input.autoAcceptBugs, actor.actorId ?? null);
    }

    if ('kind' in input && input.kind) {
      data.kind = input.kind;
    }

    const nextRepository = resolvedRepository.repository;
    const repositoryChanged = repositoryFieldsRequested && (
      nextRepository !== existingIssue.repository ||
      resolvedRepository.repositoryProvider !== existingIssue.repositoryProvider ||
      resolvedRepository.repositoryHost !== existingIssue.repositoryHost
    );

    if (repositoryChanged && input.cascadeRepository) {
      const descendantIds = await getContainsDescendantIds(transaction, id);
      if (descendantIds.length > 0) {
        const descendantIssues = await transaction.issue.findMany({
          where: { id: { in: descendantIds } },
        });
        await transaction.issue.updateMany({
          where: { id: { in: descendantIds } },
          data: {
            repository: nextRepository,
            repositoryProvider: resolvedRepository.repositoryProvider,
            repositoryHost: resolvedRepository.repositoryHost,
            revision: { increment: 1 },
          },
        });
        await transaction.workRun.updateMany({
          where: { workId: { in: descendantIds } },
          data: { repository: nextRepository },
        });
        for (const descendant of descendantIssues) {
          await recordWorkAudit(transaction, {
            actor,
            after: selectIssueSnapshot({
              ...descendant,
              repository: nextRepository,
              repositoryProvider: resolvedRepository.repositoryProvider,
              repositoryHost: resolvedRepository.repositoryHost,
              revision: descendant.revision + 1,
            }),
            before: selectIssueSnapshot(descendant),
            workId: descendant.id,
          });
        }
      }
      await transaction.workRun.updateMany({
        where: { workId: id },
        data: { repository: nextRepository },
      });
    }

    if (nextParentId !== undefined || repositoryFieldsRequested || 'kind' in input) {
      await assertNodeHierarchy(transaction, {
        ...existingIssue,
        parentId: nextParentId === undefined ? existingIssue.parentId : nextParentId,
        repository: nextRepository,
        repositoryProvider: resolvedRepository.repositoryProvider,
        repositoryHost: resolvedRepository.repositoryHost,
        kind: input.kind ?? existingIssue.kind,
      }, nextParentId !== undefined);
    }

    if (Object.keys(data).length === 0) {
      return existingIssue;
    }

    if (input.expectedRevision !== undefined && input.expectedRevision !== null) {
      await claimIssueRevision(transaction, id, input.expectedRevision);
    } else {
      data.revision = { increment: 1 };
    }

    const updated = await transaction.issue.update({
      where: {
        id,
      },
      data,
    });

    if (nextParentId !== undefined) {
      await syncContainsFromParentId(transaction, id, nextParentId, actor);
    }
    if (attributeWrite) await recordAttributeWrite(transaction, id, attributeWrite);
    if (reindexDefinitions) await reindexItem(transaction, id, updated.attributes, reindexDefinitions);

    await recordWorkAudit(transaction, {
      actor: researchClosedByAgent ? { ...actor, reason: RESEARCH_CLOSE_REASON } : closeReason ? { ...actor, reason: closeReason } : actor,
      after: selectIssueSnapshot(updated),
      before: selectIssueSnapshot(existingIssue),
      workId: id,
    });
    if (mentionTexts(updated).join('\u0000') !== mentionTexts(existingIssue).join('\u0000')) {
      await linkMentionedWork(transaction, { workId: id, teamId: updated.teamId, texts: mentionTexts(updated), actor });
    }
    if (acceptedByPerson) {
      await recordStateChangeAcceptance(transaction, { before: existingIssue, after: updated, reviewerId: actor.actorId! });
    }
    if (canceledWith) {
      await enqueueWorkCanceledEvent(transaction, { work: updated, before: existingIssue, actorId: actor.actorId, resolution: canceledWith, reason: closeReason });
    }
    if ('description' in input) {
      await claimReferencedUploads(transaction, actor, id, updated.description);
    }

    return updated;
  });
}

/** The fields whose references to other work become RELATED_TO edges (INV-720). */
/**
 * A PROJECT's reference alias (INV-459, INV-793): PRs may reference its work as
 * `<ALIAS>-123`. The CI lint and the webhook match letter prefixes only, and a
 * prefix must point at one place, so an alias is 2 to 10 letters (stored
 * uppercase), belongs to a PROJECT, and is neither a team key nor another
 * project's alias. Empty clears it.
 */
async function validProjectAlias(
  db: Prisma.TransactionClient,
  existing: Pick<Issue, 'id' | 'kind'>,
  input: Pick<UpdateIssueInput, 'alias' | 'kind'>,
): Promise<string | null> {
  const alias = input.alias?.trim().toUpperCase() ?? '';
  if (!alias) return null;
  if (!/^[A-Z]{2,10}$/.test(alias)) throw createValidationError(PROJECT_ALIAS_FORMAT_MESSAGE);
  if ((input.kind ?? existing.kind) !== 'PROJECT') throw createValidationError(PROJECT_ALIAS_KIND_MESSAGE);
  const [team, project] = await Promise.all([
    db.team.findFirst({ where: { key: { equals: alias, mode: 'insensitive' } }, select: { id: true } }),
    db.issue.findFirst({ where: { alias: { equals: alias, mode: 'insensitive' }, id: { not: existing.id } }, select: { id: true } }),
  ]);
  if (team || project) throw createValidationError(PROJECT_ALIAS_TAKEN_MESSAGE);
  return alias;
}

export function mentionTexts(issue: Pick<Issue, 'description' | 'outcome' | 'scope' | 'constraints' | 'acceptance' | 'verification'>): Array<string | null> {
  return [issue.description, issue.outcome, issue.scope, issue.constraints, issue.acceptance, issue.verification];
}

async function assertProjectAndCycleTeam(
  prisma: DatabaseClient,
  teamId: string,
  projectId: string | null | undefined,
  cycleId: string | null | undefined,
): Promise<void> {
  if (projectId) {
    const project = await prisma.project.findFirst({
      where: { id: projectId, teamId },
      select: { id: true },
    });
    if (!project) throw createNotFoundError(PROJECT_NOT_FOUND_MESSAGE);
  }
  if (cycleId) {
    const cycle = await prisma.cycle.findFirst({
      where: { id: cycleId, teamId },
      select: { id: true },
    });
    if (!cycle) throw createNotFoundError(CYCLE_NOT_FOUND_MESSAGE);
  }
}

async function assertNoParentCycle(
  prisma: Prisma.TransactionClient,
  issueId: string,
  parentIssueId: string,
): Promise<void> {
  let currentParentId: string | null = parentIssueId;
  const visitedIssueIds = new Set<string>();

  while (currentParentId) {
    if (currentParentId === issueId || visitedIssueIds.has(currentParentId)) {
      throw createValidationError(PARENT_ISSUE_CYCLE_MESSAGE);
    }

    visitedIssueIds.add(currentParentId);

    const currentParent: { parentId: string | null } | null = await prisma.issue.findUnique({
      where: {
        id: currentParentId,
      },
      select: {
        parentId: true,
      },
    });

    currentParentId = currentParent?.parentId ?? null;
  }
}

export async function createComment(
  prisma: PrismaClient,
  input: CreateCommentInput,
  userId: string,
): Promise<Comment> {
  await assertProjectNotFrozen(prisma, input.issueId);
  const issue = await prisma.issue.findUnique({
    where: {
      id: input.issueId,
    },
    select: {
      id: true,
      identifier: true,
      teamId: true,
    },
  });

  if (!issue) {
    throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
  }

  const parentCommentId = await resolveThreadParent(prisma, input, issue.id);

  // The comment, its resolved mentions and its events land together
  // (INV-558 / INV-559): a consumer must never observe a comment whose `@`s
  // have not been turned into actorIds yet, and an event must never announce a
  // comment that a crash then rolled back.
  return prisma.$transaction(async (tx) => {
    const author = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { actorKind: true } });
    let reservationId: string | null = null;
    if (input.idempotencyKey) {
      const reservation = await reserveWorkIdempotency(tx, {
        actor: { actorId: userId, actorKind: author.actorKind, surface: 'comment' },
        key: input.idempotencyKey, operation: 'comment_create', teamId: issue.teamId,
        requestHash: hashIdempotencyRequest({ workId: issue.id, body: input.body, parentCommentId }),
      });
      if (!reservation.created) {
        const existing = reservation.record.resultId ? await tx.comment.findUnique({ where: { id: reservation.record.resultId } }) : null;
        if (!existing || existing.issueId !== issue.id || existing.userId !== userId) throw createValidationError('The original comment is no longer available; do not replay this key.');
        return existing;
      }
      reservationId = reservation.record.id;
    }
    // An executor commenting on the work it runs is activity on that run (INV-996).
    await tx.workRun.updateMany({ where: { workId: issue.id, actorId: userId, status: 'RUNNING' }, data: { lastActivityAt: new Date(), staleNotifiedAt: null } });
    const comment = await tx.comment.create({
      data: {
        body: input.body,
        issueId: input.issueId,
        parentCommentId,
        userId,
      },
    });
    await claimReferencedUploads(tx, { actorId: userId, actorKind: author.actorKind }, issue.id, comment.body, comment.id);

    const mentions = await syncCommentMentions(tx, comment.id, comment.body);
    await linkMentionedWork(tx, {
      workId: issue.id,
      teamId: issue.teamId,
      texts: [comment.body],
      actor: { actorId: userId, actorKind: author?.actorKind ?? 'HUMAN', surface: 'comment' },
    });
    const requestIdByActorId = await openAgentRequestsForMentions(tx, {
      comment,
      mentions,
      workId: issue.id,
    });

    await enqueueCommentEvents(tx, {
      comment,
      mentions,
      requestIdByActorId,
      work: issue,
    });
    // The target's comment answers their open needinfo here (INV-1119).
    await answerNeedInfoByComment(tx, comment);
    await notifyMentionedHumans(tx, { comment, work: issue });
    // A person's word on the work answers a decision its run asked for (INV-1093),
    // the same rule the Needs you queue uses.
    if (author.actorKind === 'HUMAN') {
      await resolveAttentionNotifications(tx, { kind: 'DECISION_REQUESTED', resolution: 'answered', resolvedById: userId, workId: issue.id });
    }

    if (reservationId) await completeWorkIdempotency(tx, reservationId, issue.id, comment.id);
    return comment;
  });
}

/**
 * Normalizes a reply target to a thread root (INV-561).
 *
 * Threads are one level deep on purpose: replying to a reply attaches to the
 * same root, so every comment has exactly one unambiguous `rootCommentId` and
 * an `AgentRequest` anchored to it stays anchored. Arbitrary nesting would make
 * "which thread is this request on" a tree walk, and two parallel questions on
 * one work item would be able to drift into each other.
 */
async function resolveThreadParent(
  prisma: PrismaClient,
  input: CreateCommentInput,
  issueId: string,
): Promise<string | null> {
  if (!input.parentCommentId) {
    return null;
  }

  const parent = await prisma.comment.findUnique({
    where: { id: input.parentCommentId },
    select: { id: true, issueId: true, parentCommentId: true },
  });

  if (!parent) {
    throw createNotFoundError(COMMENT_NOT_FOUND_MESSAGE);
  }

  // A thread belongs to one work item. Replying across work items would let a
  // request anchored on one item be answered on another.
  if (parent.issueId !== issueId) {
    throw createValidationError(COMMENT_PARENT_ISSUE_MISMATCH_MESSAGE);
  }

  return parent.parentCommentId ?? parent.id;
}

export async function deleteIssue(
  prisma: PrismaClient,
  id: string,
  actor: WriteActor = INTERNAL_WRITE_ACTOR,
  /** When given, the delete only happens if the item is still at this revision (a redo after an undo, INV-840). */
  expectedRevision?: number | null,
): Promise<Pick<Issue, 'id'>> {
  return prisma.$transaction(async tx => {
    const hint = await tx.issue.findUnique({ where: { id }, select: { teamId: true } });
    if (!hint) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
    await lockWorkGraph(tx, hint.teamId);
    const issue = await tx.issue.findUnique({ where: { id }, select: { id: true, revision: true } });
    if (!issue) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
    if (expectedRevision !== undefined && expectedRevision !== null && issue.revision !== expectedRevision) {
      throw createValidationError(WORK_REVISION_CONFLICT_MESSAGE);
    }
    // Snapshot first, while the children still point here (INV-840).
    await writeWorkTombstone(tx, id, actor.actorId ?? null);
    await writeWorkDeletion(tx, id, actor);
    const children = await tx.issue.findMany({ where: { parentId: id } });
    for (const child of children) {
      const after = await tx.issue.update({ where: { id: child.id }, data: { parentId: null, revision: { increment: 1 } } });
      await recordWorkAudit(tx, { actor, before: selectIssueSnapshot(child), after: selectIssueSnapshot(after), workId: child.id });
    }
    await tx.issue.delete({ where: { id } });
    return { id: issue.id };
  });
}

export async function deleteComment(
  prisma: PrismaClient,
  id: string,
): Promise<Pick<Comment, 'id'>> {
  const comment = await prisma.comment.findUnique({
    where: {
      id,
    },
    select: {
      id: true,
    },
  });

  if (!comment) {
    throw createNotFoundError(COMMENT_NOT_FOUND_MESSAGE);
  }

  await prisma.comment.delete({
    where: {
      id,
    },
  });

  return comment;
}

async function resolveCreateState(
  prisma: Pick<PrismaClient, 'workflowState'>,
  teamId: string,
  stateId: string | null | undefined,
): Promise<WorkflowStateSelection> {
  if (stateId) {
    const selectedState = await prisma.workflowState.findUnique({
      where: {
        id: stateId,
      },
      select: {
        id: true,
        name: true,
        teamId: true,
      },
    });

    if (!selectedState) {
      throw createNotFoundError(WORKFLOW_STATE_NOT_FOUND_MESSAGE);
    }

    if (selectedState.teamId !== teamId) {
      throw createValidationError(WORKFLOW_STATE_TEAM_CREATE_MISMATCH_MESSAGE);
    }

    return selectedState;
  }

  const states = await prisma.workflowState.findMany({
    where: {
      teamId,
    },
    select: {
      id: true,
      name: true,
      teamId: true,
      type: true,
      position: true,
    },
  });

  const initialState = orderWorkflowStates(states)[0];

  if (!initialState) {
    throw createValidationError(TEAM_HAS_NO_WORKFLOW_STATES_MESSAGE);
  }

  return initialState;
}

/**
 * The review record for a person moving work into Done outside workReview
 * (INV-790): an ACCEPTED decision bound to the latest completed run, and the
 * same work.accepted event, so acceptance is audited whatever control was used.
 */
export async function recordStateChangeAcceptance(
  transaction: Prisma.TransactionClient,
  input: { before: Issue; after: Issue; reviewerId: string; reason?: string },
): Promise<void> {
  const run = await transaction.workRun.findFirst({
    where: { status: 'COMPLETED', workId: input.after.id },
    orderBy: { endedAt: 'desc' },
    select: { id: true, actorId: true },
  });
  const decision = await transaction.workReviewDecision.create({
    data: {
      decision: 'ACCEPTED',
      fromRevision: input.before.revision,
      reason: input.reason ?? 'Accepted by moving it to Done.',
      reviewerId: input.reviewerId,
      runId: run?.id ?? null,
      toRevision: input.after.revision,
      workId: input.after.id,
    },
  });
  await enqueueWorkEvent(transaction, {
    payload: {
      decisionId: decision.id,
      reason: decision.reason,
      reviewerId: input.reviewerId,
      runId: decision.runId,
      selfReviewed: input.after.assigneeId === input.reviewerId || run?.actorId === input.reviewerId,
      viaStateChange: true,
    },
    type: 'work.accepted',
    updatedFrom: { revision: input.before.revision, stateId: input.before.stateId },
    workId: input.after.id,
    workIdentifier: input.after.identifier,
  });
}


export const SUPERSEDED_BY_SELF_MESSAGE = 'An item cannot be superseded by itself.';
export const SUPERSEDED_BY_TEAM_MESSAGE = 'The replacement must be work on the same team.';
export const SUPERSEDED_BY_CYCLE_MESSAGE = 'That replacement is itself superseded by this item; a supersession chain cannot loop.';

/**
 * Who replaced this item (INV-1498): a DECISION overturned by a newer one, or
 * work made redundant by another. Structured, so the close dialog can prefill
 * "Superseded by INV-…" instead of asking a person to type what the agent
 * already knows. Same team, not itself, no loop; a rejected candidate is not a
 * replacement.
 */
async function resolveSupersededBy(transaction: Prisma.TransactionClient, existing: Issue, value: string | null): Promise<string | null> {
  if (value === null) return null;
  const { findWorkByIdOrIdentifier } = await import('./context-service.js');
  const replacement = await findWorkByIdOrIdentifier(transaction, value);
  if (!replacement || replacement.commitmentStatus === 'REJECTED') throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
  if (replacement.id === existing.id) throw createValidationError(SUPERSEDED_BY_SELF_MESSAGE);
  if (replacement.teamId !== existing.teamId) throw createValidationError(SUPERSEDED_BY_TEAM_MESSAGE);
  // Walk the replacement's own chain: if it ends at this item, the chain would loop.
  let cursor: string | null = replacement.supersededById;
  for (let depth = 0; cursor && depth < 32; depth += 1) {
    if (cursor === existing.id) throw createValidationError(SUPERSEDED_BY_CYCLE_MESSAGE);
    const next: { supersededById: string | null } | null = await transaction.issue.findUnique({ where: { id: cursor }, select: { supersededById: true } });
    cursor = next?.supersededById ?? null;
  }
  return replacement.id;
}
