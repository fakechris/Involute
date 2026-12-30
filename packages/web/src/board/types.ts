import type { WorkResolution } from '../components/CloseReasonDialog';
import type { WorkLinkType } from '../work/types';

/** Impact (INV-1115): SEV1 Critical, SEV2 Major, SEV3 Minor. */
export type IssueSeverity = 'SEV1' | 'SEV2' | 'SEV3';
/** How often a bug reproduces (INV-1122); SOMETIMES / ONCE are never auto-accepted. */
export type BugReproducibility = 'ALWAYS' | 'SOMETIMES' | 'ONCE';

export interface TeamSummary {
  id: string;
  key: string;
  name: string;
  visibility?: 'PRIVATE' | 'PUBLIC';
  /** May the viewer create and edit work here (server-decided). */
  viewerCanWrite?: boolean;
  /** May the viewer manage roster, access and agents here (server-decided). */
  viewerCanManage?: boolean;
  memberships?: {
    nodes: TeamMembershipSummary[];
  };
  states: {
    nodes: WorkflowStateSummary[];
  };
  issueCount?: number | undefined;
}

export interface TeamMembershipSummary {
  id: string;
  role: 'VIEWER' | 'EDITOR' | 'OWNER';
  user: AccessUserSummary;
}

export type WorkflowStateType = 'BACKLOG' | 'UNSTARTED' | 'STARTED' | 'REVIEW' | 'COMPLETED' | 'CANCELED';

export interface WorkflowStateSummary {
  id: string;
  name: string;
  type: WorkflowStateType;
  position: number;
}

export interface BoardColumn {
  name: string;
  stateId: string;
}

export interface LabelSummary {
  id: string;
  name: string;
}

export interface UserSummary {
  id: string;
  name: string | null;
  email: string | null;
  /** Present for agent actors (INV-573); absent on plain user selections. */
  handle?: string | null;
  actorKind?: 'HUMAN' | 'AGENT' | 'SERVICE';
  globalRole?: 'ADMIN' | 'USER';
  runtime?: string | null;
  description?: string | null;
  presence?: string;
  presenceDetail?: string;
  lastSeenAt?: string | null;
  agentCardUrl?: string | null;
  deactivatedAt?: string | null;
  /** The human accountable for a non-human actor (INV-586). */
  owner?: { id: string; name: string | null; handle: string | null } | null;
  /** Live and revoked credential counts for a non-human actor (INV-607). */
  credentialCounts?: { active: number; revoked: number };
}

export interface AccessUserSummary extends UserSummary {
  globalRole: 'ADMIN' | 'USER';
}

export interface CommentSummary {
  id: string;
  body: string;
  createdAt: string;
  user: UserSummary | null;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description?: string | null;
  color: string;
  status: string;
  targetDate?: string | null;
  lead?: UserSummary | null;
  issues?: { nodes: Array<{ id: string; identifier: string; title: string }> };
  createdAt: string;
  updatedAt: string;
}

export interface CycleSummary {
  id: string;
  name: string;
  number: number;
  startsAt: string;
  endsAt: string;
  issues?: { nodes: Array<{ id: string; identifier: string; title: string; state: WorkflowStateSummary }> };
  createdAt: string;
  updatedAt: string;
}

export interface BugSlaSummary {
  status: 'ON_TRACK' | 'AT_RISK' | 'BREACHED' | 'PAUSED' | 'MET';
  remainingMs: number;
  dueAt: string | null;
  budgetHours: number;
}

/** Deadline of an incident follow-up (INV-1127): the bug SLA clock plus DECLINED. */
export interface FollowUpDeadlineSummary {
  status: BugSlaSummary['status'] | 'DECLINED';
  remainingMs: number;
  dueAt: string | null;
  budgetHours: number;
  incidents?: Array<{ id: string; identifier: string; title: string }>;
}

export interface ContractAmendmentSummary {
  id: string;
  reason: string;
  /** A field it changes was edited since it was proposed; it cannot be accepted as is. */
  stale: boolean;
  /** The proposer holds the claim: it is asking to change the terms its own work is judged by. */
  proposedByClaimant: boolean;
  createdAt: string;
  proposedBy: { id: string; name?: string | null; email?: string | null };
  changes: Array<{ field: 'acceptance' | 'scope' | 'verification' | 'outcome' | 'constraints'; before: string | null; after: string | null }>;
}

/** A value of a field definition (INV-1503): text, number, boolean, ISO date, option value(s), or a work / user id. */
export type FieldValue = string | number | boolean | string[];

export type FieldDefinitionType = 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'DATE' | 'ENUM' | 'MULTI_ENUM' | 'WORK_REF' | 'USER_REF' | 'URL';

export interface FieldDefinitionSummary {
  key: string;
  label: string;
  description?: string | null;
  type: FieldDefinitionType;
  required: boolean;
  searchable?: boolean | null;
  /** Fills the field when nobody sets it (INV-1524). */
  defaultValue?: unknown;
  options: Array<{ value: string; label: string; archived?: boolean | null }>;
}

export interface IssueSummary {
  id: string;
  identifier: string;
  /** False when the viewer may only read this issue (a team Viewer); only some lists ask for it. */
  viewerCanWrite?: boolean;
  /** Latest Auto-Accept Gate evaluation (INV-1075); only the issue page asks for it. */
  autoAccept?: { outcome: string; reasons: string[]; accepted: boolean; createdAt: string } | null;
  /** Rounds of work on a clock (INV-1582); null when the item has no schedule. */
  schedule?: WorkScheduleSummary | null;
  revision: number;
  title: string;
  kind?: 'ISSUE' | 'PROJECT' | 'MILESTONE' | 'DECISION' | 'EPIC';
  commitmentStatus?: 'CANDIDATE' | 'COMMITTED' | 'REJECTED';
  /** Why a rejected or canceled item was closed (INV-1118). */
  /** The item that replaced this one (INV-1498). */
  supersededBy?: { id: string; identifier: string; title: string } | null;
  /** Values of the field definitions that apply (INV-1503); the issue page asks for them. */
  attributes?: Record<string, FieldValue> | null;
  /** The active field definitions for this item's Kind × Type (INV-1503). */
  fieldDefinitions?: FieldDefinitionSummary[];
  resolution?: WorkResolution | null;
  description?: string | null;
  repository?: string | null;
  /** The PROJECT it sits under, which a repository cannot name when the project has none (INV-1918). */
  workProject?: { identifier: string; title: string; repository: string | null } | null;
  /** Code host identity (INV-3494); null means GitHub on github.com. */
  repositoryProvider?: string | null;
  repositoryHost?: string | null;
  /** Browser environment captured with a bug report (INV-1146). */
  capture?: BugCapture | null;
  outcome?: string | null;
  scope?: string | null;
  constraints?: string | null;
  acceptance?: string | null;
  verification?: string | null;
  /** An agent's open proposal to change this committed contract (INV-869). */
  pendingContractAmendment?: ContractAmendmentSummary | null;
  priority: number;
  /** Impact, apart from priority; null when not judged (INV-1115). */
  severity?: IssueSeverity | null;
  /** Type: Incident impact timestamps, ISO strings (INV-1125). */
  impactStartedAt?: string | null;
  detectedAt?: string | null;
  mitigatedAt?: string | null;
  resolvedAt?: string | null;
  /** How often the bug reproduces; null when unknown (INV-1122). */
  reproducibility?: BugReproducibility | null;
  /** The deploy SHA the bug was found in; null when not recorded (INV-1121). */
  foundInSha?: string | null;
  /** Committed bugs only (INV-750). */
  bugSla?: BugSlaSummary | null;
  /** One entry per pull request the work names (INV-1703). */
  pullRequests?: PullRequestLink[] | null;
  /** A finished run, a commit or PR, a merge; null outside In Review (INV-2813). */
  reviewDelivery?: { completedRun: boolean; commit: boolean; merged: boolean } | null;
  followUpDeadline?: FollowUpDeadlineSummary | null;
  createdAt: string;
  updatedAt: string;
  state: WorkflowStateSummary;
  team: {
    id: string;
    key: string;
    name?: string;
    states?: {
      nodes: WorkflowStateSummary[];
    };
  };
  labels: {
    nodes: LabelSummary[];
  };
  assignee: UserSummary | null;
  claim?: {
    id: string;
    leaseUntil: string;
  executionId?: string | null;
    actor: {
      id: string;
      name?: string | null;
      email?: string | null;
      actorKind: 'HUMAN' | 'AGENT' | 'SERVICE';
    };
  } | null;
  /** Private files on the work (INV-1003). */
  attachments?: Array<{ id: string; filename: string; mimeType: string; size: number; url: string; textContent?: string | null; createdAt: string }>;
  children: {
    nodes: Array<{
      id: string;
      identifier: string;
      title: string;
      kind?: 'ISSUE' | 'PROJECT' | 'MILESTONE' | 'DECISION' | 'EPIC';
      state?: WorkflowStateSummary;
      assignee?: UserSummary | null;
    }>;
  };
  parent?: {
    id: string;
    identifier: string;
    title: string;
    kind?: 'ISSUE' | 'PROJECT' | 'MILESTONE' | 'DECISION' | 'EPIC';
  } | null;
  /**
   * Committed work that still blocks this item (neither Done nor Canceled) —
   * the rule that keeps it out of the ready queue. Only the board reads it.
   */
  openBlockers?: Array<{ id: string; identifier: string; title: string }>;
  /** How this work got here; `actor` is null for internal/service writes (INV-573). */
  provenance?: {
    actor: UserSummary | null;
    actorKind: string | null;
    surface: string | null;
    source: string | null;
  } | null;
  /** Open questions to agents on this work, with their hand-off chain (INV-589/593). */
  agentRequests?: AgentRequestSummary[];
  comments: {
    nodes: CommentSummary[];
  };
  projectId?: string | null;
  cycleId?: string | null;
  project?: { id: string; name: string; color: string } | null;
  cycle?: { id: string; name: string; number: number } | null;
}

export interface AgentRequestSummary {
  id: string;
  state: string;
  presence: string;
  presenceDetail: string;
  deadlineAt: string;
  hopCount: number;
  /** The hand-off card a delegation carries (INV-1583); null when none. */
  handoff?: { baseCommit: string | null; inputs: string[]; allowedActions: string[] | null; acceptance: string | null; exceededActions: string[] } | null;
  rootRequestId: string | null;
  handedOffFromId: string | null;
  failureReason: string | null;
  answeredCommentId: string | null;
  targetActor: UserSummary;
  /** A needinfo (INV-1119): raised to a named person; any comment of theirs answers it. */
  needInfo?: boolean;
  body?: string;
  requestedByActor?: { id: string; name: string | null } | null;
}

export interface ProjectSummaryItem {
  repository: string;
  name: string;
  identifier: string | null;
  totalCount: number;
}

export interface ProjectSummaryResult {
  totalCount: number;
  noRepositoryCount: number;
  projects: ProjectSummaryItem[];
  /** INV-1918: projects with no repository, which still take new work. */
  projectsWithoutRepository?: Array<{ identifier: string; name: string; totalCount?: number }>;
}

export interface BugReportMutationData {
  bugReport: {
    success: boolean;
    message?: string | null;
    issue: {
      id: string;
      identifier: string;
      title: string;
      priority: number;
      repository: string | null;
      commitmentStatus?: 'CANDIDATE' | 'COMMITTED' | 'REJECTED';
    } | null;
  };
}

export interface BugReportMutationVariables {
  input: {
    teamId: string;
    title: string;
    description?: string | null;
    stepsToReproduce: string;
    priority: number;
    severity?: IssueSeverity | null;
    reproducibility?: BugReproducibility | null;
    /** Deploy SHA it was found in; defaults to the running build (INV-1121). */
    foundInSha?: string | null;
    /** Where it belongs; omitted when unsure, which sends it to triage (INV-749). */
    parentId?: string | null;
    labelIds?: string[];
    /** Field values for Type Bug (INV-1505). */
    attributes?: Record<string, FieldValue>;
  };
}

export interface IncidentDeclareMutationData {
  workPropose: {
    success: boolean;
    message?: string | null;
    issue: {
      id: string;
      identifier: string;
      title: string;
      severity: IssueSeverity | null;
      repository: string | null;
      commitmentStatus?: 'CANDIDATE' | 'COMMITTED' | 'REJECTED';
    } | null;
  };
}

export interface IncidentDeclareMutationVariables {
  input: {
    teamId: string;
    title: string;
    /** The impact statement (INV-1123). */
    description: string;
    severity: IssueSeverity;
    parentId: string;
    /** Label names: incident plus any extra labels. */
    labels: string[];
    source: string;
  };
}

export interface SimilarBugsQueryData {
  similarBugs: Array<{ id: string; identifier: string; title: string; state: { id: string; name: string } }>;
}

export interface BugSummaryData {
  openCount: number;
  closedCount: number;
  byPriority: Array<{ priority: number; count: number }>;
  /** Open bugs by severity, unjudged as null (INV-1115). */
  bySeverity?: Array<{ severity: IssueSeverity | null; count: number }>;
  byRepository: Array<{ repository: string | null; project?: { identifier: string; title: string } | null; openCount: number; closedCount: number }>;
  byTypeLabel: Array<{ label: string; count: number }>;
  unclaimedOpenCount: number;
  oldestOpenAgeDays: number | null;
  avgOpenAgeDays: number | null;
  createdPerWeek: Array<{ weekStart: string; count: number }>;
  /** Open bugs most DUPLICATE_OF links point at (INV-1124); absent from older servers. */
  mostDuplicated?: Array<{ id: string; identifier: string; title: string; priority: number; duplicateCount: number }>;
  /** Triage, SLA, source and placement (INV-751); absent from older servers. */
  metrics?: BugMetricsData;
}

export interface BugRegressionGroupData {
  id: string | null;
  identifier: string | null;
  title: string;
  deliveredCount: number;
  regressedCount: number;
  regressionRate: number | null;
}

export interface BugMetricsData {
  regression?: {
    windowDays: number;
    deliveredCount: number;
    regressedCount: number;
    regressionCount: number;
    regressionRate: number | null;
    byProject: BugRegressionGroupData[];
    byMilestone: BugRegressionGroupData[];
  };
  triageHoursP50: number | null;
  triageHoursP90: number | null;
  triagedCount: number;
  untriagedCount: number;
  slaMetCount: number;
  slaBreachedClosedCount: number;
  slaMetRate: number | null;
  atRiskOpenCount: number;
  breachedOpen: Array<{ id: string; identifier: string; title: string; overdueHours: number }>;
  bySource: Array<{ source: 'HUMAN_REPORT' | 'AGENT' | 'OTHER'; count: number }>;
  /** Rejected or canceled bugs by resolution and reporter (INV-1118). */
  byResolution?: Array<{ resolution: WorkResolution; source: 'HUMAN_REPORT' | 'AGENT' | 'OTHER'; count: number }>;
  unplacedOpenCount: number;
  /** Reopens (INV-1120); absent from older servers. */
  closedEverCount?: number;
  reopenedCount?: number;
  reopenRate?: number | null;
  /** Bugs the Auto-Accept Gate accepted, and those reopened afterwards (INV-1120). */
  autoAcceptedCount?: number;
  reopenedAfterAutoAcceptCount?: number;
  reopenedAfterAutoAcceptRate?: number | null;
}

export interface BugsPageQueryData {
  bugSummary: BugSummaryData;
  issueLabels?: { nodes: LabelSummary[] };
  teams?: { nodes: Array<Pick<TeamSummary, 'id' | 'key' | 'viewerCanWrite'> & { states?: { nodes: WorkflowStateSummary[] } }> };
  issues: {
    nodes: IssueSummary[];
    pageInfo: {
      endCursor: string | null;
      hasNextPage: boolean;
    };
  };
}

export interface BugsPageQueryVariables {
  after?: string;
  teamFilter?: { key: { eq: string } };
  issueFilter?: Record<string, unknown>;
}

export interface BoardPageQueryData {
  projectSummary?: ProjectSummaryResult;
  /** Per-state totals under the board filter (INV-1516). */
  issueStateCounts?: Array<{ stateId: string; count: number }>;
  teams: {
    nodes: TeamSummary[];
  };
  users: {
    nodes: UserSummary[];
  };
  issueLabels: {
    nodes: LabelSummary[];
  };
  issues: {
    nodes: IssueSummary[];
    pageInfo: {
      endCursor: string | null;
      hasNextPage: boolean;
    };
  };
}

export interface AccessPageQueryData {
  viewer: AccessUserSummary | null;
  teams: {
    nodes: TeamSummary[];
  };
}

export interface TeamUpdateAccessMutationData {
  teamUpdateAccess: {
    success: boolean;
    team: TeamSummary | null;
  };
}

export interface TeamUpdateAccessMutationVariables {
  input: {
    teamId: string;
    visibility: 'PRIVATE' | 'PUBLIC';
  };
}

export interface TeamMembershipUpsertMutationData {
  teamMembershipUpsert: {
    success: boolean;
    membership: TeamMembershipSummary | null;
  };
}

export interface TeamMembershipUpsertMutationVariables {
  input: {
    teamId: string;
    email: string;
    name?: string | null;
    role: 'VIEWER' | 'EDITOR' | 'OWNER';
  };
}

export interface TeamMembershipRemoveMutationData {
  teamMembershipRemove: {
    success: boolean;
    membershipId: string | null;
  };
}

export interface TeamMembershipRemoveMutationVariables {
  input: {
    teamId: string;
    userId: string;
  };
}

export interface BoardPageQueryVariables {
  query?: string;
  /** UPDATED: most recently changed first, so work changed today is on the first page (INV-1516). */
  orderBy?: 'CREATED' | 'UPDATED';
  first: number;
  after?: string;
  /** Ask for the issues' bodies (INV-1470): the list leaves them out by default. */
  withDescriptions?: boolean;
  teamFilter?: {
    key?: {
      eq?: string;
    };
  } | null;
  filter?: {
    text?: string;
    stateIds?: string[];
    assigneeIds?: string[];
    labelIds?: string[];
    team?: {
      key?: {
        eq: string;
      };
    };
    assignee?: {
      isMe?: {
        eq: boolean;
      };
    };
    repository?: {
      eq?: string;
      in?: string[];
      isNull?: boolean;
    };
    /** An item (identifier or id) and everything below it (INV-1918). */
    under?: string;
    commitmentStatus?: 'CANDIDATE' | 'COMMITTED' | 'REJECTED';
    /** Changed at or after this time (INV-1526). */
    updatedAt?: { gte: string };
  };
}

export interface IssuePageQueryData {
  issue: IssueSummary | null;
  users: {
    nodes: UserSummary[];
  };
  issueLabels: {
    nodes: LabelSummary[];
  };
}

export interface IssuePageQueryVariables {
  id: string;
}

export interface IssueCreateMutationData {
  issueCreate: {
    success: boolean;
    /** Why the server refused it, e.g. no parent (INV-744). */
    message?: string | null;
    issue: IssueSummary | null;
  };
}

export interface IssueCreateMutationVariables {
  input: {
    teamId: string;
    title: string;
    description?: string | null;
    outcome?: string | null;
    stateId?: string;
    priority?: number;
    projectId?: string;
    cycleId?: string;
    kind?: 'ISSUE' | 'PROJECT' | 'MILESTONE' | 'DECISION' | 'EPIC';
    assigneeId?: string | null;
    labelIds?: string[];
    /** Required unless kind is PROJECT: id or identifier of where it goes (INV-744). */
    parentId?: string;
    repository?: string | null;
    /** Code host identity (INV-3494): github or gitlab, and its host. */
    repositoryProvider?: string | null;
    repositoryHost?: string | null;
    /** Field values (INV-1505). */
    attributes?: Record<string, FieldValue>;
  };
}

/** `attr:<key>` groups by a searchable field definition's value (INV-1505). */
export type BoardGroupBy = 'none' | 'project' | 'status' | 'priority' | 'assignee' | 'label' | `attr:${string}`;

export interface BoardIssueGroup {
  id: string;
  label: string;
  issues: IssueSummary[];
  meta?: {
    stateId?: string;
    priority?: number;
    assigneeId?: string | null;
    labelId?: string;
    repository?: string | null;
    /** The project's identifier, when it has no repository (INV-1918). */
    project?: string;
    /** The field a group stands for when the board is grouped by a team field; null in the group without a value. */
    attribute?: { key: string; value: string | boolean | null };
  };
}

/** Where a person can do what a refusal turned down (INV-1535). */
export interface RefusalNext {
  label: string;
  path: string;
}

export interface IssueUpdateMutationData {
  issueUpdate: {
    success: boolean;
    issue: IssueSummary | null;
    /** Why the server refused the update; absent on success. */
    message?: string | null;
    /** Where to do it instead, when the refusal names a place. */
    next?: RefusalNext | null;
  };
}

export interface IssueUpdateMutationVariables {
  id: string;
  input: {
    expectedRevision?: number;
    /** Partial field values (INV-1503); null clears a key. */
    attributes?: Record<string, FieldValue | null>;
    assigneeId?: string | null;
    description?: string | null;
    labelIds?: string[];
    priority?: number;
    /** SEV1–SEV3; null clears it (INV-1115). */
    severity?: IssueSeverity | null;
    /** Type: Incident only (INV-1125); ISO strings, null clears mitigated / resolved. */
    impactStartedAt?: string | null;
    detectedAt?: string | null;
    mitigatedAt?: string | null;
    resolvedAt?: string | null;
    /** ALWAYS / SOMETIMES / ONCE; null clears it (INV-1122). */
    reproducibility?: BugReproducibility | null;
    /** Deploy SHA (7–40 hex) it was found in; null clears it (INV-1121). */
    foundInSha?: string | null;
    stateId?: string;
    title?: string;
    projectId?: string | null;
    cycleId?: string | null;
    parentId?: string | null;
    repository?: string | null;
    /** Code host identity (INV-3494): github or gitlab, and its host. */
    repositoryProvider?: string | null;
    repositoryHost?: string | null;
    /** Move the CONTAINS subtree to the new repository too. */
    cascadeRepository?: boolean;
    alias?: string | null;
    /** PROJECT only: http(s) origins its app is served from (INV-1146); [] clears. */
    webOrigins?: string[] | null;
    /** PROJECT only, people only: verified bug fixes close themselves (INV-1075). */
    autoAcceptBugs?: boolean;
    kind?: 'ISSUE' | 'PROJECT' | 'MILESTONE' | 'DECISION' | 'EPIC';
    outcome?: string | null;
    scope?: string | null;
    constraints?: string | null;
    acceptance?: string | null;
    verification?: string | null;
    /** Required when moving to a Canceled state (INV-1118). */
    resolution?: WorkResolution;
    /** Recorded on the audit; required to cancel a bug. */
    reason?: string | null;
  };
}

export interface Html5BoardDragPayload {
  issueId: string;
  stateId: string;
}

export interface CommentCreateMutationData {
  commentCreate: {
    success: boolean;
    /** Why the server refused; null on success. */
    message?: string | null;
    comment: CommentSummary | null;
  };
}

export interface CommentCreateMutationVariables {
  input: {
    issueId: string;
    body: string;
    parentCommentId?: string;
  };
}

export interface IssueUndeleteMutationData {
  issueUndelete: {
    success: boolean;
    issue: IssueSummary | null;
    message?: string | null;
  };
}

export interface IssueUndeleteMutationVariables {
  id: string;
}

export interface IssueDeleteMutationData {
  issueDelete: {
    success: boolean;
    /** Why the server refused; null on success. */
    message?: string | null;
    issueId: string | null;
  };
}

export interface IssueDeleteMutationVariables {
  id: string;
  /** Only delete if still at this revision (a redo after undo, INV-840). */
  expectedRevision?: number;
}

export interface CommentDeleteMutationData {
  commentDelete: {
    success: boolean;
    /** Why the server refused; null on success. */
    message?: string | null;
    commentId: string | null;
  };
}

export interface CommentDeleteMutationVariables {
  id: string;
}

export interface FileUploadInput {
  filename: string;
  mimeType: string;
  content: string;
  issueId?: string | null;
}

export interface AttachmentSummary {
  id: string;
  filename: string;
  url: string;
  mimeType: string;
  size: number;
}

export interface FileUploadMutationData {
  fileUpload: {
    success: boolean;
    message?: string | null;
    attachment: AttachmentSummary | null;
  };
}

export interface FileUploadMutationVariables {
  input: FileUploadInput;
}

export interface ProjectsQueryData {
  projects: { nodes: ProjectSummary[] };
}

export interface ProjectsQueryVariables {
  teamId: string;
}

export interface ProjectQueryData {
  project: ProjectSummary | null;
}

export interface ProjectQueryVariables {
  id: string;
}

export interface ProjectCreateMutationData {
  projectCreate: { success: boolean; project: ProjectSummary | null };
}

export interface ProjectCreateMutationVariables {
  input: {
    teamId: string;
    name: string;
    description?: string | null;
    color?: string;
    status?: string;
    targetDate?: string | null;
    leadId?: string | null;
  };
}

export interface ProjectUpdateMutationData {
  projectUpdate: { success: boolean; project: ProjectSummary | null };
}

export interface ProjectUpdateMutationVariables {
  id: string;
  input: {
    name?: string;
    description?: string | null;
    color?: string;
    status?: string;
    targetDate?: string | null;
    leadId?: string | null;
  };
}

export interface ProjectDeleteMutationData {
  projectDelete: { success: boolean; projectId: string | null };
}

export interface ProjectDeleteMutationVariables {
  id: string;
}

export interface CyclesQueryData {
  cycles: { nodes: CycleSummary[] };
}

export interface CyclesQueryVariables {
  teamId: string;
}

export interface CycleCreateMutationData {
  cycleCreate: { success: boolean; cycle: CycleSummary | null };
}

export interface CycleCreateMutationVariables {
  input: {
    teamId: string;
    name: string;
    startsAt: string;
    endsAt: string;
  };
}

export interface CycleUpdateMutationData {
  cycleUpdate: { success: boolean; cycle: CycleSummary | null };
}

export interface CycleUpdateMutationVariables {
  id: string;
  input: {
    name?: string;
    startsAt?: string;
    endsAt?: string;
  };
}

export interface CycleDeleteMutationData {
  cycleDelete: { success: boolean; cycleId: string | null };
}

export interface CycleDeleteMutationVariables {
  id: string;
}

export interface UserUpdateMutationData {
  userUpdate: { success: boolean; user: UserSummary | null };
}

export interface UserUpdateMutationVariables {
  input: { name?: string; email?: string };
}

export interface ProjectIssueSummary {
  id: string;
  identifier: string;
  title: string;
  description?: string | null;
  repository?: string | null;
  repositoryProvider?: string | null;
  repositoryHost?: string | null;
  /** Reference prefix PRs may use instead of the team key, e.g. LUM (INV-459). */
  alias?: string | null;
  /** Verified bug fixes are accepted by the Auto-Accept Gate (INV-1075). */
  autoAcceptBugs?: boolean;
  /** Origins its web app is served from; the capture extension routes bugs by them (INV-1146). */
  webOrigins?: string[];
  /** Resolved autonomy of the project's work (INV-1489). */
  autonomy?: { level: number; source: string; name: string; requested: number; requestedBy: string; observing?: boolean } | null;
  migrationFrozenAt?: string | null;
  migratedToOrigin?: string | null;
  migratedToRoot?: string | null;
  priority: number;
  kind: 'PROJECT';
  createdAt: string;
  updatedAt: string;
  state: WorkflowStateSummary;
  assignee: UserSummary | null;
  team: {
    id: string;
    key: string;
    name?: string;
  };
  children: {
    nodes: Array<{
      id: string;
      identifier: string;
      title: string;
      state: WorkflowStateSummary;
      assignee: UserSummary | null;
    }>;
  };
}

export interface ProjectIssuesQueryData {
  issues: {
    nodes: ProjectIssueSummary[];
    pageInfo?: { hasNextPage: boolean; endCursor: string | null };
  };
}

export interface ProjectIssuesQueryVariables {
  /** That project and everything below it. */
  under?: string | null;
  after?: string;
  teamKey?: string | null;
  query?: string | null;
}

export interface WorkLinkMutationData {
  workLink: {
    success: boolean;
    /** Why the server refused the link; null on success (INV-679). */
    message?: string | null;
    link: {
      id: string;
      type: string;
      from: { id: string; identifier: string };
      to: { id: string; identifier: string };
    } | null;
  };
}

export interface WorkLinkMutationVariables {
  fromId: string;
  toId: string;
  type: string;
}

export interface WorkLinkDeleteMutationData {
  workLinkDelete: {
    success: boolean;
    id: string | null;
    message?: string | null;
  };
}

export interface WorkLinkDeleteMutationVariables {
  id: string;
}

export interface MilestoneIssueSummary {
  id: string;
  identifier: string;
  /** False when the viewer may only read this milestone: no Edit or Delete (INV-2160). */
  viewerCanWrite?: boolean;
  title: string;
  description?: string | null;
  outcome?: string | null;
  scope?: string | null;
  acceptance?: string | null;
  priority: number;
  kind: 'MILESTONE';
  createdAt: string;
  updatedAt: string;
  state: WorkflowStateSummary;
  assignee: UserSummary | null;
  team: {
    id: string;
    key: string;
    name?: string;
  };
  children: {
    nodes: Array<{
      id: string;
      identifier: string;
      title: string;
      kind?: 'ISSUE' | 'PROJECT' | 'MILESTONE' | 'DECISION' | 'EPIC';
      state: WorkflowStateSummary;
      assignee: UserSummary | null;
    }>;
  };
}

export interface MilestoneIssuesQueryData {
  issues: {
    nodes: MilestoneIssueSummary[];
  };
}

export interface MilestoneIssuesQueryVariables {
  teamKey?: string | null;
  query?: string | null;
}

export interface NotificationRecordItem {
  id: string;
  type: string;
  payload: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
  /** It asked for a decision (INV-1093); open ones are in Needs you. */
  actionable?: boolean;
  resolvedAt?: string | null;
  resolution?: string | null;
  resolvedBy?: { id: string; name: string | null; email: string | null } | null;
  work: {
    id: string;
    identifier: string;
    title: string;
    kind?: 'ISSUE' | 'PROJECT' | 'MILESTONE' | 'DECISION' | 'EPIC';
    state?: WorkflowStateSummary | null;
  } | null;
}

export interface NotificationsPageQueryData {
  notifications: {
    nodes: NotificationRecordItem[];
  };
  unreadNotificationCount: number;
}

export interface NotificationsPageQueryVariables {
  first?: number | null;
  unreadOnly?: boolean | null;
}

export interface NotificationMarkReadMutationData {
  notificationMarkRead: {
    success: boolean;
    notification?: {
      id: string;
      readAt: string | null;
    } | null;
  };
}

export interface NotificationMarkReadMutationVariables {
  id: string;
}

export interface NotificationsMarkAllReadMutationData {
  notificationsMarkAllRead: {
    count: number;
    success: boolean;
  };
}


export type { WorkLinkType };

/** The other end of a typed link, as the Relations section shows it (INV-679). */
export interface IssueRelationEnd {
  id: string;
  identifier: string;
  title: string;
  commitmentStatus?: 'CANDIDATE' | 'COMMITTED' | 'REJECTED';
  state?: { id: string; name: string; type: WorkflowStateType } | null;
}

export interface IssueRelationsQueryData {
  issue: {
    id: string;
    links?: {
      nodes: Array<{
        id: string;
        type: WorkLinkType;
        from: IssueRelationEnd;
        to: IssueRelationEnd;
      }>;
    };
  } | null;
}

export interface IssueRelationsQueryVariables {
  id: string;
}

export interface TriagePerson {
  id: string;
  name: string | null;
  email: string | null;
}

export interface TeamTriageQueryData {
  teams: {
    nodes: Array<{
      id: string;
      key: string;
      name: string;
      memberships: { nodes: Array<{ id: string; user: TriagePerson & { actorKind?: string | null } }> };
      triageRotation: { startsAt: string; users: TriagePerson[] } | null;
      currentTriager: TriagePerson | null;
    }>;
  };
}

export interface TeamTriageRotationMutationData {
  teamTriageRotationUpdate: { success: boolean; message?: string | null };
}

export interface TeamTriageRotationMutationVariables {
  input: { teamId: string; userIds: string[]; startsAt?: string | null };
}

/** What the capture extension recorded with a bug report (INV-1146); every field optional. */
export interface BugCapture {
  url?: string;
  title?: string;
  viewport?: { width: number; height: number; dpr: number };
  userAgent?: string;
  colorScheme?: 'light' | 'dark';
  appVersion?: string;
  consoleErrors?: Array<{ level: string; message: string; time: string | null }>;
  failedRequests?: Array<{ method: string; url: string; status: number | null; durationMs: number | null }>;
  element?: {
    selector: string;
    text: string | null;
    box: { x: number; y: number; width: number; height: number } | null;
    styles: Record<string, string>;
  };
  screenshotAttachmentId?: string;
  screenshotUrl?: string;
}

/** The build the server runs (INV-1121); Report bug defaults found-in to it. */
export interface ServerBuildQueryData {
  serverBuild: { buildSha: string | null; serverVersion: string; imageHostSuffixes?: string[] };
}

export interface FixedBugSummary {
  fixSha: string;
  prNumber: number | null;
  source: 'MERGE_EVENT' | 'VERIFIED_EVIDENCE' | 'BUG_GATE';
  issue: { id: string; identifier: string; title: string; state: { name: string; type: string } };
}

/** Bugs fixed between two deploy SHAs (INV-1121); known false means the range is unknown. */
export interface BugsFixedBetweenQueryData {
  bugsFixedBetween: {
    known: boolean;
    failureCode: string | null;
    message: string | null;
    repository: string;
    fromSha: string;
    toSha: string;
    compareStatus: string | null;
    commitCount: number | null;
    bugs: FixedBugSummary[];
  };
}

/** incidentSummary (INV-1129): plain averages with sample counts, no percentiles (INV-1130). */
export interface IncidentSummaryData {
  openCount: number;
  resolvedCount: number;
  excludedCount: number;
  mttrHours: number | null;
  mttrSampleCount: number;
  mttmHours: number | null;
  mttmSampleCount: number;
  bySeverity: Array<{ severity: IssueSeverity | null; openCount: number; resolvedCount: number }>;
  byRepository: Array<{ repository: string | null; openCount: number; resolvedCount: number }>;
  byProject: Array<{ project: { id: string; identifier: string; title: string } | null; openCount: number; resolvedCount: number }>;
  followUps: {
    total: number;
    completed: number;
    declined: number;
    overdue: number;
    overdueOpen: number;
    completionRate: number | null;
  };
  incidents: Array<{
    id: string;
    identifier: string;
    title: string;
    severity: IssueSeverity | null;
    repository: string | null;
    stateName: string;
    impactStartedAt: string;
    resolvedAt: string | null;
    impactHours: number;
    ongoing: boolean;
    postmortemRequired: boolean;
    postmortemAttached: boolean;
    followUpTotal: number;
    followUpCompleted: number;
    followUpDeclined: number;
    followUpOverdueOpen: number;
  }>;
}

export interface IncidentsPageQueryData {
  incidentSummary: IncidentSummaryData;
}

export interface IncidentsPageQueryVariables {
  teamFilter?: { key: { eq: string } };
}

/** A work item's schedule (INV-1582). */
export interface WorkScheduleSummary {
  id: string;
  cron: string;
  timezone: string;
  active: boolean;
  nextRunAt: string | null;
  lastFiredAt: string | null;
  round: number;
  missedRounds: number;
  agent: { id: string; name: string | null; handle: string | null };
}

/** A pull request a work item names (INV-1703). */
export interface PullRequestLink {
  repository: string;
  number: number;
  url: string;
  title: string | null;
  state: 'MERGED' | 'OPEN' | 'LINKED';
  mergeSha: string | null;
  updatedAt: string;
}
