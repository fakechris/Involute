import { portfolioGoals, saveGoal, type GoalInput } from './portfolio-goals.js';
import { agentActivity } from './agent-activity.js';
import { personalWork, setFollow, type PersonalFilter } from './personal-work.js';
import { threadOptions, sendThreadReply, type ThreadReply } from './feishu/thread-reply.js';
import { listDingTalkReceipts } from './dingtalk/receipts.js';
import { commitBlockers } from './commit-blockers.js';
import { rollbackImportBatch } from './bundle-import.js';
import { loadPreviousIdentifiers, normalizeIdentifierKey } from './identifier-alias.js';
import { setProjectMigrationFreeze } from './project-freeze.js';
import { deliveryLinksMissingWarning } from './delivery-links.js';
import { readCoverageHints } from './semantic-coverage.js';
import { triageService, triageSuggestionStats, type TriageFeedbackInput } from './semantic-triage.js';
import { executorContext, executorUpdate, type ExecutorInput } from './executor-service.js';
import { loadHandledForYou } from './autonomy-gate.js';
import type { AgentTrustLevel } from '@prisma/client';
import { TRUST_LEVEL_DESCRIPTIONS, adviseTrust, allowedAt, loadAgentTrustMetrics, readAgentTrust, setAgentTrust } from './agent-trust.js';
import { WORKSPACE_SETTINGS_ID } from './workspace-access.js';
import type { AutonomyScope, FieldDefinition, WorkKind } from '@prisma/client';
import { POLICY_SCOPE_INVALID_MESSAGE, autonomyToGraphQL, clearWorkflowPolicy, loadAutonomyFor, observeLabelFor, readAutonomySettings, setWorkflowPolicy } from './autonomy-service.js';
import type { SavedView } from '@prisma/client';
import { deleteSavedView, listSavedViews, upsertSavedView } from './saved-views.js';
import { starTimelineEntry, unstarTimelineEntry, workTimelineFor, type TimelineEntry } from './work-activity-timeline.js';
import { storeUpload } from './uploads.js';
import type { IssueSeverity, WorkRun } from '@prisma/client';
import { SEVERITIES } from './severity.js';
import { runPresence } from './run-staleness.js';
import { visibleDeliveryChange } from './delivery-visibility.js';
import { deliveryContext, pendingDeliveryChanges } from './delivery-context.js';
import { proposeDeliveryChange, decideDeliveryChange } from './delivery-change-set.js';
import { createDeliveryExecution } from './delivery-execution.js';
import { deliveryLinkBlocks } from './delivery-readiness.js';
import type {
  AgentCredential,
  AgentRequest,
  Attachment,
  ContractAmendment,
  DecisionReceipt,
  Comment,
  CommitmentStatus,
  Cycle,
  Issue,
  IssueLabel,
  Prisma,
  PrismaClient,
  Project,
  Team,
  TeamMembership,
  TeamMembershipRole,
  TeamVisibility,
  User,
  WebhookSubscription,
  WorkClaim,
  WorkLink,
  WorkLinkType,
  WorkflowState,
  WorkEvidence,
  WorkShare,
  WorkShareRole,
  GlobalRole,
} from '@prisma/client';

import { assertOpsAdmin, clearSyncDeadLetter, readOpsOverview, recordOpsAudit, replayInboundDelivery } from './ops-service.js';
import { makeExecutableSchema } from '@graphql-tools/schema';

import {
  assertSettingsAdmin,
  createLabel,
  createWorkflowState,
  deleteLabel,
  deleteWorkflowState,
  listServerFeatures,
  renameLabel,
  setGlobalRole,
  updateWorkflowState,
  type ServerFeature,
} from './admin-settings.js';
import { RATE_LIMIT_UNAVAILABLE_MESSAGE, rateLimitDiagnostics, saveRateLimitSettings } from './rate-limit-settings.js';
import {
  fetchLlmProviderModels,
  loadLlmProviderSettingsView,
  saveLlmProviderSettings,
  testLlmProviderConnection,
  type LlmProviderSettingsInput,
  type LlmProviderTestInput,
} from './llm-settings.js';
import {
  GraphQLError,
  GraphQLScalarType,
  Kind,
  valueFromASTUntyped,
  type FieldNode,
  type FragmentDefinitionNode,
  type GraphQLResolveInfo,
  type SelectionSetNode,
} from 'graphql';

import {
  AGENT_CREDENTIAL_NOT_FOUND_MESSAGE,
  AGENT_SCOPE_INVALID_MESSAGE,
  createNotFoundError,
  createValidationError,
  getExposedError,
  refusalNext,
  type RefusalNext,
  isPrismaInvalidInputError,
  ISSUE_NOT_FOUND_MESSAGE,
  CONTRACT_AMENDMENT_NOT_FOUND_MESSAGE,
  MEMBERSHIP_NOT_FOUND_MESSAGE,
  NOTIFICATION_NOT_FOUND_MESSAGE,
  ACTOR_MANAGE_FORBIDDEN_MESSAGE,
  TEAM_ROSTER_HUMANS_ONLY_MESSAGE,
  TEAM_MANAGE_FORBIDDEN_MESSAGE,
  TEAM_NOT_FOUND_MESSAGE,
  TEAM_OWNER_REQUIRED_MESSAGE,
  UPLOAD_TOO_LARGE_MESSAGE,
  WEBHOOK_EVENT_TYPE_INVALID_MESSAGE,
  WEBHOOK_NEIGHBOURHOOD_FILTER_MESSAGE,
  WEBHOOK_AGENT_NOT_FOUND_MESSAGE,
  WEBHOOK_NOT_FOUND_MESSAGE,
  WEBHOOK_URL_INVALID_MESSAGE,
  WORK_LINK_NOT_FOUND_MESSAGE,
  AGENT_EMAIL_INVALID_MESSAGE,
  AGENT_HANDLE_INVALID_MESSAGE,
  AGENT_HANDLE_TAKEN_MESSAGE,
  REQUEST_ANSWER_STATE_INVALID_MESSAGE,
  GUEST_CANNOT_OWN_TEAM_MESSAGE,
  WORKFLOW_STATE_NOT_FOUND_MESSAGE,
} from './errors.js';
import {
  assertCanDeleteComment,
  assertCanActOnRequest,
  assertCanReadIssue,
  assertCanManageActor,
  assertCanRepresentActor,
  assertCanRevokeCredential,
  assertCanManageTeam,
  assertCanReadTeam,
  assertCanWriteIssue,
  assertCanWriteTeam,
  buildReadableDeletionWhere,
  buildReadableIssueWhere,
  buildReadableTeamWhere,
  buildVisibleUsersWhere,
  canSeeTeamRoster,
} from './access-control.js';
import type {
  CreateCommentInput,
  CreateIssueInput,
  UpdateIssueInput,
} from './issue-service.js';
import { buildIssueWhere, type IssueFilterInput } from './issue-filter.js';
import { searchIssues, type IssueSearchHit } from './issue-search.js';
import { resolveIssuePreviews, type IssuePreviewRecord } from './issue-preview.js';
import { parseIqlOrThrow } from './iql-compile.js';
import { compileIqlWhere, orderIdsByAttribute, refuseSort } from './iql-attr.js';

import { requireAuthentication, type GraphQLContext } from './auth.js';
import { isPlausibleEmail, issueAgentCredential, parseAgentScopeList } from './agent-credentials.js';
import type { AgentScope } from './agent-credentials.js';
import { WORK_EVENT_TYPES, enqueueWorkEvent } from './event-outbox.js';
import { toWireState } from './agent-request-state.js';
import { PRESENCE_COPY, agentRequestPresence } from './agent-request-presence.js';
import { ACTOR_PRESENCE_COPY, actorPresence } from './actor-presence.js';
import { deactivateActor, transferActorOwner, reactivateActor, recordActorAudit, setActorSuccessor } from './actor-lifecycle.js';
import { isValidHandle, normalizeHandle } from './mention-parser.js';
import { listWorkShares, removeWorkShare, upsertWorkShare } from './project-sharing.js';
import { getServerEnvironment } from './environment.js';
import { isNotificationEmailReady } from './notification-email.js';
import { createNotificationEmailSender } from './notification-email.js';
import { createTeam, joinTeam, leaveTeam, setTeamArchived, updateTeam } from './team-lifecycle.js';
import {
  canInvite,
  deliverInvite,
  getWorkspaceSettings,
  hasLinkedIdentity,
  inviteUser,
  reactivateUser,
  revokeInvite,
  suspendUser,
  updateWorkspaceSettings,
  userAccessStatus,
} from './workspace-access.js';
import { EVIDENCE_NOT_FOUND_MESSAGE, retractEvidence } from './evidence-retract.js';
import {
  acceptContractAmendment,
  amendmentChanges,
  isAmendmentStale,
  rejectContractAmendment,
  reopenContractAmendment,
} from './contract-amendment.js';
import { requestNeedInfo, withdrawNeedInfo } from './need-info-service.js';
import { answerAgentRequestAsHuman, replyToAgentRequest } from './agent-request-service.js';
import { provisionServiceActor } from './service-actors.js';
import {
  findWorkProvenance,
  getAgentProfile,
  listAgentActors,
  type AgentProfile as AgentProfileResult,
  type WorkProvenance as WorkProvenanceResult,
} from './agent-directory.js';
import { type SetFieldDefinitionInput, FIELD_LIMITS, FIELD_SCOPE_INVALID_MESSAGE, FIELD_STALE_DAYS, countFieldUsage, isStaleDefinition, renameFieldDefinition, deactivateFieldDefinition, fieldDefinitionView, readActiveDefinitions, readAppliesTo, readAttributes, resolveDefinitionsFor, resolveScopedDefinitions, setFieldDefinition, typeNameOf } from './field-definitions.js';
import { createComment, createIssue, createIssueInTransaction, deleteComment, deleteIssue, mentionTexts, updateIssue } from './issue-service.js';
import { isActionableNotification, markNotificationRead, projectWorkNotifications, resolveAttentionNotifications } from './notification-service.js';
import { auditMergedPrTraceability } from './traceability-audit.js';
import { suggestedBranchName } from './branch-name.js';
import { linkWork } from './duplicate-linkage.js';
import { deleteWorkLink, listIncidentLinks } from './link-service.js';
import { writeActorFromViewer } from './work-service.js';
import { findWorkTombstone, isTombstoneExpired, restoreDeletedIssue, TOMBSTONE_EXPIRED_MESSAGE, TOMBSTONE_NOT_FOUND_MESSAGE } from './work-tombstone.js';
import { BUG_GATE_SOURCE } from './bug-auto-accept.js';
import { bugsFixedBetween } from './bugs-fixed-between.js';
import { serverBuild } from './protocol-info.js';
import { getUploadsDirectory } from './uploads.js';
import { loadProjectWorkGraph, type ProjectWorkGraph } from './work-graph-view.js';
import { loadIssueWorkGraph, type IssueWorkGraph } from './issue-graph-view.js';
import { loadWorkTimelines } from './work-timeline.js';
import { dependencyHints } from './mention-links.js';
import { loadWorkHygiene } from './work-hygiene.js';
import { EXTENSION_TOKEN_HUMAN_ONLY_MESSAGE, EXTENSION_TOKEN_REFUSED_MESSAGE, createExtensionToken, listExtensionTokens, revokeExtensionToken } from './extension-tokens.js';
import { type AttentionItem, type AttentionKind, loadAttention, loadAttentionDetails, pageAttention, summarizeAttention, MAX_COMMENTS_CONNECTION_FIRST } from './attention-service.js';
import { BUG_LABEL_NAME, findSimilarBugs, reportBug, type BugReportInput } from './bug-report.js';
import { normalizeWebOrigin } from './web-origins.js';
import { loadBugSlas } from './bug-sla.js';
import { FOLLOW_UP_LINK_WHERE, loadFollowUpDeadlines } from './follow-up-deadline.js';
import { loadReviewWaits } from './review-wait.js';
import { snapshotContract } from './evidence-contract.js';
import { loadBugMetrics, type BugMetrics } from './bug-metrics.js';
import { loadIncidentSummary } from './incident-metrics.js';
import { loadDeliveryLatency } from './latency-query.js';
import { loadMilestoneBurndown } from './scope-query.js';
import type { ScopeWindowInput } from './scope-history.js';
import { currentTriager, parseRotation, setTriageRotation } from './bug-triage.js';
import { releaseClaim } from './claim-release.js';
import { restoreWork } from './work-restore.js';
import {
  findWorkByIdOrIdentifier,
  getWorkContext,
  listReadyWork,
  OPEN_BLOCKER_LINK_WHERE,
  type ListReadyWorkInput,
  type WorkContextBundle,
} from './context-service.js';
import {
  claimWork,
  commitWork,
  placeNewWork,
  proposeWork,
  rejectWork,
  type ClaimWorkInput,
  type CommitWorkInput,
  type ProposeWorkInput,
  type RejectWorkInput,
} from './claim-service.js';
import { attachEvidence, reportRun, reviewWork } from './run-service.js';
import { readRunFollowups, resolveFollowups, RUN_FOLLOWUPS_WARNING } from './run-followups.js';
import { COMMIT_UNVERIFIED_WARNING, commitUnverifiedWarning } from './commit-check.js';
import { noteReportBeyondHandoff, readHandoff } from './agent-request-handoff-card.js';
import { clearWorkSchedule, setWorkSchedule } from './work-schedule.js';
import { APP_ADMIN_ONLY_MESSAGE, githubConfigured, githubWebhookUrl, instanceAppTokenSource, loadInstanceApp, startAppManifest } from './github-app.js';
import { resolveEffectiveOrigin } from './workspace-origin.js';
import { connectToken, listConnectionRepositories, startInstall } from './github-connections.js';
import { connectGitLabToken, gitlabConfigured, gitlabSealingEnv, gitlabWebhookUrl, openGitLabWebhookSecret, removeGitLabConnection } from './gitlab-connections.js';
import { hostOfBaseUrl, normalizeCodeHostHost, normalizeGitLabBaseUrl } from '@lumenopen/involute-shared';
import { effectiveProvider } from './repository-identity.js';
import { attachmentBatcher } from './attachment-batcher.js';
import { reviewDeliveryBatcher } from './review-delivery.js';
import { pullRequestBatcher } from './pull-requests.js';
import { loadWorkProjects, resolveUnderFilter, workProjectBatcher, type WorkProject } from './work-project.js';
import { hasSecretKey } from './secret-box.js';
import {
  confirmSlackUserLink,
  disconnectSlackInstallation,
  getSlackEnvConfig,
  inspectSlackLinkToken,
  loadSlackSetup,
  removeSlackChannelRoute,
  removeSlackUserLink,
  startSlackInstall,
  upsertSlackChannelRoute,
} from './slack/service.js';
import {
  confirmFeishuUserLink,
  connectFeishuInstallation,
  disconnectFeishuInstallation,
  inspectFeishuLinkToken,
  loadFeishuSetup,
  removeFeishuChatRoute,
  removeFeishuUserLink,
  upsertFeishuChatRoute,
} from './feishu/service.js';
import {
  confirmDingTalkUserLink,
  connectDingTalkInstallation,
  disconnectDingTalkInstallation,
  getDingTalkSetup,
  previewDingTalkLinkToken,
  removeDingTalkChatRoute,
  removeDingTalkUserLink,
  rotateDingTalkBridgeSecret,
  upsertDingTalkChatRoute,
} from './dingtalk/bridge-service.js';

const WORK_SCHEDULE_HUMAN_MESSAGE = 'Only a person sets, pauses or removes a schedule; the agent runs its rounds (INV-1582).';
import { uncommitWork } from './work-uncommit.js';
import { createProject, updateProject, deleteProject, type CreateProjectInput, type UpdateProjectInput } from './project-service.js';
import { createCycle, updateCycle, deleteCycle, type CreateCycleInput, type UpdateCycleInput } from './cycle-service.js';
import { orderWorkflowStates } from './workflow-state-order.js';

import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

type TeamParent = Team & { memberships?: TeamMembershipParent[] | null; states?: WorkflowState[] | null };
type TeamMembershipParent = TeamMembership & { user?: User | null };
type UserParent = User;
type CommentParent = Comment & { user?: User | null };
type AgentRequestParent = AgentRequest;
type DatabaseClient = PrismaClient | Prisma.TransactionClient;
type ProjectParent = Project & { lead?: User | null; team?: Team | null; issues?: Issue[] | null };
type CycleParent = Cycle & { team?: Team | null; issues?: Issue[] | null };
type IssueParent = Issue & {
  assignee?: User | null;
  comments?: CommentParent[] | null;
  children?: Issue[] | null;
  labels?: IssueLabel[] | null;
  parent?: Issue | null;
  state?: WorkflowState | null;
  team?: TeamParent | null;
  project?: Project | null;
  cycle?: Cycle | null;
  /** Present only when the list read batched `openBlockers`; each link carries its blocker. */
  incomingLinks?: Array<WorkLink & { from?: Issue | null }> | null;
  /** Present only when the list read batched `followUpDeadline`: its DERIVED_FROM links to incidents. */
  outgoingLinks?: Array<Pick<WorkLink, 'toId'>> | null;
};
type WorkLinkParent = WorkLink & { from?: Issue | null; to?: Issue | null };
type WorkClaimParent = WorkClaim & { actor?: User | null };
type AgentCredentialParent = AgentCredential & { user?: User | null };
type WorkShareParent = WorkShare & { createdBy?: User | null; user?: User | null };

interface StringComparatorInput {
  eq?: string | null;
  in?: string[] | null;
  nin?: string[] | null;
}

interface TeamFilterInput {
  key?: StringComparatorInput | null;
}

interface IssueLabelFilterInput {
  name?: StringComparatorInput | null;
}

interface BugSummaryResultShape {
  openCount: number;
  closedCount: number;
  byPriority: Array<{ priority: number; count: number }>;
  bySeverity: Array<{ severity: IssueSeverity | null; count: number }>;
  byRepository: Array<{ repository: string | null; project: WorkProject | null; openCount: number; closedCount: number }>;
  byTypeLabel: Array<{ label: string; count: number }>;
  unclaimedOpenCount: number;
  oldestOpenAgeDays: number | null;
  avgOpenAgeDays: number | null;
  createdPerWeek: Array<{ weekStart: string; count: number }>;
  mostDuplicated: Array<{ id: string; identifier: string; title: string; priority: number; duplicateCount: number }>;
  metrics: BugMetrics;
}

type CommentOrderByInput = 'createdAt';
interface CursorPayload {
  createdAt: string;
  id: string;
}

const COMMENT_ORDER_BY: Prisma.CommentOrderByWithRelationInput[] = [
  { createdAt: 'asc' },
  { id: 'asc' },
];
const MAX_AGENT_REQUESTS_CONNECTION_FIRST = 200;

const MAX_ISSUES_CONNECTION_FIRST = 200;


const BUG_TREND_WEEKS = 8;
const MOST_DUPLICATED_LIMIT = 10;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function buildIssueListInclude(
  options: {
    includeChildren?: boolean;
    includeComments?: boolean;
    /** Readable-team filter for the blockers; set to batch `openBlockers` into the list read. */
    openBlockers?: { readableWhere: Prisma.IssueWhereInput | undefined };
    /** Batch the follow-up links so non-follow-ups resolve `followUpDeadline` without a query. */
    followUpLinks?: boolean;
  } = {},
): Prisma.IssueInclude {
  const include: Prisma.IssueInclude = {
    assignee: true,
    labels: {
      orderBy: {
        name: 'asc',
      },
    },
    parent: true,
    state: true,
    team: {
      include: {
        states: true,
      },
    },
  };

  if (options.includeChildren) {
    include.children = {
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    };
  }

  if (options.openBlockers) {
    include.incomingLinks = buildOpenBlockerLinkQuery(options.openBlockers.readableWhere);
  }

  if (options.followUpLinks) {
    include.outgoingLinks = { where: FOLLOW_UP_LINK_WHERE, select: { toId: true } };
  }

  if (options.includeComments) {
    include.comments = {
      include: {
        user: true,
      },
      orderBy: COMMENT_ORDER_BY.slice(),
    };
  }

  return include;
}

function buildOpenBlockerLinkQuery(readableWhere: Prisma.IssueWhereInput | undefined) {
  return {
    where: readableWhere
      ? { ...OPEN_BLOCKER_LINK_WHERE, from: { ...OPEN_BLOCKER_LINK_WHERE.from, ...readableWhere } }
      : OPEN_BLOCKER_LINK_WHERE,
    include: { from: true },
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  };
}

function buildIssueDetailInclude(): Prisma.IssueInclude {
  return buildIssueListInclude({
    includeChildren: true,
    includeComments: true,
  });
}

const DateTimeScalar = new GraphQLScalarType({
  name: 'DateTime',
  serialize(value: unknown): string {
    return serializeDateTime(value);
  },
  parseValue(value: unknown): Date {
    if (typeof value !== 'string') {
      throw new TypeError('DateTime values must be provided as ISO 8601 strings.');
    }

    return parseDateTime(value);
  },
  parseLiteral(ast): Date {
    if (ast.kind !== Kind.STRING) {
      throw new TypeError('DateTime values must be provided as ISO 8601 strings.');
    }

    return parseDateTime(ast.value);
  },
});

const typeDefs = /* GraphQL */ `
  scalar DateTime

  type IssueSearchHit {
    issue: Issue!
    score: Float!
    "identifier, title, contract, description, comment, attachment, run or semantic: the strongest field a word was found in."
    matchedField: String!
    "Text around the first match outside the title."
    snippet: String
    "The comment the snippet came from, when it came from one."
    commentId: String
    "The attachment the snippet came from, when it came from one (INV-1117)."
    attachmentId: String
    "That attachment's file name."
    attachmentFilename: String
  }

  """
  A work item as a hover preview: what a reference in prose points at
  (INV-1466). Only what a reader may see is returned — an item they cannot
  read is simply not in the list, so its reference stays plain text.
  """
  type IssuePreview {
    id: ID!
    "The reference as the reader wrote it, normalized (uppercased)."
    reference: String!
    "The item's own identifier — the canonical form of the reference."
    identifier: String!
    title: String!
    "The workflow state's display name (Ready, In Progress, In Review…)."
    stateName: String!
    "The workflow state type (UNSTARTED, STARTED, REVIEW, COMPLETED, CANCELED)."
    stateType: WorkflowStateType!
    commitmentStatus: CommitmentStatus!
    priority: Int!
    kind: WorkKind!
    repository: String
    "The team the item belongs to."
    teamKey: String!
    "The Type label (Bug, Feature, Improvement, Research, Incident); null when the item carries none."
    typeLabel: String
    "The opening of the description, whitespace-collapsed; null when there is none."
    excerpt: String
    updatedAt: DateTime!
  }

  type DeliveryGrant { revision: Int! policyJson: String! approvedAt: DateTime! approvedById: String! revokedAt: DateTime }
  type DeliveryEnvironmentProof { environment: String! expected: String measured: String observedAt: String mismatch: Boolean! }
  type DeliveryProof { responsible: String repository: String pr: Int head: String merged: String stale: Boolean! environments: [DeliveryEnvironmentProof!]! }
  type GoalMember {
    project: WorkProject! owner: String stale: Boolean! health: String! note: String author: String at: DateTime
    startsOn: String endsOn: String
  }
  type GoalEndpoint { id: ID! identifier: String! title: String! }
  type GoalDependency {
    from: GoalEndpoint! to: GoalEndpoint! finish: String start: String owner: String conflict: Boolean overdue: Boolean
    finishFromCycle: Boolean! startFromCycle: Boolean!
  }
  type PortfolioGoal {
    id: ID! title: String! revision: Int! owner: String members: [GoalMember!]! dependencies: [GoalDependency!]!
  }
  type PortfolioView { editableIds: [ID!]! choices: [WorkProject!]! goals: [PortfolioGoal!]! }
  input GoalInput {
    title: String projectIds: [ID!] goalId: ID revision: Int projectId: ID health: String note: String startsOn: String endsOn: String reviewedStale: Boolean
  }
  type GoalResult { success: Boolean! message: String }
  type AgentActivityRow {
    workId: ID! identifier: String! title: String! project: WorkProject actorId: ID! actor: String! reason: String!
    detail: String at: DateTime! acknowledgedAt: DateTime requestId: ID external: Boolean!
  }
  type AgentActivityPage { nodes: [AgentActivityRow!]! next: String }
  type DeliveryExecution { issue: Issue! technicalReady: Boolean! proof: DeliveryProof }
  type DeliveryContext { viewerCanWrite: Boolean! work: Issue! grant: DeliveryGrant units: [DeliveryExecution!]! authorizationValid: Boolean! authorizationMessage: String! }
  type DeliveryChangeSet { viewerCanDecide: Boolean! id: ID! work: Issue! status: String! reason: String! changesJson: String! beforeJson: String! createdAt: DateTime! }
  type DeliveryPageInfo { hasNextPage: Boolean! endCursor: String }
  type DeliveryChangeConnection { nodes: [DeliveryChangeSet!]! pageInfo: DeliveryPageInfo! }
  type ExecutorMutationPayload { success: Boolean! message: String resultJson: String }
  type DeliveryMutationPayload { success: Boolean! message: String changeSet: DeliveryChangeSet issue: Issue }
  type CoverageSource { id: String!, kind: String!, url: String!, summary: String, runId: String, referenceExists: Boolean!, origin: String! }
  type CoverageCodeFinding { criterionId: String!, evidenceId: String!, message: String! }
  type CoverageCriterion { id: String!, text: String!, judgment: String!, sources: [CoverageSource!]!, codeFindings: [CoverageCodeFinding!]! }
  type CoverageHints { status: String!, criteria: [CoverageCriterion!]! }
  type TriageCandidate {
    id: String!, identifier: String!, title: String!, repository: String, stateType: String!, revision: Int!, crossProject: Boolean!, quote: String!
  }
  type TriageSuggestion { checkId: String!, kind: String!, value: String!, quote: String!, candidate: TriageCandidate }
  type TriageSuggestions { status: String!, degraded: Boolean!, observationId: String, suggestions: [TriageSuggestion!]! }
  type TriageSuggestionStats { accepted: Int!, corrected: Int!, rejected: Int!, exposures: Int!, medianHandlingMs: Float }
  type TriageSuggestionPayload { success: Boolean!, message: String! }
  input TriageSuggestionFeedbackInput { observationId: String!, workId: String!, checkId: String!, verdict: String!, correctedValue: String, note: String }
  type Query {
    executorContextJson(id: String!): String!
    deliveryContext(id: String!): DeliveryContext!
    "Pending delivery change sets the viewer may read; workId (id or identifier) narrows to one work item (INV-1023)."
    deliveryChanges(first: Int, after: String, repository: String, noRepository: Boolean, teamKey: String, bugsOnly: Boolean, workId: String): DeliveryChangeConnection!
    viewer: User
    viewerCapabilities: ViewerCapabilities!
    workspaceSettings: WorkspaceSettings!
    """Rate limits in force and the last minutes of usage per identity and operation (INV-2406). Admins only."""
    rateLimitDiagnostics(minutes: Int = 15): RateLimitDiagnostics!
    """Workspace LLM provider settings and preset catalog for Settings -> AI / LLM (INV-3858). Admins only."""
    llmProviderSettings: LlmProviderSettings!
    "Autonomy policy of one scope with its history and the workspace frame (INV-1489). Signed-in people only."
    autonomySettings(scope: AutonomyScope!, scopeId: String!): AutonomySettings!
    "Handled for you (INV-1491): automatic policy decisions of the last days on work you may read, newest first."
    handledForYou(days: Int): [HandledItem!]!
    "Field definitions of one scope (INV-1503); active only unless includeInactive. Signed-in people only."
    fieldDefinitions(scope: AutonomyScope!, scopeId: String!, includeInactive: Boolean): [FieldDefinition!]!
    "The field governance limits (INV-1504)."
    fieldLimits: FieldLimits!
    "How many items each workflow state holds under the same filter and query as issues(), so a board column can say how many it has not loaded yet (INV-1516)."
    issueStateCounts(filter: IssueFilter, query: String): [IssueStateCount!]!
    "The active field definitions new work would see (INV-1505): team, optional parent (its project), Kind and lower-case Type. For the Report bug, create and propose dialogs."
    applicableFieldDefinitions(teamId: String!, parentId: String, kind: WorkKind!, type: String, "Ignore the Type filter (the board lists every field it could group by)." allTypes: Boolean): [FieldDefinition!]!
    issue(id: String!): Issue
    """
    The work items behind references in prose (INV-1466): a batch of
    identifiers (as typed, e.g. "INV-1446" or the project alias "LUM-398")
    resolved to the small card the web app shows when a reader hovers a
    reference. Only readable items come back.
    """
    issuePreviews(identifiers: [String!]!): [IssuePreview!]!
    "orderBy: CREATED (newest first, the default) or UPDATED (most recently changed first; the board, INV-1516)."
    issues(first: Int!, after: String, filter: IssueFilter, query: String, orderBy: IssueOrder): IssueConnection!
    "Archived teams are left out unless includeArchived is true."
    teams(filter: TeamFilter, includeArchived: Boolean): TeamConnection!
    issueLabels(filter: IssueLabelFilter): IssueLabelConnection!
    "Optional server features this deployment runs (on/off only; never URLs or secrets). Admins only."
    serverFeatures: [ServerFeature!]!
    "How this deployment connects to GitHub (INV-1677): the instance App and what the server has."
    githubSetup: GitHubSetup!
    """How teams connect GitLab instances (INV-3494)."""
    gitlabSetup: GitLabSetup!
    """Multi-workspace Slack integration setup, routes, and personal links (INV-3838)."""
    slackSetup: SlackSetup!
    """Inspect a signed Slack personal link token before confirming (INV-3838)."""
    slackLinkPreview(token: String!): SlackLinkPreview!
    """Feishu / Lark native bot integration setup, chat routes, and personal links (INV-3881)."""
    portfolioGoals: PortfolioView!
    agentActivity(after: String): AgentActivityPage!
    personalWork(view: String!, team: String, issueId: String, after: String, first: Int): PersonalPage!
    feishuReplyOptions(issueId: String!): FeishuReplyOptions!
    feishuSetup: FeishuSetup!
    """Inspect a signed Feishu personal link token before confirming (INV-3881)."""
    feishuLinkPreview(token: String!): FeishuLinkPreview!
    """DingTalk DWS bridge integration setup, chat routes, and personal links (INV-3890)."""
    dingTalkSetup(receiptAfter: String): DingTalkSetup!
    """Inspect a signed DingTalk personal link token before confirming (INV-3890)."""
    dingTalkLinkPreview(token: String!): DingTalkLinkPreview!
    "The repositories a team connection can read, live from GitHub (INV-1677)."
    githubConnectionRepositories(connectionId: String!): [GitHubRepository!]!
    users: UserConnection!
    projects(teamId: String!): ProjectConnection! @deprecated(reason: "Use issues query with kind: PROJECT and CONTAINS links instead.")
    project(id: String!): Project @deprecated(reason: "Use issue query with kind: PROJECT instead.")
    cycles(teamId: String!): CycleConnection! @deprecated(reason: "Use issues query with kind: MILESTONE and CONTAINS links instead.")
    cycle(id: String!): Cycle @deprecated(reason: "Use issue query with kind: MILESTONE instead.")
    workContext(id: String!): WorkContext
    workCoverageHints(id: String!): CoverageHints!
    workTriageSuggestions(workId: String!): TriageSuggestions!
    triageSuggestionStats(teamId: String!): TriageSuggestionStats!
    readyWork(filter: ReadyWorkFilter, query: String): IssueConnection!
    """
    One project's work graph (INV-681): the nodes the project resolves to —
    by PROJECT identifier/UUID or by repository, the same resolution the ready
    queue uses — and every typed link touching them.
    """
    workGraph(project: String!, includeCandidates: Boolean): WorkGraph!
    """
    One work item's neighbourhood (INV-1496): the CONTAINS chain above it, its
    direct children, its siblings, and the BLOCKS chain around it — the same
    typed work graph read from a single item instead of from a project.
    """
    issueGraph(id: String!, depth: Int): IssueGraph!
    """
    Where a team's committed work falls short of work-graph norm v1 (INV-718/721):
    unplaced items, mentions without links, prose dependencies without BLOCKS,
    finished research nothing derives from. Lists are capped at 200; counts are exact.
    """
    workHygiene(teamKey: String!): WorkHygiene!
    """
    What the viewer is waiting to decide (INV-1091): candidates, finished work,
    contract changes, delivery changes, agent questions, decision requests and,
    for administrators, operations. Derived from the live state, so an item is
    gone for everyone once decided; oldest wait first. attentionSummary counts
    the same items.
    """
    attention(first: Int, after: String, kinds: [AttentionKind!], teamKey: String): AttentionConnection!
    "Original question and discussion behind a Needs you link, subject to current issue visibility."
    attentionQuestion(id: String!): AttentionQuestion
    attentionSummary(teamKey: String): AttentionSummary!
    "Saved board/backlog views the viewer may use in this team: their own and the team's shared ones (INV-1005)."
    savedViews(teamKey: String!): [SavedView!]!
    """
    The issue timeline (INV-1116): audit changes, runs, evidence and comments in time
    order with their actors, and which entries are starred as key events.
    """
    issueTimeline(issueId: String!, starredOnly: Boolean): IssueTimeline!
    candidateSummary(teamFilter: TeamFilter): CandidateSummary!
    projectSummary(teamFilter: TeamFilter): ProjectSummaryResult!
    bugSummary(teamFilter: TeamFilter): BugSummaryResult!
    "Incident counts, MTTR / MTTM averages and follow-up progress for the /incidents page (INV-1129). Readable, committed Type: Incident work only; declined and duplicate incidents are not counted."
    incidentSummary(teamFilter: TeamFilter): IncidentSummaryResult!
    "Replay delivery latency for readable issues (INV-267). Supply exactly one window: inclusive YYYY-MM-DD from/to and optional IANA timeZone (UTC by default), shared with milestoneBurndown, or legacy [start,end) instants. Percentiles use all qualifying acceptances in the resolved [start,end); details are paged."
    deliveryLatency(teamKey: String!, start: DateTime, end: DateTime, from: String, to: String, timeZone: String, first: Int! = 50, after: String, repository: String, sample: DeliveryLatencySample): DeliveryLatencyResult!
    "Replay readable milestone scope into daily timezone-aware snapshots with explicit history gaps (INV-268)."
    milestoneBurndown(
      milestoneId: String!
      from: String!
      to: String!
      timeZone: String
      idealStart: String
      idealEnd: String
    ): MilestoneBurndownResult!
    "Open bugs whose titles share words with the given title, best match first (INV-749)."
    similarBugs(teamId: String!, title: String!, first: Int): [Issue!]!
    "The readable PROJECT whose webOrigins include this page origin (normalized to scheme://host[:port]); null when none (INV-1146)."
    projectForOrigin(origin: String!): Issue
    """
    Bugs fixed between two deploys (INV-1121): GitHub's compare of fromSha...toSha
    (7–40 hex) in the repository, and the readable bugs whose fix — a merge GitHub
    reported, never an agent's claim — lies in that range, in deploy order.
    known is false, with the reason, when the range cannot be listed.
    """
    bugsFixedBetween(repository: String!, fromSha: String!, toSha: String!): BugsFixedBetween!
    "The build this server runs (INV-1121): the web app defaults a bug's found-in SHA to it. Null fields are unknown."
    serverBuild: ServerBuild!
    """
    Free-text search over work items (INV-925): identifier, title, description,
    contract fields and comments, best match first. Every word must be found
    somewhere; "quoted phrases" stay together; INV-925, inv925 and 925 find the
    item by number. iql and repository (a project) narrow the results. Same
    search as MCP work_search.
    """
    search(query: String!, first: Int, iql: String, repository: String): [IssueSearchHit!]!
    traceabilityAudit(days: Int): TraceabilityAuditResult!
    """Non-human actors (AGENT and SERVICE), most recently active first. Backs the directory and @ completion."""
    agents(teamKey: String, includeDeactivated: Boolean): [User!]!
    """One agent's profile, by handle or id."""
    agentProfile(handle: String!): AgentProfile
    agentCredentials(teamId: String!): [AgentCredentialRecord!]!
    "Your Involute Capture extension connections (INV-1145)."
    extensionTokens: [ExtensionTokenRecord!]!
    webhooks(teamId: String!): [WebhookSubscriptionRecord!]!
    "Sync, inbound queue, outbox and webhooks at a glance; admins only (INV-796)."
    opsOverview: OpsOverview!
    "Recent native bundle import batches for admin review and rollback (INV-3493)."
    importBatches(limit: Int): [ImportBatchRecord!]!
    notifications(first: Int, after: String, unreadOnly: Boolean): NotificationConnection!
    unreadNotificationCount: Int!
  }

  type Mutation {
    triageSuggestionExposure(observationId: String!): TriageSuggestionPayload!
    triageSuggestionFeedback(input: TriageSuggestionFeedbackInput!): TriageSuggestionPayload!
    executorUpdate(workId: String!, operation: String!, detailsJson: String): ExecutorMutationPayload!
    deliveryChangePropose(workId: String!, expectedRevision: Int!, reason: String!, changesJson: String!): DeliveryMutationPayload!
    deliveryChangeDecide(id: String!, approve: Boolean!, note: String, ownerId: String): DeliveryMutationPayload!
    deliveryExecutionCreate(workId: String!, unitKey: String!, expectedGrantRevision: Int!): DeliveryMutationPayload!
    issueCreate(input: IssueCreateInput!): IssueCreatePayload!
    bugReport(input: BugReportInput!): BugReportPayload!
    issueUpdate(id: String!, input: IssueUpdateInput!): IssueUpdatePayload!
    "Delete work. With expectedRevision, only if it is still at that revision (a redo after undo, INV-840)."
    issueDelete(id: String!, expectedRevision: Int): IssueDeletePayload!
    "Undo a deletion: put the work back under its original id (INV-840)."
    issueUndelete(id: String!): IssueUndeletePayload!
    commentCreate(input: CommentCreateInput!): CommentCreatePayload!
    commentDelete(id: String!): CommentDeletePayload!
    teamUpdateAccess(input: TeamUpdateAccessInput!): TeamUpdateAccessPayload!
    teamTriageRotationUpdate(input: TeamTriageRotationInput!): TeamTriageRotationPayload!
    """
    Set the autonomy policy of the workspace (Admin), a team or a project (team Owner or Admin).
    Writes a new version; the history stays (INV-1488). No gate opens until INV-1491+.
    """
    workflowPolicySet(input: WorkflowPolicySetInput!): WorkflowPolicyPayload!
    "Remove a team or project override so it inherits again (INV-1489)."
    workflowPolicyClear(input: WorkflowPolicyClearInput!): WorkflowPolicyClearPayload!
    "Set or replace the schedule on committed work (INV-1582); a person's action."
    workScheduleSet(input: WorkScheduleSetInput!): WorkSchedulePayload!
    "Remove the schedule from work (INV-1582); its rounds stay as runs."
    workScheduleClear(workId: String!): WorkScheduleClearPayload!
    "A workspace Admin starts creating the deployment's GitHub App; the browser posts the manifest to postUrl (INV-1677)."
    githubAppManifestStart(input: GitHubAppManifestStartInput!): GitHubAppManifestPayload!
    "A team Owner starts installing the deployment App for their team; the browser goes to url (INV-1677)."
    githubInstallStart(teamId: String!): GitHubInstallStartPayload!
    "A team Owner connects an owner with a read-only token instead of the App (INV-1677)."
    githubTokenConnect(input: GitHubTokenConnectInput!): GitHubConnectionPayload!
    githubConnectionRemove(id: String!): GitHubConnectionRemovePayload!
    gitlabConnectionConnect(input: GitLabConnectionConnectInput!): GitLabConnectionPayload!
    gitlabConnectionRemove(id: String!): GitLabConnectionRemovePayload!
    slackInstallStart: SlackInstallStartPayload!
    slackInstallationDisconnect(id: String!): SlackInstallationPayload!
    slackChannelRouteUpsert(input: SlackChannelRouteInput!): SlackChannelRoutePayload!
    slackChannelRouteRemove(id: String!): SlackDeletePayload!
    slackUserLinkConfirm(token: String!): SlackUserLinkPayload!
    slackUserLinkRemove(id: String!): SlackDeletePayload!
    saveGoal(input: GoalInput!): GoalResult!
    personalFollow(issueId: String!, action: String!): PersonalFollowResult!
    feishuThreadReply(input: FeishuThreadReplyInput!): FeishuReplyResult!
    feishuInstallationConnect(input: FeishuInstallationConnectInput!): FeishuInstallationPayload!
    feishuInstallationDisconnect(id: String!): FeishuInstallationPayload!
    feishuChatRouteUpsert(input: FeishuChatRouteInput!): FeishuChatRoutePayload!
    feishuChatRouteRemove(id: String!): FeishuDeletePayload!
    feishuUserLinkConfirm(token: String!): FeishuUserLinkPayload!
    feishuUserLinkRemove(id: String!): FeishuDeletePayload!
    dingTalkInstallationConnect(input: DingTalkInstallationConnectInput!): DingTalkInstallationPayload!
    dingTalkInstallationRotateSecret(id: String!): DingTalkInstallationPayload!
    dingTalkInstallationDisconnect(id: String!): DingTalkInstallationPayload!
    dingTalkChatRouteUpsert(input: DingTalkChatRouteInput!): DingTalkChatRoutePayload!
    dingTalkChatRouteRemove(id: String!): DingTalkDeletePayload!
    dingTalkUserLinkConfirm(token: String!): DingTalkUserLinkPayload!
    dingTalkUserLinkRemove(id: String!): DingTalkDeletePayload!
    "Create or change a field definition (INV-1503): Admin for the workspace, team Owner for a team or project. A new version; values stay."
    fieldDefinitionSet(input: FieldDefinitionSetInput!): FieldDefinitionPayload!
    "Deactivate a field definition (INV-1503); values stay on items and return on reactivation."
    fieldDefinitionDeactivate(input: FieldDefinitionDeactivateInput!): FieldDefinitionPayload!
    "Rename a field's key with a reason (INV-1504): values move to the new key; the old key is still accepted on write for one version."
    fieldDefinitionRename(input: FieldDefinitionRenameInput!): FieldDefinitionPayload!
    "Return to me (INV-1491): take back an amendment the Autonomy Gate accepted; the contract reverts and the proposal waits for you again."
    contractAmendmentReopen(input: ContractAmendmentReopenInput!): ContractAmendmentReopenPayload!
    "Promote or demote an agent's trust level with a reason (the actor's owner, a team Owner over it, or an Admin; INV-1490)."
    agentTrustSet(input: AgentTrustSetInput!): AgentTrustPayload!
    "A person ends an agent's claim now, with a reason (INV-789); open runs under it are closed."
    workClaimRelease(workId: String!, reason: String!, claimToken: String): WorkClaimReleasePayload!
    "Clear a sync dead letter so the next reconciliation retries that PR; admins only, audited (INV-796)."
    opsSyncDeadLetterClear(id: String!, reason: String!): OpsMutationPayload!
    "Replay a dead inbound GitHub delivery; admins only, audited (INV-796)."
    opsInboundReplay(id: String!, reason: String!, expectedAttempts: Int!): OpsMutationPayload!
    "A person turns rejected work back into a candidate, with a reason (INV-792)."
    workRestore(id: String!, reason: String!, expectedRevision: Int!): WorkRestorePayload!
    teamMembershipUpsert(input: TeamMembershipUpsertInput!): TeamMembershipUpsertPayload!
    teamMembershipRemove(input: TeamMembershipRemoveInput!): TeamMembershipRemovePayload!
    projectCreate(input: ProjectCreateInput!): ProjectCreatePayload! @deprecated(reason: "Use issueCreate with kind: PROJECT instead.")
    projectUpdate(id: String!, input: ProjectUpdateInput!): ProjectUpdatePayload! @deprecated(reason: "Use issueUpdate instead.")
    projectDelete(id: String!): ProjectDeletePayload! @deprecated(reason: "Use issueDelete instead.")
    cycleCreate(input: CycleCreateInput!): CycleCreatePayload! @deprecated(reason: "Use issueCreate with kind: MILESTONE instead.")
    cycleUpdate(id: String!, input: CycleUpdateInput!): CycleUpdatePayload! @deprecated(reason: "Use issueUpdate instead.")
    cycleDelete(id: String!): CycleDeletePayload! @deprecated(reason: "Use issueDelete instead.")
    userUpdate(input: UserUpdateInput!): UserUpdatePayload!
    fileUpload(input: FileUploadInput!): FileUploadPayload!
    workPropose(input: WorkProposeInput!): WorkProposePayload!
    """
    expectedRevision is the revision of fromId the caller read. DUPLICATE_OF closes
    that work when a person links it, so it is refused when the work has changed since.
    """
    workLink(fromId: String!, toId: String!, type: WorkLinkType!, expectedRevision: Int): WorkLinkMutationPayload!
    workLinkDelete(id: String!): WorkLinkDeletePayload!
    """Share a PROJECT node with a person or agent, or change their role. Team OWNER or ADMIN only."""
    workShareUpsert(workId: String!, userId: String!, role: WorkShareRole!): WorkShareMutationPayload!
    workShareRemove(workId: String!, userId: String!): WorkShareMutationPayload!
    """Invite a person by email: a pending user with a workspace role and teams. Admins, or members when allowed."""
    userInvite(input: UserInviteInput!): UserAccessPayload!
    userInviteRevoke(id: String!): UserAccessPayload!
    """Sign a person out and refuse their sign-in. Admins only; never the last admin."""
    userSuspend(id: String!, reason: String): UserAccessPayload!
    userReactivate(id: String!, reason: String): UserAccessPayload!
    workspaceSettingsUpdate(input: WorkspaceSettingsUpdateInput!): WorkspaceSettingsPayload!
    """Override the environment's rate limits; null returns a field to the environment's value. Applies at once (INV-2406). Admins only."""
    rateLimitSettingsUpdate(input: RateLimitSettingsUpdateInput!): RateLimitSettingsPayload!
    """Save workspace LLM provider settings and encrypted API key (INV-3858). Admins only."""
    llmProviderSettingsUpdate(input: LlmProviderSettingsUpdateInput!): LlmProviderSettingsPayload!
    """Run one 16-token connectivity probe against the draft or saved LLM provider (INV-3858). Admins only, rate-limited."""
    llmProviderTest(input: LlmProviderTestInput!): LlmProviderTestPayload!
    """Fetch live model IDs from the draft or saved LLM provider endpoint (INV-3858). Admins only, rate-limited."""
    llmProviderModels(input: LlmProviderTestInput!): LlmProviderModelsPayload!
    """Create a team; the creator becomes its Owner (INV-848). Admins, or members when allowed."""
    teamCreate(input: TeamCreateInput!): TeamLifecyclePayload!
    """Rename a team or change its visibility. Team Owner or Admin."""
    teamUpdate(input: TeamUpdateInput!): TeamLifecyclePayload!
    teamArchive(teamId: String!): TeamLifecyclePayload!
    teamUnarchive(teamId: String!): TeamLifecyclePayload!
    """Join a public team as an Editor."""
    teamJoin(teamId: String!): TeamLifecyclePayload!
    """Leave a team; its last Owner cannot."""
    teamLeave(teamId: String!): TeamLifecyclePayload!
    workCommit(id: String!, input: WorkCommitInput!): WorkCommitPayload!
    "A person reverses one commit, returning the work to the candidate queue (INV-844)."
    workUncommit(id: String!, expectedRevision: Int!): WorkCommitPayload!
    workReject(id: String!, input: WorkRejectInput!): WorkRejectPayload!
    workClaim(id: String!, input: WorkClaimInput): WorkClaimPayload!
    runReport(input: RunReportInput!): RunReportPayload!
    evidenceAttach(input: EvidenceAttachInput!): EvidenceAttachPayload!
    workReview(id: String!, input: WorkReviewInput!): WorkReviewPayload!
    agentCredentialCreate(input: AgentCredentialCreateInput!): AgentCredentialCreatePayload!
    """Deactivate an actor: keeps its id and history, revokes its credentials, ends its ability to act. Human-only."""
    actorDeactivate(id: String!, reason: String): ActorLifecyclePayload!
    """Undo a deactivation. Human-only, recorded in ActorAudit. Revoked credentials stay revoked."""
    actorReactivate(id: String!, reason: String): ActorLifecyclePayload!
    """A person retracts wrongly attached evidence: marked, audited, emitted — never deleted (INV-598)."""
    evidenceRetract(input: EvidenceRetractInput!): EvidenceRetractPayload!
    "Human-only. Apply an agent's proposed contract change as your own edit (INV-869)."
    contractAmendmentAccept(input: ContractAmendmentAcceptInput!): ContractAmendmentPayload!
    "Human-only. Decline an agent's proposed contract change, with a note (INV-869)."
    contractAmendmentReject(input: ContractAmendmentRejectInput!): ContractAmendmentPayload!
    """A person completes a request addressed to them (INV-596): comment, answeredCommentId, COMPLETED, audit and event in one transaction. An ADMIN may answer for someone else with an overrideReason."""
    agentRequestAnswer(input: AgentRequestAnswerInput!): AgentRequestAnswerPayload!
    "The requester answers a request that asked back (input-required); it goes back to its target (INV-794)."
    agentRequestReply(requestId: String!, body: String!, overrideReason: String): AgentRequestAnswerPayload!
    "Ask a named person or agent for information on a work item (needinfo, INV-1119). It waits in their Needs you / agent_inbox until they answer or comment on the work."
    needInfoRequest(input: NeedInfoRequestInput!): AgentRequestAnswerPayload!
    "Withdraw a needinfo you raised (an admin may, with a reason) (INV-1119)."
    needInfoWithdraw(requestId: String!, reason: String): AgentRequestAnswerPayload!
    "Declare who takes over when this actor stops answering; null clears it. Set by people, recorded in ActorAudit (INV-794)."
    actorSetSuccessor(id: String!, successorId: String, reason: String): ActorLifecyclePayload!
    """Transfer accountability for a non-human actor to another human. Human-only, recorded in ActorAudit."""
    actorTransferOwner(id: String!, ownerId: String!, reason: String): ActorLifecyclePayload!
    """Provision a SERVICE actor for an external program (CI, cron, a bridge). Human-only."""
    serviceActorCreate(input: ServiceActorCreateInput!): ActorLifecyclePayload!
    agentCredentialRevoke(id: String!): AgentCredentialRevokePayload!
    "Connect the Involute Capture extension: a token for the signed-in person that can only report bugs (INV-1145). Returned once."
    extensionTokenCreate(name: String): ExtensionTokenCreatePayload!
    "Disconnect one of your extension connections; it stops working at once (INV-1145)."
    extensionTokenRevoke(id: String!): ExtensionTokenPayload!
    webhookCreate(input: WebhookCreateInput!): WebhookMutationPayload!
    "Create or update a saved view (INV-1005)."
    savedViewUpsert(input: SavedViewInput!): SavedViewPayload!
    "Delete one of your saved views, or a shared one as a team owner (INV-1005)."
    savedViewDelete(id: ID!): SavedViewDeletePayload!
    "Star a timeline entry as a key event (INV-1116). Needs write access to the work."
    issueTimelineStar(input: IssueTimelineStarInput!): IssueTimelineStarPayload!
    "Remove a timeline star; the record of who starred and unstarred it stays (INV-1116)."
    issueTimelineUnstar(input: IssueTimelineStarInput!): IssueTimelineStarPayload!
    webhookUpdate(id: String!, input: WebhookUpdateInput!): WebhookMutationPayload!
    webhookDelete(id: String!): WebhookMutationPayload!
    webhookRotateSecret(id: String!): WebhookMutationPayload!
    notificationMarkRead(id: String!): NotificationMutationPayload!
    notificationsMarkAllRead: NotificationMarkAllPayload!
    notificationPreferencesUpdate(emailNotifications: Boolean!): NotificationPreferencesPayload!
    "Workspace settings (INV-797), admins only."
    labelCreate(name: String!): LabelMutationPayload!
    labelUpdate(id: String!, name: String!): LabelMutationPayload!
    labelDelete(id: String!): LabelDeletePayload!
    workflowStateCreate(input: WorkflowStateCreateInput!): WorkflowStateMutationPayload!
    workflowStateUpdate(id: String!, input: WorkflowStateUpdateInput!): WorkflowStateMutationPayload!
    workflowStateDelete(id: String!): WorkflowStateDeletePayload!
    userSetGlobalRole(userId: String!, role: GlobalRole!, reason: String): UserRolePayload!
    "Freeze or unfreeze a PROJECT node read-only during migration cutover; admins only (INV-3493)."
    projectMigrationFreezeSet(projectId: ID!, frozen: Boolean!, migratedToOrigin: String, migratedToRoot: String): ProjectMigrationFreezePayload!
    "Safely roll back an applied ImportBatch if no subsequent writes occurred; admins only (INV-3493)."
    importBatchRollback(batchId: ID!): ImportBatchRollbackPayload!
  }

  type Team {
    id: ID!
    key: String!
    name: String!
    visibility: TeamVisibility!
    states: WorkflowStateConnection!
    memberships: TeamMembershipConnection!
    issueCount: Int!
    "Weekly bug triage rotation (INV-750); null when not configured."
    triageRotation: TriageRotation
    "Who triages bugs this week under the rotation."
    currentTriager: User
    "Whether the viewer may create and edit work in this team (EDITOR, OWNER, bound agent or ADMIN)."
    viewerCanWrite: Boolean!
    "Whether the viewer may manage this team's roster, access and agents (OWNER or ADMIN)."
    viewerCanManage: Boolean!
    "When the team was archived (read-only, hidden from the sidebar); null while active."
    archivedAt: DateTime
    "Whether the viewer may join this team themself (a public team they are not on)."
    viewerCanJoin: Boolean!
    "Whether the viewer is on this team's roster."
    viewerIsMember: Boolean!
  }

  type TriageRotation {
    users: [User!]!
    startsAt: String!
  }

  "A committed bug's SLA (INV-750): Urgent 24h, High 48h, otherwise 7 days; the clock stops in Review and when closed."
  type ReviewWait {
    since: String!
    waitMs: Float!
    overdue: Boolean!
    thresholdMs: Float!
  }

  "What work in Review carries for its reviewer (INV-2813): a finished agent run, a commit or pull request, and whether it merged."
  type ReviewDelivery {
    completedRun: Boolean!
    commit: Boolean!
    merged: Boolean!
  }

  type BugSla {
    status: BugSlaStatus!
    budgetHours: Int!
    elapsedMs: Float!
    remainingMs: Float!
    "When it runs out if nothing changes; null while paused or closed."
    dueAt: String
    startedAt: String!
  }

  "Impact, apart from priority (INV-1115): SEV1 Critical, SEV2 Major, SEV3 Minor. Definitions in docs/severity.md."
  enum IssueSeverity {
    SEV1
    SEV2
    SEV3
  }

  "How often a bug reproduces (INV-1122). SOMETIMES and ONCE bugs are never auto-accepted: green CI cannot prove an intermittent bug gone."
  enum BugReproducibility {
    ALWAYS
    SOMETIMES
    ONCE
  }

  enum BugSlaStatus {
    ON_TRACK
    AT_RISK
    BREACHED
    PAUSED
    MET
  }

  "The bug SLA clock's statuses plus DECLINED: canceled (e.g. resolution WONT_DO), never overdue (INV-1127)."
  enum FollowUpDeadlineStatus {
    ON_TRACK
    AT_RISK
    BREACHED
    PAUSED
    MET
    DECLINED
  }

  "Deadline of an incident follow-up (INV-1127): the bug SLA clock with budget by priority (default Urgent 7d, High 14d, else 30d; FOLLOW_UP_DEADLINE_DAYS)."
  type FollowUpDeadline {
    status: FollowUpDeadlineStatus!
    budgetHours: Int!
    elapsedMs: Float!
    remainingMs: Float!
    "When it runs out if nothing changes; null while paused, closed or declined."
    dueAt: String
    startedAt: String!
    "The incidents it was derived from, oldest first."
    incidents: [Issue!]!
  }

  type WorkRestorePayload {
    success: Boolean!
    "Why the restore was refused; null on success."
    message: String
    issue: Issue
  }

  type OpsMutationPayload {
    success: Boolean!
    "Why it was refused; null on success."
    message: String
  }

  type OpsWatermark {
    key: String!
    repository: String!
    watermark: DateTime!
    updatedAt: DateTime!
  }

  type OpsSyncDeadLetter {
    id: ID!
    repository: String!
    itemRef: String!
    error: String!
    attempts: Int!
    lastFailedAt: DateTime!
  }

  type OpsInboundCount {
    status: String!
    count: Int!
  }

  type OpsInboundDelivery {
    id: ID!
    deliveryId: String!
    eventType: String!
    repository: String!
    attempts: Int!
    lastErrorCode: String
    receivedAt: DateTime!
    "False once the payload was compacted away; such a delivery cannot be replayed."
    replayable: Boolean!
  }

  type OpsInbound {
    counts: [OpsInboundCount!]!
    oldestPendingAt: DateTime
    dead: [OpsInboundDelivery!]!
  }

  type OpsOutboxFailure {
    id: ID!
    type: String!
    attempts: Int!
    lastError: String
    createdAt: DateTime!
    deadLetteredAt: DateTime
  }

  type OpsAuditRecord {
    id: ID!
    action: String!
    subject: String!
    byActor: User
    reason: String
    createdAt: DateTime!
  }

  type OpsOverview {
    watermarks: [OpsWatermark!]!
    syncDeadLetters: [OpsSyncDeadLetter!]!
    inbound: OpsInbound!
    outboxFailures: [OpsOutboxFailure!]!
    "Every subscription, all teams and global."
    webhooks: [WebhookSubscriptionRecord!]!
    "The latest ops actions, newest first."
    audits: [OpsAuditRecord!]!
  }

  type WorkClaimReleasePayload {
    success: Boolean!
    "Why the release was refused; null on success."
    message: String
    issue: Issue
  }

  input TeamTriageRotationInput {
    teamId: String!
    "Human members in rotation order; empty clears the rotation."
    userIds: [String!]!
    "When the first person's week starts (ISO); defaults to now."
    startsAt: String
  }

  type TeamTriageRotationPayload {
    success: Boolean!
    message: String
    team: Team
  }

  enum TeamVisibility {
    PRIVATE
    PUBLIC
  }

  enum TeamMembershipRole {
    VIEWER
    EDITOR
    OWNER
  }

  type TeamMembership {
    id: ID!
    role: TeamMembershipRole!
    user: User!
    team: Team!
  }

  enum WorkflowStateType {
    BACKLOG
    UNSTARTED
    STARTED
    REVIEW
    COMPLETED
    CANCELED
  }

  type WorkflowState {
    id: ID!
    name: String!
    type: WorkflowStateType!
    position: Int!
    "How many work items are in this state."
    issueCount: Int!
  }

  type IssueLabel {
    id: ID!
    name: String!
    "How many work items carry the label."
    issueCount: Int!
  }

  type ServerBuild {
    "Full source SHA of the build (INVOLUTE_BUILD_SHA); null when the image was built without it."
    buildSha: String
    serverVersion: String!
    "Extra host suffixes (INVOLUTE_IMAGE_HOSTS) whose https images may render, besides S3, Aliyun OSS and Qiniu. The server does not fetch them."
    imageHostSuffixes: [String!]!
  }

  "Where a bug's fix SHA came from (INV-1121): always something GitHub reported."
  enum BugFixSource {
    "A signed pull_request.merged webhook or the sync engine: the merge commit."
    MERGE_EVENT
    "Evidence the verifier saw merged: the PR head."
    VERIFIED_EVIDENCE
    "The bug gate's GitHub check (INV-1075)."
    BUG_GATE
  }

  type FixedBug {
    issue: Issue!
    "The fix commit inside the range (full SHA)."
    fixSha: String!
    prNumber: Int
    source: BugFixSource!
  }

  type BugsFixedBetween {
    "False when GitHub could not list the range (unknown SHA, reversed, too long, not configured, unavailable); bugs is then empty and means nothing."
    known: Boolean!
    failureCode: String
    message: String
    repository: String!
    fromSha: String!
    toSha: String!
    "GitHub's compare status: ahead, identical or diverged."
    compareStatus: String
    commitCount: Int
    bugs: [FixedBug!]!
  }

  type ServerFeature {
    key: String!
    label: String!
    enabled: Boolean!
    detail: String!
  }

  type LabelMutationPayload {
    success: Boolean!
    label: IssueLabel
    "Why the mutation was refused; null on success."
    message: String
  }

  type LabelDeletePayload {
    success: Boolean!
    labelId: String
    "Why the mutation was refused; null on success."
    message: String
  }

  input WorkflowStateCreateInput {
    teamId: String!
    name: String!
    type: WorkflowStateType!
  }

  input WorkflowStateUpdateInput {
    name: String
    position: Int
  }

  type WorkflowStateMutationPayload {
    success: Boolean!
    state: WorkflowState
    "Why the mutation was refused; null on success."
    message: String
  }

  type WorkflowStateDeletePayload {
    success: Boolean!
    stateId: String
    "Why the mutation was refused; null on success."
    message: String
  }

  type ImportBatchRecord {
    id: ID!
    sourceType: String!
    sourceOrigin: String!
    targetTeamId: ID!
    targetTeamKey: String!
    targetParentId: ID
    status: String!
    summary: Json!
    createdAt: DateTime!
    completedAt: DateTime
    rolledBackAt: DateTime
  }

  type ImportBatchRollbackPayload {
    success: Boolean!
    message: String
    batch: ImportBatchRecord
  }

  type ProjectMigrationFreezePayload {
    success: Boolean!
    message: String
    issue: Issue
  }

  type UserRolePayload {
    success: Boolean!
    user: User
    "Why the mutation was refused; null on success."
    message: String
  }

  type User {
    id: ID!
    name: String
    email: String
    isMe: Boolean
    "Whether inbox notifications are also emailed. Only readable for yourself; null for anyone else."
    emailNotifications: Boolean
    globalRole: GlobalRole!
    actorKind: ActorKind!
    """Who picks up this actor's unanswered requests (INV-562)."""
    successorActor: User
    """The human accountable for a non-human actor. A responsibility, not a permission (INV-586)."""
    owner: User
    """Set when the actor was deactivated. Deactivated actors keep their id and history but cannot act."""
    deactivatedAt: DateTime
    """Lowercase alias this actor is addressed by in comments, as in @mia."""
    handle: String
    """Self-declared runtime, e.g. lumenbox / codex-cli / claude-code. Involute stores it, never interprets it."""
    runtime: String
    """What this actor is for."""
    description: String
    """A2A Agent Card location, when declared."""
    agentCardUrl: String
    """Last time this actor authenticated."""
    lastSeenAt: DateTime
    """Derived from lastSeenAt: active / idle / away / never-seen. Never stored."""
    presence: String!
    """Display copy for presence. States what was observed, never why."""
    presenceDetail: String!
    """How many credentials can act as this actor, and how many were revoked (INV-607)."""
    credentialCounts: AgentCredentialCounts!
    """ACTIVE, PENDING (invited, never signed in) or SUSPENDED (INV-847)."""
    accessStatus: String!
    invitedAt: DateTime
    """Teams this person is on that the viewer may see, with their role."""
    teamMemberships: [TeamMembership!]!
    """When the row was made; null for actors older than INV-604 with no earlier trace."""
    createdAt: DateTime
  }

  type AgentCredentialCounts {
    active: Int!
    revoked: Int!
  }

  enum GlobalRole {
    ADMIN
    "Shown as Member."
    USER
    "Sees only the teams they were added to and projects shared with them."
    GUEST
  }

  enum ActorKind {
    HUMAN
    AGENT
    SERVICE
  }

  enum WorkKind {
    ISSUE
    PROJECT
    MILESTONE
    DECISION
    EPIC
  }

  enum CommitmentStatus {
    CANDIDATE
    COMMITTED
    REJECTED
  }

  "Why work was closed without being done (INV-1118)."
  enum WorkResolution {
    COMPLETED
    WONT_DO
    INVALID
    DUPLICATE
    CANNOT_REPRODUCE
    OBSOLETE
  }

  enum WorkLinkType {
    CONTAINS
    BLOCKS
    DERIVED_FROM
    DISCOVERED_DURING
    RELATED_TO
    DUPLICATE_OF
    "A REGRESSED_BY B: B introduced the regression A reports or fixes (INV-1120)."
    REGRESSED_BY
  }

  type Comment {
    id: ID!
    body: String!
    createdAt: DateTime!
    user: User
    """Actors resolved server-side from the @handles in the body (INV-558)."""
    mentions: [CommentMention!]!
    """Thread root this comment replies to; null when it is itself a root (INV-561)."""
    parentCommentId: String
    """Replies in this thread, oldest first. Empty for a reply — threads are one level deep."""
    replies(first: Int): [Comment!]!
  }

  """
  Where a work item came from. The actor is null when the creating path
  recorded none (internal/service writes); actorKind, surface and source still
  say what happened, so the UI is never silent (INV-573).
  """
  type WorkProvenance {
    actor: User
    actorKind: String
    surface: String
    source: String
  }

  type AgentTimelineEntry {
    at: DateTime!
    kind: String!
    detail: String
    workId: String
    workIdentifier: String
  }

  """A credential is the record of an agent being brought into existence."""
  type AgentCredentialSummary {
    id: ID!
    name: String!
    scopes: [String!]!
    teamKey: String
    createdAt: DateTime!
    expiresAt: DateTime
    revokedAt: DateTime
    """The human who minted it; null for operator-CLI issuance or rows older than INV-604."""
    issuedBy: User
  }

  type AgentActivityCounts {
    proposedWork: Int!
    openRequests: Int!
    answeredRequests: Int!
    runs: Int!
    evidence: Int!
  }

  """Who an agent is and what it has actually done (INV-573)."""
  enum AgentTrustLevel {
    OBSERVE
    L1
    L2
    L3
  }

  type AgentTrustMetrics {
    windowDays: Int!
    deliveries: Int!
    bugsFiled: Int!
    falseReports: Int!
    "Per cent of bugs it filed that were closed invalid / cannot reproduce / duplicate; null when it filed none."
    falseReportRate: Float
    reopens: Int!
    overrides: Int!
    overridesLastWeek: Int!
  }

  type AgentTrustAllowed {
    claimWork: Boolean!
    fileBugs: Boolean!
    autoCommit: Boolean!
    autoAccept: Boolean!
    delegate: Boolean!
  }

  "How far this agent may go on its own, as a clamp on the project's autonomy (INV-1490)."
  type AgentTrust {
    level: AgentTrustLevel!
    descriptionEn: String!
    descriptionZh: String!
    setBy: User
    reason: String
    updatedAt: DateTime
    allowed: AgentTrustAllowed!
    metrics: AgentTrustMetrics!
    "Advice from the last 30 days; never applied by the server."
    suggestedLevel: AgentTrustLevel
    warning: String
  }

  input AgentTrustSetInput {
    actorId: ID!
    level: AgentTrustLevel!
    reason: String!
  }

  type AgentTrustPayload {
    success: Boolean!
    message: String
    trust: AgentTrust
  }

  type AgentProfile {
    actor: User!
    counts: AgentActivityCounts!
    trust: AgentTrust!
    """When and how this actor was created, and what it was granted."""
    credentials: [AgentCredentialSummary!]!
    """Whether the viewer may deactivate, reactivate or re-own this actor (owner or ADMIN)."""
    viewerCanManage: Boolean!
    """The actor's decision receipts — its own claims about what it knew and why, each bound to the audited write it explains. Not system-verified facts."""
    receipts: [AgentReceiptEntry!]!
    timeline: [AgentTimelineEntry!]!
  }

  type AgentReceiptEntry {
    auditId: String!
    surface: String
    work: Issue!
    receipt: DecisionReceiptRecord!
  }

  type CommentMention {
    id: ID!
    actor: User!
    createdAt: DateTime!
  }

  """A question put to one actor. States are A2A's task lifecycle (INV-560)."""
  type AgentRequest {
    id: ID!
    state: String!
    """Whether anyone appears to be working on it: waiting / live / unresponsive / stale / settled. Derived, never stored — it answers 'will it reply', which the A2A state does not."""
    presence: String!
    """Display copy for the presence. States what is observed, never why."""
    presenceDetail: String!
    body: String!
    deadlineAt: DateTime!
    createdAt: DateTime!
    failureReason: String
    rootCommentId: String!
    targetActor: User!
    requestedByActor: User!
    """Who to ask instead when this one does not answer."""
    successorActor: User
    answeredCommentId: String
    """Hand-off chain (INV-589): 0 for the original request, +1 per hand-off."""
    hopCount: Int!
    """The first request in this chain; null when this is it."""
    rootRequestId: String
    """The request this one was handed off from; null when it was asked directly."""
    handedOffFromId: String
    """When the whole chain must have reached a person."""
    chainDeadlineAt: DateTime
    "A needinfo (INV-1119): raised to a named person; any comment of theirs on the work answers it."
    needInfo: Boolean!
    "The hand-off card a delegation carries (INV-1583): where to start, what to read, how far to go, what done means — and what the executor reported beyond it."
    handoff: AgentRequestHandoff
  }

  type AgentRequestHandoff {
    baseCommit: String
    inputs: [String!]!
    "read / edit / push / pr / merge / release; null when the card sets no limit."
    allowedActions: [String!]
    acceptance: String
    "Allowed actions the executor's run reports went beyond."
    exceededActions: [String!]!
  }

  enum CommentOrderBy {
    createdAt
  }

  type Issue {
    id: ID!
    identifier: String!
    previousIdentifiers: [String!]!
    title: String!
    description: String
    priority: Int!
    "How bad the effect is; null when not judged. Independent of priority and the SLA (INV-1115)."
    severity: IssueSeverity
    "How often the bug reproduces; null when unknown (INV-1122)."
    reproducibility: BugReproducibility
    "The deploy (build SHA, 7–40 hex) the bug was found in; null when not recorded (INV-1121). The fix SHA is derived from merge evidence, see bugsFixedBetween."
    foundInSha: String
    createdAt: DateTime!
    updatedAt: DateTime!
    state: WorkflowState!
    labels: IssueLabelConnection!
    assignee: User
    parent: Issue
    children(commitmentStatus: CommitmentStatus): IssueConnection!
    team: Team!
    "Whether the viewer may change this work: an Editor or Owner of its team, an Admin, a bound agent, or an editor share (INV-832). A team Viewer gets false (INV-2158)."
    viewerCanWrite: Boolean!
    project: Project
    "The PROJECT this work sits under (itself for a PROJECT), with or without a repository; null when it has none the viewer can read."
    workProject: WorkProject
    cycle: Cycle
    projectId: String
    cycleId: String
    kind: WorkKind!
    commitmentStatus: CommitmentStatus!
    revision: Int!
    snoozedUntil: DateTime
    source: String
    outcome: String
    scope: String
    constraints: String
    acceptance: String
    verification: String
    repository: String
    "Code host provider: github or gitlab. Null on older rows means github (INV-3494)."
    repositoryProvider: String
    "Code host host[:port]; null means github.com for GitHub (INV-3494)."
    repositoryHost: String
    alias: String
    autoAcceptBugs: Boolean!
    "PROJECT only (INV-3493): timestamp when frozen read-only for migration cutover."
    migrationFrozenAt: DateTime
    "PROJECT only (INV-3493): destination instance origin recorded when frozen."
    migratedToOrigin: String
    "PROJECT only (INV-3493): destination root work item identifier recorded when frozen."
    migratedToRoot: String
    "PROJECT only (INV-1146): the http(s) origins its app is served from, as scheme://host[:port]."
    webOrigins: [String!]!
    "Browser environment captured with a bug report (INV-1146): url, title, viewport, userAgent, colorScheme, appVersion, consoleErrors, failedRequests, element, screenshotAttachmentId, screenshotUrl. Null when none was sent."
    capture: Json
    "Why a rejected candidate or canceled work was closed; null while open (INV-1118)."
    resolution: WorkResolution
    "Times it moved from Done or Canceled back to an open state (INV-1120)."
    reopenCount: Int!
    "Type: Incident (INV-1125): when the impact began; never after the other timestamps."
    impactStartedAt: DateTime
    "Type: Incident: when it was noticed; defaults to the declaration time."
    detectedAt: DateTime
    "Type: Incident: when the impact stopped; null counts as resolvedAt in metrics."
    mitigatedAt: DateTime
    "Type: Incident: when it was fixed; required before In Review."
    resolvedAt: DateTime
    "Latest automatic-acceptance evaluation of this work, if any (INV-1075)."
    autoAccept: AutoAcceptEvaluation
    "The schedule that fires rounds on this item (INV-1582); null when none."
    schedule: WorkSchedule
    """
    Who decides at each human gate for this item: the effective level L0–L3,
    where it came from and the per-gate deciders (INV-1488, docs/autonomy-policy.md).
    Read-only here; the same object is in MCP work_get_context.
    """
    autonomy: Autonomy!
    "Values of the field definitions that apply to this item, { key: value } (INV-1503, docs/field-definitions.md)."
    attributes: Json!
    "The active field definitions that apply to this item's Kind × Type, nearest scope first resolved (project → team → workspace)."
    fieldDefinitions: [FieldDefinition!]!
    links(type: WorkLinkType): WorkLinkConnection!
    """
    Committed work that still blocks this item: incoming BLOCKS links whose
    blocker is neither Done nor Canceled — the rule that keeps it out of the
    ready queue. Batched when read through the issues connection (INV-679).
    """
    openBlockers: [Issue!]!
    supersededBy: Issue
    hasPendingDeliveryChange: Boolean!
    """
    Why committing this candidate as it stands would be refused, with the
    message commit refuses with (INV-2193). Empty for committed or rejected
    work. The owner, chosen at commit, is not checked here.
    """
    commitBlockers: [CommitBlocker!]!
    deliveryRootId: String
    deliveryUnitKey: String
    deliveryGrantRevision: Int
    """
    Identifiers this item's text mentions next to dependency wording ("依赖",
    "blocked by", …) that have no BLOCKS edge either way — a prompt to record
    the dependency, never an automatic one (INV-720).
    """
    dependencyHints: [String!]!
    "SLA for committed Type: Bug work; null otherwise (INV-750)."
    bugSla: BugSla
    "The pull requests this work names, one per PR: open or merged from GitHub's own deliveries, linked when only a run names it (INV-1703)."
    pullRequests: [PullRequestLink!]!
    "Deadline for a committed ISSUE derived (DERIVED_FROM) from a Type: Incident; null otherwise (INV-1127)."
    followUpDeadline: FollowUpDeadline
    "How long committed work has waited in Review; null outside Review (INV-1002). overdue is true for a bug past REVIEW_OVERDUE_MS (default 3 days)."
    reviewWait: ReviewWait
    "What it carries for review: a finished run, a commit or pull request, a merge; null outside In Review (INV-2813)."
    reviewDelivery: ReviewDelivery
    "Files attached to this work, newest first (INV-1003): research reports and other private material that never enters git or an image."
    attachments: [Attachment!]!
    "Hash of the current execution contract (scope, constraints, repository, acceptance); a run whose contractRevision differs ran against an older contract (INV-790)."
    contractDigest: String!
    "The open proposal to change this committed contract, if an agent made one (INV-869)."
    pendingContractAmendment: ContractAmendment
    "Why it was rejected, from the audit that rejected it; null unless REJECTED (INV-792)."
    rejectionReason: String
    claim: WorkClaimRecord
    comments(first: Int, after: String, orderBy: CommentOrderBy, rootsOnly: Boolean): CommentConnection!
    """
    Questions put to agents on this work item (INV-560/562). The newest "first"
    requests, each with the rest of its hand-off chain filled in, returned
    oldest first. The cap limits which chains are shown, never a chain's hops,
    so the request currently awaiting an answer is always present with its root
    (INV-597 follow-up).
    """
    agentRequests(first: Int): [AgentRequest!]!
    """Who this PROJECT node is shared with beyond its team (INV-832). Empty unless the viewer may manage the team."""
    shares: [WorkShare!]!
    """Whether the viewer may share this PROJECT node (team OWNER or ADMIN)."""
    viewerCanShare: Boolean!
    """The actor that created this work — human or agent (INV-573)."""
    proposedByActor: User
    """How this work got here. Always answerable, even when no actor was recorded."""
    provenance: WorkProvenance!
  }

  type WorkLink {
    id: ID!
    type: WorkLinkType!
    from: Issue!
    to: Issue!
    createdAt: DateTime!
  }

  type WorkLinkConnection {
    nodes: [WorkLink!]!
  }

  type WorkAuditRecord {
    id: ID!
    revision: Int!
    actorKind: ActorKind!
    actor: User
    surface: String
    reason: String
    sessionId: String
    claimGeneration: Int
    createdAt: DateTime!
    """The actor's own statement of what it knew when it made this write. Always a claim (INV-588)."""
    receipt: DecisionReceiptRecord
  }

  type ReceiptReference {
    kind: String!
    ref: String!
    version: String
    digest: String
    excerpt: String
    """False when the reference is a bare pointer: what was seen cannot be reconstructed from it."""
    preserved: Boolean!
  }

  type DecisionReceiptRecord {
    id: ID!
    actor: User!
    sessionId: String
    runtime: String
    contractRevision: Int!
    reasoning: String!
    evidence: [ReceiptReference!]!
    inputs: [ReceiptReference!]!
    createdAt: DateTime!
  }

  type WorkGraph {
    root: Issue
    repository: String
    nodes: [Issue!]!
    """Readable work outside the project that a project item links to."""
    externalNodes: [Issue!]!
    edges: [WorkGraphEdge!]!
    """True when the project has more nodes than one read returns."""
    truncated: Boolean!
    """
    Each in-project node's actual path through the workflow, derived from its
    audit trail (INV-682). Computed only when asked for.
    """
    timeline: [WorkTimelineEntry!]!
    """The team's cycles, for the timeline's cycle band."""
    cycles: [Cycle!]!
  }

  """
  One work item's neighbourhood (INV-1496): the CONTAINS chain above it, its
  direct children, its siblings, and the BLOCKS chain around it.
  """
  type IssueGraph {
    """The item the neighbourhood is centred on."""
    focus: Issue!
    """Every item in the neighbourhood this viewer may read."""
    nodes: [Issue!]!
    """The typed links between those items."""
    edges: [WorkGraphEdge!]!
    """The CONTAINS chain, topmost ancestor first, ending at the focus's parent."""
    ancestors: [Issue!]!
    """
    Progress over the nearest milestone / epic ancestors, nearest first. The
    counts are by state category, so "3 of 8 done" and "2 in flight" are both
    readable from one row.
    """
    rollups: [WorkRollup!]!
    """True when any omitted count is above zero."""
    truncated: Boolean!
    """
    How many items this read left out (INV-1765, INV-1766). Kept items are
    unfinished work first, then most recently updated. There is no MCP field
    for these counts; agents read relations with work_get_context.
    """
    omitted: IssueGraphOmitted!
  }

  """Counts of what one neighbourhood read left out (INV-1766)."""
  type IssueGraphOmitted {
    siblings: Int!
    children: Int!
    """Blockers within the requested depth that were not kept."""
    blockers: Int!
    """Dependents within the requested depth that were not kept."""
    dependents: Int!
    """Readable ancestors past the 16-level cap. An unreadable gap is not counted."""
    ancestors: Int!
    """Milestone or epic ancestors past the three nearest rollups."""
    rollups: Int!
  }

  """Progress over one item's committed descendants (INV-1496)."""
  type WorkRollup {
    id: ID!
    identifier: String!
    title: String!
    kind: WorkKind!
    """Committed descendants below the item; the item itself is not counted."""
    total: Int!
    completed: Int!
    """Started, plus waiting for a human in review."""
    inProgress: Int!
    """Descendants waiting on something that is not finished yet."""
    blocked: Int!
    canceled: Int!
  }

  enum WorkHistoryCompleteness {
    FULL
    PARTIAL
    NONE
  }

  type WorkStateTransition {
    at: DateTime!
    stateId: ID!
    stateName: String!
    stateType: WorkflowStateType!
  }

  type WorkTimelineEntry {
    workId: ID!
    committedAt: DateTime
    """First entry into In Progress, In Review or Done."""
    startedAt: DateTime
    reviewAt: DateTime
    """Entry into the current Done spell; null once reopened."""
    completedAt: DateTime
    canceledAt: DateTime
    transitions: [WorkStateTransition!]!
    """FULL when auditing covers the whole life; PARTIAL when it began later; NONE when there is no trail."""
    history: WorkHistoryCompleteness!
  }

  type IssueTimeline {
    workId: ID!
    identifier: String!
    entries: [IssueTimelineEntry!]!
    "True when a source had more rows than the timeline reads."
    truncated: Boolean!
  }

  type IssueTimelineEntry {
    "Stable reference used to star it: audit:<id>, run:<id>:started, run:<id>:ended, evidence:<id>, evidence:<id>:retracted, needinfo:<id>, needinfo:<id>:closed, comment:<id>."
    key: String!
    "CREATED, STATE, COMMITMENT, ASSIGNEE, PRIORITY, PARENT, FIELDS, RUN_STARTED, RUN_ENDED, EVIDENCE, EVIDENCE_RETRACTED, NEEDINFO or COMMENT."
    kind: String!
    at: DateTime!
    actor: User
    actorKind: ActorKind
    summary: String!
    detail: String
    url: String
    changes: [IssueTimelineChange!]!
    revision: Int
    sourceId: String!
    starred: Boolean!
    starredAt: DateTime
    starredBy: User
  }

  type IssueTimelineChange {
    field: String!
    from: String
    to: String
  }

  input IssueTimelineStarInput {
    "Work id or identifier."
    issueId: String!
    entryKey: String!
  }

  type IssueTimelineStarPayload {
    success: Boolean!
    message: String
    issueId: String
    entryKey: String
    starred: Boolean
    starredAt: DateTime
    starredBy: User
  }

  type SavedView {
    id: ID!
    teamId: String!
    ownerId: String!
    name: String!
    "board or backlog"
    kind: String!
    "PRIVATE (owner only) or TEAM (every member)"
    visibility: String!
    "The filter/sort state the client saved, as JSON text."
    stateJson: String!
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  input SavedViewInput {
    "Omit to create; pass to update (or to keep a browser-made UUID when migrating)."
    id: String
    teamKey: String!
    name: String!
    kind: String!
    visibility: String
    stateJson: String!
  }

  type SavedViewPayload {
    success: Boolean!
    message: String
    view: SavedView
  }

  type SavedViewDeletePayload {
    success: Boolean!
    message: String
    id: ID
  }

  enum AttentionKind {
    CONTRACT_AMENDMENT
    WORK_REVIEW
    CANDIDATE_COMMIT
    DELIVERY_CHANGE
    AGENT_REQUEST
    DECISION_REQUESTED
    OPS
    SCHEDULE_MISSED
    GITHUB_DISCONNECTED
    AGENT_UNREACHABLE
  }

  "A decision the viewer is waiting to make (INV-1091)."
  type AttentionItem {
    "Stable across requests: <kind>:<subjectId>."
    id: ID!
    kind: AttentionKind!
    "The row being decided: the work, contract amendment, delivery change set, agent request, run, webhook or sync dead letter."
    subjectId: ID!
    work: Issue
    "When the wait for this decision began."
    since: DateTime!
    reason: String!
    "Decisions available in place: ACCEPT, ANSWER, APPROVE, COMMIT, DECLINE, OPEN, REJECT, REPLY, RESPOND, RETURN."
    actions: [String!]!
    "Nearest EPIC or MILESTONE above the work, else its PROJECT; items sharing it belong together."
    groupKey: ID
    group: Issue
    "Waited longer than its kind allows (INV-1094)."
    overdue: Boolean!
    "Unfinished work that BLOCKS this one: decide it after them."
    waitingOn: [Issue!]!
    "Everything that blocked this work is finished, so its decision is ready now."
    unblocked: Boolean!
    "Only a review at this exact revision can be accepted with undo."
    reversibleReviewRevision: Int
    "While the item's team or project observes a higher level: what that level would have done, else null (INV-1489)."
    wouldBeAutomatic: String
  }

  type AttentionQuestion {
    work: Issue!
    body: String!
    replies: [Comment!]!
  }

  type AttentionConnection {
    nodes: [AttentionItem!]!
    pageInfo: PageInfo!
  }

  type AttentionKindCount {
    kind: AttentionKind!
    count: Int!
    oldestSince: DateTime
  }

  type AttentionSummary {
    total: Int!
    byKind: [AttentionKindCount!]!
  }

  type WorkHygiene {
    unplacedCount: Int!
    unplaced: [Issue!]!
    unlinkedMentionCount: Int!
    unlinkedMentions: [WorkReferencePair!]!
    dependencyWithoutBlocksCount: Int!
    dependencyWithoutBlocks: [WorkReferencePair!]!
    researchWithoutDownstreamCount: Int!
    researchWithoutDownstream: [Issue!]!
    "Research in Review whose derived items are all committed; its proposer can close it (INV-1001)."
    researchClosableCount: Int!
    researchClosable: [Issue!]!
    "Research in Review or Done with no file attached: its report was never uploaded (INV-1128)."
    researchWithoutAttachmentCount: Int!
    researchWithoutAttachment: [Issue!]!
    "Code work in Review with no commit, PR, URL or evidence: nothing for the reviewer to open (INV-1673)."
    reviewWithoutDeliveryLinksCount: Int!
    reviewWithoutDeliveryLinks: [Issue!]!
    "Incidents in Review or Done nothing derives from and not stating 无可执行点 (INV-1126)."
    incidentsWithoutDownstreamCount: Int!
    incidentsWithoutDownstream: [Issue!]!
    "SEV1/SEV2 incidents in Review or Done with no attachment: the postmortem is missing (INV-1126)."
    incidentsWithoutPostmortemCount: Int!
    incidentsWithoutPostmortem: [Issue!]!
    "Open incident follow-ups past their deadline, most overdue first (INV-1127). Declined ones never count."
    overdueFollowUpCount: Int!
    overdueFollowUps: [Issue!]!
  }

  type WorkReferencePair {
    from: Issue!
    to: Issue!
  }

  type WorkGraphEdge {
    id: ID!
    type: WorkLinkType!
    fromId: ID!
    toId: ID!
  }

  type WorkContext {
    work: Issue!
    ancestors: [Issue!]!
    blockedBy: [Issue!]!
    blocks: [Issue!]!
    claim: WorkClaimRecord
    audits: [WorkAuditRecord!]!
    runs: [WorkRunRecord!]!
    evidence: [WorkEvidenceRecord!]!
    reviewDecisions: [WorkReviewDecisionRecord!]!
  }

  enum WorkRunStatus {
    QUEUED
    RUNNING
    BLOCKED
    COMPLETED
    FAILED
  }

  enum WorkEvidenceKind {
    PR
    TEST
    LOG
    SCREENSHOT
    ARTIFACT
    DECISION
  }

  type WorkRunRecord {
    executionRevokedAt: DateTime
    executionId: String
    id: ID!
    publicId: String!
    actorId: String
    "Who ran it — e.g. the agent to reply to about a decision it asked for (INV-794)."
    actor: User
    claimId: String
    baseRevision: Int
    contractRevision: String
    acceptanceDigest: String
    repository: String
    commitSha: String
    "Why a completed code-repository run recorded no commit (INV-3509)."
    noCommitReason: String
    pullRequestNumber: Int
    status: WorkRunStatus!
    phase: String
    summary: String
    externalUrl: String
    startedAt: DateTime!
    endedAt: DateTime
    "Last run_report, evidence on this run or comment by its actor (INV-996)."
    lastActivityAt: DateTime!
    "When the owner was told the run went quiet; null while it is live or after activity resumed."
    staleNotifiedAt: DateTime
    "What the run left behind when it completed (INV-1231); null for runs that did not say."
    followups: RunFollowups
    "Which round of a scheduled item this run is (INV-1582); null for ordinary runs."
    scheduleRound: Int
    "live while the executor keeps writing, stale after RUN_STALE_AFTER_MS (default 30 min) of silence, waiting while queued or blocked, settled once ended. Derived."
    presence: String!
  }

  "What a completed run left behind (INV-1231): the work it led to, or why there is none."
  type RunFollowups {
    identifiers: [String!]!
    noneReason: String
  }

  type EvidenceVerificationRecord {
    id: ID!
    status: String!
    verifierId: String!
    verifierVersion: String!
    contractRevision: String
    acceptanceDigest: String
    commitSha: String
    externalRunId: String
    failureCode: String
    resultDigest: String!
    observedAt: DateTime!
  }
  type WorkEvidenceRecord {
    verifications: [EvidenceVerificationRecord!]!
    id: ID!
    kind: WorkEvidenceKind!
    actorId: String
    runId: String
    url: String!
    summary: String
    createdAt: DateTime!
    """Retraction (INV-598): set when a person marked this evidence as wrongly attached. Never deleted."""
    retractedAt: DateTime
    retractReason: String
    retractedBy: User
    """The work item this evidence should have pointed at, when known."""
    supersededByWork: Issue
  }

  input EvidenceRetractInput {
    claimToken: String
    evidenceId: String!
    reason: String!
    correctWorkId: String
  }

  input ContractAmendmentAcceptInput {
    amendmentId: String!
    "Optional; recorded with the decision."
    note: String
  }

  input ContractAmendmentRejectInput {
    amendmentId: String!
    "Why: the agent reads it in work_get_context."
    note: String!
  }

  type ContractAmendmentPayload {
    success: Boolean!
    "Why the decision was refused; null on success."
    message: String
    amendment: ContractAmendment
    issue: Issue
  }

  type EvidenceRetractPayload {
    success: Boolean!
    "Why the retraction was refused; null on success."
    message: String
    evidence: WorkEvidenceRecord
  }

  enum WorkReviewDecisionKind {
    ACCEPTED
    REJECTED
  }

  type WorkReviewDecisionRecord {
    id: ID!
    decision: WorkReviewDecisionKind!
    reason: String
    fromRevision: Int!
    toRevision: Int!
    createdAt: DateTime!
    reviewer: User!
    run: WorkRunRecord
  }

  "One field of a proposed contract change (INV-869)."
  type ContractFieldChange {
    field: String!
    "What the field said when the change was proposed."
    before: String
    "What the agent proposes it should say; null clears it."
    after: String
  }

  enum ContractAmendmentStatus {
    PENDING
    ACCEPTED
    REJECTED
    SUPERSEDED
  }

  """
  A change to a committed contract that an agent proposed (INV-869). Agents may
  not rewrite a committed contract; a person accepts the change (applied as
  their own edit) or rejects it with a note.
  """
  type ContractAmendment {
    id: ID!
    status: ContractAmendmentStatus!
    reason: String!
    changes: [ContractFieldChange!]!
    proposedBy: User!
    "The proposer holds the claim on this work: it is asking to change the terms its own work is judged by."
    proposedByClaimant: Boolean!
    "A field it changes no longer says what it said when proposed, so it cannot be accepted as is."
    stale: Boolean!
    createdAt: DateTime!
    decidedBy: User
    decidedAt: DateTime
    decisionNote: String
  }

  type WorkClaimRecord {
    executionId: String
    id: ID!
    actor: User!
    leaseUntil: DateTime!
    createdAt: DateTime!
  }

  type AgentCredentialRecord {
    id: ID!
    name: String!
    scopes: [String!]!
    teamId: String
    createdAt: DateTime!
    expiresAt: DateTime
    revokedAt: DateTime
    user: User!
    issuedBy: User
  }

  input NeedInfoRequestInput {
    "Work item id or identifier."
    workId: String!
    "Who should answer: actor id, @handle or email."
    targetId: String!
    question: String!
    idempotencyKey: String
  }

  input AgentRequestAnswerInput {
    requestId: String!
    body: String!
    overrideReason: String
    "completed (default), failed, or input-required to ask the requester back — the same choices an agent has (INV-794)."
    state: String
  }

  type AgentRequestAnswerPayload {
    success: Boolean!
    request: AgentRequest
    comment: Comment
    "Why the mutation was refused; null on success."
    message: String
  }

  type ActorLifecyclePayload {
    success: Boolean!
    actor: User
    "Why the mutation was refused; null on success."
    message: String
  }

  input ServiceActorCreateInput {
    name: String!
    handle: String!
    description: String
    email: String
    """Defaults to the caller."""
    ownerId: String
  }

  input AgentCredentialCreateInput {
    team: String!
    name: String!
    email: String
    scopes: [String!]
    expiresAt: DateTime
    """Mention handle (@handle). Derived from the name when omitted; must be unused."""
    handle: String
    """The human accountable for a new actor. Defaults to the caller."""
    ownerId: String
    runtime: String
    description: String
    agentCardUrl: String
  }

  type AgentCredentialCreatePayload {
    success: Boolean!
    credential: AgentCredentialRecord
    token: String
    "Why the mutation was refused; null on success."
    message: String
  }

  "A connection of the Involute Capture extension; the token itself is never shown again (INV-1145)."
  type ExtensionTokenRecord {
    id: ID!
    name: String!
    createdAt: DateTime!
    expiresAt: DateTime!
    revokedAt: DateTime
    lastUsedAt: DateTime
  }

  type ExtensionTokenCreatePayload {
    success: Boolean!
    "The token, shown this once; the extension stores it."
    token: String
    extensionToken: ExtensionTokenRecord
    "Why the mutation was refused; null on success."
    message: String
  }

  type ExtensionTokenPayload {
    success: Boolean!
    extensionToken: ExtensionTokenRecord
    "Why the mutation was refused; null on success."
    message: String
  }

  type AgentCredentialRevokePayload {
    success: Boolean!
    credential: AgentCredentialRecord
    "Why the mutation was refused; null on success."
    message: String
  }

  type WebhookSubscriptionRecord {
    id: ID!
    label: String
    url: String!
    teamId: String
    "Set when the webhook is an agent's push channel (INV-992): only events about that agent are delivered."
    actorId: String
    actorHandle: String
    eventTypes: [String!]!
    filterQuery: String
    enabled: Boolean!
    consecutiveFailures: Int!
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  input WebhookCreateInput {
    team: String
    url: String!
    label: String
    eventTypes: [String!]
    filterQuery: String
    "Agent handle or id: makes this the agent's push channel (INV-992), delivering only what reaches its inbox and its executor dispatches."
    agent: String
  }

  input WebhookUpdateInput {
    url: String
    label: String
    eventTypes: [String!]
    filterQuery: String
    enabled: Boolean
  }

  type WebhookMutationPayload {
    success: Boolean!
    subscription: WebhookSubscriptionRecord
    secret: String
    "Why the mutation was refused; null on success."
    message: String
  }

  scalar Json

  type NotificationRecord {
    id: ID!
    type: String!
    work: Issue
    payload: Json!
    readAt: DateTime
    createdAt: DateTime!
    "It asked the recipient to decide something (INV-1093); the open ones are in attention."
    actionable: Boolean!
    "When the decision it asked for was made, by whom, and how (accepted, rejected, committed, declined, replied, answered…)."
    resolvedAt: DateTime
    resolvedBy: User
    resolution: String
  }

  type NotificationConnection {
    nodes: [NotificationRecord!]!
    pageInfo: PageInfo!
  }

  type NotificationMutationPayload {
    success: Boolean!
    notification: NotificationRecord
    "Why the mutation was refused; null on success."
    message: String
  }

  type NotificationMarkAllPayload {
    success: Boolean!
    count: Int!
    "Why the mutation was refused; null on success."
    message: String
  }

  type NotificationPreferencesPayload {
    success: Boolean!
    emailNotifications: Boolean!
    "Why the mutation was refused; null on success."
    message: String
  }

  type Project {
    id: ID!
    name: String!
    description: String
    color: String!
    status: String!
    targetDate: DateTime
    team: Team!
    lead: User
    issues: IssueConnection!
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type Cycle {
    id: ID!
    name: String!
    number: Int!
    startsAt: DateTime!
    endsAt: DateTime!
    team: Team!
    issues: IssueConnection!
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type Attachment {
    id: ID!
    filename: String!
    mimeType: String!
    size: Int!
    url: String!
    "Indexed text of a markdown or plain-text file (INV-1117). Null for images and other binaries."
    textContent: String
    createdAt: DateTime!
    uploader: User
  }

  type TeamConnection {
    nodes: [Team!]!
  }

  type WorkflowStateConnection {
    nodes: [WorkflowState!]!
  }

  type IssueLabelConnection {
    nodes: [IssueLabel!]!
  }

  type IssueConnection {
    nodes: [Issue!]!
    pageInfo: PageInfo!
  }

  type UserConnection {
    nodes: [User!]!
  }

  type TeamMembershipConnection {
    nodes: [TeamMembership!]!
  }

  type ProjectConnection {
    nodes: [Project!]!
  }

  type CycleConnection {
    nodes: [Cycle!]!
  }

  type CommentConnection {
    nodes: [Comment!]!
    pageInfo: PageInfo!
  }

  type PageInfo {
    hasNextPage: Boolean!
    endCursor: String
  }

  type DeliveryLatencyWindow {
    from: String
    to: String
    timeZone: String
    start: DateTime!
    end: DateTime!
  }

  type BurndownMilestone {
    id: ID!
    identifier: String!
  }
  type BurndownWindow {
    from: String!
    to: String!
    timeZone: String!
    start: DateTime!
    end: DateTime!
  }
  enum ScopeCoverageStatus { FULL PARTIAL NONE }
  enum ScopeEventType { ADD REMOVE COMMIT UNCOMMIT COMPLETE CANCEL REOPEN }
  type ScopeGap {
    start: DateTime
    end: DateTime
    workId: ID!
    reason: String!
  }
  type ScopeCoverage {
    status: ScopeCoverageStatus!
    baseline: DateTime
    gaps: [ScopeGap!]!
    memberCount: Int!
    unknownWorkCount: Int!
    backfilledEventCount: Int!
  }
  type ScopeEventSource {
    auditId: ID!
    surface: String
    actorKind: String!
    actorId: ID
    reason: String
  }
  type ScopeEvent {
    sequence: Int!
    milestoneId: ID!
    workId: ID!
    identifier: String!
    type: ScopeEventType!
    effectiveAt: DateTime!
    recordedAt: DateTime!
    backfilled: Boolean!
    source: ScopeEventSource!
  }
  type BurndownPoint {
    date: String!
    at: DateTime!
    scope: Int
    remaining: Int
    ideal: Float
  }
  type BurndownIdeal {
    kind: String!
    start: DateTime!
    end: DateTime!
  }
  type MilestoneBurndownResult {
    definitionVersion: String!
    milestone: BurndownMilestone!
    window: BurndownWindow!
    coverage: ScopeCoverage!
    emptyReason: String
    ideal: BurndownIdeal
    points: [BurndownPoint!]!
    events: [ScopeEvent!]!
  }

  type DeliveryLatencyCoverage {
    workCount: Int!
    noHistoryCount: Int!
    openEpisodeCount: Int!
    closedWithoutAcceptanceCount: Int!
    unknownEpisodeCount: Int!
  }

  type DeliveryLatencySampleCoverage {
    acceptedCount: Int!
    missingCount: Int!
  }

  enum DeliveryLatencyEmptyReason {
    NO_ACCEPTED_EPISODES
    INSUFFICIENT_HISTORY
  }

  type DeliveryLatencyPercentiles {
    p50Ms: Float
    p90Ms: Float
    sampleCount: Int!
    emptyReason: DeliveryLatencyEmptyReason
    coverage: DeliveryLatencySampleCoverage!
    window: DeliveryLatencyWindow!
    definitionVersion: String!
  }

  enum DeliveryEpisodeStart {
    COMMITTED
    REOPENED
    UNKNOWN
  }

  enum DeliveryEpisodeOutcome {
    ACCEPTED
    OPEN
    CLOSED
    UNKNOWN
  }

  type DeliveryLatencyEpisode {
    start: DeliveryEpisodeStart!
    startedAt: DateTime
    acceptedAt: DateTime
    outcome: DeliveryEpisodeOutcome!
    historyGap: Boolean!
    leadTimeMs: Float
    cycleTimeMs: Float
    reviewWaitMs: Float
    ageMs: Float
  }

  type DeliveryRunElapsed {
    id: ID!
    elapsedMs: Float
  }

  type DeliveryRunWallClock {
    elapsed: [DeliveryRunElapsed!]!
    wallClockSumMs: Float
    wallClockUnionMs: Float
    finishedCount: Int!
    unfinishedCount: Int!
    invalidCount: Int!
    humanActualWorkMs: Float
    agentActualComputeMs: Float
  }

  enum DeliveryLatencySample { LEAD_TIME CYCLE_TIME REVIEW_WAIT OPEN }

  type DeliveryLatencyWork {
    id: ID!
    identifier: String!
    title: String!
    repository: String
    state: WorkflowState!
    sampleEpisodeCount: Int!
    noHistory: Boolean!
    episodes: [DeliveryLatencyEpisode!]!
    runs: DeliveryRunWallClock!
  }

  type DeliveryLatencyResult {
    repository: String
    definitionVersion: String!
    window: DeliveryLatencyWindow!
    coverage: DeliveryLatencyCoverage!
    leadTime: DeliveryLatencyPercentiles!
    cycleTime: DeliveryLatencyPercentiles!
    reviewWait: DeliveryLatencyPercentiles!
    nodes: [DeliveryLatencyWork!]!
    pageInfo: PageInfo!
  }

  type WorkProject {
    id: ID!
    identifier: String!
    title: String!
    repository: String
  }

  type CandidateProjectSummary {
    repository: String!
    totalCount: Int!
  }

  type CandidateSummary {
    totalCount: Int!
    noRepositoryCount: Int!
    projects: [CandidateProjectSummary!]!
  }

  type ProjectSummaryItem {
    repository: String!
    name: String!
    identifier: String
    totalCount: Int!
  }

  "A committed PROJECT with no GitHub repository (INV-1918); new work goes under it as No milestone."
  type ProjectWithoutRepository {
    identifier: String!
    name: String!
    "Committed work in it, the project itself included, as totalCount counts for the others."
    totalCount: Int!
  }

  type ProjectSummaryResult {
    totalCount: Int!
    noRepositoryCount: Int!
    projects: [ProjectSummaryItem!]!
    "Projects with no repository, which projects (grouped by repository) cannot list."
    projectsWithoutRepository: [ProjectWithoutRepository!]!
  }

  input StringComparator {
    eq: String
    in: [String!]
    nin: [String!]
    isNull: Boolean
  }

  input BooleanComparator {
    eq: Boolean
  }

  input TeamFilter {
    key: StringComparator
  }

  input WorkflowStateFilterRef {
    name: StringComparator
    "Match by lifecycle type: names can be renamed, types cannot."
    type: WorkflowStateTypeComparator
  }

  input WorkflowStateTypeComparator {
    eq: WorkflowStateType
  }

  input UserFilterRef {
    isMe: BooleanComparator
  }

  input IssueLabelFilterRef {
    name: StringComparator
  }

  input IssueLabelRelationFilter {
    some: IssueLabelFilterRef
    every: IssueLabelFilterRef
  }

  input IntComparator {
    eq: Int
  }

  input DateTimeComparator {
    gte: DateTime
  }

  input IssueFilter {
    includeSuperseded: Boolean
    text: String
    stateIds: [String!]
    assigneeIds: [String!]
    labelIds: [String!]
    and: [IssueFilter!]
    team: TeamFilter
    state: WorkflowStateFilterRef
    assignee: UserFilterRef
    labels: IssueLabelRelationFilter
    kind: WorkKind
    commitmentStatus: CommitmentStatus
    priority: IntComparator
    repository: StringComparator
    updatedAt: DateTimeComparator
    "Identifier or id: that item and everything below it. A project without a repository is filtered this way (INV-1918)."
    under: String
  }

  input ReadyWorkFilter {
    first: Int
    kind: WorkKind
    priority: Int
    projectId: String
    repository: String
    teamKey: String
  }

  input IssueLabelFilter {
    name: StringComparator
  }

  input IssueCreateInput {
    teamId: String!
    title: String!
    description: String
    "What is true once it is done (e.g. a milestone's outcome, INV-792)."
    outcome: String
    stateId: String
    priority: Int
    projectId: String
    cycleId: String
    kind: WorkKind
    assigneeId: String
    labelIds: [String!]
    repository: String
    "github or gitlab; inferred from the repository URL or a connected GitLab host when omitted (INV-3494)."
    repositoryProvider: String
    "host[:port] of the code host; inferred from the repository URL when omitted."
    repositoryHost: String
    "Required unless kind is PROJECT (INV-744): id or identifier of the PROJECT (No milestone), MILESTONE, EPIC or ISSUE it goes under. The repository is inherited when omitted."
    parentId: String
    "Field values { key: value } checked against the definitions that apply (INV-1503)."
    attributes: Json
  }

  input BugReportInput {
    "Field values { key: value } (INV-1503); required fields for Type Bug must be set when the report is placed."
    attributes: Json
    teamId: String!
    title: String!
    description: String
    "Required (INV-749); appended to the description as a Steps to reproduce section."
    stepsToReproduce: String
    "Required, 1 (Urgent) to 4 (Low)."
    priority: Int
    "Optional impact (INV-1115); the SLA still follows priority."
    severity: IssueSeverity
    "Optional: how often it reproduces (INV-1122). SOMETIMES / ONCE keep the fix out of auto-accept."
    reproducibility: BugReproducibility
    "Optional deploy SHA (7–40 hex) it was found in (INV-1121); the web app defaults it to the running build (serverBuild.buildSha)."
    foundInSha: String
    "Where it belongs (id or identifier: its PROJECT for No milestone, a MILESTONE, EPIC or ISSUE). Omit when unsure: the report goes to triage as a candidate."
    parentId: String
    repository: String
    repositoryProvider: String
    repositoryHost: String
    labelIds: [String!]
    "Ids of this reporter's own unattached uploads pasted into the description. Someone else's file refuses the report."
    attachmentIds: [ID!]
    """
    Optional browser environment (INV-1146): { url, title, viewport { width, height, dpr },
    userAgent, colorScheme ('light' | 'dark'), appVersion, consoleErrors [{ level, message, time }],
    failedRequests [{ method, url, status, durationMs }], element { selector, text, box { x, y, width, height },
    styles }, screenshotAttachmentId }. Lists over 20 entries and long text are cut; unknown style
    names are dropped; wrong types or a non-http(s) url refuse the report with the reason in message.
    Stored as Issue.capture and appended to the description as an Environment section.
    """
    capture: Json
  }

  type BugReportPayload {
    success: Boolean!
    "Why the report was refused; null on success."
    message: String
    issue: Issue
  }

  type BugPriorityCount {
    priority: Int!
    count: Int!
  }

  type BugSeverityCount {
    "null counts open bugs nobody has judged yet."
    severity: IssueSeverity
    count: Int!
  }

  type BugRepositoryCount {
    repository: String
    "Set when repository is null and the bugs sit under a project without one (INV-1918)."
    project: WorkProject
    openCount: Int!
    closedCount: Int!
  }

  type BugTypeLabelCount {
    label: String!
    count: Int!
  }

  type BugWeekCount {
    weekStart: String!
    count: Int!
  }

  type IncidentSummaryResult {
    "Counted incidents still under way (no resolvedAt and not closed)."
    openCount: Int!
    resolvedCount: Int!
    "Incidents left out of every number: declined, closed as duplicate or invalid, or marked DUPLICATE_OF another."
    excludedCount: Int!
    "SEV1 first, unjudged last."
    bySeverity: [IncidentSeverityCount!]!
    byRepository: [IncidentRepositoryCount!]!
    "Counts by the nearest PROJECT ancestor; project is null only when there is no PROJECT ancestor."
    byProject: [IncidentProjectCount!]!
    "Mean hours from impact started to resolved; a plain average, no percentiles (INV-1130). Null before any resolved incident."
    mttrHours: Float
    "How many incidents the MTTR average is over."
    mttrSampleCount: Int!
    "Mean hours from impact started to mitigated (resolved when mitigation was not recorded)."
    mttmHours: Float
    mttmSampleCount: Int!
    followUps: IncidentFollowUpTotals!
    "Counted incidents, ongoing first, then the most recent impact."
    incidents: [IncidentSummaryItem!]!
  }

  type IncidentSeverityCount {
    severity: IssueSeverity
    openCount: Int!
    resolvedCount: Int!
  }

  type IncidentRepositoryCount {
    repository: String
    openCount: Int!
    resolvedCount: Int!
  }

  type IncidentProjectCount {
    project: IncidentProject
    openCount: Int!
    resolvedCount: Int!
  }

  type IncidentProject {
    id: ID!
    identifier: String!
    title: String!
  }

  type IncidentFollowUpTotals {
    "Committed follow-ups DERIVED_FROM a counted incident (INV-1127)."
    total: Int!
    completed: Int!
    declined: Int!
    "Follow-ups past their deadline, open or closed late."
    overdue: Int!
    "Of those, still open."
    overdueOpen: Int!
    "completed / (total - declined); a declined follow-up is no longer owed. Null when none are owed."
    completionRate: Float
  }

  type IncidentSummaryItem {
    id: ID!
    identifier: String!
    title: String!
    severity: IssueSeverity
    repository: String
    stateName: String!
    impactStartedAt: DateTime!
    resolvedAt: DateTime
    "Impact so far in hours: to resolvedAt, or to now while ongoing."
    impactHours: Float!
    ongoing: Boolean!
    "SEV1/SEV2 must carry a postmortem attachment before Done (INV-1126)."
    postmortemRequired: Boolean!
    postmortemAttached: Boolean!
    followUpTotal: Int!
    followUpCompleted: Int!
    followUpDeclined: Int!
    followUpOverdueOpen: Int!
  }

  type BugSummaryResult {
    openCount: Int!
    closedCount: Int!
    byPriority: [BugPriorityCount!]!
    "Open bugs by severity, SEV1 first, unjudged last (INV-1115)."
    bySeverity: [BugSeverityCount!]!
    byRepository: [BugRepositoryCount!]!
    byTypeLabel: [BugTypeLabelCount!]!
    unclaimedOpenCount: Int!
    oldestOpenAgeDays: Float
    avgOpenAgeDays: Float
    createdPerWeek: [BugWeekCount!]!
    "Open bugs most often reported again: the most DUPLICATE_OF links point at them, most first, top 10 (INV-1124)."
    mostDuplicated: [BugDuplicateCount!]!
    "Triage, SLA, source and placement (INV-751)."
    metrics: BugMetrics!
  }

  type BugDuplicateCount {
    id: ID!
    identifier: String!
    title: String!
    priority: Int!
    duplicateCount: Int!
  }

  type BugMetrics {
    "Delivery regression rates from REGRESSED_BY (INV-752)."
    regression: BugRegressionMetrics!
    "Hours from report to commit or decline, for bugs that went through triage."
    triageHoursP50: Float
    triageHoursP90: Float
    triagedCount: Int!
    "Bug candidates waiting in triage."
    untriagedCount: Int!
    slaMetCount: Int!
    slaBreachedClosedCount: Int!
    "Share of closed bugs fixed within their SLA; null before any closed."
    slaMetRate: Float
    atRiskOpenCount: Int!
    breachedOpen: [BugBreach!]!
    bySource: [BugSourceCount!]!
    "Rejected or canceled bugs by resolution and reporter (INV-1118)."
    byResolution: [BugResolutionCount!]!
    "Committed open bugs no parent contains; the goal is zero."
    unplacedOpenCount: Int!
    "Bugs ever closed (closed now or reopened since) (INV-1120)."
    closedEverCount: Int!
    "Of those, bugs moved from Done or Canceled back to an open state at least once."
    reopenedCount: Int!
    "reopenedCount / closedEverCount; null before any bug was closed."
    reopenRate: Float
    "Bugs the Auto-Accept Gate accepted at least once (INV-1075)."
    autoAcceptedCount: Int!
    "Of those, bugs reopened after the gate accepted them."
    reopenedAfterAutoAcceptCount: Int!
    "reopenedAfterAutoAcceptCount / autoAcceptedCount; null before any auto-acceptance."
    reopenedAfterAutoAcceptRate: Float
  }

  "Regression distribution for delivered work (INV-752)."
  type BugRegressionGroup {
    id: ID
    identifier: String
    title: String!
    deliveredCount: Int!
    regressedCount: Int!
    regressionRate: Float
  }

  "Delivered ISSUE work whose latest completion is in the window (INV-752)."
  type BugRegressionMetrics {
    windowDays: Int!
    deliveredCount: Int!
    regressedCount: Int!
    regressionCount: Int!
    regressionRate: Float
    byProject: [BugRegressionGroup!]!
    byMilestone: [BugRegressionGroup!]!
  }

  type BugBreach {
    id: ID!
    identifier: String!
    title: String!
    overdueHours: Float!
  }

  enum BugSource {
    HUMAN_REPORT
    AGENT
    OTHER
  }

  type BugSourceCount {
    source: BugSource!
    count: Int!
  }

  type BugResolutionCount {
    resolution: WorkResolution!
    source: BugSource!
    count: Int!
  }

  type TraceabilityAnomaly {
    repository: String!
    prNumber: Int!
    prTitle: String!
    prUrl: String!
    identifier: String
    reason: String!
  }

  type TraceabilityRepoError {
    repository: String!
    message: String!
  }

  type TraceabilityAuditResult {
    scannedPrCount: Int!
    days: Int!
    anomalies: [TraceabilityAnomaly!]!
    repoErrors: [TraceabilityRepoError!]!
  }

  input IssueUpdateInput {
    "Partial field values { key: value } merged onto the stored ones; null clears a key (INV-1503)."
    attributes: Json
    expectedRevision: Int
    stateId: String
    labelIds: [String!]
    parentId: String
    "The item that replaced this one (identifier or UUID; INV-1498); null clears."
    supersededById: String
    title: String
    description: String
    assigneeId: String
    priority: Int
    "SEV1–SEV3; null clears it. Audited like any field; never changes the SLA (INV-1115)."
    severity: IssueSeverity
    "Type: Incident only (INV-1125). Impact started ≤ detected / mitigated ≤ resolved; out-of-order values are refused with the reason. Impact started and detected can be moved, not cleared."
    impactStartedAt: DateTime
    detectedAt: DateTime
    "null clears it; a missing mitigation counts as the resolution time in metrics."
    mitigatedAt: DateTime
    "Required before an incident moves to In Review; null clears it (not while In Review)."
    resolvedAt: DateTime
    "ALWAYS / SOMETIMES / ONCE; null clears it. SOMETIMES / ONCE keep a bug out of auto-accept (INV-1122)."
    reproducibility: BugReproducibility
    "Deploy SHA (7–40 hex) a bug was found in; null clears it (INV-1121)."
    foundInSha: String
    projectId: String
    cycleId: String
    snoozedUntil: DateTime
    kind: WorkKind
    alias: String
    "PROJECT only (INV-1146): http(s) origins its app is served from; normalized to scheme://host[:port], deduplicated; an origin another project has is refused. [] or null clears."
    webOrigins: [String!]
    "On a PROJECT: accept bugs whose fix GitHub confirms (merged, checks green). People only (INV-1075)."
    autoAcceptBugs: Boolean
    "Required when moving work to a Canceled state (INV-1118)."
    resolution: WorkResolution
    "Why, recorded on the audit; required to cancel a bug."
    reason: String
    repository: String
    repositoryProvider: String
    repositoryHost: String
    cascadeRepository: Boolean
    # Contract fields. Humans may rewrite them on committed work; agents are
    # refused once the work is committed.
    outcome: String
    scope: String
    constraints: String
    acceptance: String
    verification: String
  }

  input ProjectCreateInput {
    teamId: String!
    name: String!
    description: String
    color: String
    status: String
    targetDate: String
    leadId: String
  }

  input ProjectUpdateInput {
    name: String
    description: String
    color: String
    status: String
    targetDate: String
    leadId: String
  }

  input CycleCreateInput {
    teamId: String!
    name: String!
    startsAt: String!
    endsAt: String!
  }

  input CycleUpdateInput {
    name: String
    startsAt: String
    endsAt: String
  }

  input UserUpdateInput {
    name: String
    email: String
  }

  input FileUploadInput {
    filename: String
    mimeType: String
    content: String
    "Content encoding: 'utf-8' for plain text/markdown, or 'base64' for binary bytes (auto-detected when omitted, INV-1273)."
    encoding: String
    "How to apply the upload: 'create' (default), 'overwrite', 'append', or 'delete' (INV-1273)."
    mode: String
    "Target attachment UUID when mode is 'overwrite', 'append', or 'delete' (matches latest same-filename attachment on issueId when omitted, INV-1273)."
    attachmentId: String
    "Attach the file to this work (id or identifier): readers of the work may open it (INV-1003)."
    issueId: String
  }

  input CommentCreateInput {
    idempotencyKey: String
    issueId: String!
    body: String!
    """Reply into an existing thread on the same work item. A reply to a reply attaches to the same root."""
    parentCommentId: String
  }

  input TeamUpdateAccessInput {
    teamId: String!
    visibility: TeamVisibility!
  }

  input TeamMembershipUpsertInput {
    teamId: String!
    email: String!
    name: String
    role: TeamMembershipRole!
  }

  input TeamMembershipRemoveInput {
    teamId: String!
    userId: String!
  }

  type IssueCreatePayload {
    success: Boolean!
    "Why the server refused the creation; null on success."
    message: String
    issue: Issue
  }

  "Where a person can do what a refusal turned down (INV-1535)."
  type RefusalNext {
    "Button text, e.g. Go to In Review."
    label: String!
    "App path, e.g. /in-review?focus=INV-972."
    path: String!
  }

  type IssueUpdatePayload {
    success: Boolean!
    issue: Issue
    "Why the update was refused (revision conflict, missing acceptance, ...); null on success."
    message: String
    "Where to do it instead, when the refusal names a place; null otherwise."
    next: RefusalNext
  }

  type IssueDeletePayload {
    success: Boolean!
    issueId: ID
    "Why the mutation was refused; null on success."
    message: String
  }

  type AutoAcceptEvaluation {
    outcome: String!
    tier: String!
    reasons: [String!]!
    createdAt: DateTime!
    "True when the gate accepted the work (moved it to Done)."
    accepted: Boolean!
  }

  enum AutonomyScope {
    WORKSPACE
    TEAM
    PROJECT
  }

  "One gate's decider after resolution (INV-1488)."
  type AutonomyGate {
    gate: String!
    "human, auto or none."
    decider: String!
    "Typed predicate the auto decider needs; null means unconditional."
    condition: Json
    "Which scope set it: preset, workspace, team, project."
    from: String!
    "Built-in locks that keep this gate with a person when they match."
    locked: String
  }

  "The effective autonomy of a work item (INV-1488, docs/autonomy-policy.md)."
  type Autonomy {
    "Effective level 0–3 after ceiling and agent trust."
    level: Int!
    "default, workspace, team, project, ceiling or agent_trust: what decided the level."
    source: String!
    "Level name and bilingual description for the effective level."
    name: String!
    descriptionEn: String!
    descriptionZh: String!
    ceiling: Int!
    "The level the team or project asked for before clamping."
    requested: Int!
    requestedBy: String!
    "True while the requested level is only being observed."
    observing: Boolean!
    gates: [AutonomyGate!]!
    locked: [String!]!
    projectId: String
  }

  input WorkflowPolicySetInput {
    scope: AutonomyScope!
    "WORKSPACE: the workspace id; TEAM: a team id; PROJECT: a committed PROJECT work id."
    scopeId: String!
    level: Int!
    "Per-gate overrides within the level, as JSON { gate: { decider, condition? } }."
    gates: Json
    "L3 team intake rule, a typed predicate."
    intake: Json
    "WORKSPACE only: additional gates that stay with a person at every level."
    locked: [String!]
    reason: String!
    "Observe for N days before the level acts; omit or 0 to turn it on now."
    observeDays: Int
    "WORKSPACE only: pause all autonomy (every scope reads as L0)."
    paused: Boolean
    "WORKSPACE only: the level new teams start at."
    defaultLevel: Int
    "WORKSPACE only: named presets [{ name, level, gates? }]."
    templates: Json
    "WORKSPACE only (INV-1493): the comment an L3 item's filer gets when it is Done; placeholders {identifier} {title} {summary} {evidence} {verification} {followups}; empty restores the default."
    completionReply: String
  }

  enum FieldType {
    TEXT
    NUMBER
    BOOLEAN
    DATE
    ENUM
    MULTI_ENUM
    WORK_REF
    USER_REF
    URL
  }

  type FieldOption {
    value: String!
    label: String!
    archived: Boolean
  }

  type FieldAppliesTo {
    kinds: [WorkKind!]!
    "Lower-case Type names (bug, feature, improvement, research, incident) or ['any']."
    types: [String!]!
  }

  "One reason a candidate's commit would be refused (INV-2193)."
  type CommitBlocker {
    "SUPERSEDED, PENDING_DELIVERY_CHANGE, MISSING_PARENT, PARENT_REJECTED, MISSING_ACCEPTANCE, BUG_PRIORITY, MISSING_FIELDS or NO_READY_STATE."
    code: String!
    message: String!
  }

  "A work-item field that is configuration, not a column (INV-1503, docs/field-definitions.md)."
  type FieldDefinition {
    id: ID!
    scope: AutonomyScope!
    scopeId: String!
    key: String!
    label: String!
    description: String
    type: FieldType!
    options: [FieldOption!]!
    appliesTo: FieldAppliesTo!
    required: Boolean!
    defaultValue: Json
    searchable: Boolean!
    active: Boolean!
    version: Int!
    "The key this version replaced (INV-1504); still accepted on write until the next version."
    previousKey: String
    "Last time any item's value for this field changed."
    lastWrittenAt: DateTime
    "Items in the scope holding a value for this key."
    usageCount: Int!
    "Defined but not written for 90 days: the cleanup prompt (docs/field-definitions.md §7)."
    stale: Boolean!
    "A pending FieldValueIndex job: BACKFILL or CLEANUP; null when the index matches."
    indexJob: FieldIndexJob
    "Items the pending job has gone through so far."
    indexProcessed: Int!
  }

  enum FieldIndexJob {
    BACKFILL
    CLEANUP
  }

  enum IssueOrder {
    CREATED
    UPDATED
  }

  type IssueStateCount {
    stateId: String!
    count: Int!
  }

  "Governance limits (docs/field-definitions.md §7); raising one is a decision."
  type FieldLimits {
    activePerScope: Int!
    enumOptions: Int!
    staleDays: Int!
  }

  input FieldDefinitionRenameInput {
    scope: AutonomyScope!
    scopeId: String!
    from: String!
    to: String!
    reason: String!
  }

  input FieldOptionInput {
    value: String!
    label: String
    archived: Boolean
  }

  input FieldAppliesToInput {
    kinds: [WorkKind!]!
    "Lower-case Type names, or omit for any Type."
    types: [String!]
  }

  input FieldDefinitionSetInput {
    scope: AutonomyScope!
    "WORKSPACE: the workspace id; TEAM: a team id; PROJECT: a committed PROJECT work id."
    scopeId: String!
    "snake_case, unique among the active fields of the scope."
    key: String!
    label: String!
    description: String
    type: FieldType!
    options: [FieldOptionInput!]
    appliesTo: FieldAppliesToInput!
    required: Boolean
    defaultValue: Json
    searchable: Boolean
    reason: String!
  }

  input FieldDefinitionDeactivateInput {
    scope: AutonomyScope!
    scopeId: String!
    key: String!
    reason: String!
  }

  type FieldDefinitionPayload {
    success: Boolean!
    message: String
    definition: FieldDefinition
  }

  input WorkflowPolicyClearInput {
    scope: AutonomyScope!
    scopeId: String!
    reason: String!
  }

  type WorkflowPolicyClearPayload {
    success: Boolean!
    message: String
    cleared: Boolean!
  }

  "Rounds of work on a clock (INV-1582)."
  type WorkSchedule {
    id: ID!
    "Five cron fields, read in timezone."
    cron: String!
    timezone: String!
    agent: User!
    active: Boolean!
    nextRunAt: DateTime
    lastFiredAt: DateTime
    "Rounds fired so far."
    round: Int!
    "Rounds in a row that fired with no run reported."
    missedRounds: Int!
  }

  input WorkScheduleSetInput {
    workId: String!
    cron: String!
    timezone: String!
    "Agent handle (@name) or actor id."
    agent: String!
    active: Boolean
  }

  type WorkSchedulePayload {
    success: Boolean!
    message: String
    schedule: WorkSchedule
  }

  type PullRequestLink {
    repository: String!
    number: Int!
    url: String!
    title: String
    "MERGED, OPEN, or LINKED (a run names it; GitHub has not reported on it)."
    state: String!
    mergeSha: String
    updatedAt: DateTime!
  }

  type WorkScheduleClearPayload {
    success: Boolean!
    message: String
    cleared: Boolean!
  }

  "The deployment's GitHub App (INV-1677)."
  type GitHubAppInfo {
    appId: String!
    slug: String!
    name: String!
    htmlUrl: String!
    ownerLogin: String!
    "Where a team Owner installs it on their account or organisation."
    installUrl: String!
    createdAt: DateTime!
  }

  type GitHubSetup {
    "INVOLUTE_SECRET_KEY is set, so GitHub secrets can be stored."
    secretKeyConfigured: Boolean!
    "Where GitHub delivers events."
    webhookUrl: String!
    "An operator set GITHUB_WEBHOOK_SECRET / GITHUB_TOKEN in the environment (older setup; still honoured)."
    envWebhookSecret: Boolean!
    envToken: Boolean!
    app: GitHubAppInfo
    "The last delivery GitHub made to this server."
    lastDeliveryAt: DateTime
    viewerCanCreateApp: Boolean!
    "The teams the viewer belongs to (every team for an Admin) and their GitHub connections."
    teams: [GitHubTeamSetup!]!
  }

  type GitHubTeamSetup {
    team: Team!
    viewerCanManage: Boolean!
    connections: [GitHubConnectionInfo!]!
    "Each repository the team's PROJECTs name: how far the sync has read it and what it gave up on."
    repositories: [GitHubRepositoryHealth!]!
  }

  type GitHubRepositoryHealth {
    repository: String!
    project: Issue!
    "The sync engine has read pull requests updated up to this time; null before its first pass."
    syncedThrough: DateTime
    lastSyncAt: DateTime
    deadLetters: Int!
    "Which credential reads it: app, team-token, env, or none."
    credential: String!
  }

  "A team's link to one GitHub account or organisation (INV-1677). Secrets are never returned."
  type GitHubConnectionInfo {
    id: ID!
    "APP_INSTALLATION or TOKEN"
    kind: String!
    accountLogin: String!
    accountType: String
    repositorySelection: String
    "ACTIVE or DISCONNECTED"
    status: String!
    lastError: String
    lastCheckedAt: DateTime
    createdAt: DateTime!
  }

  type GitHubRepository {
    fullName: String!
    private: Boolean!
    "The PROJECT that routes this repository, when there is one."
    project: Issue
  }

  type GitHubInstallStartPayload {
    success: Boolean!
    message: String
    url: String
  }

  input GitHubTokenConnectInput {
    teamId: String!
    accountLogin: String!
    token: String!
  }

  type GitHubConnectionPayload {
    success: Boolean!
    message: String
    connection: GitHubConnectionInfo
  }

  type GitHubConnectionRemovePayload {
    success: Boolean!
    message: String
    removed: Boolean!
  }

  type PersonalPage { dueCount: Int! nodes: [PersonalItem!]! next: String }
  type PersonalItem {
    rowId: String!
    id: String!
    title: String!
    identifier: String!
    repository: String
    priority: Int
    state: WorkflowState!
    owner: String
    target: String
    response: String
    respondedAt: DateTime
    following: Boolean!
    revisitAt: DateTime
  }
  type PersonalFollowResult { success: Boolean! message: String following: Boolean revisitAt: DateTime }

  type FeishuReplyOptions {
    threads: [FeishuReplyTarget!]!
    receipts: [FeishuReplyReceipt!]!
  }
  type FeishuReplyTarget { id: String! label: String! version: String! }
  type FeishuReplyReceipt { id: String! threadId: String! status: String! messageId: String updatedAt: DateTime! }
  type FeishuReplyResult { success: Boolean! message: String receipt: FeishuReplyReceipt }
  input FeishuThreadReplyInput {
    issueId: String!
    threadId: String!
    version: String!
    requestId: String!
    text: String!
    image: String
  }

  type FeishuSetup {
    secretKeyConfigured: Boolean!
    canManageApps: Boolean!
    eventsWebhookUrl: String!
    cardsWebhookUrl: String!
    installations: [FeishuInstallationInfo!]!
    routes: [FeishuChatRouteInfo!]!
    myLinks: [FeishuUserLinkInfo!]!
    manageableTeams: [SlackTeamRef!]!
  }

  type FeishuInstallationInfo {
    id: String!
    appId: String!
    appName: String!
    domain: String!
    botOpenId: String
    status: String!
    lastError: String
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type FeishuChatRouteInfo {
    id: String!
    installationId: String!
    appName: String!
    teamId: String!
    teamKey: String!
    teamName: String!
    teamIsPrivate: Boolean!
    chatId: String!
    chatName: String!
    eventTypes: [String!]!
    allowPrivateSummary: Boolean!
    enabled: Boolean!
  }

  type FeishuUserLinkInfo {
    id: String!
    installationId: String!
    feishuAppId: String!
    appName: String!
    feishuOpenId: String!
    createdAt: DateTime!
  }

  type FeishuLinkPreview {
    feishuAppId: String!
    appName: String!
    feishuOpenId: String!
  }

  input FeishuInstallationConnectInput {
    appId: String!
    appSecret: String!
    domain: String
    verificationToken: String
    encryptKey: String
  }

  input FeishuChatRouteInput {
    installationId: String!
    teamId: String!
    chatId: String!
    chatName: String!
    eventTypes: [String!]!
    allowPrivateSummary: Boolean
    enabled: Boolean
  }

  type FeishuInstallationPayload {
    success: Boolean!
    message: String
    installation: FeishuInstallationInfo
  }

  type FeishuChatRoutePayload {
    success: Boolean!
    message: String
    route: FeishuChatRouteInfo
  }

  type FeishuUserLinkPayload {
    success: Boolean!
    message: String
    link: FeishuUserLinkInfo
  }

  type FeishuDeletePayload {
    success: Boolean!
    message: String
  }

  type DingTalkReceiptInfo {
    id: String!
    installationId: String!
    eventId: String!
    phase: String!
    receivedAt: DateTime!
    identifiers: [String!]!
  }

  type DingTalkSetup {
    receipts: [DingTalkReceiptInfo!]!
    secretKeyConfigured: Boolean!
    canManageApps: Boolean!
    bridgeEventsUrl: String!
    installations: [DingTalkInstallationInfo!]!
    routes: [DingTalkChatRouteInfo!]!
    myLinks: [DingTalkUserLinkInfo!]!
    manageableTeams: [SlackTeamRef!]!
  }

  type DingTalkInstallationInfo {
    id: String!
    corpId: String!
    corpName: String!
    botName: String!
    dwsProfile: String
    botOpenDingTalkId: String
    mode: String!
    allowedChatIds: [String!]!
    status: String!
    lastHeartbeatAt: DateTime
    profileExpiresAt: DateTime
    lastError: String
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type DingTalkChatRouteInfo {
    id: String!
    installationId: String!
    corpName: String!
    teamId: String!
    teamKey: String!
    teamName: String!
    teamIsPrivate: Boolean!
    chatId: String!
    chatName: String!
    eventTypes: [String!]!
    allowPrivateSummary: Boolean!
    enabled: Boolean!
  }

  type DingTalkUserLinkInfo {
    id: String!
    installationId: String!
    corpId: String!
    corpName: String!
    openDingTalkId: String!
    createdAt: DateTime!
  }

  type DingTalkLinkPreview {
    corpId: String!
    corpName: String!
    botName: String!
    openDingTalkId: String!
  }

  input DingTalkInstallationConnectInput {
    corpId: String!
    corpName: String
    botName: String
    dwsProfile: String
    botOpenDingTalkId: String
    allowedChatIds: [String!]
  }

  input DingTalkChatRouteInput {
    installationId: String!
    teamId: String!
    chatId: String!
    chatName: String!
    eventTypes: [String!]!
    allowPrivateSummary: Boolean
    enabled: Boolean
  }

  type DingTalkInstallationPayload {
    success: Boolean!
    message: String
    installation: DingTalkInstallationInfo
    bridgeSecret: String
  }

  type DingTalkChatRoutePayload {
    success: Boolean!
    message: String
    route: DingTalkChatRouteInfo
  }

  type DingTalkUserLinkPayload {
    success: Boolean!
    message: String
    link: DingTalkUserLinkInfo
  }

  type DingTalkDeletePayload {
    success: Boolean!
    message: String
  }

  type SlackSetup {
    configured: Boolean!
    secretKeyConfigured: Boolean!
    canInstallWorkspace: Boolean!
    eventsUrl: String!
    interactionsUrl: String!
    commandsUrl: String!
    callbackUrl: String!
    installations: [SlackInstallationInfo!]!
    routes: [SlackChannelRouteInfo!]!
    myLinks: [SlackUserLinkInfo!]!
    manageableTeams: [SlackTeamRef!]!
  }

  type SlackTeamRef {
    id: String!
    key: String!
    name: String!
    visibility: TeamVisibility!
  }

  type SlackInstallationInfo {
    id: String!
    slackTeamId: String!
    slackTeamName: String!
    botUserId: String
    scopes: [String!]!
    status: String!
    lastError: String
    routeCount: Int!
    userLinkCount: Int!
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type SlackChannelRouteInfo {
    id: String!
    installationId: String!
    slackTeamName: String!
    teamId: String!
    teamKey: String!
    teamName: String!
    teamVisibility: TeamVisibility!
    projectId: String
    channelId: String!
    channelName: String!
    eventTypes: [String!]!
    filterQuery: String
    allowPrivateSummary: Boolean!
    enabled: Boolean!
  }

  type SlackUserLinkInfo {
    id: String!
    installationId: String!
    slackTeamId: String!
    slackTeamName: String!
    slackUserId: String!
    createdAt: DateTime!
  }

  type SlackLinkPreview {
    slackTeamId: String!
    slackTeamName: String!
    slackUserId: String!
  }

  input SlackChannelRouteInput {
    installationId: String!
    teamId: String!
    projectId: String
    channelId: String!
    channelName: String!
    eventTypes: [String!]!
    filterQuery: String
    allowPrivateSummary: Boolean
    enabled: Boolean
  }

  type SlackInstallStartPayload {
    success: Boolean!
    message: String
    url: String
  }

  type SlackInstallationPayload {
    success: Boolean!
    message: String
    installation: SlackInstallationInfo
  }

  type SlackChannelRoutePayload {
    success: Boolean!
    message: String
    route: SlackChannelRouteInfo
  }

  type SlackUserLinkPayload {
    success: Boolean!
    message: String
    link: SlackUserLinkInfo
  }

  type SlackDeletePayload {
    success: Boolean!
    message: String
    removed: Boolean!
  }

  type GitLabSetup {
    secretKeyConfigured: Boolean!
    "Where GitLab projects send their webhooks."
    webhookUrl: String!
    envWebhookSecret: Boolean!
    envToken: Boolean!
    lastDeliveryAt: DateTime
    teams: [GitLabTeamSetup!]!
  }

  type GitLabTeamSetup {
    team: Team!
    viewerCanManage: Boolean!
    connections: [GitLabConnectionInfo!]!
    repositories: [GitLabRepositoryHealth!]!
  }

  type GitLabRepositoryHealth {
    repository: String!
    host: String!
    project: Issue!
    syncedThrough: DateTime
    lastSyncAt: DateTime
    deadLetters: Int!
    "Which credential reads it: team-token, env, or none."
    credential: String!
  }

  "A team's link to one GitLab instance (INV-3494). Secrets are never returned."
  type GitLabConnectionInfo {
    id: ID!
    baseUrl: String!
    host: String!
    accountLogin: String!
    "ACTIVE or DISCONNECTED"
    status: String!
    lastError: String
    lastCheckedAt: DateTime
    "The X-Gitlab-Token to configure in GitLab; returned only to someone who can manage the team."
    webhookSecret: String
    createdAt: DateTime!
  }

  input GitLabConnectionConnectInput {
    teamId: String!
    "Instance URL as scheme://host[:port] (a bare host assumes https)."
    baseUrl: String!
    token: String!
  }

  type GitLabConnectionPayload {
    success: Boolean!
    message: String
    connection: GitLabConnectionInfo
  }

  type GitLabConnectionRemovePayload {
    success: Boolean!
    message: String
    removed: Boolean!
  }

  input GitHubAppManifestStartInput {
    "An organisation login to own the App; empty means the Admin's own account."
    owner: String
    name: String
  }

  type GitHubAppManifestPayload {
    success: Boolean!
    message: String
    postUrl: String
    manifest: String
  }

  type AutonomyLevelInfo {
    level: Int!
    name: String!
    descriptionEn: String!
    descriptionZh: String!
    gates: [AutonomyPresetGate!]!
  }

  type AutonomyPresetGate {
    gate: String!
    decider: String!
  }

  type AutonomyLock {
    id: String!
    gate: String!
    reason: String!
  }

  type AutonomyTemplate {
    name: String!
    level: Int!
    gates: Json
  }

  "One automatic decision of the Autonomy Gate (INV-1491)."
  type HandledItem {
    id: ID!
    "candidate_commit or contract_amendment."
    gate: String!
    work: Issue!
    "The audit reason: policy scope and version, matched facts."
    reason: String!
    at: DateTime!
    policyVersion: Int
    amendmentId: ID
    "A person already reversed it."
    undone: Boolean!
    "Can still be returned: no claim or run on a committed candidate; any accepted amendment."
    reversible: Boolean!
  }

  input ContractAmendmentReopenInput {
    amendmentId: ID!
    reason: String!
  }

  type ContractAmendmentReopenPayload {
    success: Boolean!
    message: String
    amendment: ContractAmendment
    work: Issue
  }

  type AutonomySettings {
    scope: AutonomyScope!
    scopeId: String!
    active: WorkflowPolicy
    history: [WorkflowPolicy!]!
    "The workspace ceiling (0 while paused)."
    ceiling: Int!
    paused: Boolean!
    defaultLevel: Int!
    templates: [AutonomyTemplate!]!
    completionReply: String
    levels: [AutonomyLevelInfo!]!
    builtInLocks: [AutonomyLock!]!
    gates: [String!]!
    conditionFields: [String!]!
  }

  type WorkflowPolicyPayload {
    success: Boolean!
    message: String
    policy: WorkflowPolicy
  }

  type WorkflowPolicy {
    id: ID!
    scope: AutonomyScope!
    scopeId: String!
    level: Int!
    gates: Json!
    intake: Json
    locked: [String!]!
    version: Int!
    reason: String
    observeUntil: DateTime
    active: Boolean!
    paused: Boolean!
    defaultLevel: Int!
    templates: Json!
    completionReply: String
    createdAt: DateTime!
  }

  type IssueUndeletePayload {
    success: Boolean!
    issue: Issue
    "Why the restore was refused (nothing to restore, id in use again, ...); null on success."
    message: String
  }

  type CommentCreatePayload {
    success: Boolean!
    comment: Comment
    "Why the mutation was refused; null on success."
    message: String
  }

  type CommentDeletePayload {
    success: Boolean!
    commentId: ID
    "Why the mutation was refused; null on success."
    message: String
  }

  type TeamUpdateAccessPayload {
    success: Boolean!
    team: Team
    "Why the mutation was refused; null on success."
    message: String
  }

  type TeamMembershipUpsertPayload {
    success: Boolean!
    membership: TeamMembership
    "Why the mutation was refused; null on success."
    message: String
  }

  type TeamMembershipRemovePayload {
    success: Boolean!
    membershipId: ID
    "Why the mutation was refused; null on success."
    message: String
  }

  type ProjectCreatePayload {
    success: Boolean!
    project: Project
    "Why the mutation was refused; null on success."
    message: String
  }

  type ProjectUpdatePayload {
    success: Boolean!
    project: Project
    "Why the mutation was refused; null on success."
    message: String
  }

  type ProjectDeletePayload {
    success: Boolean!
    projectId: ID
    "Why the mutation was refused; null on success."
    message: String
  }

  type CycleCreatePayload {
    success: Boolean!
    cycle: Cycle
    "Why the mutation was refused; null on success."
    message: String
  }

  type CycleUpdatePayload {
    success: Boolean!
    cycle: Cycle
    "Why the mutation was refused; null on success."
    message: String
  }

  type CycleDeletePayload {
    success: Boolean!
    cycleId: ID
    "Why the mutation was refused; null on success."
    message: String
  }

  type UserUpdatePayload {
    success: Boolean!
    user: User
    "Why the mutation was refused; null on success."
    message: String
  }

  type FileUploadPayload {
    success: Boolean!
    attachment: Attachment
    "Why the mutation was refused; null on success."
    message: String
  }

  input WorkProposeInput {
    "Field values { key: value } (INV-1503). A person's candidate may leave required ones empty, to be filled at commit; an agent's proposal must carry them (INV-2193)."
    attributes: Json
    teamId: String!
    title: String!
    description: String
    outcome: String
    scope: String
    constraints: String
    acceptance: String
    verification: String
    repository: String
    "github or gitlab; inferred from the repository URL or a connected GitLab host when omitted (INV-3494)."
    repositoryProvider: String
    "Code host host[:port]; inferred from the repository URL when omitted."
    repositoryHost: String
    kind: WorkKind
    """Parent that CONTAINS this item (identifier or id). Committing requires one; DISCOVERED_DURING/DERIVED_FROM proposals inherit it when omitted."""
    parentId: String
    relatedWorkId: String
    relatedWorkType: WorkLinkType
    """Label names, created when missing (e.g. research)."""
    labels: [String!]
    """Required when labels include bug: 1 (Urgent) to 4 (Low). Sets the SLA. The bug is committed directly (INV-787) and never enters Candidates; missing parent or steps is refused."""
    priority: Int
    """Steps to reproduce a bug; appended to the description."""
    stepsToReproduce: String
    """Impact, SEV1–SEV3, apart from priority (INV-1115). Required when labels include incident (INV-1123)."""
    severity: IssueSeverity
    """Incident only (INV-1125): when the impact began; defaults to detectedAt."""
    impactStartedAt: DateTime
    """Incident only: when it was noticed; defaults to the declaration time."""
    detectedAt: DateTime
    """Incident only: when the impact stopped."""
    mitigatedAt: DateTime
    """Incident only: when it was fixed (the incident still starts In Progress)."""
    resolvedAt: DateTime
    """How often a bug reproduces: ALWAYS / SOMETIMES / ONCE (INV-1122)."""
    reproducibility: BugReproducibility
    """Deploy SHA (7–40 hex) a bug was found in (INV-1121)."""
    foundInSha: String
    """Existing work this proposal is blocked by (each X BLOCKS the new item)."""
    blockedBy: [String!]
    """Existing work this proposal blocks."""
    blocks: [String!]
    idempotencyKey: String
    source: String
    initialState: String
  }

  input WorkCommitInput {
    "Field values to fill or correct while committing (INV-1503); required ones must be set."
    attributes: Json
    expectedRevision: Int!
    "1 (Urgent) to 4 (Low). Required to commit a bug: it sets the SLA (INV-750)."
    priority: Int
    """Place the candidate under this parent (identifier or id) as part of committing it. Committed work needs a parent (INV-719)."""
    parentId: String
    acceptance: String
    assigneeId: String
    outcome: String
    scope: String
    constraints: String
    verification: String
    idempotencyKey: String
    stateId: String
  }

  input WorkClaimInput {
    claimToken: String
    executionId: String
    leaseSeconds: Int
    idempotencyKey: String
  }

  input WorkRejectInput {
    expectedRevision: Int!
    "Required; refused with a message when missing (INV-1118)."
    resolution: WorkResolution
    "Free text; required to decline a bug."
    reason: String
    idempotencyKey: String
  }

  type WorkProposePayload {
    success: Boolean!
    issue: Issue
    "Why the mutation was refused; null on success."
    message: String
  }

  enum WorkShareRole {
    VIEWER
    EDITOR
  }

  """A PROJECT node shared with one person or agent outside its team (INV-832)."""
  type WorkShare {
    id: ID!
    role: WorkShareRole!
    user: User!
    createdBy: User
    createdAt: DateTime!
  }

  """Workspace-wide access switches (docs/permissions.md). Admins only."""
  type WorkspaceSettings {
    approvedDomains: [String!]!
    defaultTeams: [Team!]!
    membersCanInvite: Boolean!
    membersCanCreateTeams: Boolean!
  }

  input WorkspaceSettingsUpdateInput {
    approvedDomains: [String!]
    defaultTeamIds: [String!]
    membersCanInvite: Boolean
    membersCanCreateTeams: Boolean
  }

  enum RateLimitIdentityKind {
    SESSION
    TOKEN
    ADDRESS
  }

  type RateLimitOperationUsage {
    name: String!
    accepted: Int!
    refused: Int!
  }

  type RateLimitIdentityUsage {
    kind: RateLimitIdentityKind!
    """Who the identity is, once one of its requests was authenticated."""
    label: String
    """First 8 hex of the identity's hash: tells two sessions of one person apart."""
    keyPrefix: String!
    accepted: Int!
    refused: Int!
    lastRefusedAt: DateTime
    """Requests it could make right now."""
    remaining: Int!
    operations: [RateLimitOperationUsage!]!
  }

  type RateLimitMinute {
    at: DateTime!
    accepted: Int!
    refused: Int!
  }

  type RateLimitDiagnostics {
    enabled: Boolean!
    burst: Int!
    refillPerMinute: Int!
    defaultBurst: Int!
    defaultRefillPerMinute: Int!
    savedBurst: Int
    savedRefillPerMinute: Int
    windowMinutes: Int!
    maxWindowMinutes: Int!
    since: DateTime!
    timeline: [RateLimitMinute!]!
    identities: [RateLimitIdentityUsage!]!
  }

  input RateLimitSettingsUpdateInput {
    burst: Int
    refillPerMinute: Int
  }

  type RateLimitSettingsPayload {
    success: Boolean!
    message: String
    diagnostics: RateLimitDiagnostics
  }

  type LlmProviderPreset {
    id: String!
    label: String!
    baseUrl: String!
    model: String!
    suggestedModels: [String!]!
    wire: String!
    auth: String!
    keyEnv: String!
  }

  type LlmProviderSettings {
    enabled: Boolean!
    provider: String!
    model: String
    baseUrl: String
    wire: String!
    auth: String!
    effectiveModel: String!
    effectiveBaseUrl: String
    hasSavedKey: Boolean!
    hasEnvKey: Boolean!
    keySource: String!
    secretKeyConfigured: Boolean!
    configured: Boolean!
    updatedAt: String
    presets: [LlmProviderPreset!]!
  }

  input LlmProviderSettingsUpdateInput {
    enabled: Boolean
    provider: String
    model: String
    baseUrl: String
    wire: String
    auth: String
    apiKey: String
    clearApiKey: Boolean
  }

  type LlmProviderSettingsPayload {
    success: Boolean!
    message: String
    settings: LlmProviderSettings
  }

  input LlmProviderTestInput {
    provider: String
    model: String
    baseUrl: String
    wire: String
    auth: String
    apiKey: String
  }

  type LlmProviderTestPayload {
    success: Boolean!
    ok: Boolean!
    latencyMs: Int
    model: String
    message: String
  }

  type LlmProviderModelsPayload {
    success: Boolean!
    ok: Boolean!
    source: String!
    models: [String!]!
    message: String
  }

  type WorkspaceSettingsPayload {
    success: Boolean!
    message: String
    settings: WorkspaceSettings
  }

  input TeamCreateInput {
    key: String!
    name: String!
    visibility: TeamVisibility
  }

  input TeamUpdateInput {
    teamId: String!
    name: String
    visibility: TeamVisibility
  }

  type TeamLifecyclePayload {
    success: Boolean!
    message: String
    team: Team
  }

  """What the viewer may do at workspace level; the UI shows controls from this."""
  type ViewerCapabilities {
    isAdmin: Boolean!
    canInvite: Boolean!
    canCreateTeams: Boolean!
  }

  input InviteTeamInput {
    teamId: String!
    role: TeamMembershipRole!
  }

  input UserInviteInput {
    email: String!
    name: String
    role: GlobalRole!
    teams: [InviteTeamInput!]
  }

  type UserAccessPayload {
    success: Boolean!
    message: String
    user: User
    """Invites only: whether an email left the server (needs SMTP), why not, and the link to send by hand."""
    emailSent: Boolean
    emailNote: String
    signInUrl: String
  }

  type WorkShareMutationPayload {
    success: Boolean!
    message: String
    share: WorkShare
  }

  type WorkLinkMutationPayload {
    success: Boolean!
    link: WorkLink
    """Why the link was refused (unknown work, cycle, hierarchy rule); null on success."""
    message: String
  }

  type WorkLinkDeletePayload {
    success: Boolean!
    id: String
    """Why the removal was refused; null on success."""
    message: String
  }

  type WorkCommitPayload {
    success: Boolean!
    issue: Issue
    """Why the commit was refused (e.g. no parent, no acceptance); null on success."""
    message: String
  }

  type WorkRejectPayload {
    success: Boolean!
    "Why the rejection was refused, e.g. a bug declined without a reason; null on success."
    message: String
    issue: Issue
  }

  type WorkClaimPayload {
    claimToken: String
    success: Boolean!
    issue: Issue
    claim: WorkClaimRecord
    suggestedBranch: String
    "Why the mutation was refused; null on success."
    message: String
  }

  input RunReportInput {
    claimToken: String
    commitSha: String
    "With status completed on a code repository (INV-3509): why no code commit was produced. Mutually exclusive with commitSha."
    noCommitReason: String
    pullRequestNumber: Int
    workId: String!
    runId: String
    status: String
    phase: String
    summary: String
    externalUrl: String
    decisionRequested: Boolean
    idempotencyKey: String
    "With status completed (INV-1231): the work this run led to, or why there is none."
    followups: RunFollowupsInput
    "The round of a scheduled item this run is (INV-1582); such a run never moves the work's state."
    scheduleRound: Int
  }

  "What a completed run leaves behind (INV-1231): workIds or noneReason, not both."
  input RunFollowupsInput {
    "Identifiers or ids of work this run led to; each is linked DISCOVERED_DURING to the work."
    workIds: [String!]
    noneReason: String
  }

  input EvidenceAttachInput {
    claimToken: String
    workId: String!
    "The run the evidence backs. Required for agents; a person recording evidence after the fact may omit it (INV-796)."
    runId: String
    kind: String!
    url: String!
    summary: String
    idempotencyKey: String
  }

  input WorkReviewInput {
    "Refuse if more comments have arrived than this view can account for."
    maxComments: Int
    expectedRevision: Int!
    decision: WorkReviewDecisionKind!
    reason: String
    runId: String
    idempotencyKey: String
  }

  type RunReportPayload {
    success: Boolean!
    issue: Issue
    run: WorkRunRecord
    "Why the mutation was refused; null on success."
    message: String
    "Accepted, but with something to fix next time (a completed run without followups during the transition, INV-1231)."
    warning: String
  }

  type EvidenceAttachPayload {
    success: Boolean!
    issue: Issue
    evidence: WorkEvidenceRecord
    "Why the mutation was refused; null on success."
    message: String
  }

  type WorkReviewPayload {
    success: Boolean!
    "Why the review was refused (e.g. revision changed, not in Review); null on success."
    message: String
    issue: Issue
    decision: WorkReviewDecisionRecord
    "The review state to move the work back to (issueUpdate) to take this decision back; null when it cannot be undone, as for a delivery package."
    undoStateId: String
  }
`;

const resolvers = {
  NotificationRecord: {
    actionable: (parent: { type: string; payload: Prisma.JsonValue }) => isActionableNotification(parent.type, parent.payload),
    resolvedBy: (parent: { resolvedById?: string | null }, _args: unknown, context: GraphQLContext) =>
      parent.resolvedById ? context.prisma.user.findUnique({ where: { id: parent.resolvedById } }) : null,
  },
  AgentProfile: {
    trust: (parent: { actor: { id: string } }, _args: unknown, context: GraphQLContext) => agentTrustView(context.prisma, parent.actor.id),
  },
  AttentionItem: {
    groupKey: (parent: AttentionItem) => parent.groupId,
    group: (parent: AttentionItem, _args: unknown, context: GraphQLContext) =>
      parent.groupId ? context.prisma.issue.findUnique({ where: { id: parent.groupId } }) : null,
    work: (parent: AttentionItem, _args: unknown, context: GraphQLContext) =>
      parent.workId ? context.prisma.issue.findUnique({ where: { id: parent.workId } }) : null,
    waitingOn: (parent: AttentionItem, _args: unknown, context: GraphQLContext) =>
      parent.waitingOnIds.length ? context.prisma.issue.findMany({ where: { id: { in: parent.waitingOnIds } }, orderBy: { identifier: 'asc' } }) : [],
    wouldBeAutomatic: (parent: AttentionItem, _args: unknown, context: GraphQLContext) => observeLabelFor(context.prisma, parent),
  },
  ContractAmendment: {
    changes: (parent: ContractAmendment) => amendmentChanges(parent),
    proposedBy: (parent: ContractAmendment, _args: Record<string, never>, context: GraphQLContext): Promise<User> =>
      context.prisma.user.findUniqueOrThrow({ where: { id: parent.proposedById } }),
    decidedBy: (parent: ContractAmendment, _args: Record<string, never>, context: GraphQLContext): Promise<User | null> =>
      parent.decidedById ? context.prisma.user.findUnique({ where: { id: parent.decidedById } }) : Promise.resolve(null),
    proposedByClaimant: async (parent: ContractAmendment, _args: Record<string, never>, context: GraphQLContext): Promise<boolean> => {
      const claim = await context.prisma.workClaim.findUnique({ where: { workId: parent.workId }, select: { actorId: true } });
      return claim?.actorId === parent.proposedById;
    },
    stale: async (parent: ContractAmendment, _args: Record<string, never>, context: GraphQLContext): Promise<boolean> => {
      if (parent.status !== 'PENDING') return false;
      const work = await context.prisma.issue.findUniqueOrThrow({ where: { id: parent.workId } });
      return isAmendmentStale(parent, work);
    },
  },
  WorkEvidenceRecord: {
    retractedBy: async (parent: WorkEvidence, _args: Record<string, never>, context: GraphQLContext): Promise<User | null> =>
      parent.retractedById ? context.prisma.user.findUnique({ where: { id: parent.retractedById } }) : null,
    supersededByWork: async (parent: WorkEvidence, _args: Record<string, never>, context: GraphQLContext): Promise<Issue | null> => {
      if (!parent.supersededByWorkId) return null;
      // Read authorization on the referenced item: a reader of this evidence
      // who may not read the other team's work gets null, not the item.
      try {
        await assertCanReadIssue(context.prisma, context, parent.supersededByWorkId);
      } catch {
        return null;
      }
      return getIssueById(context.prisma, parent.supersededByWorkId);
    },
    verifications: (parent: { id: string }, _args: unknown, context: GraphQLContext) =>
      context.prisma.evidenceVerification.findMany({ where: { evidenceId: parent.id }, orderBy: { createdAt: 'desc' }, take: 10 }),
  },
  DateTime: DateTimeScalar,
  Json: new GraphQLScalarType({
    name: 'Json',
    description: 'Arbitrary JSON payload.',
    serialize: (value) => value,
    parseValue: (value) => value,
    parseLiteral: (ast) => valueFromASTUntyped(ast),
  }),
  DeliveryGrant: { policyJson: (parent: import('@prisma/client').DeliveryPackage) => JSON.stringify(parent.policy) },
  DeliveryChangeSet: {
    viewerCanDecide: async (parent: import('@prisma/client').DeliveryChangeSet & { restricted?: boolean }, _args: unknown, context: GraphQLContext) => {
      if (context.viewer?.actorKind !== 'HUMAN' || parent.restricted) return false;
      try {
        const ids = Object.keys((parent.before as { revisions?: Record<string, number> }).revisions ?? {});
        for (const id of [parent.workId, ...ids]) await assertCanWriteIssue(context.prisma, context, id);
        return true;
      } catch { return false; }
    },
    work: (parent: import('@prisma/client').DeliveryChangeSet, _args: unknown, context: GraphQLContext) => context.prisma.issue.findUniqueOrThrow({ where: { id: parent.workId } }),
    changesJson: (parent: import('@prisma/client').DeliveryChangeSet) => JSON.stringify(parent.changes),
    beforeJson: (parent: import('@prisma/client').DeliveryChangeSet) => JSON.stringify(parent.before),
  },
  WebhookSubscriptionRecord: {
    actorHandle: async (parent: { actorId: string | null }, _args: unknown, context: GraphQLContext): Promise<string | null> => {
      if (!parent.actorId) return null;
      const actor = await context.prisma.user.findUnique({ where: { id: parent.actorId }, select: { handle: true } });
      return actor?.handle ?? null;
    },
  },
  Query: {
    executorContextJson: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => JSON.stringify(await executorContext(context, args.id)),
    deliveryContext: (_parent: unknown, args: { id: string }, context: GraphQLContext) => deliveryContext(context, args.id),
    deliveryChanges: (_parent: unknown, args: { first?: number; after?: string; repository?: string; noRepository?: boolean; teamKey?: string; bugsOnly?: boolean; workId?: string }, context: GraphQLContext) => pendingDeliveryChanges(context, args),
    serverBuild: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requireAuthentication(context);
      return serverBuild();
    },
    bugsFixedBetween: async (_parent: unknown, args: { repository: string; fromSha: string; toSha: string }, context: GraphQLContext) => {
      requireAuthentication(context);
      return bugsFixedBetween(context.prisma, args, buildReadableIssueWhere(context));
    },
    githubSetup: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      if (!context.viewer) throw createValidationError('Sign in to see how this deployment connects to GitHub.');
      const environment = getServerEnvironment();
      const appOrigin = await resolveEffectiveOrigin(context.prisma);
      const app = await loadInstanceApp(context.prisma);
      const last = await context.prisma.inboundGitHubDelivery.findFirst({ where: { provider: 'github' }, orderBy: { receivedAt: 'desc' }, select: { receivedAt: true } });
      return {
        secretKeyConfigured: hasSecretKey(),
        webhookUrl: githubWebhookUrl(appOrigin),
        envWebhookSecret: Boolean(process.env.GITHUB_WEBHOOK_SECRET?.trim()),
        envToken: Boolean(process.env.GITHUB_TOKEN?.trim()),
        app: app
          ? { appId: app.appId, slug: app.slug, name: app.name, htmlUrl: app.htmlUrl, ownerLogin: app.ownerLogin, installUrl: `https://github.com/apps/${app.slug}/installations/new`, createdAt: app.createdAt }
          : null,
        lastDeliveryAt: last?.receivedAt ?? null,
        viewerCanCreateApp: !app && context.viewer.globalRole === 'ADMIN' && context.viewer.actorKind === 'HUMAN',
        teams: await githubTeamsFor(context),
      };
    },
    portfolioGoals: (_: unknown, _args: unknown, ctx: GraphQLContext) => portfolioGoals(ctx),
    agentActivity: (_: unknown, args: { after?: string | null }, ctx: GraphQLContext) => agentActivity(ctx, args.after),
    personalWork: (_: unknown, args: PersonalFilter, ctx: GraphQLContext) => personalWork(ctx, args),
    feishuReplyOptions: (_: unknown, args: { issueId: string }, ctx: GraphQLContext) => threadOptions(ctx, args.issueId),
    feishuSetup: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      const appOrigin = await resolveEffectiveOrigin(context.prisma);
      const setup = await loadFeishuSetup(context.prisma, context, { ...process.env, APP_ORIGIN: appOrigin });
      const viewer = context.viewer;
      return {
        secretKeyConfigured: setup.secretKeyConfigured,
        canManageApps: Boolean(viewer && viewer.actorKind === 'HUMAN' && viewer.globalRole === 'ADMIN'),
        eventsWebhookUrl: setup.eventsWebhookUrl,
        cardsWebhookUrl: setup.cardsWebhookUrl,
        installations: setup.installations.map((inst) => ({
          id: inst.id,
          appId: inst.appId,
          appName: inst.appName,
          domain: inst.domain,
          botOpenId: inst.botOpenId,
          status: inst.status,
          lastError: inst.lastError,
          createdAt: inst.createdAt,
          updatedAt: inst.updatedAt,
        })),
        routes: setup.chatRoutes.map((route) => ({
          id: route.id,
          installationId: route.installationId,
          appName: route.installation.appName,
          teamId: route.teamId,
          teamKey: route.team.key,
          teamName: route.team.name,
          teamIsPrivate: route.team.visibility === 'PRIVATE',
          chatId: route.chatId,
          chatName: route.chatName,
          eventTypes: route.eventTypes,
          allowPrivateSummary: route.allowPrivateSummary,
          enabled: route.enabled,
        })),
        myLinks: setup.myLinks.map((link) => ({
          id: link.id,
          installationId: link.installationId,
          feishuAppId: link.feishuAppId,
          appName: link.installation.appName,
          feishuOpenId: link.feishuOpenId,
          createdAt: link.createdAt,
        })),
        manageableTeams: setup.manageableTeams.map((team) => ({
          id: team.id,
          key: team.key,
          name: team.name,
          visibility: team.visibility,
        })),
      };
    },
    feishuLinkPreview: async (_parent: unknown, args: { token: string }, context: GraphQLContext) =>
      inspectFeishuLinkToken(context.prisma, context, args.token),
    dingTalkSetup: async (_parent: unknown, args: { receiptAfter?: string | null }, context: GraphQLContext) => {
      const appOrigin = await resolveEffectiveOrigin(context.prisma);
      const setup = await getDingTalkSetup(context.prisma, context, { appOrigin });
      const viewer = context.viewer;
      return {
        secretKeyConfigured: setup.secretKeyConfigured,
        canManageApps: Boolean(viewer && viewer.actorKind === 'HUMAN' && viewer.globalRole === 'ADMIN'),
        receipts: await listDingTalkReceipts(context, args.receiptAfter),
        bridgeEventsUrl: setup.bridgeEventsUrl,
        installations: setup.installations.map((inst) => ({
          id: inst.id,
          corpId: inst.corpId,
          corpName: inst.corpName,
          botName: inst.botName,
          dwsProfile: inst.dwsProfile,
          botOpenDingTalkId: inst.botOpenDingTalkId,
          mode: inst.mode,
          allowedChatIds: inst.allowedChatIds,
          status: inst.status,
          lastHeartbeatAt: inst.lastHeartbeatAt,
          profileExpiresAt: inst.profileExpiresAt,
          lastError: inst.lastError,
          createdAt: inst.createdAt,
          updatedAt: inst.updatedAt,
        })),
        routes: setup.chatRoutes.map((route) => ({
          id: route.id,
          installationId: route.installationId,
          corpName: route.installation.corpName,
          teamId: route.teamId,
          teamKey: route.team.key,
          teamName: route.team.name,
          teamIsPrivate: route.team.visibility === 'PRIVATE',
          chatId: route.chatId,
          chatName: route.chatName,
          eventTypes: route.eventTypes,
          allowPrivateSummary: route.allowPrivateSummary,
          enabled: route.enabled,
        })),
        myLinks: setup.myLinks.map((link) => ({
          id: link.id,
          installationId: link.installationId,
          corpId: link.corpId,
          corpName: link.installation.corpName,
          openDingTalkId: link.openDingTalkId,
          createdAt: link.createdAt,
        })),
        manageableTeams: setup.manageableTeams.map((team) => ({
          id: team.id,
          key: team.key,
          name: team.name,
          visibility: team.visibility,
        })),
      };
    },
    dingTalkLinkPreview: async (_parent: unknown, args: { token: string }, context: GraphQLContext) =>
      previewDingTalkLinkToken(context.prisma, context, args.token),
    slackSetup: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      const appOrigin = await resolveEffectiveOrigin(context.prisma);
      const setup = await loadSlackSetup(context.prisma, context, { ...getSlackEnvConfig(), appOrigin });
      return {
        ...setup,
        installations: setup.installations.map((inst) => ({
          id: inst.id,
          slackTeamId: inst.slackTeamId,
          slackTeamName: inst.slackTeamName,
          botUserId: inst.botUserId,
          scopes: inst.scopes,
          status: inst.status,
          lastError: inst.lastError,
          routeCount: inst._count.channelRoutes,
          userLinkCount: inst._count.userLinks,
          createdAt: inst.createdAt,
          updatedAt: inst.updatedAt,
        })),
        routes: setup.routes.map((route) => ({
          id: route.id,
          installationId: route.installationId,
          slackTeamName: route.installation.slackTeamName,
          teamId: route.teamId,
          teamKey: route.team.key,
          teamName: route.team.name,
          teamVisibility: route.team.visibility,
          projectId: route.projectId,
          channelId: route.channelId,
          channelName: route.channelName,
          eventTypes: route.eventTypes,
          filterQuery: route.filterQuery,
          allowPrivateSummary: route.allowPrivateSummary,
          enabled: route.enabled,
        })),
        myLinks: setup.myLinks.map((link) => ({
          id: link.id,
          installationId: link.installationId,
          slackTeamId: link.slackTeamId,
          slackTeamName: link.installation.slackTeamName,
          slackUserId: link.slackUserId,
          createdAt: link.createdAt,
        })),
      };
    },
    slackLinkPreview: async (_parent: unknown, args: { token: string }, context: GraphQLContext) => {
      if (!context.viewer) throw createValidationError('Sign in to Involute to link your Slack account.');
      const appOrigin = await resolveEffectiveOrigin(context.prisma);
      return inspectSlackLinkToken(context.prisma, args.token, { ...getSlackEnvConfig(), appOrigin });
    },
    gitlabSetup: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      if (!context.viewer) throw createValidationError('Sign in to see how this deployment connects to GitLab.');
      const appOrigin = await resolveEffectiveOrigin(context.prisma);
      const last = await context.prisma.inboundGitHubDelivery.findFirst({ where: { provider: 'gitlab' }, orderBy: { receivedAt: 'desc' }, select: { receivedAt: true } });
      return {
        secretKeyConfigured: hasSecretKey(await gitlabSealingEnv(context.prisma)),
        webhookUrl: gitlabWebhookUrl(appOrigin),
        envWebhookSecret: Boolean(process.env.GITLAB_WEBHOOK_SECRET?.trim()),
        envToken: Boolean(process.env.GITLAB_TOKEN?.trim()),
        lastDeliveryAt: last?.receivedAt ?? null,
        teams: await gitlabTeamsFor(context),
      };
    },
    githubConnectionRepositories: async (_parent: unknown, args: { connectionId: string }, context: GraphQLContext) => {
      const connection = await context.prisma.gitHubConnection.findUnique({ where: { id: args.connectionId } });
      if (!connection || !(await viewerInTeam(context, connection.teamId))) throw createNotFoundError('That GitHub connection does not exist or is not on a team you belong to.');
      const repositories = await listConnectionRepositories(connection, { app: await instanceAppTokenSource(context.prisma) });
      const projects = await context.prisma.issue.findMany({
        where: { kind: 'PROJECT', teamId: connection.teamId, commitmentStatus: { not: 'REJECTED' }, repository: { in: repositories.map((repo) => repo.fullName), mode: 'insensitive' }, OR: [{ repositoryProvider: null }, { repositoryProvider: 'github' }] },
      });
      const byRepository = new Map(projects.map((project) => [project.repository!.toLowerCase(), project]));
      return repositories.map((repo) => ({ ...repo, project: byRepository.get(repo.fullName.toLowerCase()) ?? null }));
    },
    serverFeatures: (_parent: unknown, _args: unknown, context: GraphQLContext): ServerFeature[] => {
      assertSettingsAdmin(context);
      return listServerFeatures();
    },
    viewer: (_parent: unknown, _args: Record<string, never>, context: GraphQLContext): User | null =>
      context.viewer,
    viewerCapabilities: async (_parent: unknown, _args: Record<string, never>, context: GraphQLContext) => {
      const viewer = context.viewer;
      const human = viewer && viewer.actorKind === 'HUMAN' ? viewer : null;
      const settings = await getWorkspaceSettings(context.prisma);
      return {
        canCreateTeams: human?.globalRole === 'ADMIN' || (human?.globalRole === 'USER' && settings.membersCanCreateTeams),
        canInvite: await canInvite(context.prisma, human ? { actorId: human.id, actorKind: human.actorKind, globalRole: human.globalRole } : null),
        isAdmin: human?.globalRole === 'ADMIN',
      };
    },
    handledForYou: async (_parent: unknown, args: { days?: number | null }, context: GraphQLContext) => {
      if (!context.isTrustedSystem && context.viewer?.actorKind !== 'HUMAN') return [];
      const items = await loadHandledForYou(context.prisma, buildReadableIssueWhere(context) ?? {}, Math.min(Math.max(args.days ?? 7, 1), 90));
      return items.map((item) => ({ ...item, work: () => context.prisma.issue.findUniqueOrThrow({ where: { id: item.workId } }) }));
    },
    autonomySettings: async (_parent: unknown, args: { scope: AutonomyScope; scopeId: string }, context: GraphQLContext) => {
      if (!context.isTrustedSystem && context.viewer?.actorKind !== 'HUMAN') throw createValidationError('Autonomy settings are read by signed-in people; agents read Issue.autonomy (INV-1489).');
      if (args.scope === 'WORKSPACE' && args.scopeId !== WORKSPACE_SETTINGS_ID) throw createValidationError(POLICY_SCOPE_INVALID_MESSAGE);
      return readAutonomySettings(context.prisma, args);
    },
    fieldDefinitions: async (_parent: unknown, args: { scope: AutonomyScope; scopeId: string; includeInactive?: boolean | null }, context: GraphQLContext) => {
      requireAuthentication(context);
      if (args.scope === 'TEAM') await assertCanReadTeam(context.prisma, context, args.scopeId);
      if (args.scope === 'PROJECT') {
        const project = await context.prisma.issue.findUnique({ where: { id: args.scopeId }, select: { teamId: true } });
        if (!project) throw createValidationError(FIELD_SCOPE_INVALID_MESSAGE);
        await assertCanReadTeam(context.prisma, context, project.teamId);
      }
      // includeInactive: the latest version of every key, so a retired field can be brought back.
      let rows = await readActiveDefinitions(context.prisma, args.scope, args.scopeId);
      if (args.includeInactive) {
        const all = await context.prisma.fieldDefinition.findMany({ where: { scope: args.scope, scopeId: args.scopeId }, orderBy: [{ createdAt: 'desc' }] });
        const renamedAway = new Set(all.map((row) => row.previousKey).filter((key): key is string => Boolean(key)));
        const latest = new Map<string, (typeof all)[number]>();
        for (const row of all) if (!latest.has(row.key) && !renamedAway.has(row.key)) latest.set(row.key, row);
        rows = [...latest.values()].sort((left, right) => left.key.localeCompare(right.key));
      }
      return rows.map(fieldDefinitionToGraphQL);
    },
    issueStateCounts: async (_parent: unknown, args: { filter?: IssueFilterInput | null; query?: string | null }, context: GraphQLContext) => {
      const compiled = args.query?.trim()
        ? await compileIqlWhere(context.prisma, parseIqlOrThrow(args.query), { viewerId: context.viewer?.id ?? null, readableWhere: buildReadableIssueWhere(context) })
        : { where: undefined, sort: null };
      const where = combineIssueWhere(
        combineIssueWhere(buildIssueWhere(await resolveUnderFilter(context.prisma, args.filter), context.viewer?.id ?? null), buildReadableIssueWhere(context)),
        compiled.where,
      );
      const rows = await context.prisma.issue.groupBy({ by: ['stateId'], ...(where ? { where } : {}), _count: { _all: true } });
      return rows.map((row) => ({ stateId: row.stateId, count: row._count._all }));
    },
    applicableFieldDefinitions: async (_parent: unknown, args: { teamId: string; parentId?: string | null; kind: WorkKind; type?: string | null; allTypes?: boolean | null }, context: GraphQLContext) => {
      requireAuthentication(context);
      await assertCanReadTeam(context.prisma, context, args.teamId);
      const parent = args.parentId ? await findWorkByIdOrIdentifier(context.prisma, args.parentId) : null;
      const subject = { teamId: args.teamId, kind: args.kind, parentId: parent?.teamId === args.teamId ? parent.id : null };
      const definitions = args.allTypes
        ? (await resolveScopedDefinitions(context.prisma, subject)).filter((definition) => readAppliesTo(definition.appliesTo).kinds.includes(args.kind))
        : await resolveDefinitionsFor(context.prisma, { ...subject, typeName: args.type?.trim().toLowerCase() || null });
      return definitions.map(fieldDefinitionToGraphQL);
    },
    fieldLimits: () => ({ activePerScope: FIELD_LIMITS.activePerScope, enumOptions: FIELD_LIMITS.enumOptions, staleDays: FIELD_STALE_DAYS }),
    workspaceSettings: async (_parent: unknown, _args: Record<string, never>, context: GraphQLContext) => {
      assertSettingsAdmin(context);
      return getWorkspaceSettings(context.prisma);
    },
    rateLimitDiagnostics: (_parent: unknown, args: { minutes?: number | null }, context: GraphQLContext) => {
      assertSettingsAdmin(context);
      if (!context.rateLimit) throw createValidationError(RATE_LIMIT_UNAVAILABLE_MESSAGE);
      return rateLimitDiagnostics(context.rateLimit, args.minutes ?? 15);
    },
    llmProviderSettings: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      assertSettingsAdmin(context);
      return loadLlmProviderSettingsView(context.prisma);
    },
    issue: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<IssueParent | null> => {
      try {
        const issue = await context.prisma.issue.findUnique({
          where: {
            id: args.id,
          },
          include: buildIssueDetailInclude(),
        });

        if (issue) {
          await assertCanReadIssue(context.prisma, context, issue.id);
          return issue;
        }
      } catch (error) {
        if (!isPrismaInvalidInputError(error)) {
          throw error;
        }
      }

      const normalized = normalizeIdentifierKey(args.id);
      const issue = await context.prisma.issue.findFirst({
        where: {
          identifier: {
            equals: normalized,
            mode: 'insensitive',
          },
        },
        include: buildIssueDetailInclude(),
      });

      if (issue) {
        await assertCanReadIssue(context.prisma, context, issue.id);
        return issue;
      }

      const alias = await context.prisma.issueIdentifierAlias.findUnique({
        where: { identifier: normalized },
        include: {
          issue: {
            include: buildIssueDetailInclude(),
          },
        },
      });

      if (alias?.issue) {
        await assertCanReadIssue(context.prisma, context, alias.issue.id);
        return alias.issue;
      }

      return null;
    },
    issuePreviews: async (
      _parent: unknown,
      args: { identifiers: string[] },
      context: GraphQLContext,
    ): Promise<IssuePreviewRecord[]> => {
      return resolveIssuePreviews(context.prisma, args.identifiers ?? [], buildReadableIssueWhere(context));
    },
    issues: async (
      _parent: unknown,
      args: { after?: string | null; filter?: IssueFilterInput | null; first: number; query?: string | null; orderBy?: 'CREATED' | 'UPDATED' | null },
      context: GraphQLContext,
      info: GraphQLResolveInfo,
    ): Promise<{ nodes: IssueParent[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } }> => {
      const byUpdated = args.orderBy === 'UPDATED';
      const first = clampConnectionFirst(args.first, MAX_ISSUES_CONNECTION_FIRST);
      const compiled = args.query?.trim()
        ? await compileIqlWhere(context.prisma, parseIqlOrThrow(args.query), { viewerId: context.viewer?.id ?? null, readableWhere: buildReadableIssueWhere(context) })
        : { where: undefined, sort: null };
      const baseWhere = combineIssueWhere(
        combineIssueWhere(
          buildIssueWhere(await resolveUnderFilter(context.prisma, args.filter), context.viewer?.id ?? null),
          buildReadableIssueWhere(context),
        ),
        compiled.where,
      );
      // sort:attr.<key> (INV-1505): order every match by the typed index and page by position.
      let sortedPage: { ids: string[]; hasNextPage: boolean; offset: number } | null = null;
      if (compiled.sort) {
        const offset = args.after?.startsWith('sort:') ? Number(args.after.slice(5)) || 0 : 0;
        const matches = await context.prisma.issue.findMany({ ...(baseWhere ? { where: baseWhere } : {}), select: { id: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
        const ordered = await orderIdsByAttribute(context.prisma, matches.map((row) => row.id), compiled.sort);
        sortedPage = { ids: ordered.slice(offset, offset + first), hasNextPage: ordered.length > offset + first, offset };
      }
      const where = sortedPage ? { id: { in: sortedPage.ids } } : combineIssueWhere(baseWhere, byUpdated ? buildUpdatedCursorWhere(args.after) : buildIssueCursorWhere(args.after));
      const requestedIssueFields = getRequestedIssueConnectionFields(info);
      const issues = await context.prisma.issue.findMany({
        ...(where ? { where } : {}),
        include: buildIssueListInclude({
          includeChildren: requestedIssueFields.has('children'),
          includeComments: requestedIssueFields.has('comments'),
          ...(requestedIssueFields.has('openBlockers')
            ? { openBlockers: { readableWhere: buildReadableIssueWhere(context) } }
            : {}),
          followUpLinks: requestedIssueFields.has('followUpDeadline'),
        }),
        orderBy: byUpdated ? [{ updatedAt: 'desc' }, { id: 'desc' }] : [{ createdAt: 'desc' }, { id: 'desc' }],
        take: first + 1,
      });
      if (sortedPage) {
        const page = sortedPage;
        const byId = new Map(issues.map((issue) => [issue.id, issue]));
        const nodes = page.ids.map((id) => byId.get(id)).filter((issue): issue is (typeof issues)[number] => Boolean(issue));
        return { nodes, pageInfo: { hasNextPage: page.hasNextPage, endCursor: nodes.length ? `sort:${page.offset + nodes.length}` : null } };
      }
      const nodes = issues.slice(0, first);

      return {
        nodes,
        pageInfo: byUpdated
          ? { hasNextPage: issues.length > first, endCursor: nodes.length ? encodeUpdatedCursor(nodes[nodes.length - 1]!) : null }
          : buildPageInfo(nodes, issues.length > first),
      };
    },
    teams: async (
      _parent: unknown,
      args: { filter?: TeamFilterInput | null; includeArchived?: boolean | null },
      context: GraphQLContext,
    ): Promise<{ nodes: Team[] }> => {
      const where = combineTeamWhere(
        combineTeamWhere(buildTeamWhere(args.filter), buildReadableTeamWhere(context)),
        args.includeArchived ? undefined : { archivedAt: null },
      );

      return {
        nodes: await context.prisma.team.findMany({
          ...(where ? { where } : {}),
          orderBy: {
            key: 'asc',
          },
        }),
      };
    },
    candidateSummary: async (
      _parent: unknown,
      args: { teamFilter?: TeamFilterInput | null },
      context: GraphQLContext,
    ): Promise<{ totalCount: number; noRepositoryCount: number; projects: Array<{ repository: string; totalCount: number }> }> => {
      const readableWhere = buildReadableIssueWhere(context);
      const teamKey = args.teamFilter?.key?.eq;
      const where: Prisma.IssueWhereInput = {
        commitmentStatus: 'CANDIDATE',
        supersededById: null,
        AND: [teamKey ? { team: { is: { key: teamKey } } } : {}, readableWhere ?? {}],
      };

      const groups = await context.prisma.issue.groupBy({
        by: ['repository'],
        where,
        _count: { _all: true },
      });

      let totalCount = 0;
      let noRepositoryCount = 0;
      const projects: Array<{ repository: string; totalCount: number }> = [];

      for (const group of groups) {
        const count = group._count._all;
        totalCount += count;
        if (group.repository) {
          projects.push({
            repository: group.repository,
            totalCount: count,
          });
        } else {
          noRepositoryCount += count;
        }
      }

      projects.sort((a, b) => a.repository.localeCompare(b.repository));

      return {
        totalCount,
        noRepositoryCount,
        projects,
      };
    },
    projectSummary: async (
      _parent: unknown,
      args: { teamFilter?: TeamFilterInput | null },
      context: GraphQLContext,
    ): Promise<{
      totalCount: number;
      noRepositoryCount: number;
      projects: Array<{
        repository: string;
        name: string;
        identifier: string | null;
        totalCount: number;
      }>;
      projectsWithoutRepository: Array<{ identifier: string; name: string; totalCount: number }>;
    }> => {
      const readableWhere = buildReadableIssueWhere(context);
      const teamKey = args.teamFilter?.key?.eq;
      const teamKeyIn = args.teamFilter?.key?.in;
      const teamClause = teamKey
        ? { team: { is: { key: teamKey } } }
        : teamKeyIn && teamKeyIn.length > 0
          ? { team: { is: { key: { in: teamKeyIn } } } }
          : {};

      const where: Prisma.IssueWhereInput = {
        commitmentStatus: 'COMMITTED',
        // Both can name the team: side by side the second would replace the first.
        AND: [teamClause, readableWhere ?? {}],
      };

      const groups = await context.prisma.issue.groupBy({
        by: ['repository'],
        where,
        _count: { _all: true },
      });

      const projectNodes = await context.prisma.issue.findMany({
        where: {
          commitmentStatus: 'COMMITTED',
          kind: 'PROJECT',
          repository: { not: null },
          AND: [teamClause, readableWhere ?? {}],
        },
        select: {
          id: true,
          identifier: true,
          title: true,
          repository: true,
        },
      });

      const unboundProjectNodes = await context.prisma.issue.findMany({
        where: {
          commitmentStatus: 'COMMITTED',
          kind: 'PROJECT',
          repository: null,
          AND: [teamClause, readableWhere ?? {}],
        },
        select: { id: true, identifier: true, title: true },
        orderBy: { title: 'asc' },
      });
      // A tree without a repository has none anywhere in it (INV-1918), so its
      // work is among the items without one, grouped by the project above them.
      const unboundWork = unboundProjectNodes.length > 0
        ? await context.prisma.issue.findMany({ where: { AND: [where, { repository: null }] }, select: { id: true, kind: true, parentId: true } })
        : [];
      const unboundProjectOf = await loadWorkProjects(context.prisma, unboundWork, readableWhere);
      const unboundCounts = new Map<string, number>();
      for (const project of unboundProjectOf.values()) unboundCounts.set(project.id, (unboundCounts.get(project.id) ?? 0) + 1);

      const projectMap = new Map(
        projectNodes
          .filter((p): p is typeof p & { repository: string } => Boolean(p.repository))
          .map((p) => [p.repository, p]),
      );

      let totalCount = 0;
      let noRepositoryCount = 0;
      const projects: Array<{
        repository: string;
        name: string;
        identifier: string | null;
        totalCount: number;
      }> = [];

      for (const group of groups) {
        const count = group._count._all;
        totalCount += count;
        if (group.repository) {
          const projectNode = projectMap.get(group.repository);
          projects.push({
            repository: group.repository,
            name: projectNode?.title || group.repository,
            identifier: projectNode?.identifier ?? null,
            totalCount: count,
          });
        } else {
          noRepositoryCount += count;
        }
      }

      projects.sort((a, b) => a.repository.localeCompare(b.repository));

      return {
        totalCount,
        noRepositoryCount,
        projects,
        projectsWithoutRepository: unboundProjectNodes.map((project) => ({
          identifier: project.identifier,
          name: project.title,
          totalCount: unboundCounts.get(project.id) ?? 0,
        })),
      };
    },
    search: async (
      _parent: unknown,
      args: { query: string; first?: number | null; iql?: string | null; repository?: string | null },
      context: GraphQLContext,
    ): Promise<IssueSearchHit[]> => {
      requireAuthentication(context);
      const filters: Prisma.IssueWhereInput[] = [];
      if (args.iql?.trim()) {
        const compiled = refuseSort(await compileIqlWhere(context.prisma, parseIqlOrThrow(args.iql), { viewerId: context.viewer?.id ?? null, readableWhere: buildReadableIssueWhere(context) }), 'ranked search');
        if (compiled) filters.push(compiled);
      }
      if (args.repository) filters.push({ repository: args.repository });
      return searchIssues(
        context.prisma,
        { query: args.query, first: args.first ?? null, where: filters.length > 0 ? { AND: filters } : null },
        buildReadableIssueWhere(context),
        context.semanticIndex,
      );
    },
    similarBugs: async (
      _parent: unknown,
      args: { teamId: string; title: string; first?: number | null },
      context: GraphQLContext,
    ): Promise<IssueParent[]> => {
      requireAuthentication(context);
      const similar = await findSimilarBugs(context.prisma, {
        teamId: args.teamId,
        title: args.title,
        limit: Math.min(Math.max(args.first ?? 5, 1), 20),
        readableWhere: buildReadableIssueWhere(context) ?? null,
      }, context.semanticIndex);
      return similar as IssueParent[];
    },
    incidentSummary: async (
      _parent: unknown,
      args: { teamFilter?: TeamFilterInput | null },
      context: GraphQLContext,
    ) => {
      requireAuthentication(context);
      const readableWhere = buildReadableIssueWhere(context);
      const teamKey = args.teamFilter?.key?.eq;
      const teamKeyIn = args.teamFilter?.key?.in;
      const teamClause = teamKey
        ? { team: { is: { key: teamKey } } }
        : teamKeyIn && teamKeyIn.length > 0
          ? { team: { is: { key: { in: teamKeyIn } } } }
          : {};
      return loadIncidentSummary(context.prisma, { AND: [teamClause, readableWhere ?? {}] });
    },
    deliveryLatency: async (
      _parent: unknown,
      args: import('./latency-query.js').LatencyQuery,
      context: GraphQLContext,
    ) => {
      requireAuthentication(context);
      return loadDeliveryLatency(context.prisma, buildReadableIssueWhere(context) ?? {}, args);
    },
    milestoneBurndown: async (_parent: unknown, args: ScopeWindowInput & { milestoneId: string }, context: GraphQLContext) => {
      requireAuthentication(context);
      return loadMilestoneBurndown(context.prisma, buildReadableIssueWhere(context) ?? {}, args, buildReadableDeletionWhere(context) ?? {});
    },
    projectForOrigin: async (
      _parent: unknown,
      args: { origin: string },
      context: GraphQLContext,
    ): Promise<IssueParent | null> => {
      requireAuthentication(context);
      const origin = normalizeWebOrigin(args.origin);
      if (!origin) return null;
      const readableWhere = buildReadableIssueWhere(context);
      return context.prisma.issue.findFirst({
        where: {
          AND: [
            { kind: 'PROJECT', commitmentStatus: { not: 'REJECTED' }, webOrigins: { has: origin } },
            ...(readableWhere ? [readableWhere] : []),
          ],
        },
        include: buildIssueDetailInclude(),
      });
    },
    bugSummary: async (
      _parent: unknown,
      args: { teamFilter?: TeamFilterInput | null },
      context: GraphQLContext,
    ): Promise<BugSummaryResultShape> => {
      const readableWhere = buildReadableIssueWhere(context);
      const teamKey = args.teamFilter?.key?.eq;
      const teamKeyIn = args.teamFilter?.key?.in;
      const teamClause = teamKey
        ? { team: { is: { key: teamKey } } }
        : teamKeyIn && teamKeyIn.length > 0
          ? { team: { is: { key: { in: teamKeyIn } } } }
          : {};

      const now = new Date();
      const metrics = await loadBugMetrics(context.prisma, { AND: [teamClause, readableWhere ?? {}] }, now);
      const emptyWeeks = [...buildBugWeekBuckets().entries()].map(([weekStart, count]) => ({ weekStart, count }));
      const bugLabel = await context.prisma.issueLabel.findFirst({
        where: { name: { equals: BUG_LABEL_NAME, mode: 'insensitive' } },
        select: { id: true },
      });
      if (!bugLabel) {
        return {
          openCount: 0,
          closedCount: 0,
          byPriority: [],
          bySeverity: [],
          byRepository: [],
          byTypeLabel: [],
          unclaimedOpenCount: 0,
          oldestOpenAgeDays: null,
          avgOpenAgeDays: null,
          createdPerWeek: emptyWeeks,
          mostDuplicated: [],
          metrics,
        };
      }

      const baseWhere: Prisma.IssueWhereInput = {
        commitmentStatus: 'COMMITTED',
        labels: { some: { id: bugLabel.id } },
        AND: [teamClause, readableWhere ?? {}],
      };
      const openWhere: Prisma.IssueWhereInput = {
        ...baseWhere,
        state: { type: { notIn: ['COMPLETED', 'CANCELED'] } },
      };
      const closedWhere: Prisma.IssueWhereInput = {
        ...baseWhere,
        state: { type: { in: ['COMPLETED', 'CANCELED'] } },
      };
      const trendCutoff = startOfUtcWeek(now);
      trendCutoff.setUTCDate(trendCutoff.getUTCDate() - (BUG_TREND_WEEKS - 1) * 7);

      const [openBugs, closedRepoGroups, closedWithoutRepository, recentCreations, duplicateGroups] = await Promise.all([
        context.prisma.issue.findMany({
          where: openWhere,
          select: {
            id: true,
            kind: true,
            parentId: true,
            createdAt: true,
            priority: true,
            severity: true,
            repository: true,
            labels: { select: { id: true, name: true } },
            claim: { select: { leaseUntil: true } },
          },
        }),
        context.prisma.issue.groupBy({
          by: ['repository'],
          where: closedWhere,
          _count: { _all: true },
        }),
        context.prisma.issue.findMany({
          where: { ...closedWhere, repository: null },
          select: { id: true, kind: true, parentId: true },
        }),
        context.prisma.issue.findMany({
          where: { ...baseWhere, createdAt: { gte: trendCutoff } },
          select: { createdAt: true },
        }),
        context.prisma.workLink.groupBy({
          by: ['toId'],
          where: { type: 'DUPLICATE_OF', to: openWhere, ...(readableWhere ? { from: readableWhere } : {}) },
          _count: { _all: true },
        }),
      ]);

      const priorityCounts = new Map<number, number>();
      const severityCounts = new Map<IssueSeverity | null, number>();
      const repoOpenCounts = new Map<string | null, number>();
      const typeLabelCounts = new Map<string, number>();
      let unclaimedOpenCount = 0;
      let oldestCreatedAt: Date | null = null;
      let ageSumDays = 0;

      for (const bug of openBugs) {
        priorityCounts.set(bug.priority, (priorityCounts.get(bug.priority) ?? 0) + 1);
        severityCounts.set(bug.severity, (severityCounts.get(bug.severity) ?? 0) + 1);
        repoOpenCounts.set(bug.repository, (repoOpenCounts.get(bug.repository) ?? 0) + 1);
        for (const label of bug.labels) {
          if (label.id === bugLabel.id) {
            continue;
          }
          typeLabelCounts.set(label.name, (typeLabelCounts.get(label.name) ?? 0) + 1);
        }
        if (!bug.claim || bug.claim.leaseUntil.getTime() <= now.getTime()) {
          unclaimedOpenCount += 1;
        }
        ageSumDays += (now.getTime() - bug.createdAt.getTime()) / MS_PER_DAY;
        if (!oldestCreatedAt || bug.createdAt < oldestCreatedAt) {
          oldestCreatedAt = bug.createdAt;
        }
      }

      const byPriority = [...priorityCounts.entries()]
        .map(([priority, count]) => ({ priority, count }))
        .sort(
          (a, b) =>
            (a.priority === 0 ? Number.MAX_SAFE_INTEGER : a.priority) -
            (b.priority === 0 ? Number.MAX_SAFE_INTEGER : b.priority),
        );

      const bySeverity = [...SEVERITIES, null]
        .filter((severity) => severityCounts.has(severity))
        .map((severity) => ({ severity, count: severityCounts.get(severity)! }));

      const repoClosedCounts = new Map<string | null, number>(
        closedRepoGroups.map((group) => [group.repository, group._count._all]),
      );
      const repositories = new Set<string>([...repoOpenCounts.keys(), ...repoClosedCounts.keys()].filter((repository): repository is string => repository !== null));
      // Bugs without a repository are counted under the project they sit in
      // (INV-1918); only those in no project at all stay together as null.
      const openWithoutRepository = openBugs.filter((bug) => bug.repository === null);
      const projectOf = await loadWorkProjects(context.prisma, [...openWithoutRepository, ...closedWithoutRepository], readableWhere);
      const unbound = new Map<string | null, { project: WorkProject | null; openCount: number; closedCount: number }>();
      const countUnbound = (id: string, count: 'openCount' | 'closedCount') => {
        const project = projectOf.get(id) ?? null;
        const entry = unbound.get(project?.id ?? null) ?? { project, openCount: 0, closedCount: 0 };
        entry[count] += 1;
        unbound.set(project?.id ?? null, entry);
      };
      for (const bug of openWithoutRepository) countUnbound(bug.id, 'openCount');
      for (const bug of closedWithoutRepository) countUnbound(bug.id, 'closedCount');
      const byRepository: BugSummaryResultShape['byRepository'] = [
        ...[...repositories]
          .sort((a, b) => a.localeCompare(b))
          .map((repository) => ({
            repository,
            project: null,
            openCount: repoOpenCounts.get(repository) ?? 0,
            closedCount: repoClosedCounts.get(repository) ?? 0,
          })),
        ...[...unbound.values()]
          .sort((a, b) => Number(!a.project) - Number(!b.project) || (a.project?.title ?? '').localeCompare(b.project?.title ?? ''))
          .map((entry) => ({ repository: null, ...entry })),
      ];

      const byTypeLabel = [...typeLabelCounts.entries()]
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

      const weekBuckets = buildBugWeekBuckets();
      for (const creation of recentCreations) {
        const key = startOfUtcWeek(creation.createdAt).toISOString().slice(0, 10);
        if (weekBuckets.has(key)) {
          weekBuckets.set(key, (weekBuckets.get(key) ?? 0) + 1);
        }
      }
      const createdPerWeek = [...weekBuckets.entries()].map(([weekStart, count]) => ({ weekStart, count }));

      const topDuplicated = duplicateGroups
        .map((group) => ({ id: group.toId, duplicateCount: group._count._all }))
        .sort((a, b) => b.duplicateCount - a.duplicateCount || a.id.localeCompare(b.id))
        .slice(0, MOST_DUPLICATED_LIMIT);
      const duplicatedIssues = await context.prisma.issue.findMany({
        where: { id: { in: topDuplicated.map((entry) => entry.id) } },
        select: { id: true, identifier: true, title: true, priority: true },
      });
      const duplicatedById = new Map(duplicatedIssues.map((issue) => [issue.id, issue]));
      const mostDuplicated = topDuplicated.flatMap((entry) => {
        const issue = duplicatedById.get(entry.id);
        return issue ? [{ ...issue, duplicateCount: entry.duplicateCount }] : [];
      });

      const openCount = openBugs.length;
      const closedCount = closedRepoGroups.reduce((sum, group) => sum + group._count._all, 0);

      return {
        openCount,
        closedCount,
        byPriority,
        bySeverity,
        byRepository,
        byTypeLabel,
        unclaimedOpenCount,
        oldestOpenAgeDays: oldestCreatedAt
          ? Math.round(((now.getTime() - oldestCreatedAt.getTime()) / MS_PER_DAY) * 10) / 10
          : null,
        avgOpenAgeDays: openCount > 0 ? Math.round((ageSumDays / openCount) * 10) / 10 : null,
        createdPerWeek,
        mostDuplicated,
        metrics,
      };
    },
    traceabilityAudit: async (
      _parent: unknown,
      args: { days?: number | null },
      context: GraphQLContext,
    ) => {
      assertOpsAdmin(context);
      return auditMergedPrTraceability({
        prisma: context.prisma,
        ...(args.days !== undefined && args.days !== null ? { days: args.days } : {}),
      });
    },
    workCoverageHints: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const work = await findWorkByIdOrIdentifier(context.prisma, args.id);
      if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
      return readCoverageHints(context, work.id);
    },
    workTriageSuggestions: async (_parent: unknown, args: { workId: string }, context: GraphQLContext) => {
      requireAuthentication(context);
      return triageService(context).read(context, args.workId);
    },
    triageSuggestionStats: async (_parent: unknown, args: { teamId: string }, context: GraphQLContext) => triageSuggestionStats(context, args.teamId),
    workContext: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<WorkContextBundle | null> => {
      const work = await findWorkByIdOrIdentifier(context.prisma, args.id);

      if (!work) {
        return null;
      }

      await assertCanReadIssue(context.prisma, context, work.id);
      return getWorkContext(context.prisma, work.id, buildReadableIssueWhere(context));
    },
    savedViews: async (_parent: unknown, args: { teamKey: string }, context: GraphQLContext) =>
      (await listSavedViews(context, args.teamKey)).map(savedViewRecord),
    issueTimeline: async (_parent: unknown, args: { issueId: string; starredOnly?: boolean | null }, context: GraphQLContext) => {
      const timeline = await workTimelineFor(context, args.issueId, { starredOnly: args.starredOnly === true });
      return { ...timeline, entries: timeline.entries.map(timelineEntryRecord) };
    },
    attentionQuestion: async (_parent: unknown, { id }: { id: string }, context: GraphQLContext) => {
      if (!UUID_PATTERN.test(id)) return null;
      const request = await context.prisma.agentRequest.findFirst({
        where: { id, work: { is: buildReadableIssueWhere(context) ?? {} } },
        select: {
          work: { include: buildIssueListInclude() },
          body: true, rootCommentId: true, answeredCommentId: true,
        },
      });
      if (!request) return null;
      // A reply to a follow-up resets answeredCommentId. Show its thread in
      // that case, never an unrelated reply from the same work.
      const replies = await context.prisma.comment.findMany({
        where: {
          issueId: request.work.id,
          ...(request.answeredCommentId ? { id: request.answeredCommentId } : { parentCommentId: request.rootCommentId }),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return { work: request.work, body: request.body, replies };
    },
    attention: async (
      _parent: unknown,
      args: { first?: number | null; after?: string | null; kinds?: AttentionKind[] | null; teamKey?: string | null },
      context: GraphQLContext,
    ) => {
      const first = args.first ?? 50;
      if (!Number.isInteger(first) || first < 1 || first > 200) throw createValidationError('Choose first between 1 and 200.');
      const items = await loadAttention(context.prisma, context.viewer, buildReadableIssueWhere(context), { deferDetails: true, kinds: args.kinds, teamKey: args.teamKey }, new Date(), context.locale ?? 'en');
      const page = pageAttention(items, first, args.after ?? null);
      await loadAttentionDetails(context.prisma, page.nodes);
      return page;
    },
    attentionSummary: async (_parent: unknown, args: { teamKey?: string | null }, context: GraphQLContext) =>
      summarizeAttention(await loadAttention(context.prisma, context.viewer, buildReadableIssueWhere(context), { deferDetails: true, teamKey: args.teamKey }, new Date(), context.locale ?? 'en')),
    workHygiene: async (
      _parent: unknown,
      args: { teamKey: string },
      context: GraphQLContext,
    ) => {
      const team = await context.prisma.team.findFirst({
        where: { AND: [{ key: args.teamKey }, buildReadableTeamWhere(context) ?? {}] },
        select: { id: true, key: true },
      });
      if (!team) throw createNotFoundError(TEAM_NOT_FOUND_MESSAGE);
      return loadWorkHygiene(context.prisma, { teamId: team.id, teamKey: team.key });
    },
    workGraph: async (
      _parent: unknown,
      args: { project: string; includeCandidates?: boolean | null },
      context: GraphQLContext,
    ): Promise<ProjectWorkGraph> =>
      loadProjectWorkGraph(
        context.prisma,
        { project: args.project, includeCandidates: args.includeCandidates ?? false },
        buildReadableIssueWhere(context),
      ),
    issueGraph: async (
      _parent: unknown,
      args: { id: string; depth?: number | null },
      context: GraphQLContext,
    ): Promise<IssueWorkGraph> => {
      const work = await findWorkByIdOrIdentifier(context.prisma, args.id);
      if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
      // The neighbourhood of an item the reader may not open is not the
      // reader's business — refuse before anything is read.
      await assertCanReadIssue(context.prisma, context, work.id);
      return loadIssueWorkGraph(
        context.prisma,
        { id: work.id, depth: args.depth ?? null },
        buildReadableIssueWhere(context),
      );
    },
    readyWork: async (
      _parent: unknown,
      args: { filter?: ListReadyWorkInput | null; query?: string | null },
      context: GraphQLContext,
    ): Promise<{ nodes: Issue[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } }> => {
      const result = await listReadyWork(
        context.prisma,
        { ...args.filter, iql: args.query ?? null, viewerId: context.viewer?.id ?? null },
        buildReadableIssueWhere(context),
      );

      return {
        nodes: result.nodes,
        pageInfo: buildPageInfo(result.nodes, result.hasNextPage),
      };
    },
    issueLabels: async (
      _parent: unknown,
      args: { filter?: IssueLabelFilterInput | null },
      context: GraphQLContext,
    ): Promise<{ nodes: IssueLabel[] }> => {
      const where = buildIssueLabelWhere(args.filter);

      return {
        nodes: await context.prisma.issueLabel.findMany({
          ...(where ? { where } : {}),
          orderBy: {
            name: 'asc',
          },
        }),
      };
    },
    users: async (
      _parent: unknown,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<{ nodes: User[] }> => {
      const where = buildVisibleUsersWhere(context);

      return {
        nodes: await context.prisma.user.findMany({
          ...(where ? { where } : {}),
          orderBy: [{ email: 'asc' }, { id: 'asc' }],
        }),
      };
    },
    agents: async (
      _parent: unknown,
      args: { includeDeactivated?: boolean | null; teamKey?: string | null },
      context: GraphQLContext,
    ): Promise<User[]> => {
      requireAuthentication(context);
      // Only the actors this viewer may see: someone on no team sees none.
      return listAgentActors(context.prisma, {
        includeDeactivated: args.includeDeactivated ?? false,
        teamKey: args.teamKey ?? null,
        visible: buildVisibleUsersWhere(context),
      });
    },
    agentProfile: async (
      _parent: unknown,
      args: { handle: string },
      context: GraphQLContext,
    ): Promise<(AgentProfileResult & { viewerCanManage: boolean }) | null> => {
      requireAuthentication(context);
      // Bounded by what the viewer may read: no private team's work, receipts
      // or credentials leak through an agent's handle (INV-597 follow-up).
      const profile = await getAgentProfile(context.prisma, args.handle, {
        readableTeam: buildReadableTeamWhere(context),
        readableWork: buildReadableIssueWhere(context),
      });
      if (!profile) return null;
      // An actor outside the viewer's visible set has no page for them.
      const visible = buildVisibleUsersWhere(context);
      if (visible && !(await context.prisma.user.findFirst({ where: { AND: [{ id: profile.actor.id }, visible] }, select: { id: true } }))) {
        return null;
      }
      const viewerCanManage = await assertCanManageActor(context.prisma, context, profile.actor.id)
        .then(() => true, () => false);
      return { ...profile, viewerCanManage };
    },
    extensionTokens: (_parent: unknown, _args: unknown, context: GraphQLContext) =>
      listExtensionTokens(context.prisma, requireSessionPerson(context)),
    agentCredentials: async (
      _parent: unknown,
      args: { teamId: string },
      context: GraphQLContext,
    ): Promise<AgentCredentialParent[]> => {
      const team = await resolveTeamByIdOrKey(context.prisma, args.teamId);
      if (!team) throw createNotFoundError(TEAM_NOT_FOUND_MESSAGE);
      await assertCanManageTeam(context.prisma, context, team.id);
      // Credentials are bound to their issuing team; the membership fallback
      // covers legacy rows issued before the binding existed.
      return context.prisma.agentCredential.findMany({
        where: {
          OR: [
            { teamId: team.id },
            { teamId: null, user: { memberships: { some: { teamId: team.id } } } },
          ],
        },
        include: { user: true },
        orderBy: { createdAt: 'desc' },
      });
    },
    opsOverview: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      assertOpsAdmin(context);
      const [overview, webhooks] = await Promise.all([
        readOpsOverview(context.prisma),
        context.prisma.webhookSubscription.findMany({ orderBy: { createdAt: 'asc' } }),
      ]);
      return { ...overview, webhooks };
    },
    importBatches: async (_parent: unknown, args: { limit?: number | null }, context: GraphQLContext) => {
      assertOpsAdmin(context);
      const take = Math.max(1, Math.min(args.limit ?? 50, 200));
      const rows = await context.prisma.importBatch.findMany({
        take,
        orderBy: { createdAt: 'desc' },
        include: { targetTeam: { select: { key: true } } },
      });
      return rows.map((row) => ({
        id: row.id,
        sourceType: row.sourceType,
        sourceOrigin: row.sourceOrigin,
        targetTeamId: row.targetTeamId,
        targetTeamKey: row.targetTeam.key,
        targetParentId: row.targetParentId,
        status: row.status,
        summary: row.summary,
        createdAt: row.createdAt,
        completedAt: row.completedAt,
        rolledBackAt: row.rolledBackAt,
      }));
    },
    webhooks: async (
      _parent: unknown,
      args: { teamId: string },
      context: GraphQLContext,
    ): Promise<WebhookSubscription[]> => {
      const team = await resolveTeamByIdOrKey(context.prisma, args.teamId);
      if (!team) throw createNotFoundError(TEAM_NOT_FOUND_MESSAGE);
      await assertCanManageTeam(context.prisma, context, team.id);
      // Team owners see their team's subscriptions plus the global ones that
      // also receive their team's events. Secrets are never listed.
      return context.prisma.webhookSubscription.findMany({
        where: { OR: [{ teamId: team.id }, { teamId: null }] },
        orderBy: { createdAt: 'asc' },
      });
    },
    notifications: async (
      _parent: unknown,
      args: { after?: string | null; first?: number | null; unreadOnly?: boolean | null },
      context: GraphQLContext,
    ): Promise<{ nodes: Array<Prisma.NotificationGetPayload<{ include: { work: true } }>>; pageInfo: { endCursor: string | null; hasNextPage: boolean } }> => {
      const viewer = requireAuthentication(context);
      const first = clampConnectionFirst(args.first ?? 20, 100);
      const cursor = args.after ? decodeCursor(args.after) : null;
      const cursorDate = cursor ? parseDateTime(cursor.createdAt) : null;
      const notifications = await context.prisma.notification.findMany({
        where: {
          userId: viewer.id,
          ...(args.unreadOnly ? { readAt: null } : {}),
          ...(cursor && cursorDate
            ? {
                OR: [
                  { createdAt: { lt: cursorDate } },
                  { createdAt: cursorDate, id: { lt: cursor.id } },
                ],
              }
            : {}),
        },
        include: { work: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: first + 1,
      });
      const nodes = notifications.slice(0, first);

      return {
        nodes,
        pageInfo: buildPageInfo(nodes, notifications.length > first),
      };
    },
    unreadNotificationCount: async (
      _parent: unknown,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<number> => {
      const viewer = requireAuthentication(context);
      return context.prisma.notification.count({ where: { userId: viewer.id, readAt: null } });
    },
    projects: async (
      _parent: unknown,
      args: { teamId: string },
      context: GraphQLContext,
    ): Promise<{ nodes: ProjectParent[] }> => {
      await assertCanReadTeam(context.prisma, context, args.teamId);
      return {
        nodes: await context.prisma.project.findMany({
          where: { teamId: args.teamId },
          include: { lead: true, issues: true },
          orderBy: { createdAt: 'desc' },
        }),
      };
    },
    project: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<ProjectParent | null> => {
      const project = await context.prisma.project.findUnique({
        where: { id: args.id },
        include: { lead: true, issues: true, team: true },
      });
      if (project) {
        await assertCanReadTeam(context.prisma, context, project.teamId);
      }
      return project;
    },
    cycles: async (
      _parent: unknown,
      args: { teamId: string },
      context: GraphQLContext,
    ): Promise<{ nodes: CycleParent[] }> => {
      await assertCanReadTeam(context.prisma, context, args.teamId);
      return {
        nodes: await context.prisma.cycle.findMany({
          where: { teamId: args.teamId },
          include: { issues: true },
          orderBy: { number: 'desc' },
        }),
      };
    },
    cycle: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<CycleParent | null> => {
      const cycle = await context.prisma.cycle.findUnique({
        where: { id: args.id },
        include: { issues: true, team: true },
      });
      if (cycle) {
        await assertCanReadTeam(context.prisma, context, cycle.teamId);
      }
      return cycle;
    },
  },
  Mutation: {
    triageSuggestionExposure: async (_parent: unknown, args: { observationId: string }, context: GraphQLContext) => {
      try { return await triageService(context).exposure(context, args.observationId); }
      catch (error) { return { success: false, message: error instanceof Error ? error.message : 'Could not record triage exposure.' }; }
    },
    triageSuggestionFeedback: async (_parent: unknown, args: { input: TriageFeedbackInput }, context: GraphQLContext) => {
      try { return await triageService(context).feedback(context, args.input); }
      catch (error) { return { success: false, message: error instanceof Error ? error.message : 'Could not record triage feedback.' }; }
    },
    executorUpdate: (_parent: unknown, args: { workId: string; operation: ExecutorInput['operation']; detailsJson?: string }, context: GraphQLContext) => runMutationWithReason(async () => {
      requireAuthentication(context);
      let details: Omit<ExecutorInput, 'workId' | 'operation'> = {};
      try { details = JSON.parse(args.detailsJson ?? '{}'); } catch { throw createValidationError('Executor details must be valid JSON.'); }
      return { success: true, resultJson: JSON.stringify(await executorUpdate(context, { ...details, workId: args.workId, operation: args.operation })) };
    }, { success: false, resultJson: null }),
    deliveryChangePropose: (_parent: unknown, args: { workId: string; expectedRevision: number; reason: string; changesJson: string }, context: GraphQLContext) => runMutationWithReason(async () => {
      requireAuthentication(context);
      let changes: unknown;
      try { changes = JSON.parse(args.changesJson); } catch { throw createValidationError('changesJson must be valid JSON.'); }
      const changeSet = await proposeDeliveryChange(context, { ...args, changes });
      return { success: true, changeSet: await visibleDeliveryChange(context.prisma, changeSet, buildReadableIssueWhere(context)) };
    }, { success: false, changeSet: null }),
    deliveryChangeDecide: (_parent: unknown, args: { id: string; approve: boolean; note?: string; ownerId?: string }, context: GraphQLContext) => runMutationWithReason(async () => {
      requireAuthentication(context);
      return { success: true, changeSet: await visibleDeliveryChange(context.prisma, await decideDeliveryChange(context, args), buildReadableIssueWhere(context)) };
    }, { success: false, changeSet: null }),
    deliveryExecutionCreate: (_parent: unknown, args: { workId: string; unitKey: string; expectedGrantRevision: number }, context: GraphQLContext) => runMutationWithReason(async () => {
      requireAuthentication(context);
      return { success: true, issue: await createDeliveryExecution(context, args) };
    }, { success: false, issue: null }),
    issueCreate: async (
      _parent: unknown,
      args: { input: CreateIssueInput },
      context: GraphQLContext,
    ): Promise<{ issue: IssueParent | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        await assertCanWriteTeam(context.prisma, context, args.input.teamId);
        const issue = await createIssue(
          context.prisma,
          await placeNewWork(context.prisma, args.input),
          writeActorFromViewer(context.viewer),
        );

        return {
          issue: await getIssueById(context.prisma, issue.id),
          success: true as const,
        };
      }, {
        issue: null,
        success: false as const,
      }),
    bugReport: async (
      _parent: unknown,
      args: { input: BugReportInput },
      context: GraphQLContext,
    ): Promise<{ issue: IssueParent | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        requireAuthentication(context);
        await assertCanWriteTeam(context.prisma, context, args.input.teamId);
        const created = await reportBug(context.prisma, args.input, writeActorFromViewer(context.viewer, surfaceOf(context)));
        return {
          issue: await getIssueById(context.prisma, created.id),
          success: true as const,
        };
      }, {
        issue: null,
        success: false as const,
      }),
    issueUpdate: async (
      _parent: unknown,
      args: { id: string; input: UpdateIssueInput },
      context: GraphQLContext,
    ): Promise<{ issue: IssueParent | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        await assertCanWriteIssue(context.prisma, context, args.id);
        // GraphQL delivers snoozedUntil as an ISO string while the service
        // layer wants Date|null.
        const { snoozedUntil, ...input } = args.input as UpdateIssueInput & { snoozedUntil?: string | null };
        const issue = await updateIssue(
          context.prisma,
          args.id,
          {
            ...input,
            ...(snoozedUntil !== undefined
              ? { snoozedUntil: snoozedUntil === null ? null : parseDateTime(snoozedUntil) }
              : {}),
          },
          writeActorFromViewer(context.viewer),
        );

        return {
          issue: await getIssueById(context.prisma, issue.id),
          success: true as const,
        };
      }, {
        issue: null,
        success: false as const,
      }),
    issueDelete: async (
      _parent: unknown,
      args: { id: string; expectedRevision?: number | null },
      context: GraphQLContext,
    ): Promise<{ issueId: string | null; success: boolean }> =>
      runMutation(async () => {
        await assertCanWriteIssue(context.prisma, context, args.id);
        const issue = await deleteIssue(context.prisma, args.id, writeActorFromViewer(context.viewer), args.expectedRevision ?? null);

        return {
          issueId: issue.id,
          success: true as const,
        };
      }, {
        issueId: null,
        success: false as const,
      }),
    issueUndelete: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ issue: IssueParent | null; success: boolean }> =>
      runMutation(async () => {
        const tombstone = await findWorkTombstone(context.prisma, args.id);
        if (!tombstone) throw createNotFoundError(TOMBSTONE_NOT_FOUND_MESSAGE);
        if (isTombstoneExpired(tombstone.deletedAt)) throw createValidationError(TOMBSTONE_EXPIRED_MESSAGE);
        await assertCanWriteTeam(context.prisma, context, tombstone.teamId);
        const issue = await restoreDeletedIssue(context.prisma, args.id, writeActorFromViewer(context.viewer));

        return {
          issue: await getIssueById(context.prisma, issue.id),
          success: true as const,
        };
      }, {
        issue: null,
        success: false as const,
      }),
    workPropose: async (
      _parent: unknown,
      args: { input: ProposeWorkInput },
      context: GraphQLContext,
    ): Promise<{ issue: IssueParent | null; success: boolean }> =>
      runMutation(async () => {
        await assertCanWriteTeam(context.prisma, context, args.input.teamId);
        const issue = await proposeWork(
          context.prisma,
          args.input,
          writeActorFromViewer(context.viewer),
        );

        return {
          issue: await getIssueById(context.prisma, issue.id),
          success: true as const,
        };
      }, {
        issue: null,
        success: false as const,
      }),
    workLink: async (
      _parent: unknown,
      args: { expectedRevision?: number | null; fromId: string; toId: string; type: WorkLinkType },
      context: GraphQLContext,
    ): Promise<{ link: WorkLink | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const from = await findWorkByIdOrIdentifier(context.prisma, args.fromId);
        if (!from) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        const to = await findWorkByIdOrIdentifier(context.prisma, args.toId);
        if (!to) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        await assertCanWriteIssue(context.prisma, context, from.id);
        await assertCanWriteIssue(context.prisma, context, to.id);
        const { link } = await linkWork(context.prisma, {
          actor: writeActorFromViewer(context.viewer),
          fromId: from.id,
          toId: to.id,
          type: args.type,
          expectedRevision: args.expectedRevision ?? null,
        });
        return { link, success: true as const };
      }, { link: null, success: false as const }),
    teamCreate: async (
      _parent: unknown,
      args: { input: { key: string; name: string; visibility?: TeamVisibility | null } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; team: Team | null }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        const team = await createTeam(context.prisma, {
          creator: viewer,
          key: args.input.key,
          name: args.input.name,
          ...(args.input.visibility ? { visibility: args.input.visibility } : {}),
        });
        return { success: true as const, team };
      }, { success: false as const, team: null }),
    teamUpdate: async (
      _parent: unknown,
      args: { input: { name?: string | null; teamId: string; visibility?: TeamVisibility | null } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; team: Team | null }> =>
      runMutationWithReason(async () => {
        await assertCanManageTeam(context.prisma, context, args.input.teamId);
        return { success: true as const, team: await updateTeam(context.prisma, args.input) };
      }, { success: false as const, team: null }),
    teamArchive: async (_parent: unknown, args: { teamId: string }, context: GraphQLContext): Promise<{ message?: string | null; success: boolean; team: Team | null }> =>
      runMutationWithReason(async () => {
        await assertCanManageTeam(context.prisma, context, args.teamId);
        return { success: true as const, team: await setTeamArchived(context.prisma, args.teamId, true) };
      }, { success: false as const, team: null }),
    teamUnarchive: async (_parent: unknown, args: { teamId: string }, context: GraphQLContext): Promise<{ message?: string | null; success: boolean; team: Team | null }> =>
      runMutationWithReason(async () => {
        await assertCanManageTeam(context.prisma, context, args.teamId);
        return { success: true as const, team: await setTeamArchived(context.prisma, args.teamId, false) };
      }, { success: false as const, team: null }),
    teamJoin: async (_parent: unknown, args: { teamId: string }, context: GraphQLContext): Promise<{ message?: string | null; success: boolean; team: Team | null }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        await joinTeam(context.prisma, { teamId: args.teamId, user: viewer });
        return { success: true as const, team: await context.prisma.team.findUniqueOrThrow({ where: { id: args.teamId } }) };
      }, { success: false as const, team: null }),
    teamLeave: async (_parent: unknown, args: { teamId: string }, context: GraphQLContext): Promise<{ message?: string | null; success: boolean; team: Team | null }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        await leaveTeam(context.prisma, { teamId: args.teamId, userId: viewer.id });
        return { success: true as const, team: await context.prisma.team.findUniqueOrThrow({ where: { id: args.teamId } }) };
      }, { success: false as const, team: null }),
    userInvite: async (
      _parent: unknown,
      args: { input: { email: string; name?: string | null; role: GlobalRole; teams?: Array<{ role: TeamMembershipRole; teamId: string }> | null } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; user: User | null }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        const teams = args.input.teams ?? [];
        // Placing someone in a team is managing that team.
        for (const team of teams) await assertCanManageTeam(context.prisma, context, team.teamId);
        const user = await inviteUser(context.prisma, {
          by: { actorId: viewer.id, actorKind: viewer.actorKind, globalRole: viewer.globalRole },
          email: args.input.email,
          name: args.input.name ?? null,
          role: args.input.role,
          teams,
        });
        const environment = getServerEnvironment();
        const appOrigin = await resolveEffectiveOrigin(context.prisma);
        const mailRuntime = { appOrigin, email: environment.notificationEmail };
        const delivery = await deliverInvite(
          { email: user.email, inviterName: viewer.name },
          {
            appOrigin,
            send: isNotificationEmailReady(mailRuntime) ? createNotificationEmailSender(environment.notificationEmail) : null,
          },
        );
        return { ...delivery, success: true as const, user };
      }, { success: false as const, user: null }),
    userInviteRevoke: async (_parent: unknown, args: { id: string }, context: GraphQLContext): Promise<{ message?: string | null; success: boolean; user: User | null }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        const user = await revokeInvite(context.prisma, {
          by: { actorId: viewer.id, actorKind: viewer.actorKind, globalRole: viewer.globalRole },
          userId: args.id,
        });
        return { success: true as const, user };
      }, { success: false as const, user: null }),
    userSuspend: async (_parent: unknown, args: { id: string; reason?: string | null }, context: GraphQLContext): Promise<{ message?: string | null; success: boolean; user: User | null }> =>
      runMutationWithReason(async () => {
        assertSettingsAdmin(context);
        const viewer = requireAuthentication(context);
        const user = await suspendUser(context.prisma, { byActorId: viewer.id, reason: args.reason ?? null, userId: args.id });
        return { success: true as const, user };
      }, { success: false as const, user: null }),
    userReactivate: async (_parent: unknown, args: { id: string; reason?: string | null }, context: GraphQLContext): Promise<{ message?: string | null; success: boolean; user: User | null }> =>
      runMutationWithReason(async () => {
        assertSettingsAdmin(context);
        const viewer = requireAuthentication(context);
        const user = await reactivateUser(context.prisma, { byActorId: viewer.id, reason: args.reason ?? null, userId: args.id });
        return { success: true as const, user };
      }, { success: false as const, user: null }),
    rateLimitSettingsUpdate: async (
      _parent: unknown,
      args: { input: { burst?: number | null; refillPerMinute?: number | null } },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        assertSettingsAdmin(context);
        const control = context.rateLimit;
        if (!control) throw createValidationError(RATE_LIMIT_UNAVAILABLE_MESSAGE);
        await saveRateLimitSettings(context.prisma, control, args.input, context.viewer?.id ?? null);
        return { diagnostics: rateLimitDiagnostics(control, 15), success: true as const };
      }, { diagnostics: null, success: false as const }),
    llmProviderSettingsUpdate: async (
      _parent: unknown,
      args: { input: LlmProviderSettingsInput },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        assertSettingsAdmin(context);
        const settings = await saveLlmProviderSettings(context.prisma, args.input, context.viewer?.id ?? null);
        return { settings, success: true as const };
      }, { settings: null, success: false as const }),
    llmProviderTest: async (
      _parent: unknown,
      args: { input: LlmProviderTestInput },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        assertSettingsAdmin(context);
        const actorKey = context.viewer?.id ?? 'trusted-system';
        const result = await testLlmProviderConnection(context.prisma, args.input, actorKey);
        return {
          success: true as const,
          ok: result.ok,
          latencyMs: result.latencyMs,
          model: result.model,
          message: result.message,
        };
      }, { ok: false, latencyMs: null, model: null, success: false as const }),
    llmProviderModels: async (
      _parent: unknown,
      args: { input: LlmProviderTestInput },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        assertSettingsAdmin(context);
        const actorKey = context.viewer?.id ?? 'trusted-system';
        const result = await fetchLlmProviderModels(context.prisma, args.input, actorKey);
        return {
          success: true as const,
          ok: result.ok,
          source: result.source,
          models: result.models,
          message: result.message,
        };
      }, { ok: false, source: 'preset', models: [] as string[], success: false as const }),
    workspaceSettingsUpdate: async (
      _parent: unknown,
      args: { input: { approvedDomains?: string[] | null; defaultTeamIds?: string[] | null; membersCanCreateTeams?: boolean | null; membersCanInvite?: boolean | null } },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        assertSettingsAdmin(context);
        const viewer = requireAuthentication(context);
        const input = args.input;
        const settings = await updateWorkspaceSettings(context.prisma, {
          byActorId: viewer.id,
          ...(input.approvedDomains != null ? { approvedDomains: input.approvedDomains } : {}),
          ...(input.defaultTeamIds != null ? { defaultTeamIds: input.defaultTeamIds } : {}),
          ...(input.membersCanCreateTeams != null ? { membersCanCreateTeams: input.membersCanCreateTeams } : {}),
          ...(input.membersCanInvite != null ? { membersCanInvite: input.membersCanInvite } : {}),
        });
        return { settings, success: true as const };
      }, { settings: null, success: false as const }),
    workShareUpsert: async (
      _parent: unknown,
      args: { role: WorkShareRole; userId: string; workId: string },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; share: WorkShareParent | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const work = await findWorkByIdOrIdentifier(context.prisma, args.workId);
        if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        // Sharing outward is a team-management act, like adding a member.
        await assertCanManageTeam(context.prisma, context, work.teamId);
        const share = await upsertWorkShare(context.prisma, {
          actor: writeActorFromViewer(context.viewer),
          role: args.role,
          userId: args.userId,
          workId: work.id,
        });
        return {
          share: await context.prisma.workShare.findUniqueOrThrow({ where: { id: share.id }, include: { createdBy: true, user: true } }),
          success: true as const,
        };
      }, { share: null, success: false as const }),
    workShareRemove: async (
      _parent: unknown,
      args: { userId: string; workId: string },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; share: WorkShareParent | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const work = await findWorkByIdOrIdentifier(context.prisma, args.workId);
        if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        await assertCanManageTeam(context.prisma, context, work.teamId);
        await removeWorkShare(context.prisma, {
          actor: writeActorFromViewer(context.viewer),
          userId: args.userId,
          workId: work.id,
        });
        return { share: null, success: true as const };
      }, { share: null, success: false as const }),
    workLinkDelete: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ id: string | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const existing = await context.prisma.workLink.findUnique({
          where: { id: args.id },
          select: { fromId: true, toId: true },
        });
        if (!existing) throw createNotFoundError(WORK_LINK_NOT_FOUND_MESSAGE);
        await assertCanWriteIssue(context.prisma, context, existing.fromId);
        await assertCanWriteIssue(context.prisma, context, existing.toId);
        const result = await deleteWorkLink(context.prisma, args.id, writeActorFromViewer(context.viewer));
        return { id: result.id, success: true as const };
      }, { id: null, success: false as const }),
    workCommit: async (
      _parent: unknown,
      args: { id: string; input: CommitWorkInput },
      context: GraphQLContext,
    ): Promise<{ issue: IssueParent | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const existing = await findWorkByIdOrIdentifier(context.prisma, args.id);
        if (!existing) {
          throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        }

        await assertCanWriteIssue(context.prisma, context, existing.id);
        const issue = await commitWork(
          context.prisma,
          existing.id,
          args.input,
          writeActorFromViewer(context.viewer),
        );

        return {
          issue: await getIssueById(context.prisma, issue.id),
          success: true as const,
        };
      }, {
        issue: null,
        success: false as const,
      }),
    workReject: async (
      _parent: unknown,
      args: { id: string; input: RejectWorkInput },
      context: GraphQLContext,
    ): Promise<{ issue: IssueParent | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const existing = await findWorkByIdOrIdentifier(context.prisma, args.id);
        if (!existing) {
          throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        }

        await assertCanWriteIssue(context.prisma, context, existing.id);
        const issue = await rejectWork(
          context.prisma,
          existing.id,
          args.input,
          writeActorFromViewer(context.viewer),
        );

        return {
          // Undo must refer to this decision, even if another person immediately changes it.
          issue,
          success: true as const,
        };
      }, {
        issue: null,
        success: false as const,
      }),
    workClaim: async (
      _parent: unknown,
      args: { id: string; input?: ClaimWorkInput | null },
      context: GraphQLContext,
    ): Promise<{ claim: WorkClaimParent | null; issue: IssueParent | null; success: boolean; suggestedBranch: string | null; claimToken: string | null }> =>
      runMutation(async () => {
        const existing = await findWorkByIdOrIdentifier(context.prisma, args.id);
        if (!existing) {
          throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        }

        await assertCanWriteIssue(context.prisma, context, existing.id);
        const result = await claimWork(
          context.prisma,
          existing.id,
          args.input ?? {},
          writeActorFromViewer(context.viewer),
        );

        return {
          claim: await context.prisma.workClaim.findUniqueOrThrow({
            where: { id: result.claim.id },
            include: { actor: true },
          }),
          issue: await getIssueById(context.prisma, result.work.id),
          success: true as const,
          claimToken: result.claimToken,
          suggestedBranch: suggestedBranchName(result.work.identifier, result.work.title),
        };
      }, {
        claim: null,
        issue: null,
        success: false as const,
        suggestedBranch: null,
        claimToken: null,
      }),
    runReport: async (
      _parent: unknown,
      args: {
        input: {
          commitSha?: string | null;
          noCommitReason?: string | null;
          pullRequestNumber?: number | null;
          decisionRequested?: boolean | null;
          externalUrl?: string | null;
          idempotencyKey?: string | null;
          phase?: string | null;
          runId?: string | null;
          status?: string | null;
          summary?: string | null;
          workId: string;
          followups?: { workIds?: string[] | null; noneReason?: string | null } | null;
        };
      },
      context: GraphQLContext,
    ) =>
      runMutation(async () => {
        const existing = await findWorkByIdOrIdentifier(context.prisma, args.input.workId);
        if (!existing) {
          throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        }
        await assertCanWriteIssue(context.prisma, context, existing.id);
        const { followups: rawFollowups, ...input } = args.input;
        const followups = rawFollowups
          ? await resolveFollowups(context.prisma, rawFollowups, {
              workId: existing.id,
              canRead: (id) => assertCanReadIssue(context.prisma, context, id).then(() => true, () => false),
            })
          : null;
        const result = await reportRun(
          context.prisma,
          { ...input, followups },
          writeActorFromViewer(context.viewer),
        );
        const beyond = context.viewer
          ? await noteReportBeyondHandoff(context.prisma, { workId: existing.id, actorId: context.viewer.id, commitSha: input.commitSha, pullRequestNumber: input.pullRequestNumber }).catch(() => null)
          : null;
        const noLinks = result.run.status === 'COMPLETED' ? await deliveryLinksMissingWarning(context.prisma, existing.id).catch(() => null) : null;
        const warnings = [...(result.followupsMissing ? [RUN_FOLLOWUPS_WARNING] : []), ...(result.commitUnverified ? [commitUnverifiedWarning(effectiveProvider(existing.repositoryProvider))] : []), ...(beyond ? [beyond] : []), ...(noLinks ? [noLinks] : [])];
        return {
          issue: await getIssueById(context.prisma, result.work.id),
          run: result.run,
          success: true as const,
          warning: warnings.length ? warnings.join(' ') : null,
        };
      }, {
        issue: null,
        run: null,
        success: false as const,
      }),
    evidenceAttach: async (
      _parent: unknown,
      args: {
        input: {
          idempotencyKey?: string | null;
          kind: string;
          runId?: string | null;
          summary?: string | null;
          url: string;
          workId: string;
        };
      },
      context: GraphQLContext,
    ) =>
      runMutation(async () => {
        const existing = await findWorkByIdOrIdentifier(context.prisma, args.input.workId);
        if (!existing) {
          throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        }
        await assertCanWriteIssue(context.prisma, context, existing.id);
        const result = await attachEvidence(
          context.prisma,
          args.input,
          writeActorFromViewer(context.viewer),
        );
        return {
          evidence: result.evidence,
          issue: await getIssueById(context.prisma, result.work.id),
          success: true as const,
        };
      }, {
        evidence: null,
        issue: null,
        success: false as const,
      }),
    workReview: async (
      _parent: unknown,
      args: {
        id: string;
        input: {
          maxComments?: number | null;
          decision: 'ACCEPTED' | 'REJECTED';
          expectedRevision: number;
          idempotencyKey?: string | null;
          reason?: string | null;
          runId?: string | null;
        };
      },
      context: GraphQLContext,
    ) => runMutationWithReason(async () => {
      const existing = await findWorkByIdOrIdentifier(context.prisma, args.id);
      if (!existing) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
      await assertCanWriteIssue(context.prisma, context, existing.id);
      const result = await reviewWork(
        context.prisma,
        existing.id,
        args.input,
        writeActorFromViewer(context.viewer),
      );
      return {
        decision: await context.prisma.workReviewDecision.findUniqueOrThrow({
          where: { id: result.decision.id },
          include: { reviewer: true, run: true },
        }),
        issue: await getIssueById(context.prisma, result.work.id),
        success: true as const,
        undoStateId: result.undoStateId,
      };
    }, { decision: null, issue: null, success: false as const, undoStateId: null }),
    evidenceRetract: async (
      _parent: unknown,
      args: { input: { claimToken?: string | null; correctWorkId?: string | null; evidenceId: string; reason: string } },
      context: GraphQLContext,
    ): Promise<{ evidence: WorkEvidence | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        const evidence = await context.prisma.workEvidence.findUnique({ where: { id: args.input.evidenceId }, select: { workId: true } });
        if (!evidence) throw createNotFoundError(EVIDENCE_NOT_FOUND_MESSAGE);
        await assertCanWriteIssue(context.prisma, context, evidence.workId);
        // Pointing evidence at a work item is a write to that item too; it
        // must not become a way to probe or reference another team's work.
        if (args.input.correctWorkId) {
          await assertCanWriteIssue(context.prisma, context, args.input.correctWorkId);
        }
        const updated = await retractEvidence(context.prisma, {
          claimToken: args.input.claimToken ?? null,
          correctWorkId: args.input.correctWorkId ?? null,
          evidenceId: args.input.evidenceId,
          reason: args.input.reason,
        }, { actorId: viewer.id, actorKind: viewer.actorKind, surface: 'graphql' });
        return { evidence: updated, success: true as const };
      }, { evidence: null, success: false as const }),
    contractAmendmentAccept: async (
      _parent: unknown,
      args: { input: { amendmentId: string; note?: string | null } },
      context: GraphQLContext,
    ): Promise<{ amendment: ContractAmendment | null; issue: IssueParent | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        await assertCanWriteIssue(context.prisma, context, await amendmentWorkId(context.prisma, args.input.amendmentId));
        const result = await acceptContractAmendment(
          context.prisma,
          { amendmentId: args.input.amendmentId, note: args.input.note ?? null },
          writeActorFromViewer(viewer),
        );
        return { amendment: result.amendment, issue: await getIssueById(context.prisma, result.work.id), success: true as const };
      }, { amendment: null, issue: null, success: false as const }),
    contractAmendmentReject: async (
      _parent: unknown,
      args: { input: { amendmentId: string; note: string } },
      context: GraphQLContext,
    ): Promise<{ amendment: ContractAmendment | null; issue: IssueParent | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        await assertCanWriteIssue(context.prisma, context, await amendmentWorkId(context.prisma, args.input.amendmentId));
        const result = await rejectContractAmendment(
          context.prisma,
          { amendmentId: args.input.amendmentId, note: args.input.note },
          writeActorFromViewer(viewer),
        );
        return { amendment: result.amendment, issue: await getIssueById(context.prisma, result.work.id), success: true as const };
      }, { amendment: null, issue: null, success: false as const }),
    agentRequestAnswer: async (
      _parent: unknown,
      args: { input: { body: string; overrideReason?: string | null; requestId: string; state?: string | null } },
      context: GraphQLContext,
    ): Promise<{ comment: Comment | null; message?: string | null; request: AgentRequestParent | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        await assertCanActOnRequest(context.prisma, context, args.input.requestId);
        const state = args.input.state ?? 'completed';
        if (state !== 'completed' && state !== 'failed' && state !== 'input-required') {
          throw createValidationError(REQUEST_ANSWER_STATE_INVALID_MESSAGE);
        }
        const answered = await answerAgentRequestAsHuman(context.prisma, {
          body: args.input.body,
          by: { actorId: viewer.id, actorKind: viewer.actorKind, globalRole: viewer.globalRole },
          id: args.input.requestId,
          overrideReason: args.input.overrideReason ?? null,
          state,
        });
        const comment = await context.prisma.comment.findUniqueOrThrow({ where: { id: answered.commentId } });
        return { comment, request: answered.request, success: true as const };
      }, { comment: null, request: null, success: false as const }),
    agentRequestReply: async (
      _parent: unknown,
      args: { requestId: string; body: string; overrideReason?: string | null },
      context: GraphQLContext,
    ): Promise<{ comment: Comment | null; message?: string | null; request: AgentRequestParent | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        await assertCanActOnRequest(context.prisma, context, args.requestId);
        const request = await replyToAgentRequest(context.prisma, {
          body: args.body,
          by: { actorId: viewer.id, actorKind: viewer.actorKind, globalRole: viewer.globalRole },
          id: args.requestId,
          overrideReason: args.overrideReason ?? null,
        });
        return { comment: null, request, success: true as const };
      }, { comment: null, request: null, success: false as const }),
    needInfoRequest: async (
      _parent: unknown,
      args: { input: { workId: string; targetId: string; question: string; idempotencyKey?: string | null } },
      context: GraphQLContext,
    ): Promise<{ comment: Comment | null; message?: string | null; request: AgentRequestParent | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        const work = await findWorkByIdOrIdentifier(context.prisma, args.input.workId);
        if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        await assertCanWriteIssue(context.prisma, context, work.id);
        const raised = await requestNeedInfo(context.prisma, {
          by: { actorId: viewer.id, actorKind: viewer.actorKind, globalRole: viewer.globalRole },
          idempotencyKey: args.input.idempotencyKey ?? null,
          question: args.input.question,
          target: args.input.targetId,
          workId: work.id,
        });
        return { comment: raised.comment, request: raised.request, success: true as const };
      }, { comment: null, request: null, success: false as const }),
    needInfoWithdraw: async (
      _parent: unknown,
      args: { requestId: string; reason?: string | null },
      context: GraphQLContext,
    ): Promise<{ comment: Comment | null; message?: string | null; request: AgentRequestParent | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        await assertCanActOnRequest(context.prisma, context, args.requestId);
        const request = await withdrawNeedInfo(context.prisma, {
          by: { actorId: viewer.id, actorKind: viewer.actorKind, globalRole: viewer.globalRole },
          id: args.requestId,
          reason: args.reason ?? null,
        });
        return { comment: null, request, success: true as const };
      }, { comment: null, request: null, success: false as const }),
    actorSetSuccessor: async (
      _parent: unknown,
      args: { id: string; successorId?: string | null; reason?: string | null },
      context: GraphQLContext,
    ): Promise<{ actor: User | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        const viewer = requireAuthentication(context);
        await assertCanManageActor(context.prisma, context, args.id);
        const actor = await setActorSuccessor(context.prisma, {
          actorId: args.id,
          by: { actorId: viewer.id, actorKind: viewer.actorKind },
          successorId: args.successorId ?? null,
          reason: args.reason ?? null,
        });
        return { actor, success: true as const };
      }, { actor: null, success: false as const }),
    actorDeactivate: async (
      _parent: unknown,
      args: { id: string; reason?: string | null },
      context: GraphQLContext,
    ): Promise<{ actor: User | null; success: boolean }> =>
      runMutation(async () => {
        const viewer = requireAuthentication(context);
        await assertCanManageActor(context.prisma, context, args.id);
        const actor = await deactivateActor(context.prisma, {
          actorId: args.id,
          by: { actorId: viewer.id, actorKind: viewer.actorKind },
          reason: args.reason ?? null,
        });
        return { actor, success: true as const };
      }, { actor: null, success: false as const }),
    actorReactivate: async (
      _parent: unknown,
      args: { id: string; reason?: string | null },
      context: GraphQLContext,
    ): Promise<{ actor: User | null; success: boolean }> =>
      runMutation(async () => {
        const viewer = requireAuthentication(context);
        await assertCanManageActor(context.prisma, context, args.id);
        const actor = await reactivateActor(context.prisma, {
          actorId: args.id,
          by: { actorId: viewer.id, actorKind: viewer.actorKind },
          reason: args.reason ?? null,
        });
        return { actor, success: true as const };
      }, { actor: null, success: false as const }),
    actorTransferOwner: async (
      _parent: unknown,
      args: { id: string; ownerId: string; reason?: string | null },
      context: GraphQLContext,
    ): Promise<{ actor: User | null; success: boolean }> =>
      runMutation(async () => {
        const viewer = requireAuthentication(context);
        await assertCanManageActor(context.prisma, context, args.id);
        const actor = await transferActorOwner(context.prisma, {
          actorId: args.id,
          by: { actorId: viewer.id, actorKind: viewer.actorKind },
          newOwnerId: args.ownerId,
          reason: args.reason ?? null,
        });
        return { actor, success: true as const };
      }, { actor: null, success: false as const }),
    serviceActorCreate: async (
      _parent: unknown,
      args: { input: { description?: string | null; email?: string | null; handle: string; name: string; ownerId?: string | null } },
      context: GraphQLContext,
    ): Promise<{ actor: User | null; success: boolean }> =>
      runMutation(async () => {
        const viewer = requireAuthentication(context);
        if (viewer.actorKind !== 'HUMAN') {
          throw createValidationError('Only a human may provision a service actor.');
        }
        // A service writes on behalf of the whole workspace: provisioning one is an admin act (docs/permissions.md §7).
        if (viewer.globalRole !== 'ADMIN') {
          throw createValidationError(ACTOR_MANAGE_FORBIDDEN_MESSAGE);
        }
        const ownerId = args.input.ownerId ?? viewer.id;
        // Making someone else accountable for a new service is an admin act.
        if (ownerId !== viewer.id && viewer.globalRole !== 'ADMIN') {
          throw createValidationError(ACTOR_MANAGE_FORBIDDEN_MESSAGE);
        }
        const created = await provisionServiceActor(context.prisma, {
          byActorId: viewer.id,
          description: args.input.description ?? null,
          email: args.input.email ?? null,
          handle: args.input.handle,
          name: args.input.name,
          ownerId,
        });
        const actor = await context.prisma.user.findUniqueOrThrow({ where: { id: created.actorId } });
        return { actor, success: true as const };
      }, { actor: null, success: false as const }),
    agentCredentialCreate: async (
      _parent: unknown,
      args: {
        input: {
          agentCardUrl?: string | null;
          description?: string | null;
          email?: string | null;
          expiresAt?: string | null;
          handle?: string | null;
          name: string;
          ownerId?: string | null;
          runtime?: string | null;
          scopes?: string[] | null;
          team: string;
        };
      },
      context: GraphQLContext,
    ): Promise<{ credential: AgentCredentialParent | null; success: boolean; token: string | null }> =>
      runMutation(async () => {
        const team = await resolveTeamByIdOrKey(context.prisma, args.input.team);
        if (!team) throw createNotFoundError(TEAM_NOT_FOUND_MESSAGE);
        // Gate 1: may the caller manage the target team?
        await assertCanManageTeam(context.prisma, context, team.id);
        // Gate 2: if the email names an existing actor, may the caller act
        // for it? Managing team B never makes one able to mint credentials
        // for someone else's actor (INV-594).
        const email = args.input.email?.trim().toLowerCase() || null;
        if (email && !isPlausibleEmail(email)) {
          throw createValidationError(AGENT_EMAIL_INVALID_MESSAGE);
        }
        const handle = args.input.handle?.trim() ? normalizeHandle(args.input.handle) : null;
        if (handle && !isValidHandle(handle)) {
          throw createValidationError(AGENT_HANDLE_INVALID_MESSAGE);
        }
        if (handle) {
          const taken = await context.prisma.user.findUnique({ where: { handle }, select: { email: true } });
          if (taken && taken.email !== email) {
            throw createValidationError(AGENT_HANDLE_TAKEN_MESSAGE);
          }
        }
        if (email) {
          const existing = await context.prisma.user.findUnique({ where: { email }, select: { id: true } });
          if (existing) {
            await assertCanRepresentActor(context.prisma, context, existing.id);
          }
        }
        let scopes: AgentScope[] | undefined;
        try {
          scopes = args.input.scopes == null ? undefined : parseAgentScopeList(args.input.scopes);
        } catch {
          throw createValidationError(AGENT_SCOPE_INVALID_MESSAGE);
        }
        // The human creating the credential is accountable for the agent
        // unless they say otherwise; an agent token cannot own an agent.
        const { credential, token } = await issueAgentCredential(context.prisma, {
          agentCardUrl: args.input.agentCardUrl?.trim() || null,
          description: args.input.description?.trim() || null,
          email: args.input.email ?? null,
          expiresAt: args.input.expiresAt ? new Date(args.input.expiresAt) : null,
          handle,
          issuedById: requireAuthentication(context).id,
          name: args.input.name,
          ownerId: args.input.ownerId?.trim() || requireAuthentication(context).id,
          runtime: args.input.runtime?.trim() || null,
          scopes,
          teamKey: team.key,
        });
        return {
          credential: await context.prisma.agentCredential.findUniqueOrThrow({
            where: { id: credential.id },
            include: { user: true },
          }),
          success: true as const,
          token,
        };
      }, { credential: null, success: false as const, token: null }),
    extensionTokenCreate: async (_parent: unknown, args: { name?: string | null }, context: GraphQLContext) =>
      runMutation(async () => {
        const { record, token } = await createExtensionToken(context.prisma, requireSessionPerson(context), { name: args.name ?? null });
        return { extensionToken: record, success: true as const, token };
      }, { extensionToken: null, success: false as const, token: null }),
    extensionTokenRevoke: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutation(async () => {
        const record = await revokeExtensionToken(context.prisma, requireSessionPerson(context), args.id);
        return { extensionToken: record, success: true as const };
      }, { extensionToken: null, success: false as const }),
    agentCredentialRevoke: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ credential: AgentCredentialParent | null; success: boolean }> =>
      runMutation(async () => {
        const credential = await context.prisma.agentCredential.findUnique({
          where: { id: args.id },
          select: { id: true, teamId: true, userId: true },
        });
        if (!credential) throw createNotFoundError(AGENT_CREDENTIAL_NOT_FOUND_MESSAGE);
        await assertCanRevokeCredential(context.prisma, context, credential);
        const now = new Date();
        const updated = await context.prisma.$transaction(async (tx) => {
          const row = await tx.agentCredential.update({
            where: { id: credential.id },
            data: { revokedAt: now },
            include: { user: true },
          });
          await recordActorAudit(tx, {
            action: 'credential-revoked',
            after: { credentialId: row.id, name: row.name, revokedAt: now.toISOString() },
            byActorId: context.viewer?.id ?? null,
            subjectId: credential.userId,
          });
          return row;
        });
        return { credential: updated, success: true as const };
      }, { credential: null, success: false as const }),
    webhookCreate: async (
      _parent: unknown,
      args: {
        input: {
          agent?: string | null;
          eventTypes?: string[] | null;
          filterQuery?: string | null;
          label?: string | null;
          team?: string | null;
          url: string;
        };
      },
      context: GraphQLContext,
    ): Promise<{ secret: string | null; subscription: WebhookSubscription | null; success: boolean }> =>
      runMutation(async () => {
        const viewer = requireAuthentication(context);
        const teamId = await resolveWebhookTeamId(context, args.input.team ?? null);
        const eventTypes = normalizeWebhookEventTypes(args.input.eventTypes ?? null);
        const filterQuery = normalizeWebhookFilterQuery(args.input.filterQuery ?? null);
        const actorId = args.input.agent?.trim() ? await resolveWebhookAgentId(context.prisma, args.input.agent.trim()) : null;
        const secret = randomBytes(32).toString('hex');
        const subscription = await context.prisma.webhookSubscription.create({
          data: {
            createdById: viewer.id,
            eventTypes,
            filterQuery,
            label: args.input.label?.trim() || null,
            secret,
            teamId,
            url: normalizeWebhookUrl(args.input.url),
            actorId,
          },
        });
        await auditWebhook(context, 'webhook-created', subscription);
        return { secret, subscription, success: true as const };
      }, { secret: null, subscription: null, success: false as const }),
    webhookUpdate: async (
      _parent: unknown,
      args: {
        id: string;
        input: {
          enabled?: boolean | null;
          eventTypes?: string[] | null;
          filterQuery?: string | null;
          label?: string | null;
          url?: string | null;
        };
      },
      context: GraphQLContext,
    ): Promise<{ secret: string | null; subscription: WebhookSubscription | null; success: boolean }> =>
      runMutation(async () => {
        const existing = await requireWebhookSubscription(context, args.id);
        const data: Prisma.WebhookSubscriptionUpdateInput = {};
        if (args.input.url !== undefined && args.input.url !== null) {
          data.url = normalizeWebhookUrl(args.input.url);
        }
        if (args.input.label !== undefined) {
          data.label = args.input.label?.trim() || null;
        }
        if (args.input.eventTypes !== undefined && args.input.eventTypes !== null) {
          data.eventTypes = normalizeWebhookEventTypes(args.input.eventTypes);
        }
        if (args.input.filterQuery !== undefined) {
          data.filterQuery = normalizeWebhookFilterQuery(args.input.filterQuery);
        }
        if (args.input.enabled !== undefined && args.input.enabled !== null) {
          data.enabled = args.input.enabled;
          if (args.input.enabled) {
            data.consecutiveFailures = 0;
          }
        }
        const subscription = await context.prisma.webhookSubscription.update({
          where: { id: existing.id },
          data,
        });
        await auditWebhook(context, 'webhook-updated', subscription, { changed: Object.keys(data) });
        // Switched back on: the alert asking an administrator to do it is answered (INV-1093).
        if (args.input.enabled && !existing.enabled) {
          await resolveAttentionNotifications(context.prisma, {
            kind: 'OPS',
            payload: { key: 'subscriptionId', value: existing.id },
            resolution: 're-enabled',
            resolvedById: context.viewer?.id,
            types: ['webhook.disabled'],
          });
        }
        return { secret: null, subscription, success: true as const };
      }, { secret: null, subscription: null, success: false as const }),
    webhookDelete: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ secret: string | null; subscription: WebhookSubscription | null; success: boolean }> =>
      runMutation(async () => {
        const existing = await requireWebhookSubscription(context, args.id);
        await context.prisma.webhookSubscription.delete({ where: { id: existing.id } });
        await auditWebhook(context, 'webhook-deleted', existing);
        return { secret: null, subscription: null, success: true as const };
      }, { secret: null, subscription: null, success: false as const }),
    webhookRotateSecret: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ secret: string | null; subscription: WebhookSubscription | null; success: boolean }> =>
      runMutation(async () => {
        const existing = await requireWebhookSubscription(context, args.id);
        const secret = randomBytes(32).toString('hex');
        const subscription = await context.prisma.webhookSubscription.update({
          where: { id: existing.id },
          data: { consecutiveFailures: 0, secret },
        });
        await auditWebhook(context, 'webhook-secret-rotated', subscription);
        return { secret, subscription, success: true as const };
      }, { secret: null, subscription: null, success: false as const }),
    notificationMarkRead: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ notification: Prisma.NotificationGetPayload<{ include: { work: true } }> | null; success: boolean }> =>
      runMutation(async () => {
        const viewer = requireAuthentication(context);
        // Scoped to the viewer: marking someone else's notification is a 404,
        // not a silent success. Shared with MCP notification_mark_read.
        const notification = await markNotificationRead(context.prisma, { id: args.id, userId: viewer.id });
        if (!notification) throw createNotFoundError(NOTIFICATION_NOT_FOUND_MESSAGE);
        return { notification, success: true as const };
      }, { notification: null, success: false as const }),
    notificationsMarkAllRead: async (
      _parent: unknown,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<{ count: number; success: boolean }> =>
      runMutation(async () => {
        const viewer = requireAuthentication(context);
        const { count } = await context.prisma.notification.updateMany({
          where: { readAt: null, userId: viewer.id },
          data: { readAt: new Date() },
        });
        return { count, success: true as const };
      }, { count: 0, success: false as const }),
    labelCreate: async (
      _parent: unknown,
      args: { name: string },
      context: GraphQLContext,
    ): Promise<{ label: IssueLabel | null; message?: string | null; success: boolean }> =>
      runMutation(async () => {
        assertSettingsAdmin(context);
        return { label: await createLabel(context.prisma, args.name), success: true as const };
      }, { label: null, success: false as const }),
    projectMigrationFreezeSet: async (
      _parent: unknown,
      args: { projectId: string; frozen: boolean; migratedToOrigin?: string | null; migratedToRoot?: string | null },
      context: GraphQLContext,
    ) =>
      runMutation(async () => {
        assertOpsAdmin(context);
        const issue = await setProjectMigrationFreeze(context.prisma, {
          projectId: args.projectId,
          frozen: args.frozen,
          migratedToOrigin: args.migratedToOrigin,
          migratedToRoot: args.migratedToRoot,
        });
        return {
          success: true as const,
          message: args.frozen ? 'Project frozen for migration cutover.' : 'Project unfrozen.',
          issue,
        };
      }, { issue: null, success: false as const }),
    importBatchRollback: async (
      _parent: unknown,
      args: { batchId: string },
      context: GraphQLContext,
    ) =>
      runMutation(async () => {
        assertOpsAdmin(context);
        await rollbackImportBatch({ prisma: context.prisma, batchId: args.batchId });
        const row = await context.prisma.importBatch.findUniqueOrThrow({
          where: { id: args.batchId },
          include: { targetTeam: { select: { key: true } } },
        });
        return {
          success: true as const,
          message: 'Import batch rolled back.',
          batch: {
            id: row.id,
            sourceType: row.sourceType,
            sourceOrigin: row.sourceOrigin,
            targetTeamId: row.targetTeamId,
            targetTeamKey: row.targetTeam.key,
            targetParentId: row.targetParentId,
            status: row.status,
            summary: row.summary,
            createdAt: row.createdAt,
            completedAt: row.completedAt,
            rolledBackAt: row.rolledBackAt,
          },
        };
      }, { batch: null, success: false as const }),
    labelUpdate: async (
      _parent: unknown,
      args: { id: string; name: string },
      context: GraphQLContext,
    ): Promise<{ label: IssueLabel | null; message?: string | null; success: boolean }> =>
      runMutation(async () => {
        assertSettingsAdmin(context);
        return { label: await renameLabel(context.prisma, args.id, args.name), success: true as const };
      }, { label: null, success: false as const }),
    labelDelete: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ labelId: string | null; message?: string | null; success: boolean }> =>
      runMutation(async () => {
        assertSettingsAdmin(context);
        return { labelId: (await deleteLabel(context.prisma, args.id)).id, success: true as const };
      }, { labelId: null, success: false as const }),
    workflowStateCreate: async (
      _parent: unknown,
      args: { input: { name: string; teamId: string; type: WorkflowState['type'] } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; state: WorkflowState | null; success: boolean }> =>
      runMutation(async () => {
        // A team's workflow is the team's: its owners manage it (docs/permissions.md §3).
        await assertCanManageTeam(context.prisma, context, args.input.teamId);
        return { state: await createWorkflowState(context.prisma, args.input), success: true as const };
      }, { state: null, success: false as const }),
    workflowStateUpdate: async (
      _parent: unknown,
      args: { id: string; input: { name?: string | null; position?: number | null } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; state: WorkflowState | null; success: boolean }> =>
      runMutation(async () => {
        await assertCanManageTeam(context.prisma, context, await workflowStateTeamId(context.prisma, args.id));
        return { state: await updateWorkflowState(context.prisma, args.id, args.input), success: true as const };
      }, { state: null, success: false as const }),
    workflowStateDelete: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; stateId: string | null; success: boolean }> =>
      runMutation(async () => {
        await assertCanManageTeam(context.prisma, context, await workflowStateTeamId(context.prisma, args.id));
        return { stateId: (await deleteWorkflowState(context.prisma, args.id)).id, success: true as const };
      }, { stateId: null, success: false as const }),
    userSetGlobalRole: async (
      _parent: unknown,
      args: { reason?: string | null; role: User['globalRole']; userId: string },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; user: User | null }> =>
      runMutation(async () => {
        assertSettingsAdmin(context);
        const user = await setGlobalRole(context.prisma, {
          byActorId: context.viewer?.id ?? null,
          reason: args.reason ?? null,
          role: args.role,
          userId: args.userId,
        });
        return { success: true as const, user };
      }, { success: false as const, user: null }),
    notificationPreferencesUpdate: async (
      _parent: unknown,
      args: { emailNotifications: boolean },
      context: GraphQLContext,
    ): Promise<{ emailNotifications: boolean; success: boolean }> =>
      runMutation(async () => {
        const viewer = requireAuthentication(context);
        const prefs: Record<string, Prisma.InputJsonValue> = { ...(viewer.notificationPrefs as Prisma.InputJsonValue | null ?? {}) as Record<string, Prisma.InputJsonValue> };
        prefs.emailNotifications = args.emailNotifications;
        await context.prisma.user.update({
          where: { id: viewer.id },
          data: { notificationPrefs: prefs },
        });
        return { emailNotifications: args.emailNotifications, success: true as const };
      }, { emailNotifications: true, success: false as const }),
    commentCreate: async (
      _parent: unknown,
      args: { input: CreateCommentInput },
      context: GraphQLContext,
    ): Promise<{ comment: CommentParent | null; success: boolean }> => {
      const viewer = requireAuthentication(context);

      return runMutation(async () => {
        await assertCanWriteIssue(context.prisma, context, args.input.issueId);
        const createdComment = await createComment(context.prisma, args.input, viewer.id);

        return {
          comment: {
            ...createdComment,
            user: viewer,
          },
          success: true as const,
        };
      }, {
        comment: null,
        success: false as const,
      });
    },
    commentDelete: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ commentId: string | null; success: boolean }> =>
      runMutation(async () => {
        await assertCanDeleteComment(context.prisma, context, args.id);
        const comment = await deleteComment(context.prisma, args.id);

        return {
          commentId: comment.id,
          success: true as const,
        };
      }, {
        commentId: null,
        success: false as const,
      }),
    teamUpdateAccess: async (
      _parent: unknown,
      args: { input: { teamId: string; visibility: TeamVisibility } },
      context: GraphQLContext,
    ): Promise<{ success: boolean; team: TeamParent | null }> =>
      runMutationWithReason(async () => {
        await assertCanManageTeam(context.prisma, context, args.input.teamId);
        const team = await context.prisma.team.update({
          where: {
            id: args.input.teamId,
          },
          data: {
            visibility: args.input.visibility,
          },
        });

        return {
          success: true as const,
          team,
        };
      }, {
        success: false as const,
        team: null,
      }),
    workUncommit: async (
      _parent: unknown,
      args: { id: string; expectedRevision: number },
      context: GraphQLContext,
    ): Promise<{ issue: IssueParent | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        requireAuthentication(context);
        const work = await findWorkByIdOrIdentifier(context.prisma, args.id);
        if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        await assertCanWriteIssue(context.prisma, context, work.id);
        const restored = await uncommitWork(
          context.prisma,
          work.id,
          { expectedRevision: args.expectedRevision },
          writeActorFromViewer(context.viewer),
        );
        return { issue: await getIssueById(context.prisma, restored.id), success: true as const };
      }, { issue: null, success: false as const }),
    workRestore: async (
      _parent: unknown,
      args: { id: string; reason: string; expectedRevision: number },
      context: GraphQLContext,
    ): Promise<{ issue: IssueParent | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        requireAuthentication(context);
        const work = await findWorkByIdOrIdentifier(context.prisma, args.id);
        if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        await assertCanWriteIssue(context.prisma, context, work.id);
        const restored = await restoreWork(context.prisma, { id: work.id, reason: args.reason, expectedRevision: args.expectedRevision }, writeActorFromViewer(context.viewer));
        return { issue: restored, success: true as const };
      }, { issue: null, success: false as const }),
    opsSyncDeadLetterClear: async (
      _parent: unknown,
      args: { id: string; reason: string },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        assertOpsAdmin(context);
        await clearSyncDeadLetter(context.prisma, { id: args.id, reason: args.reason, byActorId: context.viewer?.id ?? null });
        return { success: true as const };
      }, { success: false as const }),
    opsInboundReplay: async (
      _parent: unknown,
      args: { id: string; reason: string; expectedAttempts: number },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        assertOpsAdmin(context);
        await replayInboundDelivery(context.prisma, {
          id: args.id,
          reason: args.reason,
          expectedAttempts: args.expectedAttempts,
          byActorId: context.viewer?.id ?? null,
        });
        return { success: true as const };
      }, { success: false as const }),
    workClaimRelease: async (
      _parent: unknown,
      args: { workId: string; reason: string; claimToken?: string | null },
      context: GraphQLContext,
    ): Promise<{ issue: IssueParent | null; message?: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        requireAuthentication(context);
        const work = await findWorkByIdOrIdentifier(context.prisma, args.workId);
        if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        await assertCanWriteIssue(context.prisma, context, work.id);
        await releaseClaim(context.prisma, { workId: work.id, reason: args.reason, claimToken: args.claimToken ?? null }, writeActorFromViewer(context.viewer));
        return { issue: await getIssueById(context.prisma, work.id), success: true as const };
      }, { issue: null, success: false as const }),
    workflowPolicySet: async (
      _parent: unknown,
      args: { input: { scope: AutonomyScope; scopeId: string; level: number; gates?: unknown; intake?: unknown; locked?: string[] | null; reason: string; observeDays?: number | null; paused?: boolean | null; defaultLevel?: number | null; templates?: unknown; completionReply?: string | null } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; policy: unknown }> =>
      runMutationWithReason(async () => {
        const { input } = args;
        if (input.scope === 'WORKSPACE') {
          assertWorkspaceAdmin(context);
        } else if (input.scope === 'TEAM') {
          await assertCanManageTeam(context.prisma, context, input.scopeId);
        } else {
          const project = await context.prisma.issue.findUnique({ where: { id: input.scopeId }, select: { teamId: true } });
          if (!project) throw createValidationError(POLICY_SCOPE_INVALID_MESSAGE);
          await assertCanManageTeam(context.prisma, context, project.teamId);
        }
        const policy = await setWorkflowPolicy(context.prisma, input, context.viewer?.id ?? null);
        return { success: true as const, policy };
      }, { success: false as const, policy: null }),
    fieldDefinitionSet: async (
      _parent: unknown,
      args: { input: SetFieldDefinitionInput },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; definition: unknown }> =>
      runMutationWithReason(async () => {
        await assertCanManageFieldScope(context, args.input.scope, args.input.scopeId);
        const definition = await setFieldDefinition(context.prisma, args.input, context.viewer?.id ?? null);
        return { success: true as const, definition: fieldDefinitionToGraphQL(definition) };
      }, { success: false as const, definition: null }),
    fieldDefinitionDeactivate: async (
      _parent: unknown,
      args: { input: { scope: AutonomyScope; scopeId: string; key: string; reason: string } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; definition: unknown }> =>
      runMutationWithReason(async () => {
        await assertCanManageFieldScope(context, args.input.scope, args.input.scopeId);
        const definition = await deactivateFieldDefinition(context.prisma, args.input, context.viewer?.id ?? null);
        return { success: true as const, definition: fieldDefinitionToGraphQL(definition) };
      }, { success: false as const, definition: null }),
    fieldDefinitionRename: async (
      _parent: unknown,
      args: { input: { scope: AutonomyScope; scopeId: string; from: string; to: string; reason: string } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; definition: unknown }> =>
      runMutationWithReason(async () => {
        await assertCanManageFieldScope(context, args.input.scope, args.input.scopeId);
        const definition = await renameFieldDefinition(context.prisma, args.input, context.viewer?.id ?? null);
        return { success: true as const, definition: fieldDefinitionToGraphQL(definition) };
      }, { success: false as const, definition: null }),
    agentTrustSet: async (
      _parent: unknown,
      args: { input: { actorId: string; level: AgentTrustLevel; reason: string } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; trust: unknown }> =>
      runMutationWithReason(async () => {
        if (context.authMode === 'agent-token' || context.viewer?.actorKind === 'AGENT') throw createValidationError('An agent cannot change a trust level, its own or another’s (INV-1490).');
        await assertCanManageActor(context.prisma, context, args.input.actorId);
        await setAgentTrust(context.prisma, args.input, context.viewer?.id ?? null);
        return { success: true as const, trust: await agentTrustView(context.prisma, args.input.actorId) };
      }, { success: false as const, trust: null }),
    contractAmendmentReopen: async (
      _parent: unknown,
      args: { input: { amendmentId: string; reason: string } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; amendment: unknown; work: unknown }> =>
      runMutationWithReason(async () => {
        const amendment = await context.prisma.contractAmendment.findUnique({ where: { id: args.input.amendmentId }, select: { workId: true } });
        if (!amendment) throw createValidationError(CONTRACT_AMENDMENT_NOT_FOUND_MESSAGE);
        await assertCanWriteIssue(context.prisma, context, amendment.workId);
        const result = await reopenContractAmendment(context.prisma, args.input, writeActorFromViewer(context.viewer, 'web'));
        return { success: true as const, ...result };
      }, { success: false as const, amendment: null, work: null }),
    workScheduleSet: async (
      _parent: unknown,
      args: { input: { workId: string; cron: string; timezone: string; agent: string; active?: boolean | null } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; schedule: unknown }> =>
      runMutationWithReason(async () => {
        const existing = await findWorkByIdOrIdentifier(context.prisma, args.input.workId);
        if (!existing) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        await assertCanWriteIssue(context.prisma, context, existing.id);
        if (context.viewer?.actorKind !== 'HUMAN') throw createValidationError(WORK_SCHEDULE_HUMAN_MESSAGE);
        const schedule = await setWorkSchedule(context.prisma, { ...args.input, workId: existing.id }, context.viewer.id);
        return { success: true as const, schedule };
      }, { success: false as const, schedule: null }),
    workScheduleClear: async (
      _parent: unknown,
      args: { workId: string },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; cleared: boolean }> =>
      runMutationWithReason(async () => {
        const existing = await findWorkByIdOrIdentifier(context.prisma, args.workId);
        if (!existing) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
        await assertCanWriteIssue(context.prisma, context, existing.id);
        if (context.viewer?.actorKind !== 'HUMAN') throw createValidationError(WORK_SCHEDULE_HUMAN_MESSAGE);
        return { success: true as const, cleared: await clearWorkSchedule(context.prisma, existing.id) };
      }, { success: false as const, cleared: false }),
    githubAppManifestStart: async (
      _parent: unknown,
      args: { input: { owner?: string | null; name?: string | null } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; postUrl: string | null; manifest: string | null }> =>
      runMutationWithReason(async () => {
        if (!context.viewer) throw createValidationError(APP_ADMIN_ONLY_MESSAGE);
        const started = await startAppManifest(context.prisma, context.viewer, {
          ...args.input,
          appOrigin: await resolveEffectiveOrigin(context.prisma),
        });
        return { success: true as const, postUrl: started.postUrl, manifest: started.manifest };
      }, { success: false as const, postUrl: null, manifest: null }),
    githubInstallStart: async (_parent: unknown, args: { teamId: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        await assertCanManageTeam(context.prisma, context, args.teamId);
        return { success: true as const, url: await startInstall(context.prisma, { teamId: args.teamId, userId: context.viewer!.id }) };
      }, { success: false as const, url: null }),
    githubTokenConnect: async (_parent: unknown, args: { input: { teamId: string; accountLogin: string; token: string } }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        await assertCanManageTeam(context.prisma, context, args.input.teamId);
        const connection = await connectToken(context.prisma, { ...args.input, userId: context.viewer!.id });
        githubConfigured();
        return { success: true as const, connection };
      }, { success: false as const, connection: null }),
    githubConnectionRemove: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const connection = await context.prisma.gitHubConnection.findUnique({ where: { id: args.id } });
        if (!connection) return { success: true as const, removed: false };
        await assertCanManageTeam(context.prisma, context, connection.teamId);
        await context.prisma.gitHubConnection.delete({ where: { id: connection.id } });
        return { success: true as const, removed: true };
      }, { success: false as const, removed: false }),
    saveGoal: (_: unknown, args: { input: GoalInput }, ctx: GraphQLContext) =>
      runMutationWithReason(async () => { await saveGoal(ctx, args.input); return { success: true as const }; }, { success: false as const }),
    personalFollow: (_: unknown, args: { issueId: string; action: string }, ctx: GraphQLContext) =>
      runMutationWithReason(async () => ({ success: true as const, ...await setFollow(ctx, args) }), { success: false as const }),
    feishuThreadReply: (_: unknown, args: { input: ThreadReply }, ctx: GraphQLContext) =>
      runMutationWithReason(async () => {
        const receipt = await sendThreadReply(ctx, args.input);
        return { success: true as const, receipt };
      }, { success: false as const, receipt: null }),
    feishuInstallationConnect: async (
      _parent: unknown,
      args: {
        input: {
          appId: string;
          appSecret: string;
          domain?: string | null;
          verificationToken?: string | null;
          encryptKey?: string | null;
        };
      },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        const inst = await connectFeishuInstallation(context.prisma, context, args.input);
        return {
          success: true as const,
          installation: {
            id: inst.id,
            appId: inst.appId,
            appName: inst.appName,
            domain: inst.domain,
            botOpenId: inst.botOpenId,
            status: inst.status,
            lastError: inst.lastError,
            createdAt: inst.createdAt,
            updatedAt: inst.updatedAt,
          },
        };
      }, { success: false as const, installation: null }),
    feishuInstallationDisconnect: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const inst = await disconnectFeishuInstallation(context.prisma, context, args.id);
        return {
          success: true as const,
          installation: {
            id: inst.id,
            appId: inst.appId,
            appName: inst.appName,
            domain: inst.domain,
            botOpenId: inst.botOpenId,
            status: inst.status,
            lastError: inst.lastError,
            createdAt: inst.createdAt,
            updatedAt: inst.updatedAt,
          },
        };
      }, { success: false as const, installation: null }),
    feishuChatRouteUpsert: async (
      _parent: unknown,
      args: {
        input: {
          installationId: string;
          teamId: string;
          chatId: string;
          chatName: string;
          eventTypes: string[];
          allowPrivateSummary?: boolean | null;
          enabled?: boolean | null;
        };
      },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        const route = await upsertFeishuChatRoute(context.prisma, context, args.input);
        const [team, inst] = await Promise.all([
          context.prisma.team.findUniqueOrThrow({ where: { id: route.teamId } }),
          context.prisma.feishuInstallation.findUniqueOrThrow({ where: { id: route.installationId } }),
        ]);
        return {
          success: true as const,
          route: {
            id: route.id,
            installationId: route.installationId,
            appName: inst.appName,
            teamId: route.teamId,
            teamKey: team.key,
            teamName: team.name,
            teamIsPrivate: team.visibility === 'PRIVATE',
            chatId: route.chatId,
            chatName: route.chatName,
            eventTypes: route.eventTypes,
            allowPrivateSummary: route.allowPrivateSummary,
            enabled: route.enabled,
          },
        };
      }, { success: false as const, route: null }),
    feishuChatRouteRemove: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        await removeFeishuChatRoute(context.prisma, context, args.id);
        return { success: true as const };
      }, { success: false as const }),
    feishuUserLinkConfirm: async (_parent: unknown, args: { token: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const link = await confirmFeishuUserLink(context.prisma, context, args.token);
        return {
          success: true as const,
          link: {
            id: link.id,
            installationId: link.installationId,
            feishuAppId: link.feishuAppId,
            appName: link.installation.appName,
            feishuOpenId: link.feishuOpenId,
            createdAt: link.createdAt,
          },
        };
      }, { success: false as const, link: null }),
    feishuUserLinkRemove: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        await removeFeishuUserLink(context.prisma, context, args.id);
        return { success: true as const };
      }, { success: false as const }),
    dingTalkInstallationConnect: async (
      _parent: unknown,
      args: {
        input: {
          corpId: string;
          corpName?: string | null;
          botName?: string | null;
          dwsProfile?: string | null;
          botOpenDingTalkId?: string | null;
          allowedChatIds?: string[] | null;
        };
      },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        const { installation: inst, bridgeSecret } = await connectDingTalkInstallation(
          context.prisma,
          context,
          args.input,
        );
        return {
          success: true as const,
          bridgeSecret,
          installation: {
            id: inst.id,
            corpId: inst.corpId,
            corpName: inst.corpName,
            botName: inst.botName,
            dwsProfile: inst.dwsProfile,
            botOpenDingTalkId: inst.botOpenDingTalkId,
            mode: inst.mode,
            allowedChatIds: inst.allowedChatIds,
            status: inst.status,
            lastHeartbeatAt: inst.lastHeartbeatAt,
            profileExpiresAt: inst.profileExpiresAt,
            lastError: inst.lastError,
            createdAt: inst.createdAt,
            updatedAt: inst.updatedAt,
          },
        };
      }, { success: false as const, installation: null, bridgeSecret: null }),
    dingTalkInstallationRotateSecret: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        const { installation: inst, bridgeSecret } = await rotateDingTalkBridgeSecret(
          context.prisma,
          context,
          args.id,
        );
        return {
          success: true as const,
          bridgeSecret,
          installation: {
            id: inst.id,
            corpId: inst.corpId,
            corpName: inst.corpName,
            botName: inst.botName,
            dwsProfile: inst.dwsProfile,
            botOpenDingTalkId: inst.botOpenDingTalkId,
            mode: inst.mode,
            allowedChatIds: inst.allowedChatIds,
            status: inst.status,
            lastHeartbeatAt: inst.lastHeartbeatAt,
            profileExpiresAt: inst.profileExpiresAt,
            lastError: inst.lastError,
            createdAt: inst.createdAt,
            updatedAt: inst.updatedAt,
          },
        };
      }, { success: false as const, installation: null, bridgeSecret: null }),
    dingTalkInstallationDisconnect: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const inst = await disconnectDingTalkInstallation(context.prisma, context, args.id);
        return {
          success: true as const,
          bridgeSecret: null,
          installation: {
            id: inst.id,
            corpId: inst.corpId,
            corpName: inst.corpName,
            botName: inst.botName,
            dwsProfile: inst.dwsProfile,
            botOpenDingTalkId: inst.botOpenDingTalkId,
            mode: inst.mode,
            allowedChatIds: inst.allowedChatIds,
            status: inst.status,
            lastHeartbeatAt: inst.lastHeartbeatAt,
            profileExpiresAt: inst.profileExpiresAt,
            lastError: inst.lastError,
            createdAt: inst.createdAt,
            updatedAt: inst.updatedAt,
          },
        };
      }, { success: false as const, installation: null, bridgeSecret: null }),
    dingTalkChatRouteUpsert: async (
      _parent: unknown,
      args: {
        input: {
          installationId: string;
          teamId: string;
          chatId: string;
          chatName: string;
          eventTypes: string[];
          allowPrivateSummary?: boolean | null;
          enabled?: boolean | null;
        };
      },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        const route = await upsertDingTalkChatRoute(context.prisma, context, args.input);
        const [team, inst] = await Promise.all([
          context.prisma.team.findUniqueOrThrow({ where: { id: route.teamId } }),
          context.prisma.dingTalkInstallation.findUniqueOrThrow({ where: { id: route.installationId } }),
        ]);
        return {
          success: true as const,
          route: {
            id: route.id,
            installationId: route.installationId,
            corpName: inst.corpName,
            teamId: route.teamId,
            teamKey: team.key,
            teamName: team.name,
            teamIsPrivate: team.visibility === 'PRIVATE',
            chatId: route.chatId,
            chatName: route.chatName,
            eventTypes: route.eventTypes,
            allowPrivateSummary: route.allowPrivateSummary,
            enabled: route.enabled,
          },
        };
      }, { success: false as const, route: null }),
    dingTalkChatRouteRemove: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        await removeDingTalkChatRoute(context.prisma, context, args.id);
        return { success: true as const };
      }, { success: false as const }),
    dingTalkUserLinkConfirm: async (_parent: unknown, args: { token: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const link = await confirmDingTalkUserLink(context.prisma, context, args.token);
        return {
          success: true as const,
          link: {
            id: link.id,
            installationId: link.installationId,
            corpId: link.corpId,
            corpName: link.installation.corpName,
            openDingTalkId: link.openDingTalkId,
            createdAt: link.createdAt,
          },
        };
      }, { success: false as const, link: null }),
    dingTalkUserLinkRemove: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        await removeDingTalkUserLink(context.prisma, context, args.id);
        return { success: true as const };
      }, { success: false as const }),
    slackInstallStart: async (_parent: unknown, _args: unknown, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const appOrigin = await resolveEffectiveOrigin(context.prisma);
        const { url } = startSlackInstall(context, { ...getSlackEnvConfig(), appOrigin });
        return { success: true as const, url };
      }, { success: false as const, url: null }),
    slackInstallationDisconnect: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const inst = await disconnectSlackInstallation(context.prisma, context, args.id);
        return {
          success: true as const,
          installation: {
            id: inst.id,
            slackTeamId: inst.slackTeamId,
            slackTeamName: inst.slackTeamName,
            botUserId: inst.botUserId,
            scopes: inst.scopes,
            status: inst.status,
            lastError: inst.lastError,
            routeCount: 0,
            userLinkCount: 0,
            createdAt: inst.createdAt,
            updatedAt: inst.updatedAt,
          },
        };
      }, { success: false as const, installation: null }),
    slackChannelRouteUpsert: async (
      _parent: unknown,
      args: {
        input: {
          installationId: string;
          teamId: string;
          projectId?: string | null;
          channelId: string;
          channelName: string;
          eventTypes: string[];
          filterQuery?: string | null;
          allowPrivateSummary?: boolean | null;
          enabled?: boolean | null;
        };
      },
      context: GraphQLContext,
    ) =>
      runMutationWithReason(async () => {
        const route = await upsertSlackChannelRoute(context.prisma, context, {
          installationId: args.input.installationId,
          teamId: args.input.teamId,
          projectId: args.input.projectId,
          channelId: args.input.channelId,
          channelName: args.input.channelName,
          eventTypes: args.input.eventTypes,
          filterQuery: args.input.filterQuery,
          allowPrivateSummary: args.input.allowPrivateSummary ?? false,
          enabled: args.input.enabled ?? true,
        });
        return {
          success: true as const,
          route: {
            id: route.id,
            installationId: route.installationId,
            slackTeamName: route.installation.slackTeamName,
            teamId: route.teamId,
            teamKey: route.team.key,
            teamName: route.team.name,
            teamVisibility: route.team.visibility,
            projectId: route.projectId,
            channelId: route.channelId,
            channelName: route.channelName,
            eventTypes: route.eventTypes,
            filterQuery: route.filterQuery,
            allowPrivateSummary: route.allowPrivateSummary,
            enabled: route.enabled,
          },
        };
      }, { success: false as const, route: null }),
    slackChannelRouteRemove: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const removed = await removeSlackChannelRoute(context.prisma, context, args.id);
        return { success: true as const, removed };
      }, { success: false as const, removed: false }),
    slackUserLinkConfirm: async (_parent: unknown, args: { token: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const appOrigin = await resolveEffectiveOrigin(context.prisma);
        const link = await confirmSlackUserLink(context.prisma, context, args.token, { ...getSlackEnvConfig(), appOrigin });
        return {
          success: true as const,
          link: {
            id: link.id,
            installationId: link.installationId,
            slackTeamId: link.slackTeamId,
            slackTeamName: link.installation.slackTeamName,
            slackUserId: link.slackUserId,
            createdAt: link.createdAt,
          },
        };
      }, { success: false as const, link: null }),
    slackUserLinkRemove: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const removed = await removeSlackUserLink(context.prisma, context, args.id);
        return { success: true as const, removed };
      }, { success: false as const, removed: false }),
    gitlabConnectionConnect: async (_parent: unknown, args: { input: { teamId: string; baseUrl: string; token: string } }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        await assertCanManageTeam(context.prisma, context, args.input.teamId);
        const connection = await connectGitLabToken(context.prisma, { ...args.input, userId: context.viewer!.id });
        gitlabConfigured();
        const sealEnv = await gitlabSealingEnv(context.prisma);
        const webhookSecret = hasSecretKey(sealEnv) ? openGitLabWebhookSecret(connection, sealEnv) : null;
        return { success: true as const, connection: { ...connection, webhookSecret } };
      }, { success: false as const, connection: null }),
    gitlabConnectionRemove: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutationWithReason(async () => {
        const connection = await context.prisma.gitLabConnection.findUnique({ where: { id: args.id } });
        if (!connection) return { success: true as const, removed: false };
        await assertCanManageTeam(context.prisma, context, connection.teamId);
        const result = await removeGitLabConnection(context.prisma, { teamId: connection.teamId, connectionId: connection.id });
        return { success: true as const, removed: result.removed };
      }, { success: false as const, removed: false }),
    workflowPolicyClear: async (
      _parent: unknown,
      args: { input: { scope: AutonomyScope; scopeId: string; reason: string } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; cleared: boolean }> =>
      runMutationWithReason(async () => {
        const { input } = args;
        if (input.scope === 'TEAM') {
          await assertCanManageTeam(context.prisma, context, input.scopeId);
        } else if (input.scope === 'PROJECT') {
          const project = await context.prisma.issue.findUnique({ where: { id: input.scopeId }, select: { teamId: true } });
          if (!project) throw createValidationError(POLICY_SCOPE_INVALID_MESSAGE);
          await assertCanManageTeam(context.prisma, context, project.teamId);
        }
        const cleared = await clearWorkflowPolicy(context.prisma, input, input.reason, context.viewer?.id ?? null);
        return { success: true as const, cleared };
      }, { success: false as const, cleared: false }),
    teamTriageRotationUpdate: async (
      _parent: unknown,
      args: { input: { teamId: string; userIds: string[]; startsAt?: string | null } },
      context: GraphQLContext,
    ): Promise<{ message?: string | null; success: boolean; team: TeamParent | null }> =>
      runMutationWithReason(async () => {
        await assertCanManageTeam(context.prisma, context, args.input.teamId);
        await setTriageRotation(context.prisma, args.input);
        return {
          success: true as const,
          team: await context.prisma.team.findUniqueOrThrow({ where: { id: args.input.teamId } }),
        };
      }, {
        success: false as const,
        team: null,
      }),
    teamMembershipUpsert: async (
      _parent: unknown,
      args: { input: { email: string; name?: string | null; role: TeamMembershipRole; teamId: string } },
      context: GraphQLContext,
    ): Promise<{ membership: TeamMembershipParent | null; success: boolean }> =>
      runMutationWithReason(async () => {
        await assertCanManageTeam(context.prisma, context, args.input.teamId);
        // Adding an email nobody has used yet is an invite, and follows the
        // invite rules (docs/permissions.md §2.2).
        const email = args.input.email.trim().toLowerCase();
        const known = await context.prisma.user.findUnique({ where: { email }, select: { id: true } });
        if (!known) {
          const viewer = requireAuthentication(context);
          await inviteUser(context.prisma, {
            by: { actorId: viewer.id, actorKind: viewer.actorKind, globalRole: viewer.globalRole },
            email,
            name: args.input.name ?? null,
            role: 'USER',
          });
        }
        const membership = await context.prisma.$transaction(async (transaction) => {
          const user = await upsertTeamMemberUser(transaction, args.input.email, args.input.name ?? null);
          if (user.actorKind !== 'HUMAN') {
            throw createValidationError(TEAM_ROSTER_HUMANS_ONLY_MESSAGE);
          }
          if (user.globalRole === 'GUEST' && args.input.role === 'OWNER') {
            throw createValidationError(GUEST_CANNOT_OWN_TEAM_MESSAGE);
          }
          const existingMembership = await transaction.teamMembership.findUnique({
            where: {
              teamId_userId: {
                teamId: args.input.teamId,
                userId: user.id,
              },
            },
            select: {
              role: true,
              userId: true,
            },
          });

          if (existingMembership?.role === 'OWNER' && args.input.role !== 'OWNER') {
            await assertTeamRetainsOwner(transaction, args.input.teamId, {
              excludedUserId: existingMembership.userId,
              nextRole: args.input.role,
            });
          }

          return transaction.teamMembership.upsert({
            where: {
              teamId_userId: {
                teamId: args.input.teamId,
                userId: user.id,
              },
            },
            create: {
              role: args.input.role,
              teamId: args.input.teamId,
              userId: user.id,
            },
            update: {
              role: args.input.role,
            },
            include: {
              user: true,
            },
          });
        });

        return {
          membership,
          success: true as const,
        };
      }, {
        membership: null,
        success: false as const,
      }),
    teamMembershipRemove: async (
      _parent: unknown,
      args: { input: { teamId: string; userId: string } },
      context: GraphQLContext,
    ): Promise<{ membershipId: string | null; success: boolean }> =>
      runMutationWithReason(async () => {
        await assertCanManageTeam(context.prisma, context, args.input.teamId);
        const membershipId = await context.prisma.$transaction(async (transaction) => {
          const membership = await transaction.teamMembership.findUnique({
            where: {
              teamId_userId: {
                teamId: args.input.teamId,
                userId: args.input.userId,
              },
            },
            select: {
              id: true,
              role: true,
              userId: true,
            },
          });

          if (!membership) {
            throw createNotFoundError(MEMBERSHIP_NOT_FOUND_MESSAGE);
          }

          if (membership.role === 'OWNER') {
            await assertTeamRetainsOwner(transaction, args.input.teamId, {
              excludedUserId: membership.userId,
              nextRole: null,
            });
          }

          await transaction.teamMembership.delete({
            where: {
              teamId_userId: {
                teamId: args.input.teamId,
                userId: args.input.userId,
              },
            },
          });

          return membership.id;
        });

        return {
          membershipId,
          success: true as const,
        };
      }, {
        membershipId: null,
        success: false as const,
      }),
    projectCreate: async (
      _parent: unknown,
      args: { input: CreateProjectInput },
      context: GraphQLContext,
    ): Promise<{ project: ProjectParent | null; success: boolean }> =>
      runMutation(async () => {
        await assertCanWriteTeam(context.prisma, context, args.input.teamId);
        const project = await createProject(context.prisma, args.input);
        const full = await context.prisma.project.findUniqueOrThrow({
          where: { id: project.id },
          include: { lead: true, issues: true },
        });
        return { project: full, success: true as const };
      }, { project: null, success: false as const }),
    projectUpdate: async (
      _parent: unknown,
      args: { id: string; input: UpdateProjectInput },
      context: GraphQLContext,
    ): Promise<{ project: ProjectParent | null; success: boolean }> =>
      runMutation(async () => {
        const existing = await context.prisma.project.findUnique({ where: { id: args.id }, select: { teamId: true } });
        if (!existing) throw createNotFoundError('Project not found.');
        await assertCanWriteTeam(context.prisma, context, existing.teamId);
        await updateProject(context.prisma, args.id, args.input);
        const full = await context.prisma.project.findUniqueOrThrow({
          where: { id: args.id },
          include: { lead: true, issues: true },
        });
        return { project: full, success: true as const };
      }, { project: null, success: false as const }),
    projectDelete: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ projectId: string | null; success: boolean }> =>
      runMutation(async () => {
        const existing = await context.prisma.project.findUnique({ where: { id: args.id }, select: { teamId: true } });
        if (!existing) throw createNotFoundError('Project not found.');
        await assertCanWriteTeam(context.prisma, context, existing.teamId);
        const result = await deleteProject(context.prisma, args.id);
        return { projectId: result.id, success: true as const };
      }, { projectId: null, success: false as const }),
    cycleCreate: async (
      _parent: unknown,
      args: { input: CreateCycleInput },
      context: GraphQLContext,
    ): Promise<{ cycle: CycleParent | null; success: boolean }> =>
      runMutation(async () => {
        await assertCanWriteTeam(context.prisma, context, args.input.teamId);
        const cycle = await createCycle(context.prisma, args.input);
        const full = await context.prisma.cycle.findUniqueOrThrow({
          where: { id: cycle.id },
          include: { issues: true },
        });
        return { cycle: full, success: true as const };
      }, { cycle: null, success: false as const }),
    cycleUpdate: async (
      _parent: unknown,
      args: { id: string; input: UpdateCycleInput },
      context: GraphQLContext,
    ): Promise<{ cycle: CycleParent | null; success: boolean }> =>
      runMutation(async () => {
        const existing = await context.prisma.cycle.findUnique({ where: { id: args.id }, select: { teamId: true } });
        if (!existing) throw createNotFoundError('Cycle not found.');
        await assertCanWriteTeam(context.prisma, context, existing.teamId);
        await updateCycle(context.prisma, args.id, args.input);
        const full = await context.prisma.cycle.findUniqueOrThrow({
          where: { id: args.id },
          include: { issues: true },
        });
        return { cycle: full, success: true as const };
      }, { cycle: null, success: false as const }),
    cycleDelete: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<{ cycleId: string | null; success: boolean }> =>
      runMutation(async () => {
        const existing = await context.prisma.cycle.findUnique({ where: { id: args.id }, select: { teamId: true } });
        if (!existing) throw createNotFoundError('Cycle not found.');
        await assertCanWriteTeam(context.prisma, context, existing.teamId);
        const result = await deleteCycle(context.prisma, args.id);
        return { cycleId: result.id, success: true as const };
      }, { cycleId: null, success: false as const }),
    userUpdate: async (
      _parent: unknown,
      args: { input: { name?: string | null; email?: string | null } },
      context: GraphQLContext,
    ): Promise<{ user: User | null; success: boolean }> => {
      const viewer = requireAuthentication(context);
      return runMutation(async () => {
        const data: Prisma.UserUpdateInput = {};
        if (args.input.name !== undefined && args.input.name !== null) data.name = args.input.name;
        if (args.input.email !== undefined && args.input.email !== null) {
          const targetEmail = args.input.email.trim().toLowerCase();
          const currentUser = await context.prisma.user.findUnique({
            where: { id: viewer.id },
            select: { email: true },
          });
          // The workspace keys people by email, and a sign-in line claims a
          // person by it. Once an identity is linked, the address is the
          // link: changing it would break the link, whichever line signed
          // the person in (INV-1288).
          if (currentUser && currentUser.email !== targetEmail && (await hasLinkedIdentity(context.prisma, viewer.id))) {
            throw createValidationError('Cannot change email for an account linked to a sign-in identity.');
          }
          data.email = targetEmail;
        }
        const user = await context.prisma.user.update({ where: { id: viewer.id }, data });
        return { user, success: true as const };
      }, { user: null, success: false as const });
    },
    savedViewUpsert: async (_parent: unknown, args: { input: { id?: string | null; teamKey: string; name: string; kind: string; visibility?: string | null; stateJson: string } }, context: GraphQLContext) =>
      runMutation(async () => {
        let state: unknown;
        try { state = JSON.parse(args.input.stateJson); } catch { throw createValidationError('stateJson must be valid JSON.'); }
        const view = await upsertSavedView(context, { ...args.input, state });
        return { success: true as const, view: savedViewRecord(view) };
      }, { success: false as const, view: null }),
    issueTimelineStar: async (_parent: unknown, args: { input: { issueId: string; entryKey: string } }, context: GraphQLContext) =>
      runMutation(async () => {
        const result = await starTimelineEntry(context, args.input.issueId, args.input.entryKey);
        return { success: true as const, issueId: result.workId, entryKey: result.entryKey, starred: true, starredAt: result.star.starredAt, starredBy: result.star.starredBy };
      }, { success: false as const }),
    issueTimelineUnstar: async (_parent: unknown, args: { input: { issueId: string; entryKey: string } }, context: GraphQLContext) =>
      runMutation(async () => {
        const result = await unstarTimelineEntry(context, args.input.issueId, args.input.entryKey);
        return { success: true as const, issueId: result.workId, entryKey: result.entryKey, starred: false, starredAt: null, starredBy: null };
      }, { success: false as const }),
    savedViewDelete: async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
      runMutation(async () => ({ success: true as const, id: (await deleteSavedView(context, args.id)) ? args.id : null }), { success: false as const, id: null }),
    fileUpload: async (
      _parent: unknown,
      args: {
        input: {
          filename?: string | null;
          mimeType?: string | null;
          content?: string | null;
          encoding?: string | null;
          mode?: string | null;
          attachmentId?: string | null;
          issueId?: string | null;
        };
      },
      context: GraphQLContext,
    ): Promise<{ attachment: Attachment | null; success: boolean }> => {
      const viewer = requireAuthentication(context);
      return runMutation(async () => {
        if (
          context.authMode === 'extension-token' &&
          ((args.input.mode && args.input.mode.toLowerCase() !== 'create') || args.input.attachmentId || args.input.issueId)
        ) {
          throw createValidationError(EXTENSION_TOKEN_REFUSED_MESSAGE);
        }
        let issueId: string | null = null;
        if (args.input.issueId) {
          const work = await findWorkByIdOrIdentifier(context.prisma, args.input.issueId);
          if (!work) throw createNotFoundError(ISSUE_NOT_FOUND_MESSAGE);
          await assertCanWriteIssue(context.prisma, context, work.id);
          issueId = work.id;
        }
        if (args.input.attachmentId) {
          const target = await context.prisma.attachment.findUnique({ where: { id: args.input.attachmentId } });
          if (!target) throw createValidationError('Attachment not found.');
          if (target.issueId) {
            await assertCanWriteIssue(context.prisma, context, target.issueId);
            if (issueId && issueId !== target.issueId) {
              throw createValidationError('Attachment does not belong to that work item.');
            }
            issueId = target.issueId;
          } else if (target.uploaderId !== viewer.id && viewer.globalRole !== 'ADMIN') {
            throw createValidationError('You may only modify your own standalone uploads.');
          }
        }
        const attachment = await storeUpload(context.prisma, { ...args.input, issueId, uploaderId: viewer.id });
        return { attachment, success: true as const };
      }, { attachment: null, success: false as const });
    },
  },
  Attachment: {
    uploader: (parent: { uploaderId: string }, _args: Record<string, never>, context: GraphQLContext) =>
      context.prisma.user.findUnique({ where: { id: parent.uploaderId } }),
  },
  OpsAuditRecord: {
    byActor: (parent: { byActorId: string | null }, _args: unknown, context: GraphQLContext) =>
      parent.byActorId ? context.prisma.user.findUnique({ where: { id: parent.byActorId } }) : null,
  },
  WorkSchedule: {
    agent: (parent: { agentId: string }, _args: Record<string, never>, context: GraphQLContext) =>
      context.prisma.user.findUniqueOrThrow({ where: { id: parent.agentId } }),
  },
  WorkRunRecord: {
    actor: (parent: { actorId?: string | null }, _args: Record<string, never>, context: GraphQLContext) =>
      parent.actorId ? context.prisma.user.findUnique({ where: { id: parent.actorId } }) : null,
    presence: (parent: { status: WorkRun['status']; lastActivityAt: Date }) => runPresence(parent),
    followups: (parent: { followups?: unknown }) => readRunFollowups(parent.followups),
  },
  Team: {
    viewerCanWrite: (parent: TeamParent, _args: Record<string, never>, context: GraphQLContext): Promise<boolean> =>
      assertCanWriteTeam(context.prisma, context, parent.id).then(() => true, () => false),
    viewerCanManage: (parent: TeamParent, _args: Record<string, never>, context: GraphQLContext): Promise<boolean> =>
      assertCanManageTeam(context.prisma, context, parent.id).then(() => true, () => false),
    viewerIsMember: async (parent: TeamParent, _args: Record<string, never>, context: GraphQLContext): Promise<boolean> =>
      Boolean(context.viewer && await context.prisma.teamMembership.findUnique({
        where: { teamId_userId: { teamId: parent.id, userId: context.viewer.id } },
        select: { id: true },
      })),
    viewerCanJoin: async (parent: TeamParent, _args: Record<string, never>, context: GraphQLContext): Promise<boolean> => {
      const viewer = context.viewer;
      if (!viewer || viewer.actorKind !== 'HUMAN' || viewer.globalRole === 'GUEST') return false;
      if (parent.visibility !== 'PUBLIC' || parent.archivedAt) return false;
      const member = await context.prisma.teamMembership.findUnique({
        where: { teamId_userId: { teamId: parent.id, userId: viewer.id } },
        select: { id: true },
      });
      return !member;
    },
    triageRotation: async (parent: TeamParent, _args: Record<string, never>, context: GraphQLContext) => {
      const rotation = parseRotation((parent as TeamParent & { triageRotation?: Prisma.JsonValue | null }).triageRotation);
      if (!rotation) return null;
      const users = await context.prisma.user.findMany({ where: { id: { in: rotation.userIds } } });
      const byId = new Map(users.map((user) => [user.id, user]));
      return { users: rotation.userIds.map((id) => byId.get(id)).filter(Boolean), startsAt: rotation.startsAt };
    },
    currentTriager: async (parent: TeamParent, _args: Record<string, never>, context: GraphQLContext) => {
      const id = currentTriager((parent as TeamParent & { triageRotation?: Prisma.JsonValue | null }).triageRotation, new Date());
      return id ? context.prisma.user.findUnique({ where: { id } }) : null;
    },
    states: async (
      parent: TeamParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<{ nodes: WorkflowState[] }> => {
      const states =
        parent.states ??
        (await context.prisma.workflowState.findMany({
          where: {
            teamId: parent.id,
          },
        }));

      return {
        nodes: orderWorkflowStates(states),
      };
    },
    memberships: async (
      parent: TeamParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<{ nodes: TeamMembershipParent[] }> => {
      // Every member sees the roster with roles; changing it stays with owners (docs/permissions.md §3).
      const canSee = await canSeeTeamRoster(context.prisma, context, parent.id);

      if (!canSee) {
        return {
          nodes: [],
        };
      }

      return {
        nodes:
          parent.memberships ??
          (await context.prisma.teamMembership.findMany({
            where: {
              teamId: parent.id,
            },
            include: {
              user: true,
            },
            orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
          })),
      };
    },
    issueCount: async (
      parent: TeamParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<number> => {
      return context.prisma.issue.count({
        where: {
          teamId: parent.id,
          commitmentStatus: 'COMMITTED',
        },
      });
    },
  },
  IssueLabel: {
    issueCount: (parent: { id: string }, _args: unknown, context: GraphQLContext): Promise<number> =>
      context.prisma.issue.count({ where: { labels: { some: { id: parent.id } } } }),
  },
  WorkflowState: {
    issueCount: (parent: { id: string }, _args: unknown, context: GraphQLContext): Promise<number> =>
      context.prisma.issue.count({ where: { stateId: parent.id } }),
  },
  WorkspaceSettings: {
    defaultTeams: (parent: { defaultTeamIds: string[] }, _args: Record<string, never>, context: GraphQLContext) =>
      parent.defaultTeamIds.length === 0 ? [] : context.prisma.team.findMany({ where: { id: { in: parent.defaultTeamIds } }, orderBy: { key: 'asc' } }),
  },
  User: {
    accessStatus: async (parent: UserParent, _args: Record<string, never>, context: GraphQLContext): Promise<string> =>
      userAccessStatus(parent, await hasLinkedIdentity(context.prisma, parent.id)),
    invitedAt: (parent: UserParent): Date | null => parent.invitedAt ?? null,
    teamMemberships: async (parent: UserParent, _args: Record<string, never>, context: GraphQLContext) => {
      const readableTeam = buildReadableTeamWhere(context);
      return context.prisma.teamMembership.findMany({
        where: { userId: parent.id, ...(readableTeam ? { team: readableTeam } : {}) },
        include: { team: true, user: true },
        orderBy: { team: { key: 'asc' } },
      });
    },
    isMe: (parent: UserParent, _args: Record<string, never>, context: GraphQLContext): boolean =>
      context.viewer?.id === parent.id,
    emailNotifications: (parent: UserParent, _args: Record<string, never>, context: GraphQLContext): boolean | null => {
      if (context.viewer?.id !== parent.id) return null;
      const prefs = parent.notificationPrefs as { emailNotifications?: unknown } | null;
      return prefs?.emailNotifications !== false;
    },
    globalRole: (parent: UserParent): User['globalRole'] => parent.globalRole,
    actorKind: (parent: UserParent): User['actorKind'] => parent.actorKind,
    successorActor: async (
      parent: UserParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User | null> =>
      parent.successorActorId
        ? context.prisma.user.findUnique({ where: { id: parent.successorActorId } })
        : null,
    owner: async (
      parent: UserParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User | null> =>
      parent.ownerId ? context.prisma.user.findUnique({ where: { id: parent.ownerId } }) : null,
    presence: (parent: UserParent): string => actorPresence(parent.lastSeenAt),
    presenceDetail: (parent: UserParent): string =>
      ACTOR_PRESENCE_COPY[actorPresence(parent.lastSeenAt)],
    credentialCounts: async (
      parent: UserParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<{ active: number; revoked: number }> => {
      if (parent.actorKind === 'HUMAN') return { active: 0, revoked: 0 };
      const [active, revoked] = await Promise.all([
        context.prisma.agentCredential.count({ where: { userId: parent.id, revokedAt: null } }),
        context.prisma.agentCredential.count({ where: { userId: parent.id, revokedAt: { not: null } } }),
      ]);
      return { active, revoked };
    },
  },
  WorkClaimRecord: {
    id: (parent: WorkClaimParent): string => parent.id,
    actor: async (
      parent: WorkClaimParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User> =>
      parent.actor ??
      context.prisma.user.findUniqueOrThrow({
        where: { id: parent.actorId },
      }),
  },
  WorkGraph: {
    timeline: (parent: ProjectWorkGraph, _args: Record<string, never>, context: GraphQLContext) =>
      loadWorkTimelines(
        context.prisma,
        parent.nodes.map((node) => ({
          id: node.id,
          stateId: node.stateId,
          commitmentStatus: node.commitmentStatus,
          updatedAt: node.updatedAt,
        })),
      ),
    cycles: (parent: ProjectWorkGraph, _args: Record<string, never>, context: GraphQLContext) => {
      const teamId = parent.root?.teamId ?? parent.nodes[0]?.teamId;
      return teamId
        ? context.prisma.cycle.findMany({ where: { teamId }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }] })
        : [];
    },
  },
  WorkLink: {
    from: async (
      parent: WorkLinkParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<Issue> =>
      parent.from ??
      context.prisma.issue.findUniqueOrThrow({
        where: {
          id: parent.fromId,
        },
      }),
    to: async (
      parent: WorkLinkParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<Issue> =>
      parent.to ??
      context.prisma.issue.findUniqueOrThrow({
        where: {
          id: parent.toId,
        },
      }),
  },
  TeamMembership: {
    team: (parent: TeamMembershipParent & { team?: Team | null }, _args: Record<string, never>, context: GraphQLContext) =>
      parent.team ?? context.prisma.team.findUniqueOrThrow({ where: { id: parent.teamId } }),
    user: async (
      parent: TeamMembershipParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User> =>
      parent.user ??
      context.prisma.user.findUniqueOrThrow({
        where: {
          id: parent.userId,
        },
      }),
  },
  AgentCredentialRecord: {
    issuedBy: async (
      parent: AgentCredentialParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User | null> =>
      parent.issuedById ? context.prisma.user.findUnique({ where: { id: parent.issuedById } }) : null,
    user: async (
      parent: AgentCredentialParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User> =>
      parent.user ??
      context.prisma.user.findUniqueOrThrow({
        where: {
          id: parent.userId,
        },
      }),
  },
  Comment: {
    user: async (
      parent: CommentParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User | null> =>
      parent.user ??
      context.prisma.user.findUnique({
        where: {
          id: parent.userId,
        },
      }),
    replies: async (
      parent: CommentParent,
      args: { first?: number | null },
      context: GraphQLContext,
    ): Promise<Comment[]> =>
      context.prisma.comment.findMany({
        where: { parentCommentId: parent.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        ...(args.first === undefined || args.first === null
          ? {}
          : { take: clampConnectionFirst(args.first, MAX_COMMENTS_CONNECTION_FIRST) }),
      }),
    mentions: async (
      parent: CommentParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<Array<{ actor: User; createdAt: Date; id: string }>> => {
      const mentions = await context.prisma.commentMention.findMany({
        where: { commentId: parent.id },
        include: { actor: true },
        orderBy: { createdAt: 'asc' },
      });
      return mentions.map((mention) => ({
        actor: mention.actor,
        createdAt: mention.createdAt,
        id: mention.id,
      }));
    },
  },
  Issue: {
    previousIdentifiers: (parent: IssueParent, _args: unknown, context: GraphQLContext): Promise<string[]> =>
      loadPreviousIdentifiers(context.prisma, parent.id),
    viewerCanWrite: (parent: IssueParent, _args: unknown, context: GraphQLContext): Promise<boolean> =>
      assertCanWriteIssue(context.prisma, context, parent.id).then(() => true, () => false),
    commitBlockers: (parent: IssueParent, _args: unknown, context: GraphQLContext) => commitBlockers(context.prisma, parent),
    hasPendingDeliveryChange: async (parent: IssueParent, _args: unknown, context: GraphQLContext) => (await context.prisma.deliveryChangeSet.count({ where: { workId: parent.id, status: 'PENDING' } })) > 0,
    supersededBy: async (parent: IssueParent, _args: unknown, context: GraphQLContext) => parent.supersededById ? context.prisma.issue.findFirst({ where: { AND: [{ id: parent.supersededById }, buildReadableIssueWhere(context) ?? {}] } }) : null,
    priority: (parent: IssueParent): number => parent.priority,
    state: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<WorkflowState> =>
      parent.state ??
      context.prisma.workflowState.findUniqueOrThrow({
        where: {
          id: parent.stateId,
        },
      }),
    labels: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<{ nodes: IssueLabel[] }> => ({
      nodes:
        parent.labels ??
        (await context.prisma.issueLabel.findMany({
          where: {
            issues: {
              some: {
                id: parent.id,
              },
            },
          },
          orderBy: {
            name: 'asc',
          },
        })),
    }),
    assignee: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User | null> => {
      if (!parent.assigneeId) {
        return null;
      }

      return (
        parent.assignee ??
        context.prisma.user.findUnique({
          where: {
            id: parent.assigneeId,
          },
        })
      );
    },
    parent: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<Issue | null> => {
      if (!parent.parentId) {
        return null;
      }

      return (
        parent.parent ??
        context.prisma.issue.findUnique({
          where: {
            id: parent.parentId,
          },
        })
      );
    },
    children: async (
      parent: IssueParent,
      args: { commitmentStatus?: CommitmentStatus | null },
      context: GraphQLContext,
    ): Promise<{ nodes: Issue[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } }> => {
      const nodes =
        (parent.children && (args.commitmentStatus
          ? parent.children.filter((child) => child.commitmentStatus === args.commitmentStatus)
          : parent.children)) ??
        (await context.prisma.issue.findMany({
          where: {
            parentId: parent.id,
            ...(args.commitmentStatus ? { commitmentStatus: args.commitmentStatus } : {}),
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }));

      return {
        nodes,
        pageInfo: buildPageInfo(nodes, false),
      };
    },
    team: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<Team> =>
      parent.team ??
      context.prisma.team.findUniqueOrThrow({
        where: {
          id: parent.teamId,
        },
      }),
    project: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<Project | null> => {
      if (!parent.projectId) return null;
      return parent.project ?? context.prisma.project.findUnique({ where: { id: parent.projectId } });
    },
    links: async (
      parent: IssueParent,
      args: { type?: WorkLinkType | null },
      context: GraphQLContext,
    ): Promise<{ nodes: WorkLink[] }> => ({
      nodes: await listIncidentLinks(context.prisma, parent.id, args.type),
    }),
    dependencyHints: (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext): Promise<string[]> =>
      dependencyHints(context.prisma, { id: parent.id, teamId: parent.teamId, texts: mentionTexts(parent) }),
    contractDigest: (parent: IssueParent) => snapshotContract(parent).contractRevision,
    rejectionReason: async (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      if (parent.commitmentStatus !== 'REJECTED') return null;
      const audit = await context.prisma.workAudit.findFirst({
        where: { workId: parent.id, revision: { lte: parent.revision }, after: { path: ['commitmentStatus'], equals: 'REJECTED' } },
        orderBy: [{ revision: 'desc' }, { createdAt: 'desc' }],
        select: { reason: true },
      });
      return audit?.reason ?? null;
    },
    attributes: async (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      if (parent.attributes !== undefined) return readAttributes(parent.attributes);
      const row = await context.prisma.issue.findUnique({ where: { id: parent.id }, select: { attributes: true } });
      return readAttributes(row?.attributes);
    },
    fieldDefinitions: async (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      const definitions = await resolveDefinitionsFor(context.prisma, {
        id: parent.id, teamId: parent.teamId, kind: parent.kind, parentId: parent.parentId ?? null,
        typeName: await typeNameOf(context.prisma, parent.id),
      });
      return definitions.map(fieldDefinitionToGraphQL);
    },
    schedule: (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) =>
      context.prisma.workSchedule.findUnique({ where: { workId: parent.id } }),
    autonomy: async (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      const view = await loadAutonomyFor(context.prisma, { id: parent.id, teamId: parent.teamId, kind: parent.kind, parentId: parent.parentId ?? null }, context.viewer ? { id: context.viewer.id, actorKind: context.viewer.actorKind } : null);
      return autonomyToGraphQL(view);
    },
    autoAccept: async (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      const evaluation = await context.prisma.workAutoAcceptEvaluation.findFirst({
        where: { workId: parent.id, signals: { path: ['source'], equals: BUG_GATE_SOURCE } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return evaluation ? { outcome: evaluation.outcome, tier: evaluation.tier, reasons: evaluation.reasons, createdAt: evaluation.createdAt, accepted: evaluation.outcome === 'ACCEPTED' } : null;
    },
    reviewWait: async (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      if (parent.commitmentStatus !== 'COMMITTED') return null;
      const wait = (await loadReviewWaits(context.prisma, [parent.id])).get(parent.id);
      return wait ? { ...wait, since: wait.since.toISOString() } : null;
    },
    reviewDelivery: (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      if (parent.commitmentStatus !== 'COMMITTED') return null;
      let batcher = REVIEW_DELIVERY_BATCHERS.get(context);
      if (!batcher) {
        batcher = reviewDeliveryBatcher(context.prisma);
        REVIEW_DELIVERY_BATCHERS.set(context, batcher);
      }
      return batcher(parent.id);
    },
    attachments: (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      let batcher = ATTACHMENT_BATCHERS.get(context);
      if (!batcher) {
        batcher = attachmentBatcher(context.prisma);
        ATTACHMENT_BATCHERS.set(context, batcher);
      }
      return batcher(parent.id);
    },
    followUpDeadline: async (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      if (parent.commitmentStatus !== 'COMMITTED' || parent.kind !== 'ISSUE') return null;
      // Batched by list reads: no link to an incident, no query.
      if (parent.outgoingLinks && parent.outgoingLinks.length === 0) return null;
      const deadline = (await loadFollowUpDeadlines(context.prisma, [parent.id])).get(parent.id);
      if (!deadline) return null;
      const incidents = await context.prisma.issue.findMany({ where: { id: { in: deadline.incidentIds }, ...buildReadableIssueWhere(context) } });
      const order = new Map(deadline.incidentIds.map((id, index) => [id, index]));
      return {
        status: deadline.status,
        budgetHours: Math.round(deadline.budgetMs / 3_600_000),
        elapsedMs: deadline.elapsedMs,
        remainingMs: deadline.remainingMs,
        dueAt: deadline.dueAt?.toISOString() ?? null,
        startedAt: deadline.startedAt.toISOString(),
        incidents: incidents.sort((a, b) => order.get(a.id)! - order.get(b.id)!),
      };
    },
    workProject: (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      let batcher = WORK_PROJECT_BATCHERS.get(context);
      if (!batcher) {
        batcher = workProjectBatcher(context.prisma, buildReadableIssueWhere(context));
        WORK_PROJECT_BATCHERS.set(context, batcher);
      }
      return batcher({ id: parent.id, kind: parent.kind, parentId: parent.parentId ?? null });
    },
    pullRequests: (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      let batcher = PULL_REQUEST_BATCHERS.get(context);
      if (!batcher) {
        batcher = pullRequestBatcher(context.prisma);
        PULL_REQUEST_BATCHERS.set(context, batcher);
      }
      return batcher({ id: parent.id, repository: parent.repository ?? null, repositoryProvider: parent.repositoryProvider ?? null, repositoryHost: parent.repositoryHost ?? null });
    },
    bugSla: async (parent: IssueParent, _args: Record<string, never>, context: GraphQLContext) => {
      if (parent.commitmentStatus !== 'COMMITTED') return null;
      // Labels are usually loaded with the issue: skip non-bugs without a query.
      if (parent.labels && !parent.labels.some((label) => label.name.toLowerCase() === BUG_LABEL_NAME.toLowerCase())) return null;
      const sla = (await loadBugSlas(context.prisma, [parent.id])).get(parent.id);
      if (!sla) return null;
      return {
        status: sla.status,
        budgetHours: Math.round(sla.budgetMs / 3_600_000),
        elapsedMs: sla.elapsedMs,
        remainingMs: sla.remainingMs,
        dueAt: sla.dueAt?.toISOString() ?? null,
        startedAt: sla.startedAt.toISOString(),
      };
    },
    openBlockers: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<Issue[]> => {
      const query = buildOpenBlockerLinkQuery(buildReadableIssueWhere(context));
      const links = parent.deliveryRootId
        ? await context.prisma.workLink.findMany({ where: { toId: parent.id, type: 'BLOCKS', from: buildReadableIssueWhere(context) ?? {} }, include: { from: true } })
        : parent.incomingLinks ?? await context.prisma.workLink.findMany({ ...query, where: { ...query.where, toId: parent.id } });
      if (!parent.deliveryRootId) return links.flatMap((link) => link.from ? [link.from] : []);
      const blocked = [];
      for (const link of links) if (link.from && await deliveryLinkBlocks(context.prisma, { fromId: link.from.id, toId: parent.id })) blocked.push(link.from);
      return blocked;
    },
    pendingContractAmendment: (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<ContractAmendment | null> =>
      context.prisma.contractAmendment.findFirst({
        where: { status: 'PENDING', workId: parent.id },
        orderBy: { createdAt: 'desc' },
      }),
    claim: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<WorkClaimParent | null> =>
      context.prisma.workClaim.findUnique({
        where: { workId: parent.id },
        include: { actor: true },
      }),
    cycle: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<Cycle | null> => {
      if (!parent.cycleId) return null;
      return parent.cycle ?? context.prisma.cycle.findUnique({ where: { id: parent.cycleId } });
    },
    projectId: (parent: IssueParent): string | null => parent.projectId,
    cycleId: (parent: IssueParent): string | null => parent.cycleId,
    comments: async (
      parent: IssueParent,
      args: {
        after?: string | null;
        first?: number;
        orderBy?: CommentOrderByInput;
        rootsOnly?: boolean | null;
      },
      context: GraphQLContext,
    ): Promise<{ nodes: Comment[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } }> => {
      const first = args.first === undefined
        ? undefined
        : clampConnectionFirst(args.first, MAX_COMMENTS_CONNECTION_FIRST);

      if (
        parent.comments &&
        (args.after === undefined || args.after === null) &&
        !args.rootsOnly &&
        isDefaultCommentOrder(args.orderBy)
      ) {
        const nodes = first === undefined ? parent.comments : parent.comments.slice(0, first);

        return {
          nodes,
          pageInfo: buildPageInfo(nodes, first !== undefined && parent.comments.length > first),
        };
      }

      const comments = await context.prisma.comment.findMany({
        where: buildCommentWhere(parent.id, args.after, args.rootsOnly),
        orderBy: buildCommentOrderBy(args.orderBy),
        ...(first === undefined ? {} : { take: first + 1 }),
      });
      const nodes = first === undefined ? comments : comments.slice(0, first);

      return {
        nodes,
        pageInfo: buildPageInfo(nodes, first !== undefined && comments.length > first),
      };
    },
    proposedByActor: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User | null> => {
      const provenance = await findWorkProvenance(context.prisma, parent.id);
      return provenance.actor;
    },
    provenance: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<WorkProvenanceResult> => {
      const provenance = await findWorkProvenance(context.prisma, parent.id);
      return { ...provenance, source: parent.source ?? null };
    },
    shares: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<WorkShareParent[]> => {
      if (parent.kind !== 'PROJECT') return [];
      const canManage = await assertCanManageTeam(context.prisma, context, parent.teamId).then(() => true, () => false);
      return canManage ? listWorkShares(context.prisma, parent.id) : [];
    },
    viewerCanShare: async (
      parent: IssueParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<boolean> =>
      parent.kind === 'PROJECT'
        && assertCanManageTeam(context.prisma, context, parent.teamId).then(() => true, () => false),
    agentRequests: async (
      parent: IssueParent,
      args: { first?: number | null },
      context: GraphQLContext,
    ): Promise<AgentRequestParent[]> => {
      // Newest first, so a fresh hand-off on a busy work item is never hidden
      // behind the cap (INV-597 follow-up). Then every chain touched is
      // completed: a hop without its root is unreadable, and a chain has at
      // most MAX_HANDOFF_HOPS hops, so the overshoot is bounded.
      const newest = await context.prisma.agentRequest.findMany({
        where: { workId: parent.id },
        orderBy: [{ createdAt: 'desc' }],
        take: args.first === undefined || args.first === null
          ? MAX_AGENT_REQUESTS_CONNECTION_FIRST
          : clampConnectionFirst(args.first, MAX_AGENT_REQUESTS_CONNECTION_FIRST),
      });
      const roots = [...new Set(newest.map((request) => request.rootRequestId ?? request.id))];
      const rest = roots.length === 0
        ? []
        : await context.prisma.agentRequest.findMany({
          where: {
            id: { notIn: newest.map((request) => request.id) },
            workId: parent.id,
            OR: [{ id: { in: roots } }, { rootRequestId: { in: roots } }],
          },
        });
      return [...newest, ...rest].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    },
  },
  WorkAuditRecord: {
    receipt: async (
      parent: { id: string },
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<DecisionReceipt | null> =>
      context.prisma.decisionReceipt.findUnique({ where: { auditId: parent.id } }),
  },
  DecisionReceiptRecord: {
    actor: async (
      parent: DecisionReceipt,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User> => context.prisma.user.findUniqueOrThrow({ where: { id: parent.actorId } }),
    evidence: (parent: DecisionReceipt): unknown[] => (Array.isArray(parent.evidence) ? parent.evidence : []),
    inputs: (parent: DecisionReceipt): unknown[] => (Array.isArray(parent.inputs) ? parent.inputs : []),
  },
  AgentRequest: {
    handoff: (parent: AgentRequestParent) => readHandoff(parent.handoff),
    state: (parent: AgentRequestParent): string => toWireState(parent.state),
    presence: (parent: AgentRequestParent): string => agentRequestPresence(parent),
    presenceDetail: (parent: AgentRequestParent): string =>
      PRESENCE_COPY[agentRequestPresence(parent)],
    targetActor: async (
      parent: AgentRequestParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User> =>
      context.prisma.user.findUniqueOrThrow({ where: { id: parent.targetActorId } }),
    requestedByActor: async (
      parent: AgentRequestParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User> =>
      context.prisma.user.findUniqueOrThrow({ where: { id: parent.requestedByActorId } }),
    successorActor: async (
      parent: AgentRequestParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User | null> => {
      const target = await context.prisma.user.findUnique({
        where: { id: parent.targetActorId },
        select: { successorActorId: true },
      });
      if (!target?.successorActorId) {
        return null;
      }
      return context.prisma.user.findUnique({ where: { id: target.successorActorId } });
    },
  },
  Project: {
    lead: async (
      parent: ProjectParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<User | null> => {
      if (!parent.leadId) return null;
      return parent.lead ?? context.prisma.user.findUnique({ where: { id: parent.leadId } });
    },
    team: async (
      parent: ProjectParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<Team> =>
      parent.team ?? context.prisma.team.findUniqueOrThrow({ where: { id: parent.teamId } }),
    issues: async (
      parent: ProjectParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<{ nodes: Issue[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } }> => {
      const nodes = parent.issues ?? await context.prisma.issue.findMany({
        where: { projectId: parent.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return { nodes, pageInfo: buildPageInfo(nodes, false) };
    },
  },
  Cycle: {
    team: async (
      parent: CycleParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<Team> =>
      parent.team ?? context.prisma.team.findUniqueOrThrow({ where: { id: parent.teamId } }),
    issues: async (
      parent: CycleParent,
      _args: Record<string, never>,
      context: GraphQLContext,
    ): Promise<{ nodes: Issue[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } }> => {
      const nodes = parent.issues ?? await context.prisma.issue.findMany({
        where: { cycleId: parent.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return { nodes, pageInfo: buildPageInfo(nodes, false) };
    },
  },
};

/** GraphQL shape of a timeline entry: the star is flattened onto the entry. */
function timelineEntryRecord(entry: TimelineEntry) {
  const { star, ...rest } = entry;
  return { ...rest, starred: star !== null, starredAt: star?.starredAt ?? null, starredBy: star?.starredBy ?? null };
}

/** GraphQL shape of a saved view: the state travels as JSON text. */
function savedViewRecord(view: SavedView) {
  return { ...view, stateJson: JSON.stringify(view.state) };
}

/** Where a write came from, for the audit: the Capture extension is its own surface (INV-1145). */
function surfaceOf(context: GraphQLContext): string {
  return context.authMode === 'extension-token' ? 'extension' : 'graphql';
}

/**
 * The signed-in person, in the browser: connecting or disconnecting the
 * extension is never done by an agent, the static token, or the extension itself.
 */
function requireSessionPerson(context: GraphQLContext) {
  const viewer = requireAuthentication(context);
  // The browser session, or the static operator token acting for a named person (local and e2e).
  if ((context.authMode !== 'session' && context.authMode !== 'token') || viewer.actorKind !== 'HUMAN') throw createValidationError(EXTENSION_TOKEN_HUMAN_ONLY_MESSAGE);
  return viewer;
}

export function createGraphQLSchema(_prisma: PrismaClient) {
  return makeExecutableSchema({
    typeDefs,
    resolvers,
  });
}

async function getIssueById(prisma: PrismaClient, id: string): Promise<IssueParent> {
  return prisma.issue.findUniqueOrThrow({
    where: {
      id,
    },
    include: buildIssueDetailInclude(),
  });
}

// ISO week starts on Monday; buckets are keyed by the UTC date of that Monday.
function startOfUtcWeek(date: Date): Date {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return start;
}

function buildBugWeekBuckets(): Map<string, number> {
  const buckets = new Map<string, number>();
  const currentWeek = startOfUtcWeek(new Date());
  for (let offset = BUG_TREND_WEEKS - 1; offset >= 0; offset -= 1) {
    const weekStart = new Date(currentWeek.getTime() - offset * 7 * MS_PER_DAY);
    buckets.set(weekStart.toISOString().slice(0, 10), 0);
  }
  return buckets;
}

async function resolveTeamByIdOrKey(prisma: PrismaClient, idOrKey: string): Promise<Team | null> {
  try {
    const byId = await prisma.team.findUnique({ where: { id: idOrKey } });
    if (byId) return byId;
  } catch {
    // Non-UUID values fall through to key lookup.
  }
  return prisma.team.findUnique({ where: { key: idOrKey } });
}

// Webhook scope gate (Linear parity: only workspace admins manage webhooks).
// Team-scoped subscriptions need team OWNER; global (all-teams) ones need a
// global ADMIN or trusted system caller.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The agent a push channel is for, by handle or id; only agents can be pushed to (INV-992). */
async function resolveWebhookAgentId(prisma: PrismaClient, agent: string): Promise<string> {
  const user = await prisma.user.findFirst({
    where: { actorKind: 'AGENT', deactivatedAt: null, OR: [{ handle: agent.replace(/^@/, '') }, ...(UUID_PATTERN.test(agent) ? [{ id: agent }] : [])] },
    select: { id: true },
  });
  if (!user) throw createValidationError(WEBHOOK_AGENT_NOT_FOUND_MESSAGE);
  return user.id;
}

async function resolveWebhookTeamId(context: GraphQLContext, team: string | null): Promise<string | null> {
  if (!team) {
    if (context.isTrustedSystem || context.viewer?.globalRole === 'ADMIN') {
      return null;
    }
    throw createValidationError(TEAM_MANAGE_FORBIDDEN_MESSAGE);
  }
  const record = await resolveTeamByIdOrKey(context.prisma, team);
  if (!record) throw createNotFoundError(TEAM_NOT_FOUND_MESSAGE);
  await assertCanManageTeam(context.prisma, context, record.id);
  return record.id;
}

/** Webhook changes go on the ops audit (INV-796); the secret never does. */
async function auditWebhook(
  context: GraphQLContext,
  action: string,
  subscription: WebhookSubscription,
  details: Record<string, unknown> = {},
): Promise<void> {
  await recordOpsAudit(context.prisma, {
    action,
    subject: subscription.label ? `${subscription.label} (${subscription.url})` : subscription.url,
    byActorId: context.viewer?.id ?? null,
    details: { subscriptionId: subscription.id, teamId: subscription.teamId, ...details } as Prisma.InputJsonValue,
  });
}

async function requireWebhookSubscription(
  context: GraphQLContext,
  id: string,
): Promise<WebhookSubscription> {
  let subscription: WebhookSubscription | null = null;
  try {
    subscription = await context.prisma.webhookSubscription.findUnique({ where: { id } });
  } catch {
    subscription = null;
  }
  if (!subscription) throw createNotFoundError(WEBHOOK_NOT_FOUND_MESSAGE);
  await resolveWebhookTeamId(context, subscription.teamId);
  return subscription;
}

function normalizeWebhookUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw createValidationError(WEBHOOK_URL_INVALID_MESSAGE);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw createValidationError(WEBHOOK_URL_INVALID_MESSAGE);
  }
  return parsed.toString();
}

function normalizeWebhookFilterQuery(filterQuery: string | null): string | null {
  const trimmed = filterQuery?.trim() || null;
  if (trimmed) {
    // Fail creation/update fast on malformed filters instead of silently
    // dropping every delivery later.
    const parsed = parseIqlOrThrow(trimmed);
    // A delivery sees one work row. neighbourhood: would match nothing, and
    // -neighbourhood: would match everything (INV-1758).
    if (parsed.terms.some((term) => term.field === 'neighbourhood')) {
      throw createValidationError(WEBHOOK_NEIGHBOURHOOD_FILTER_MESSAGE);
    }
  }
  return trimmed;
}

function normalizeWebhookEventTypes(eventTypes: string[] | null): string[] {
  if (!eventTypes || eventTypes.length === 0) {
    return [];
  }
  const normalized = [...new Set(eventTypes.map((type) => type.trim()).filter(Boolean))];
  const unknown = normalized.filter((type) => !(WORK_EVENT_TYPES as readonly string[]).includes(type));
  if (unknown.length > 0) {
    throw createValidationError(WEBHOOK_EVENT_TYPE_INVALID_MESSAGE);
  }
  return normalized;
}

function buildTeamWhere(filter: TeamFilterInput | null | undefined) {
  const key = filter?.key?.eq;

  if (key === undefined || key === null) {
    return undefined;
  }

  return {
    key,
  };
}

function buildIssueLabelWhere(filter: IssueLabelFilterInput | null | undefined) {
  const name = filter?.name?.eq;

  if (name === undefined || name === null) {
    return undefined;
  }

  return {
    name,
  };
}

function combineTeamWhere(
  left: Prisma.TeamWhereInput | undefined,
  right: Prisma.TeamWhereInput | undefined,
): Prisma.TeamWhereInput | undefined {
  if (!left) {
    return right;
  }

  if (!right) {
    return left;
  }

  return {
    AND: [left, right],
  };
}

function serializeDateTime(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === 'string') {
    return parseDateTime(value).toISOString();
  }

  throw new TypeError('DateTime values must be Date instances or ISO 8601 strings.');
}

function clampConnectionFirst(requestedFirst: number, maxFirst: number): number {
  if (!Number.isFinite(requestedFirst) || requestedFirst < 1) {
    return 1;
  }

  return Math.min(Math.trunc(requestedFirst), maxFirst);
}

function parseDateTime(value: string): Date {
  const parsedValue = new Date(value);

  if (Number.isNaN(parsedValue.getTime())) {
    throw new TypeError('DateTime values must be provided as ISO 8601 strings.');
  }

  return parsedValue;
}

function buildCommentOrderBy(
  orderBy: CommentOrderByInput | null | undefined,
): Prisma.CommentOrderByWithRelationInput[] {
  if (orderBy === undefined || orderBy === null || orderBy === 'createdAt') {
    return COMMENT_ORDER_BY.slice();
  }

  return COMMENT_ORDER_BY.slice();
}

function isDefaultCommentOrder(orderBy: CommentOrderByInput | null | undefined): boolean {
  return orderBy === undefined || orderBy === null || orderBy === 'createdAt';
}

function encodeCursor(entity: { createdAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: entity.createdAt.toISOString(),
      id: entity.id,
    } satisfies CursorPayload),
    'utf8',
  ).toString('base64url');
}

function decodeCursor(after: string): CursorPayload {
  const parsed = JSON.parse(Buffer.from(after, 'base64url').toString('utf8')) as Partial<CursorPayload>;

  if (typeof parsed.createdAt !== 'string' || typeof parsed.id !== 'string') {
    throw new TypeError('Invalid cursor payload.');
  }

  return {
    createdAt: parsed.createdAt,
    id: parsed.id,
  };
}

function buildPageInfo(
  nodes: Array<{ createdAt: Date; id: string }>,
  hasNextPage: boolean,
): { endCursor: string | null; hasNextPage: boolean } {
  const lastNode = nodes[nodes.length - 1];

  return {
    hasNextPage,
    endCursor: lastNode ? encodeCursor(lastNode) : null,
  };
}

function combineIssueWhere(
  left: Prisma.IssueWhereInput | undefined,
  right: Prisma.IssueWhereInput | undefined,
): Prisma.IssueWhereInput | undefined {
  if (!left) {
    return right;
  }

  if (!right) {
    return left;
  }

  return {
    AND: [left, right],
  };
}

function buildIssueCursorWhere(after: string | null | undefined): Prisma.IssueWhereInput | undefined {
  if (!after) {
    return undefined;
  }

  const cursor = decodeCursor(after);
  const createdAt = parseDateTime(cursor.createdAt);

  return {
    OR: [
      {
        createdAt: {
          lt: createdAt,
        },
      },
      {
        createdAt,
        id: {
          lt: cursor.id,
        },
      },
    ],
  };
}

function buildCommentWhere(
  issueId: string,
  after: string | null | undefined,
  rootsOnly: boolean | null | undefined = false,
): Prisma.CommentWhereInput {
  // A work item carries several threads (INV-561); `rootsOnly` lists the
  // threads rather than every comment across all of them.
  const threadFilter: Prisma.CommentWhereInput = rootsOnly ? { parentCommentId: null } : {};

  if (!after) {
    return {
      issueId,
      ...threadFilter,
    };
  }

  const cursor = decodeCursor(after);
  const createdAt = parseDateTime(cursor.createdAt);

  return {
    issueId,
    ...threadFilter,
    OR: [
      {
        createdAt: {
          gt: createdAt,
        },
      },
      {
        createdAt,
        id: {
          gt: cursor.id,
        },
      },
    ],
  };
}

/**
 * Every refusal carries its exposed reason in `message` (INV-795): a client
 * that gets a bare `success: false` cannot tell a person what to fix.
 */
async function runMutation<TResult extends { success: true }, TFallback extends { success: false }>(
  operation: () => Promise<TResult>,
  fallback: TFallback,
): Promise<TResult | (TFallback & { message: string | null })> {
  return runMutationWithReason(operation, fallback);
}

/**
 * `runMutation`, but a refusal carries the exposed reason in `message` so a
 * caller editing the work graph can say why (cycle, unknown work, hierarchy
 * rule) instead of a bare `success: false` (INV-679).
 */
/** The work item an amendment belongs to, for the write check before deciding it. */
async function amendmentWorkId(prisma: DatabaseClient, amendmentId: string): Promise<string> {
  const amendment = await prisma.contractAmendment.findUnique({ where: { id: amendmentId }, select: { workId: true } });
  if (!amendment) throw createNotFoundError(CONTRACT_AMENDMENT_NOT_FOUND_MESSAGE);
  return amendment.workId;
}

async function runMutationWithReason<TResult extends { success: true }, TFallback extends { success: false }>(
  operation: () => Promise<TResult>,
  fallback: TFallback,
): Promise<TResult | (TFallback & { message: string | null; next?: RefusalNext | null })> {
  try {
    return await operation();
  } catch (error) {
    const exposedError = getExposedError(error);
    if (exposedError?.extensions.code === 'FORBIDDEN') {
      throw exposedError;
    }
    if (exposedError || isPrismaInvalidInputError(error)) {
      // The step a person can take instead, when the refusal names one (INV-1535).
      return { ...fallback, message: exposedError?.message ?? null, next: refusalNext(exposedError) };
    }
    throw error;
  }
}

async function workflowStateTeamId(prisma: DatabaseClient, stateId: string): Promise<string> {
  const state = await prisma.workflowState.findUnique({ where: { id: stateId }, select: { teamId: true } });
  if (!state) throw createNotFoundError(WORKFLOW_STATE_NOT_FOUND_MESSAGE);
  return state.teamId;
}

async function upsertTeamMemberUser(
  prisma: DatabaseClient,
  email: string,
  name: string | null,
): Promise<User> {
  const normalizedEmail = email.trim().toLowerCase();

  return prisma.user.upsert({
    where: {
      email: normalizedEmail,
    },
    create: {
      email: normalizedEmail,
      name: name?.trim() || fallbackUserName(normalizedEmail),
    },
    update: {},
  });
}

async function canManageTeamMemberships(
  prisma: DatabaseClient,
  context: GraphQLContext,
  teamId: string,
): Promise<boolean> {
  if (context.isTrustedSystem || context.viewer?.globalRole === 'ADMIN') {
    return true;
  }

  if (!context.viewer) {
    return false;
  }

  const membership = await prisma.teamMembership.findUnique({
    where: {
      teamId_userId: {
        teamId,
        userId: context.viewer.id,
      },
    },
    select: {
      role: true,
    },
  });

  return membership?.role === 'OWNER';
}

async function assertTeamRetainsOwner(
  prisma: DatabaseClient,
  teamId: string,
  options: { excludedUserId?: string; nextRole?: TeamMembershipRole | null },
): Promise<void> {
  const ownerCount = await prisma.teamMembership.count({
    where: {
      teamId,
      role: 'OWNER',
      ...(options.excludedUserId ? { userId: { not: options.excludedUserId } } : {}),
    },
  });

  if (ownerCount > 0 || options.nextRole === 'OWNER') {
    return;
  }

  throw createValidationError(TEAM_OWNER_REQUIRED_MESSAGE);
}

function fallbackUserName(email: string): string {
  const localPart = email.split('@')[0]?.trim();

  return localPart || email;
}

function getRequestedIssueConnectionFields(info: GraphQLResolveInfo): Set<string> {
  const fieldNames = new Set<string>();

  for (const fieldNode of info.fieldNodes) {
    collectIssueConnectionFieldNames(fieldNode.selectionSet, info.fragments, fieldNames, false);
  }

  return fieldNames;
}

function collectIssueConnectionFieldNames(
  selectionSet: SelectionSetNode | undefined,
  fragments: Record<string, FragmentDefinitionNode>,
  fieldNames: Set<string>,
  insideNodes: boolean,
): void {
  if (!selectionSet) {
    return;
  }

  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      collectIssueConnectionFieldName(selection, fragments, fieldNames, insideNodes);
      continue;
    }

    if (selection.kind === Kind.INLINE_FRAGMENT) {
      collectIssueConnectionFieldNames(selection.selectionSet, fragments, fieldNames, insideNodes);
      continue;
    }

    if (selection.kind === Kind.FRAGMENT_SPREAD) {
      collectIssueConnectionFieldNames(
        fragments[selection.name.value]?.selectionSet,
        fragments,
        fieldNames,
        insideNodes,
      );
    }
  }
}

function collectIssueConnectionFieldName(
  field: FieldNode,
  fragments: Record<string, FragmentDefinitionNode>,
  fieldNames: Set<string>,
  insideNodes: boolean,
): void {
  if (insideNodes) {
    fieldNames.add(field.name.value);
    return;
  }

  if (field.name.value === 'nodes') {
    collectIssueConnectionFieldNames(field.selectionSet, fragments, fieldNames, true);
    return;
  }

  collectIssueConnectionFieldNames(field.selectionSet, fragments, fieldNames, false);
}

function assertWorkspaceAdmin(context: GraphQLContext): void {
  if (context.isTrustedSystem) return;
  if (context.viewer?.actorKind !== 'HUMAN' || context.viewer.globalRole !== 'ADMIN') {
    throw createValidationError('Only a workspace Admin sets the workspace autonomy policy (INV-1488).');
  }
}

/** The GraphQL `AgentTrust` object for one agent: level (OBSERVE when no row), allowed actions, 30-day metrics and advice (INV-1490). */
async function agentTrustView(prisma: GraphQLContext['prisma'], actorId: string) {
  const [row, metrics] = await Promise.all([readAgentTrust(prisma, actorId), loadAgentTrustMetrics(prisma, actorId)]);
  const level: AgentTrustLevel = row?.level ?? 'OBSERVE';
  const advice = adviseTrust(level, metrics);
  return {
    level,
    descriptionEn: TRUST_LEVEL_DESCRIPTIONS[level].en,
    descriptionZh: TRUST_LEVEL_DESCRIPTIONS[level].zh,
    setBy: row?.setById ? await prisma.user.findUnique({ where: { id: row.setById } }) : null,
    reason: row?.reason ?? null,
    updatedAt: row?.updatedAt ?? null,
    allowed: allowedAt(level),
    metrics,
    suggestedLevel: advice.suggestedLevel,
    warning: advice.warning,
  };
}

/** Field definitions are configuration a person owns (INV-1503): Admin for the workspace, team Owner (or Admin) for a team or project. */
async function assertCanManageFieldScope(context: GraphQLContext, scope: AutonomyScope, scopeId: string): Promise<void> {
  if (context.authMode === 'agent-token' || context.viewer?.actorKind === 'AGENT') throw createValidationError('Field definitions are set by people (Admin or team Owner); agents write values through attributes (INV-1503).');
  if (scope === 'WORKSPACE') {
    assertWorkspaceAdmin(context);
    return;
  }
  if (scope === 'TEAM') {
    await assertCanManageTeam(context.prisma, context, scopeId);
    return;
  }
  const project = await context.prisma.issue.findUnique({ where: { id: scopeId }, select: { teamId: true } });
  if (!project) throw createValidationError(FIELD_SCOPE_INVALID_MESSAGE);
  await assertCanManageTeam(context.prisma, context, project.teamId);
}

function fieldDefinitionToGraphQL(definition: FieldDefinition) {
  const view = fieldDefinitionView(definition);
  return {
    ...view,
    appliesTo: { kinds: view.appliesTo.kinds, types: view.appliesTo.types === 'any' ? ['any'] : view.appliesTo.types },
    // Computed only when asked (settings pages): a count over the scope's items.
    usageCount: (_args: unknown, context: GraphQLContext) => countFieldUsage(context.prisma, definition),
    stale: async (_args: unknown, context: GraphQLContext) => {
      const first = await context.prisma.fieldDefinition.findFirst({ where: { scope: definition.scope, scopeId: definition.scopeId, key: definition.key }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
      return isStaleDefinition(definition, first?.createdAt ?? definition.createdAt);
    },
  };
}

/** Cursor for orderBy UPDATED (INV-1516): last change time and id, prefixed so a CREATED cursor is never misread. */
function encodeUpdatedCursor(entity: { updatedAt: Date; id: string }): string {
  return `u:${Buffer.from(JSON.stringify({ updatedAt: entity.updatedAt.toISOString(), id: entity.id }), 'utf8').toString('base64url')}`;
}

function buildUpdatedCursorWhere(after: string | null | undefined): Prisma.IssueWhereInput | undefined {
  if (!after) return undefined;
  if (!after.startsWith('u:')) throw createValidationError('This cursor belongs to another ordering; start again without after.');
  const parsed = JSON.parse(Buffer.from(after.slice(2), 'base64url').toString('utf8')) as { updatedAt?: unknown; id?: unknown };
  if (typeof parsed.updatedAt !== 'string' || typeof parsed.id !== 'string') throw createValidationError('Invalid cursor.');
  const updatedAt = parseDateTime(parsed.updatedAt);
  return { OR: [{ updatedAt: { lt: updatedAt } }, { updatedAt, id: { lt: parsed.id } }] };
}

/** The teams a viewer sees in Settings → GitHub: their own, or every active team for an Admin (INV-1677). */
async function githubTeamsFor(context: GraphQLContext) {
  const viewer = context.viewer!;
  const admin = viewer.globalRole === 'ADMIN';
  const memberships = await context.prisma.teamMembership.findMany({ where: { userId: viewer.id }, select: { teamId: true, role: true } });
  const roles = new Map(memberships.map((membership) => [membership.teamId, membership.role]));
  const teams = await context.prisma.team.findMany({
    where: { archivedAt: null, ...(admin ? {} : { id: { in: [...roles.keys()] } }) },
    orderBy: { key: 'asc' },
    include: { githubConnections: { orderBy: { createdAt: 'asc' } } },
  });
  const projects = await context.prisma.issue.findMany({
    where: {
      kind: 'PROJECT', teamId: { in: teams.map((team) => team.id) }, repository: { not: null },
      commitmentStatus: { not: 'REJECTED' }, OR: [{ repositoryProvider: null }, { repositoryProvider: 'github' }],
    },
    orderBy: { repository: 'asc' },
  });
  const repositories = [...new Set(projects.map((project) => project.repository!))];
  const [watermarks, deadLetters] = await Promise.all([
    context.prisma.syncWatermark.findMany({ where: { key: { in: repositories.map((repository) => `github_sync_${repository}`) } } }),
    context.prisma.syncDeadLetter.groupBy({ by: ['repository'], where: { repository: { in: repositories } }, _count: { _all: true } }),
  ]);
  const watermarkOf = new Map(watermarks.map((row) => [row.key, row]));
  const deadOf = new Map(deadLetters.map((row) => [row.repository, row._count._all]));
  const health = async (project: (typeof projects)[number]) => {
    const watermark = watermarkOf.get(`github_sync_${project.repository}`);
    // Which credential reads it, without minting a token.
    const owner = project.repository!.split('/')[0]!;
    const connection = await context.prisma.gitHubConnection.findFirst({ where: { teamId: project.teamId, status: 'ACTIVE', accountLogin: { equals: owner, mode: 'insensitive' } } });
    const credential = connection ? (connection.kind === 'APP_INSTALLATION' ? 'app' : 'team-token') : process.env.GITHUB_TOKEN?.trim() ? 'env' : 'none';
    return { repository: project.repository!, project, syncedThrough: watermark?.watermark ?? null, lastSyncAt: watermark?.updatedAt ?? null, deadLetters: deadOf.get(project.repository!) ?? 0, credential };
  };
  return Promise.all(
    teams.map(async ({ githubConnections, ...team }) => ({
      team,
      viewerCanManage: viewer.actorKind === 'HUMAN' && (admin || roles.get(team.id) === 'OWNER'),
      connections: githubConnections,
      repositories: await Promise.all(projects.filter((project) => project.teamId === team.id).map(health)),
    })),
  );
}

/** The teams a viewer sees in Settings → GitLab, with their instances and repository health (INV-3494). */
async function gitlabTeamsFor(context: GraphQLContext) {
  const viewer = context.viewer!;
  const admin = viewer.globalRole === 'ADMIN';
  const sealEnv = await gitlabSealingEnv(context.prisma);
  const memberships = await context.prisma.teamMembership.findMany({ where: { userId: viewer.id }, select: { teamId: true, role: true } });
  const roles = new Map(memberships.map((membership) => [membership.teamId, membership.role]));
  const teams = await context.prisma.team.findMany({
    where: { archivedAt: null, ...(admin ? {} : { id: { in: [...roles.keys()] } }) },
    orderBy: { key: 'asc' },
    include: { gitlabConnections: { orderBy: { createdAt: 'asc' } } },
  });
  const projects = await context.prisma.issue.findMany({
    where: {
      kind: 'PROJECT', teamId: { in: teams.map((team) => team.id) }, repository: { not: null },
      commitmentStatus: { not: 'REJECTED' }, repositoryProvider: 'gitlab',
    },
    orderBy: { repository: 'asc' },
  });
  const envBaseUrl = normalizeGitLabBaseUrl(process.env.GITLAB_BASE_URL ?? process.env.GITLAB_URL ?? '');
  const envHost = envBaseUrl ? hostOfBaseUrl(envBaseUrl) : null;
  const health = async (project: (typeof projects)[number]) => {
    const host = normalizeCodeHostHost(project.repositoryHost) ?? '';
    const label = `${host}/${project.repository}`.toLowerCase();
    const watermark = await context.prisma.syncWatermark.findUnique({ where: { key: `gitlab_sync_${label}` } });
    const deadLetters = await context.prisma.syncDeadLetter.count({ where: { repository: label, attempts: { gte: 3 } } });
    const connection = host
      ? await context.prisma.gitLabConnection.findFirst({ where: { teamId: project.teamId, status: 'ACTIVE', host: { equals: host, mode: 'insensitive' } } })
      : null;
    const credential = connection ? 'team-token' : (process.env.GITLAB_TOKEN?.trim() && envHost && envHost === host ? 'env' : 'none');
    return {
      repository: project.repository!, host, project,
      syncedThrough: watermark?.watermark ?? null, lastSyncAt: watermark?.updatedAt ?? null,
      deadLetters, credential,
    };
  };
  return Promise.all(
    teams.map(async ({ gitlabConnections, ...team }) => {
      const viewerCanManage = viewer.actorKind === 'HUMAN' && (admin || roles.get(team.id) === 'OWNER');
      const connections = gitlabConnections.map((connection) => {
        let webhookSecret: string | null = null;
        if (viewerCanManage && hasSecretKey(sealEnv)) {
          try { webhookSecret = openGitLabWebhookSecret(connection, sealEnv); } catch { webhookSecret = null; }
        }
        return { ...connection, webhookSecret };
      });
      return {
        team,
        viewerCanManage,
        connections,
        repositories: await Promise.all(projects.filter((project) => project.teamId === team.id).map(health)),
      };
    }),
  );
}

async function viewerInTeam(context: GraphQLContext, teamId: string): Promise<boolean> {
  if (!context.viewer) return false;
  if (context.viewer.globalRole === 'ADMIN') return true;
  return Boolean(await context.prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId, userId: context.viewer.id } } }));
}

/** One pull-request read per GraphQL request (INV-1703). */
const PULL_REQUEST_BATCHERS = new WeakMap<object, ReturnType<typeof pullRequestBatcher>>();
const WORK_PROJECT_BATCHERS = new WeakMap<object, ReturnType<typeof workProjectBatcher>>();
const ATTACHMENT_BATCHERS = new WeakMap<object, ReturnType<typeof attachmentBatcher>>();
const REVIEW_DELIVERY_BATCHERS = new WeakMap<object, ReturnType<typeof reviewDeliveryBatcher>>();
