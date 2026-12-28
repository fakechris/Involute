import { DeliveryChangeQueue } from '../components/DeliveryPanel';
import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AttachmentChips } from '../components/AttachmentChips';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { TriageSuggestions } from '../components/TriageSuggestions';

import { readStoredTeamKey } from '../board/utils';
import { recordCommitGesture, recordDecisionGesture, recordFieldGesture, recordFinalDecision, type CommitUndoItem, type DecisionUndoItem } from '../undo/status-undo';
import { useUndoRefresh } from '../undo/useUndoRefresh';
import { selectCandidatesEventName } from '../undo/CommitUndoHost';
import { IcoCheck, IcoClose } from '../components/Icons';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { DraftNote } from '../components/DraftNote';
import { Btn } from '../components/Primitives';
import { ProjectFilterCombobox, type AvailableProject } from '../components/ProjectFilterCombobox';
import { Badge, BulkActionBar, EmptyState, InlineError, LoadingState } from '../components/status';
import { filtersToIql, useWorkFilters, WorkFilterBar } from '../components/WorkFilterBar';
import { useListKeys } from '../components/useListKeys';
import { kindLabel, priorityLabel, stateLabel, useT, type PlainMessageKey } from '../i18n';
import { isForbiddenError } from '../lib/apollo';
import { useDraft } from '../lib/drafts';
import { failureText, refusal, type Failure } from '../lib/failure';
import { changeErrorMessage, readOnlyTeamMessage } from '../lib/load-errors';

export const COMMIT_CANDIDATE_EVENT = 'involute:commit-candidate';
/** H on a focused candidate in Needs you snoozes it for a week, the card's shortest Snooze (INV-1092). */
export const SNOOZE_CANDIDATE_EVENT = 'involute:snooze-candidate';
import { PlacementPicker } from '../components/PlacementPicker';
import { commitBlockerText } from '../work/commit-blockers';
import { placementProjects, type CreatePlacement } from '../work/placement';
import { WorkReferenceText } from '../components/WorkReference';
import { DialogFields, missingRequiredFields, type FieldValues } from '../components/DialogFields';
import { ResolutionSelect, type WorkResolution } from '../components/CloseReasonDialog';
import {
  CANDIDATES_PAGE_QUERY,
  GRAPH_PROJECTS_QUERY,
  ISSUE_SNOOZE_MUTATION,
  PLACEMENT_OPTIONS_QUERY,
  REJECTED_WORK_QUERY,
  WORK_COMMIT_MUTATION,
  WORK_LINK_MUTATION,
  WORK_REJECT_MUTATION,
  WORK_RESTORE_MUTATION,
} from '../work/queries';
import type {
  CandidateWork,
  CandidatesPageQueryData,
  CandidatesPageQueryVariables,
  GraphProjectsQueryData,
  PlacementOptionsQueryData,
  WorkCommitMutationData,
  WorkCommitMutationVariables,
  WorkRejectMutationData,
  WorkRejectMutationVariables,
  WorkKind,
  WorkUserSummary,
} from '../work/types';
import { Select } from '../components/controls';
import { DialogShell } from '../components/DialogShell';

const COMMIT_ERROR_MESSAGE: PlainMessageKey = 'candidates.card.commitFailed';

export function commitUndoItem(
  candidate: CandidateWork,
  revision: number,
  input: { acceptance: string; assigneeId: string | null; priority: number | null },
): CommitUndoItem {
  return {
    acceptance: input.acceptance,
    assigneeId: input.assigneeId,
    identifier: candidate.identifier,
    issueId: candidate.id,
    phase: 'committed',
    priority: input.priority,
    revision,
  };
}
const REJECT_ERROR_MESSAGE: PlainMessageKey = 'candidates.card.declineFailed';

export function humanUsers(users: WorkUserSummary[]): WorkUserSummary[] {
  return users.filter((user) => user.actorKind !== 'AGENT' && user.actorKind !== 'SERVICE');
}

interface SnoozeMutationData {
  issueUpdate: { issue: { id: string; revision: number; snoozedUntil: string | null } | null; success: boolean; message?: string | null };
}

interface SnoozeMutationVariables {
  id: string;
  input: { expectedRevision: number; snoozedUntil?: string | null };
}

interface WorkLinkMutationData {
  workLink: { success: boolean; message?: string | null };
}

interface WorkLinkMutationVariables {
  fromId: string;
  toId: string;
  type: 'DUPLICATE_OF' | 'BLOCKS';
}

function isSnoozed(candidate: CandidateWork): boolean {
  return Boolean(candidate.snoozedUntil && new Date(candidate.snoozedUntil).getTime() > Date.now());
}

// Mirrors the server-side commit routing in claim-service.ts: REVIEW/STARTED
// states are commit targets; BACKLOG only survives commit when the candidate
// was explicitly parked (initial_state=BACKLOG marker), otherwise commit
// corrects it to Ready.
function targetStateBadge(candidate: CandidateWork): { label: PlainMessageKey; title: PlainMessageKey } | null {
  const type = candidate.state?.type;
  if (type === 'REVIEW') {
    return { label: 'candidates.card.target.review', title: 'candidates.card.targetState.review' };
  }
  if (type === 'STARTED') {
    return { label: 'candidates.card.target.started', title: 'candidates.card.targetState.started' };
  }
  if (type === 'BACKLOG') {
    return candidate.source?.includes('initial_state=BACKLOG')
      ? { label: 'candidates.card.target.backlog', title: 'candidates.card.targetState.backlog' }
      : { label: 'candidates.card.target.ready', title: 'candidates.card.targetState.ready' };
  }
  return null;
}

interface CommitGlanceState {
  committed: CandidateWork[];
  failCount: number;
}

function CommitGlanceDialog({
  glance,
  onClose,
}: {
  glance: CommitGlanceState;
  onClose: () => void;
}) {
  const t = useT();
  const teamKey = glance.committed[0]?.team.key ?? null;
  const groups = useMemo(() => {
    const byRepository = new Map<string | null, number>();
    for (const candidate of glance.committed) {
      const repository = candidate.repository ?? null;
      byRepository.set(repository, (byRepository.get(repository) ?? 0) + 1);
    }
    return Array.from(byRepository.entries());
  }, [glance.committed]);

  const successCount = glance.committed.length;

  return (
    <DialogShell
      variant="modal"
      ariaLabel={t('candidates.glance.label')}
      backdropLabel={t('candidates.glance.close')}
      eyebrow={t('common.appName')}
      title={t.plural('candidates.glance.title', successCount)}
      onClose={onClose}
      footer={
        <Link className="ui-action ui-action--accent" to={`/?team=${teamKey ?? ''}`} onClick={onClose}>
          {t('candidates.glance.viewAll')}
        </Link>
      }
    >
      {glance.failCount > 0 ? (
        <InlineError>{t('candidates.glance.failed', { count: glance.failCount })}</InlineError>
      ) : null}
      <ul className="commit-glance__list">
        {groups.map(([repository, count]) => {
          const shortName = repository ? repository.split('/').pop() || repository : t('project.none');
          const target = repository
            ? `/?team=${teamKey ?? ''}&project=${encodeURIComponent(repository)}`
            : `/?team=${teamKey ?? ''}&project=__none__`;
          return (
            <li key={repository ?? '__none__'}>
              <Link className="commit-glance__project" to={target} onClick={onClose}>
                <span className="commit-glance__name">{shortName}</span>
                <span className="commit-glance__count">× {count}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </DialogShell>
  );
}

// Mirrors the server's CONTAINS rules (norm v1, INV-718): which kinds may hold which.
const LEGAL_PARENT_KINDS: Record<WorkKind, WorkKind[]> = {
  PROJECT: [],
  MILESTONE: ['PROJECT'],
  DECISION: ['PROJECT'],
  EPIC: ['PROJECT', 'MILESTONE'],
  ISSUE: ['MILESTONE', 'EPIC', 'PROJECT'],
};

export function needsParent(candidate: Pick<CandidateWork, 'kind' | 'parent'>): boolean {
  return candidate.kind !== 'PROJECT' && !candidate.parent;
}

/** Blockers a person cannot clear by typing on the card: the card shows them and its Commit stays off (INV-2193). */
const CARD_CLEARED_BLOCKERS = new Set(['MISSING_ACCEPTANCE', 'BUG_PRIORITY', 'MISSING_PARENT', 'MISSING_FIELDS']);

export function fixedBlockers(candidate: Pick<CandidateWork, 'commitBlockers'>): Array<{ code: string; message: string }> {
  return (candidate.commitBlockers ?? []).filter((blocker) => !CARD_CLEARED_BLOCKERS.has(blocker.code));
}

/**
 * Why a selected candidate cannot go in a batch commit (INV-2193): everything
 * commit would refuse except a bug's priority, which the batch takes from the
 * priority chosen on the page. Acceptance is the stored text the batch sends,
 * so a stored placeholder stops it too. A parent or required field has to be
 * chosen on the card, so the batch stops before sending anything.
 */
export function batchCommitBlockers(candidate: Pick<CandidateWork, 'commitBlockers'>): Array<{ code: string; message: string }> {
  return (candidate.commitBlockers ?? []).filter((blocker) => blocker.code !== 'BUG_PRIORITY');
}

/**
 * Committed work needs a parent (INV-719). Shows where the candidate will live,
 * or — when it has none — offers the committed containers of its repository it
 * may legally go under; the choice is sent with the commit.
 */
function ParentField({
  candidate,
  value,
  onChange,
}: {
  candidate: CandidateWork;
  value: string;
  onChange: (parentId: string) => void;
}) {
  const t = useT();
  const missing = needsParent(candidate);
  const { data, loading } = useQuery<PlacementOptionsQueryData, { repository: string }>(PLACEMENT_OPTIONS_QUERY, {
    variables: { repository: candidate.repository ?? '' },
    skip: !missing || !candidate.repository,
  });

  if (candidate.kind === 'PROJECT') return null;
  if (candidate.parent) {
    return (
      <p className="observation-field observation-parent">
        <span>{t('issue.field.parent')}</span>
        <span>
          <span className="mono">{candidate.parent.identifier}</span> {candidate.parent.title}{' '}
          <span className="observation-card__meta">{kindLabel(candidate.parent.kind)}</span>
        </span>
      </p>
    );
  }
  if (!candidate.repository) {
    // Triaged reports (INV-749) arrive without a repository: choose the
    // project first, then where in it; committing gives it that repository.
    return <UnscopedParentField candidate={candidate} onChange={onChange} />;
  }
  const legal = LEGAL_PARENT_KINDS[candidate.kind];
  const options = [...(data?.projects?.nodes ?? []), ...(data?.milestones?.nodes ?? []), ...(data?.epics?.nodes ?? [])]
    .filter((option) => legal.includes(option.kind))
    .sort((left, right) => legal.indexOf(left.kind) - legal.indexOf(right.kind) || left.identifier.localeCompare(right.identifier, undefined, { numeric: true }));
  return (
    <label className="observation-field observation-parent observation-parent--missing">
      <span>{t('candidates.card.parentRequired')}</span>
      <Select
        size="sm"
        aria-label={t('candidates.card.parentFor', { identifier: candidate.identifier })}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={loading}
      >
        <option value="">{loading ? t('common.loading') : options.length ? t('candidates.card.parent.choose') : t('candidates.card.parent.noneInRepository')}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.kind === 'PROJECT' && candidate.kind === 'ISSUE' ? t('candidates.card.parent.noMilestone', { identifier: option.identifier }) : `${option.identifier} — ${option.title}`}
          </option>
        ))}
      </Select>
    </label>
  );
}

function isBugCandidate(candidate: CandidateWork): boolean {
  return (candidate.labels?.nodes ?? []).some((label) => label.name.trim().toLowerCase() === 'bug');
}

/** Rejected work with why, and "Restore to candidate" with a reason (INV-792). */
function RejectedWorkList({ teamKey }: { teamKey: string | null }) {
  const t = useT();
  const { data, loading, error, refetch } = useQuery<
    { issues: { nodes: Array<{ id: string; identifier: string; title: string; kind: WorkKind; repository?: string | null; updatedAt: string; rejectionReason?: string | null }> } },
    { filter: Record<string, unknown> }
  >(REJECTED_WORK_QUERY, {
    variables: { filter: { commitmentStatus: 'REJECTED', ...(teamKey ? { team: { key: { eq: teamKey } } } : {}) } },
  });
  useUndoRefresh(refetch);
  const items = data?.issues.nodes ?? [];
  if (error) return <InlineError>{t('candidates.rejected.loadFailed')}</InlineError>;
  if (loading && items.length === 0) return <LoadingState>{t('candidates.rejected.loading')}</LoadingState>;
  if (items.length === 0) {
    return <EmptyState title={t('candidates.rejected.emptyTitle')} body={t('candidates.rejected.emptyBody')} />;
  }
  return (
    <div className="observation-list" role="list" aria-label={t('candidates.rejected.listLabel')}>
      {items.map((item) => (
        <RejectedWorkRow key={item.id} item={item} onRestored={() => void refetch()} />
      ))}
    </div>
  );
}

/** Who owns a proposal before anyone chooses: the person already on it, or the only one there is. */
function startingOwner(candidate: CandidateWork, humans: WorkUserSummary[]): string {
  const assigned = candidate.assignee && candidate.assignee.actorKind !== 'AGENT' && candidate.assignee.actorKind !== 'SERVICE' ? candidate.assignee.id : '';
  return assigned || (humans.length === 1 ? humans[0]!.id : '');
}

/** Text typed on a proposal's card and not sent: its contract, and why it is declined. */
type CandidateField = 'acceptance' | 'outcome' | 'scope' | 'constraints' | 'verification';
type CandidateDraft = Partial<Record<CandidateField | 'reason', string>> & {
  /** What each contract field said when the person started on it. */
  replaces?: Partial<Record<CandidateField, string>>;
};
const CANDIDATE_FIELD_LABELS: Array<[CandidateField, PlainMessageKey]> = [
  ['outcome', 'issue.contract.outcome'],
  ['scope', 'issue.contract.scope'],
  ['constraints', 'issue.contract.constraints'],
  ['verification', 'issue.contract.verification'],
  ['acceptance', 'issue.contract.acceptance'],
];
const EMPTY_CANDIDATE_DRAFT: CandidateDraft = {};

/** A declined proposal as the undo stack keeps it. */
function declineUndoItem(issue: { id: string; identifier: string; revision: number }, resolution: WorkResolution, reason: string): DecisionUndoItem {
  return { issueId: issue.id, identifier: issue.identifier, decision: 'DECLINED', phase: 'decided', revision: issue.revision, resolution, ...(reason ? { reason } : {}) };
}

function RejectedWorkRow({
  item,
  onRestored,
}: {
  item: { id: string; identifier: string; title: string; repository?: string | null; rejectionReason?: string | null };
  onRestored: () => void;
}) {
  const t = useT();
  const [reason, setReason] = useDraft(`restore:${item.id}`, '');
  const [error, setError] = useState<Failure | null>(null);
  const [runRestore, state] = useMutation<{ workRestore: { success: boolean; message?: string | null } }, { id: string; reason: string }>(
    WORK_RESTORE_MUTATION,
  );
  async function restore() {
    setError(null);
    try {
      const result = await runRestore({ variables: { id: item.id, reason: reason.trim() } });
      if (!result.data?.workRestore.success) {
        setError(refusal(result.data?.workRestore.message, 'candidates.rejected.restoreFailed'));
        return;
      }
      setReason('');
      onRestored();
    } catch (failure) {
      setError({ text: changeErrorMessage(failure, t('candidates.rejected.restoreFailed')) });
    }
  }
  return (
    <article className="observation-card" role="listitem" aria-label={t('candidates.rejected.itemLabel', { identifier: item.identifier })}>
      <header className="observation-card__header">
        <span className="observation-card__id">{item.identifier}</span>
        <Badge tone="danger">{t('candidates.rejected.badge')}</Badge>
        {item.repository ? <span className="observation-card__meta">{item.repository}</span> : null}
      </header>
      <h2 className="observation-card__title">{item.title}</h2>
      <p className="observation-card__body">{t('candidates.rejected.why', { reason: item.rejectionReason ?? t('candidates.rejected.noReason') })}</p>
      <label className="observation-field">
        <span>{t('candidates.rejected.restoreReason')}</span>
        <input aria-label={t('candidates.rejected.restoreReasonFor', { identifier: item.identifier })} value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      {error ? <InlineError>{failureText(error)}</InlineError> : null}
      <div className="observation-card__actions">
        <Btn variant="accent" disabled={!reason.trim() || Boolean(state?.loading)} onClick={() => void restore()}>
          {t('candidates.rejected.restore')}
        </Btn>
      </div>
    </article>
  );
}

function UnscopedParentField({ candidate, onChange }: { candidate: CandidateWork; onChange: (parentId: string) => void }) {
  const t = useT();
  const teamKey = readStoredTeamKey();
  const [placement, setPlacement] = useState<CreatePlacement | null>(null);
  const { data } = useQuery<GraphProjectsQueryData>(GRAPH_PROJECTS_QUERY, {
    variables: teamKey ? { teamFilter: { key: { eq: teamKey } } } : {},
  });
  return (
    <div className="observation-field observation-parent observation-parent--missing" aria-label={t('candidates.card.parentFor', { identifier: candidate.identifier })}>
      <span>{t('candidates.card.parentRequired')}</span>
      <PlacementPicker
        projects={placementProjects(data?.projectSummary)}
        value={placement}
        source={null}
        onChange={(next) => {
          setPlacement(next);
          onChange(next?.parentId ?? '');
        }}
      />
    </div>
  );
}

export function CandidateCard({
  candidate,
  humans,
  states = [],
  otherCandidates,
  isSelected,
  needsAttention = false,
  focused = false,
  onToggleSelect,
  onCommitted,
  onRejected,
  onRefresh,
  onPriorityChange,
}: {
  candidate: CandidateWork;
  humans: WorkUserSummary[];
  /** The team's workflow states; committing may start the work in any of the open ones (INV-792). */
  states?: Array<{ id: string; name: string; type: string }>;
  otherCandidates: CandidateWork[];
  isSelected?: boolean;
  /** Briefly outlined after a batch refusal pointed at this card (INV-1047). */
  needsAttention?: boolean;
  /** The row J/K points at (INV-1087). */
  focused?: boolean;
  onToggleSelect?: (id: string) => void;
  onCommitted: () => void;
  onRejected: () => void;
  onRefresh: () => void;
  onPriorityChange?: (priority: number) => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const readOnly = candidate.viewerCanWrite === false;
  // Linking a duplicate changes both items, so only work the viewer may change is offered.
  const duplicateTargets = otherCandidates.filter((other) => other.viewerCanWrite !== false);
  // Only what the person typed on this card, kept until it is committed or declined.
  const [draft, setDraft] = useDraft<CandidateDraft>(`proposal:${candidate.id}`, EMPTY_CANDIDATE_DRAFT);
  const acceptance = draft.acceptance ?? candidate.acceptance ?? '';
  // The whole contract can be settled at commit, not only acceptance (INV-792).
  const contract = {
    outcome: draft.outcome ?? candidate.outcome ?? '',
    scope: draft.scope ?? candidate.scope ?? '',
    constraints: draft.constraints ?? candidate.constraints ?? '',
    verification: draft.verification ?? candidate.verification ?? '',
  };
  const reason = draft.reason ?? '';
  const editField = (field: CandidateField, text: string) => setDraft((current) => ({
    ...current,
    [field]: text,
    replaces: { ...current.replaces, [field]: current.replaces?.[field] ?? candidate[field] ?? '' },
  }));
  // An agent may revise a proposal while a person's text about it waits here.
  const changedMeanwhile = CANDIDATE_FIELD_LABELS.filter(([field]) => draft[field] !== undefined && draft.replaces?.[field] !== undefined && draft.replaces[field] !== (candidate[field] ?? '') && draft[field] !== (candidate[field] ?? ''));
  const takeTheirs = () => setDraft((current) => {
    const next: CandidateDraft = { ...current, replaces: { ...current.replaces } };
    for (const [field] of changedMeanwhile) {
      delete next[field];
      delete next.replaces![field];
    }
    return next;
  });
  const [targetStateId, setTargetStateId] = useState('');
  const startStates = states.filter((state) => state.type === 'UNSTARTED' || state.type === 'STARTED' || state.type === 'REVIEW' || state.type === 'BACKLOG');
  // Nobody is picked for the person: the first name on the list used to become the
  // owner of whatever was committed in a hurry.
  const [assigneeId, setAssigneeId] = useState(startingOwner(candidate, humans));
  const missingOwner = !assigneeId;
  // Rejecting says why first (INV-1118): a resolution, then the reason.
  const [resolution, setResolution] = useState<WorkResolution | ''>('');
  const [error, setError] = useState<Failure | null>(null);
  const [pendingAction, setPendingAction] = useState<'commit' | 'reject' | 'snooze' | 'duplicate' | null>(null);
  const [duplicateOfId, setDuplicateOfId] = useState('');
  const [parentChoice, setParentChoice] = useState('');
  const missingParent = needsParent(candidate);
  const unfixable = fixedBlockers(candidate);
  // Zero-bug (INV-750): a bug is committed with a priority (its SLA) or declined with a reason.
  const isBug = isBugCandidate(candidate);
  const [priority, setPriority] = useState(candidate.priority ?? 0);
  const needsPriority = isBug && !(priority >= 1 && priority <= 4);
  // Required fields are set before commit, like acceptance (INV-1505).
  const fieldDefinitions = candidate.fieldDefinitions ?? [];
  const [fieldValues, setFieldValues] = useState<FieldValues>(candidate.attributes ?? {});
  const missingFields = missingRequiredFields(fieldDefinitions, fieldValues);
  const changedFields = Object.fromEntries([
    ...Object.entries(fieldValues).filter(([key, value]) => JSON.stringify(candidate.attributes?.[key]) !== JSON.stringify(value)),
    ...Object.keys(candidate.attributes ?? {}).filter((key) => !(key in fieldValues)).map((key) => [key, null]),
  ]);
  const needsReason = isBug && !reason.trim();
  const rejectBlockedReason = !resolution ? t('candidates.card.rejectNeedResolution') : needsReason ? t('candidates.card.rejectNeedReason') : null;
  const [runCommit] = useMutation<WorkCommitMutationData, WorkCommitMutationVariables>(WORK_COMMIT_MUTATION);
  const [runReject] = useMutation<WorkRejectMutationData, WorkRejectMutationVariables>(WORK_REJECT_MUTATION);
  const [runSnooze] = useMutation<SnoozeMutationData, SnoozeMutationVariables>(ISSUE_SNOOZE_MUTATION);
  const [runLink] = useMutation<WorkLinkMutationData, WorkLinkMutationVariables>(WORK_LINK_MUTATION);

  const snoozed = isSnoozed(candidate);

  async function handleSnooze(days: number | null) {
    setError(null);
    setPendingAction('snooze');
    try {
      const result = await runSnooze({
        variables: {
          id: candidate.id,
          input: {
            expectedRevision: candidate.revision,
            ...(days === null
              ? { snoozedUntil: null }
              : { snoozedUntil: new Date(Date.now() + days * 24 * 60 * 60_000).toISOString() }),
          },
        },
      });
      if (!result.data?.issueUpdate.success) {
        setError(refusal(result.data?.issueUpdate.message, 'candidates.card.snoozeFailed'));
        return;
      }
      // Snoozing is one undo entry like any other field edit (INV-839).
      const written = result.data.issueUpdate.issue;
      if (written) {
        recordFieldGesture([{
          issueId: candidate.id,
          identifier: candidate.identifier,
          after: { snoozedUntil: written.snoozedUntil ?? null },
          before: { snoozedUntil: candidate.snoozedUntil ?? null },
          revision: written.revision,
          summary: days === null ? t('candidates.card.undo.unsnoozed') : t('candidates.card.undo.snoozed'),
          reverseSummary: days === null ? t('candidates.card.undo.snoozed') : t('candidates.card.undo.unsnoozed'),
        }]);
      }
      onRefresh();
    } catch (err) {
      setError({ text: changeErrorMessage(err, t('candidates.card.snoozeFailed')) });
    } finally {
      setPendingAction(null);
    }
  }

  async function handleRecordBlocker(identifier: string) {
    setError(null);
    setPendingAction('duplicate');
    try {
      const result = await runLink({ variables: { fromId: identifier, toId: candidate.id, type: 'BLOCKS' } });
      if (!result.data?.workLink.success) {
        setError({ text: result.data?.workLink.message ?? t('candidates.card.blockerFailed', { identifier }) });
        return;
      }
      onRefresh();
    } catch (failure) {
      setError({ text: changeErrorMessage(failure, t('candidates.card.blockerFailed', { identifier })) });
    } finally {
      setPendingAction(null);
    }
  }

  async function handleMarkDuplicate() {
    if (!duplicateOfId) return;
    setError(null);
    setPendingAction('duplicate');
    try {
      const result = await runLink({
        variables: { fromId: candidate.id, toId: duplicateOfId, type: 'DUPLICATE_OF' },
      });
      if (!result.data?.workLink.success) {
        setError(refusal(result.data?.workLink.message, 'candidates.card.duplicateFailed'));
        return;
      }
      // The link and the closed proposal go together, so one undo cannot take both back.
      recordFinalDecision(t('issue.undo.closedAsDuplicate', { identifier: candidate.identifier }));
      onRefresh();
    } catch (failure) {
      setError({ text: changeErrorMessage(failure, t('candidates.card.duplicateFailed')) });
    } finally {
      setPendingAction(null);
    }
  }

  // ⌘↵ on the focused card commits it with what the card holds (INV-1087).
  const commitRef = useRef<() => void>(() => undefined);
  const snoozeRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const onCommit = (event: Event) => {
      if ((event as CustomEvent<{ id: string }>).detail?.id === candidate.id) commitRef.current();
    };
    const onSnooze = (event: Event) => {
      if ((event as CustomEvent<{ id: string }>).detail?.id === candidate.id) snoozeRef.current();
    };
    window.addEventListener(COMMIT_CANDIDATE_EVENT, onCommit);
    window.addEventListener(SNOOZE_CANDIDATE_EVENT, onSnooze);
    return () => {
      window.removeEventListener(COMMIT_CANDIDATE_EVENT, onCommit);
      window.removeEventListener(SNOOZE_CANDIDATE_EVENT, onSnooze);
    };
  }, [candidate.id]);

  async function handleCommit() {
    setError(null);
    setPendingAction('commit');
    try {
      const result = await runCommit({
        variables: {
          id: candidate.id,
          input: {
            expectedRevision: candidate.revision,
            ...(acceptance.trim() ? { acceptance: acceptance.trim() } : {}),
            ...(assigneeId ? { assigneeId } : {}),
            ...(missingParent && parentChoice ? { parentId: parentChoice } : {}),
            ...(isBug ? { priority } : {}),
            ...(Object.fromEntries(
              (Object.keys(contract) as Array<keyof typeof contract>)
                .filter((field) => contract[field].trim() !== (candidate[field] ?? '').trim())
                .map((field) => [field, contract[field].trim()]),
            ) as Partial<typeof contract>),
            ...(targetStateId ? { stateId: targetStateId } : {}),
            ...(Object.keys(changedFields).length ? { attributes: changedFields } : {}),
          },
        },
      });

      const committedIssue = result.data?.workCommit.issue;
      if (!result.data?.workCommit.success || !committedIssue) {
        setError(refusal(result.data?.workCommit.message, COMMIT_ERROR_MESSAGE));
        return;
      }

      if (committedIssue.revision) {
        recordCommitGesture([
          commitUndoItem(candidate, committedIssue.revision, {
            acceptance: acceptance.trim() || candidate.acceptance || '',
            assigneeId: assigneeId || candidate.assignee?.id || null,
            priority: isBug ? priority : (candidate.priority ?? null),
          }),
        ]);
      }
      setDraft(EMPTY_CANDIDATE_DRAFT);
      onCommitted();
    } catch (err) {
      setError({ text: changeErrorMessage(err, t(COMMIT_ERROR_MESSAGE)) });
    } finally {
      setPendingAction(null);
    }
  }

  async function handleReject() {
    if (!resolution) return;
    setError(null);
    setPendingAction('reject');
    try {
      const result = await runReject({
        variables: {
          id: candidate.id,
          input: {
            expectedRevision: candidate.revision,
            resolution,
            ...(reason.trim() ? { reason: reason.trim() } : {}),
          },
        },
      });

      if (!result.data?.workReject.success || !result.data.workReject.issue) {
        setError(refusal(result.data?.workReject.message, REJECT_ERROR_MESSAGE));
        return;
      }

      recordDecisionGesture([declineUndoItem(result.data.workReject.issue, resolution, reason.trim())]);
      setDraft(EMPTY_CANDIDATE_DRAFT);
      onRejected();
    } catch (err) {
      setError({ text: changeErrorMessage(err, t(REJECT_ERROR_MESSAGE)) });
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <article
      className={`observation-card${isSelected ? ' observation-card--selected' : ''}${needsAttention ? ' observation-card--attention' : ''}${focused ? ' observation-card--focused' : ''}`}
      data-list-key-id={candidate.id}
      aria-current={focused ? 'true' : undefined}
      aria-label={t('candidates.card.label', { identifier: candidate.identifier })}
      id={`candidate-${candidate.id}`}
    >
      <header className="observation-card__header">
        {onToggleSelect && !readOnly ? (
          <label className="candidates-select-checkbox" title={t('board.card.select', { identifier: candidate.identifier })}>
            <input
              type="checkbox"
              checked={isSelected ?? false}
              onChange={() => onToggleSelect(candidate.id)}
            />
          </label>
        ) : null}
        <button
          type="button"
          className="observation-card__id"
          onClick={() => navigate(`/work/${candidate.id}`)}
        >
          {candidate.identifier}
        </button>
        <Badge tone="accent">{snoozed ? t('candidates.card.snoozedBadge') : t('candidates.card.badge')}</Badge>
        {!acceptance.trim() ? (
          <Badge tone="danger" title={t('candidates.card.needsAcceptance.title')}>
            {t('candidates.card.needsAcceptance')}
          </Badge>
        ) : null}
        {missingParent && !parentChoice ? (
          <Badge tone="danger" title={t('candidates.card.needsParent.title')}>
            {t('candidates.card.needsParent')}
          </Badge>
        ) : null}
        {missingOwner ? (
          <Badge tone="danger" title={t('candidates.card.commitNeedOwner')}>
            {t('candidates.card.needsOwner')}
          </Badge>
        ) : null}
        {missingFields.length > 0 ? (
          <Badge tone="danger" title={t('candidates.card.needsFields.title', { fields: missingFields.join(', ') })}>
            {t('candidates.card.needsFields')}
          </Badge>
        ) : null}
        {(() => {
          const badge = targetStateBadge(candidate);
          return badge ? (
            <Badge tone="accent" title={t(badge.title)}>
              {t(badge.label)}
            </Badge>
          ) : null;
        })()}
        <span className="observation-card__meta">{candidate.team.key}</span>
        {candidate.repository ? (
          <span className="observation-card__meta observation-card__repo">{candidate.repository}</span>
        ) : null}
        <span className="observation-card__meta">{t('review.page.revision', { revision: candidate.revision })}</span>
      </header>
      <h2 className="observation-card__title">{candidate.title}</h2>
      {/* Before the description, so a collapsed card still shows them (INV-2489). */}
      <AttachmentChips files={candidate.attachments ?? []} label={t('candidates.card.files', { identifier: candidate.identifier })} />
      {candidate.description ? <MarkdownRenderer content={candidate.description} clamp={6} size="sm" className="observation-card__body" /> : null}
      <TriageSuggestions key={`${candidate.id}:${candidate.revision}`} workId={candidate.id} />
      {/* A team Viewer reads the card but cannot commit or decline it (INV-2159). */}
      <fieldset className="observation-fieldset" disabled={readOnly}>
        <div className="observation-contract observation-contract--edit">
          {(
            [
              ['outcome', 'issue.contract.outcome'],
              ['scope', 'issue.contract.scope'],
              ['constraints', 'issue.contract.constraints'],
              ['verification', 'issue.contract.verification'],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="observation-field">
              <span>{t(label)}</span>
              <textarea
                aria-label={t('candidates.card.fieldFor', { field: t(label), identifier: candidate.identifier })}
                value={contract[field]}
                rows={2}
                onChange={(event) => editField(field, event.target.value)}
              />
            </label>
          ))}
        </div>
        <label className="observation-field">
          <span>{t('issue.contract.acceptance')}</span>
          <textarea
            id={`acceptance-${candidate.id}`}
            aria-label={t('candidates.card.fieldFor', { field: t('issue.contract.acceptance'), identifier: candidate.identifier })}
            value={acceptance}
            onChange={(event) => editField('acceptance', event.target.value)}
            rows={3}
          />
        </label>
        {changedMeanwhile.length > 0 ? (
          <DraftNote tone="warn" actions={<Btn size="sm" variant="subtle" onClick={takeTheirs}>{t('candidates.card.useTheirs')}</Btn>}>
            {t('candidates.card.changedMeanwhile', { fields: changedMeanwhile.map(([, label]) => t(label)).join(t('common.form.separator')) })}
          </DraftNote>
        ) : null}
        {startStates.length > 0 ? (
          <label className="observation-field">
            <span>{t('candidates.card.startsIn')}</span>
            <Select
              size="sm"
              aria-label={t('candidates.card.startingStateFor', { identifier: candidate.identifier })}
              value={targetStateId}
              onChange={(event) => setTargetStateId(event.target.value)}
            >
              <option value="">{t('candidates.card.defaultState')}</option>
              {startStates.map((state) => (
                <option key={state.id} value={state.id}>
                  {stateLabel(state)}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        <label className="observation-field">
          <span>{t('candidates.card.owner')}</span>
          <Select
            id={`owner-${candidate.id}`}
            size="sm"
            aria-label={t('candidates.card.ownerFor', { identifier: candidate.identifier })}
            value={assigneeId}
            onChange={(event) => setAssigneeId(event.target.value)}
          >
            <option value="">{t('candidates.card.selectOwner')}</option>
            {humans.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name ?? user.email ?? user.id}
              </option>
            ))}
          </Select>
        </label>
        <ParentField candidate={candidate} value={parentChoice} onChange={setParentChoice} />
        <DialogFields definitions={fieldDefinitions} values={fieldValues} onChange={setFieldValues} disabled={pendingAction !== null} />
        {isBug ? (
          <label className="observation-field">
            <span>{t('candidates.card.priority')}</span>
            <Select
              size="sm"
              aria-label={t('candidates.card.priorityFor', { identifier: candidate.identifier })}
              value={priority}
              onChange={(event) => {
                const next = Number(event.target.value);
                setPriority(next);
                onPriorityChange?.(next);
              }}
            >
              <option value={0} disabled>
                {t('candidates.card.choosePriority')}
              </option>
              <option value={1}>{t('candidates.card.slaHours', { priority: priorityLabel(1), hours: 24 })}</option>
              <option value={2}>{t('candidates.card.slaHours', { priority: priorityLabel(2), hours: 48 })}</option>
              <option value={3}>{t('candidates.card.slaDays', { priority: priorityLabel(3), days: 7 })}</option>
              <option value={4}>{t('candidates.card.slaDays', { priority: priorityLabel(4), days: 7 })}</option>
            </Select>
          </label>
        ) : null}
        {(candidate.dependencyHints ?? []).length > 0 ? (
          <div className="observation-dependency-hint" role="note" aria-label={t('candidates.card.dependencyHintsFor', { identifier: candidate.identifier })}>
            <span>{t('candidates.card.readsLikeDepends')}</span>
            {(candidate.dependencyHints ?? []).map((identifier) => (
              <Btn
                key={identifier}
                variant="subtle"
                disabled={pendingAction !== null}
                title={t('candidates.card.linkBlocker', { identifier, candidate: candidate.identifier })}
                onClick={() => void handleRecordBlocker(identifier)}
              >
                {t('candidates.card.blocksThis', { identifier })}
              </Btn>
            ))}
            <span className="observation-card__meta">{t('candidates.card.notLinkedYet')}</span>
          </div>
        ) : null}
        <label className="observation-field">
          <span>{t('close.resolution')}</span>
          <ResolutionSelect ariaLabel={t('candidates.card.resolutionFor', { identifier: candidate.identifier })} value={resolution} onChange={setResolution} />
        </label>
        <label className="observation-field">
          <span>{t('candidates.card.declineReason')}</span>
          <input
            aria-label={t('candidates.card.declineReasonFor', { identifier: candidate.identifier })}
            value={reason}
            onChange={(event) => setDraft((current) => ({ ...current, reason: event.target.value }))}
            placeholder={isBug ? t('candidates.card.declineBugReason') : t('candidates.card.optional')}
          />
        </label>
      </fieldset>
      {readOnly ? <p className="page-note page-note--wrap" role="note">{readOnlyTeamMessage()}</p> : null}
      {unfixable.map((blocker) => (
        <InlineError key={blocker.code}>{commitBlockerText(blocker)}</InlineError>
      ))}
      {error ? <InlineError>{failureText(error)}</InlineError> : null}
      <div className="observation-card__actions">
        {(() => {
          const blocked = readOnly || pendingAction !== null || snoozed || (missingParent && !parentChoice) || missingOwner || needsPriority || missingFields.length > 0 || unfixable.length > 0;
          commitRef.current = () => {
            if (!blocked) void handleCommit();
            else document.getElementById(missingOwner && acceptance.trim() ? `owner-${candidate.id}` : `acceptance-${candidate.id}`)?.focus();
          };
          snoozeRef.current = () => {
            if (!readOnly && pendingAction === null && !snoozed) void handleSnooze(7);
          };
          return null;
        })()}
        <Btn
          variant="accent"
          icon={<IcoCheck size={12} />}
          disabled={readOnly || pendingAction !== null || snoozed || (missingParent && !parentChoice) || missingOwner || needsPriority || missingFields.length > 0 || unfixable.length > 0}
          {...(unfixable.length
            ? { title: commitBlockerText(unfixable[0]!) }
            : missingParent && !parentChoice
            ? { title: t('candidates.card.commitNeedParent') }
            : missingOwner
            ? { title: t('candidates.card.commitNeedOwner') }
            : needsPriority
              ? { title: t('candidates.card.commitNeedPriority') }
              : missingFields.length
                ? { title: t('candidates.card.commitNeedFields', { fields: missingFields.join(', ') }) }
                : {})}
          onClick={() => void handleCommit()}
        >
          {pendingAction === 'commit' ? t('candidates.card.committing') : t('candidates.card.commit')}
        </Btn>
        <Btn
          variant="danger"
          icon={<IcoClose size={12} />}
          disabled={readOnly || pendingAction !== null || Boolean(rejectBlockedReason)}
          {...(rejectBlockedReason ? { title: rejectBlockedReason } : {})}
          onClick={() => void handleReject()}
        >
          {pendingAction === 'reject' ? t('candidates.card.declining') : t('candidates.card.decline')}
        </Btn>
        {snoozed ? (
          <Btn variant="ghost" disabled={readOnly || pendingAction !== null} onClick={() => void handleSnooze(null)}>
            {t('candidates.card.wake')}
          </Btn>
        ) : (
          <>
            <Btn variant="ghost" disabled={readOnly || pendingAction !== null} onClick={() => void handleSnooze(7)}>
              {t('candidates.card.snooze7')}
            </Btn>
            <Btn variant="ghost" disabled={readOnly || pendingAction !== null} onClick={() => void handleSnooze(30)}>
              {t('candidates.card.snooze30')}
            </Btn>
          </>
        )}
        <Btn variant="ghost" onClick={() => navigate(`/work/${candidate.id}`)}>
          {t('review.page.openContext')}
        </Btn>
      </div>
      {!snoozed && !readOnly && duplicateTargets.length > 0 ? (
        <label className="observation-field observation-field--inline">
          <span>{t('candidates.card.markDuplicate')}</span>
          <Select
            size="sm"
            aria-label={t('candidates.card.markDuplicateFor', { identifier: candidate.identifier })}
            value={duplicateOfId}
            onChange={(event) => setDuplicateOfId(event.target.value)}
          >
            <option value="">{t('candidates.card.selectWork')}</option>
            {duplicateTargets.map((other) => (
              <option key={other.id} value={other.id}>
                {other.identifier} — {other.title}
              </option>
            ))}
          </Select>
          <Btn
            variant="subtle"
            disabled={!duplicateOfId || pendingAction !== null}
            onClick={() => void handleMarkDuplicate()}
          >
            {pendingAction === 'duplicate' ? t('candidates.card.linking') : t('candidates.card.linkDuplicate')}
          </Btn>
        </label>
      ) : null}
    </article>
  );
}

export function CandidatesPage() {
  const t = useT();
  const navigate = useNavigate();
  const teamKey = readStoredTeamKey();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedProject = searchParams.get('project');
  // Shared batch filters (INV-1077); ?type=bug keeps working for bug triage (INV-750).
  const workFilters = useWorkFilters(() => setSelectedIds([]));
  const bugsOnly = workFilters.filters.type === 'bug';
  const filterIql = filtersToIql(workFilters.filters);
  // Rejected work, to review and restore (INV-792).
  const showRejected = searchParams.get('view') === 'rejected';
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // Back/Forward can change the filters or project too: drop a selection made for another list.
  useEffect(() => {
    setSelectedIds([]);
  }, [filterIql, selectedProject]);

  useEffect(() => {
    function onSelect(event: Event) {
      const ids = (event as CustomEvent<{ ids?: string[] }>).detail?.ids ?? [];
      setSelectedIds(ids.filter((id) => typeof id === 'string'));
    }
    window.addEventListener(selectCandidatesEventName(), onSelect);
    return () => window.removeEventListener(selectCandidatesEventName(), onSelect);
  }, []);
  const [priorityById, setPriorityById] = useState<Record<string, number>>({});
  const [bulkAssigneeId, setBulkAssigneeId] = useState('');
  const [isBulkProcessing, setIsBulkProcessing] = useState(false);
  const [bulkAction, setBulkAction] = useState<'commit' | 'reject' | null>(null);
  // One resolution for the whole batch (INV-1118); nothing is rejected until it is chosen.
  const [bulkResolution, setBulkResolution] = useState<WorkResolution | ''>('');
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });
  const [bulkError, setBulkError] = useState<string | null>(null);
  // Candidates a batch refused for a blank acceptance: each gets a button that
  // takes the person to the box to fill (INV-1047).
  const [acceptanceMissing, setAcceptanceMissing] = useState<CandidateWork[]>([]);
  const [attentionId, setAttentionId] = useState<string | null>(null);
  function focusAcceptance(candidate: CandidateWork) {
    const box = document.getElementById(`acceptance-${candidate.id}`);
    box?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    box?.focus();
    setAttentionId(candidate.id);
    window.setTimeout(() => setAttentionId((current) => (current === candidate.id ? null : current)), 2500);
  }
  const [commitGlance, setCommitGlance] = useState<CommitGlanceState | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [paginationError, setPaginationError] = useState(false);

  const [runCommit] = useMutation<WorkCommitMutationData, WorkCommitMutationVariables>(WORK_COMMIT_MUTATION);
  const [runReject] = useMutation<WorkRejectMutationData, WorkRejectMutationVariables>(WORK_REJECT_MUTATION);

  const repositoryFilter = useMemo(() => {
    if (!selectedProject) return undefined;
    if (selectedProject === '__none__') {
      return { isNull: true };
    }
    return { eq: selectedProject };
  }, [selectedProject]);

  const { data, error, fetchMore, loading, refetch } = useQuery<
    CandidatesPageQueryData,
    CandidatesPageQueryVariables
  >(
    CANDIDATES_PAGE_QUERY,
    {
      variables: {
        first: 100,
        teamFilter: teamKey ? { key: { eq: teamKey } } : null,
        query: filterIql || null,
        filter: {
          commitmentStatus: 'CANDIDATE',
          ...(teamKey ? { team: { key: { eq: teamKey } } } : {}),
          ...(repositoryFilter ? { repository: repositoryFilter } : {}),
        },
      },
    },
  );

  useUndoRefresh(refetch);

  const humansByTeam = useMemo(() => {
    const result = new Map<string, WorkUserSummary[]>();
    for (const team of data?.teams.nodes ?? []) {
      const unique = new Map(
        humanUsers(team.memberships.nodes.map((membership) => membership.user)).map((user) => [user.id, user]),
      );
      result.set(team.id, Array.from(unique.values()));
    }
    return result;
  }, [data?.teams.nodes]);

  const statesByTeam = useMemo(
    () => new Map((data?.teams.nodes ?? []).map((team) => [team.id, team.states?.nodes ?? []])),
    [data?.teams.nodes],
  );

  const allHumans = useMemo(() => {
    const all = Array.from(humansByTeam.values()).flat();
    const unique = new Map<string, WorkUserSummary>();
    for (const u of all) {
      if (!unique.has(u.id)) unique.set(u.id, u);
    }
    return Array.from(unique.values());
  }, [humansByTeam]);

  const candidates = useMemo(
    () => (data?.issues.nodes ?? []).filter((candidate) => !candidate.hasPendingDeliveryChange && (!bugsOnly || isBugCandidate(candidate))),
    [data?.issues.nodes, bugsOnly],
  );
  const candidateSummary = data?.candidateSummary;
  const summaryProjects = useMemo(() => candidateSummary?.projects ?? [], [candidateSummary?.projects]);
  const noRepoCount = candidateSummary?.noRepositoryCount ?? 0;
  const totalCandidateCount = candidateSummary?.totalCount ?? candidates.length;

  const repositories = useMemo(() => {
    if (summaryProjects.length > 0) {
      return summaryProjects.map((p) => p.repository);
    }
    const repos = new Set<string>();
    for (const c of candidates) {
      if (c.repository) repos.add(c.repository);
    }
    return Array.from(repos).sort();
  }, [summaryProjects, candidates]);

  const currentProjectTotal = useMemo(() => {
    if (!selectedProject) return totalCandidateCount;
    if (selectedProject === '__none__') return noRepoCount;
    const match = summaryProjects.find((p) => p.repository === selectedProject);
    return match ? match.totalCount : candidates.filter((c) => c.repository === selectedProject).length;
  }, [selectedProject, totalCandidateCount, noRepoCount, summaryProjects, candidates]);

  const projectOptions = useMemo<AvailableProject[]>(() => {
    const repos = selectedProject && selectedProject !== '__none__' && !repositories.includes(selectedProject)
      ? [...repositories, selectedProject]
      : repositories;
    return repos.map((repo) => {
      const projectMeta = summaryProjects.find((p) => p.repository === repo);
      const count = projectMeta ? projectMeta.totalCount : candidates.filter((c) => c.repository === repo).length;
      return { id: repo, identifier: '', name: repo, key: repo, issueCount: count };
    });
  }, [repositories, selectedProject, summaryProjects, candidates]);

  function selectProject(repo: string | null) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (repo) {
        next.set('project', repo);
      } else {
        next.delete('project');
      }
      return next;
    });
    setSelectedIds([]);
  }

  const snoozedCandidates = useMemo(() => candidates.filter(isSnoozed), [candidates]);
  const activeCandidates = useMemo(() => candidates.filter((c) => !isSnoozed(c)), [candidates]);

  const filteredActiveCandidates = useMemo(() => {
    if (!selectedProject) return activeCandidates;
    if (selectedProject === '__none__') return activeCandidates.filter((c) => !c.repository);
    return activeCandidates.filter((c) => c.repository === selectedProject);
  }, [activeCandidates, selectedProject]);

  const filteredSnoozedCandidates = useMemo(() => {
    if (!selectedProject) return snoozedCandidates;
    if (selectedProject === '__none__') return snoozedCandidates.filter((c) => !c.repository);
    return snoozedCandidates.filter((c) => c.repository === selectedProject);
  }, [snoozedCandidates, selectedProject]);

  const selectableIdSet = useMemo(
    () => new Set([...filteredActiveCandidates, ...filteredSnoozedCandidates].map((c) => c.id)),
    [filteredActiveCandidates, filteredSnoozedCandidates],
  );

  // Drop selected IDs that are no longer in the rendered candidate list (e.g. after single-card commit/reject or refetch).
  useEffect(() => {
    if (loading || !data) return;
    setSelectedIds((curr) => {
      const next = curr.filter((id) => selectableIdSet.has(id));
      return next.length === curr.length ? curr : next;
    });
    setAcceptanceMissing((curr) => {
      const next = curr.filter((c) => selectableIdSet.has(c.id));
      return next.length === curr.length ? curr : next;
    });
  }, [data, loading, selectableIdSet]);

  const allVisibleSelected =
    filteredActiveCandidates.length > 0 &&
    filteredActiveCandidates.every((c) => selectedIds.includes(c.id));
  const someVisibleSelected =
    filteredActiveCandidates.some((c) => selectedIds.includes(c.id));

  function dropCandidateSelection(id: string) {
    setSelectedIds((curr) => (curr.includes(id) ? curr.filter((item) => item !== id) : curr));
    setAcceptanceMissing((curr) => (curr.some((c) => c.id === id) ? curr.filter((c) => c.id !== id) : curr));
  }

  function toggleSelect(id: string) {
    setSelectedIds((curr) =>
      curr.includes(id) ? curr.filter((item) => item !== id) : [...curr, id],
    );
  }

  function selectAllVisible() {
    const visibleIds = filteredActiveCandidates.map((c) => c.id);
    setSelectedIds((curr) =>
      Array.from(new Set([...curr.filter((id) => selectableIdSet.has(id)), ...visibleIds])),
    );
  }

  function clearSelection() {
    setSelectedIds([]);
  }

  // J/K, X, ⇧A, ⇧X, Enter like the board; ⌘↵ commits the focused card (INV-1087).
  const listKeys = useListKeys(filteredActiveCandidates, {
    onToggle: (candidate) => toggleSelect(candidate.id),
    onSelectAll: selectAllVisible,
    onClear: clearSelection,
    onOpen: (candidate) => navigate(`/work/${candidate.id}`),
    onPrimary: (candidate) => window.dispatchEvent(new CustomEvent(COMMIT_CANDIDATE_EVENT, { detail: { id: candidate.id } })),
  });

  const effectivePriority = (candidate: CandidateWork) => priorityById[candidate.id] ?? candidate.priority ?? 0;
  const selectedBugsNeedingPriority = useMemo(
    () =>
      candidates.filter(
        (c) => selectedIds.includes(c.id) && isBugCandidate(c) && !(effectivePriority(c) >= 1 && effectivePriority(c) <= 4),
      ),
    [candidates, selectedIds, priorityById],
  );

  async function handleBatchCommit() {
    if (selectedIds.length === 0 || isBulkProcessing) return;
    if (selectedBugsNeedingPriority.length > 0) {
      setBulkError(
        `${t('candidates.batch.result', { committed: 0, failed: selectedBugsNeedingPriority.length })} ${selectedBugsNeedingPriority
          .map((c) => t('candidates.batch.item', { identifier: c.identifier, reason: t('candidates.blocker.bugPriority') }))
          .join(' · ')}`,
      );
      return;
    }
    // Acceptance is what the agent will be held to; a batch used to fill a
    // blank one with "Accepted and committed for execution: <title>", which
    // let dozens of items through with no criteria at all (INV-998).
    const selectedNeedingAcceptance = candidates.filter((c) => selectedIds.includes(c.id) && !(c.acceptance ?? '').trim());
    if (selectedNeedingAcceptance.length > 0) {
      setAcceptanceMissing(selectedNeedingAcceptance);
      setBulkError(
        `${t('candidates.batch.resultColon', { committed: 0, failed: selectedNeedingAcceptance.length })} ${selectedNeedingAcceptance
          .map((c) => t('candidates.batch.needsAcceptance', { identifier: c.identifier }))
          .join(' · ')}. ${t('candidates.batch.fillAcceptance')}`,
      );
      focusAcceptance(selectedNeedingAcceptance[0]!);
      return;
    }
    setAcceptanceMissing([]);
    const ownerless = bulkAssigneeId ? [] : candidates.filter((c) => selectedIds.includes(c.id) && !startingOwner(c, humansByTeam.get(c.team.id) ?? []));
    if (ownerless.length > 0) {
      setBulkError(
        `${t('candidates.batch.resultColon', { committed: 0, failed: ownerless.length })} ${ownerless
          .map((c) => t('candidates.batch.needsOwner', { identifier: c.identifier }))
          .join(' · ')}. ${t('candidates.batch.chooseOwner')}`,
      );
      return;
    }
    // A parent, a required field or a state commit refuses (INV-2193): stop
    // here and say which, instead of committing some and failing the rest.
    const selectedBlocked = candidates
      .filter((c) => selectedIds.includes(c.id))
      .flatMap((c) => batchCommitBlockers(c).map((blocker) => ({ identifier: c.identifier, message: commitBlockerText(blocker) })));
    if (selectedBlocked.length > 0) {
      const count = new Set(selectedBlocked.map((item) => item.identifier)).size;
      setBulkError(
        `${t.plural('candidates.batch.nothingCommitted', count)} ${selectedBlocked
          .map((item) => t('candidates.batch.item', { identifier: item.identifier, reason: item.message }))
          .join(' · ')} ${t.plural('candidates.batch.fixOnCard', count)}`,
      );
      return;
    }
    setIsBulkProcessing(true);
    setBulkAction('commit');
    setBulkError(null);
    setBulkProgress({ done: 0, total: selectedIds.length });

    const toCommit = candidates.filter((c) => selectedIds.includes(c.id));
    let successCount = 0;
    let failCount = 0;
    const failures: Array<{ identifier: string; reason: string }> = [];
    const committedCandidates: CandidateWork[] = [];
    const undoItems: CommitUndoItem[] = [];

    for (let i = 0; i < toCommit.length; i++) {
      const candidate = toCommit[i];
      if (!candidate) continue;
      const assigneeId = bulkAssigneeId || startingOwner(candidate, humansByTeam.get(candidate.team.id) ?? []);
      const acceptance = (candidate.acceptance ?? '').trim();

      try {
        const result = await runCommit({
          variables: {
            id: candidate.id,
            input: {
              expectedRevision: candidate.revision,
              acceptance,
              ...(assigneeId ? { assigneeId } : {}),
              ...(isBugCandidate(candidate) && effectivePriority(candidate) >= 1 && effectivePriority(candidate) <= 4
                ? { priority: effectivePriority(candidate) }
                : {}),
            },
          },
        });
        // A refused commit comes back as success:false, not as an exception.
        if (result.data?.workCommit.success && result.data.workCommit.issue) {
          successCount++;
          committedCandidates.push(candidate);
          if (result.data.workCommit.issue.revision) {
            undoItems.push(commitUndoItem(candidate, result.data.workCommit.issue.revision, {
              acceptance,
              assigneeId: assigneeId ?? null,
              priority: isBugCandidate(candidate) ? effectivePriority(candidate) : (candidate.priority ?? null),
            }));
          }
        } else {
          failCount++;
          failures.push({ identifier: candidate.identifier, reason: result.data?.workCommit.message ?? t('candidates.batch.refused') });
        }
      } catch (err) {
        failCount++;
        failures.push({ identifier: candidate.identifier, reason: isForbiddenError(err) ? readOnlyTeamMessage() : err instanceof Error ? err.message : t('candidates.batch.failed') });
      }
      setBulkProgress({ done: i + 1, total: toCommit.length });
    }

    setIsBulkProcessing(false);
    setBulkAction(null);
    setSelectedIds([]);
    if (failCount > 0) {
      setBulkError(`${t('candidates.batch.result', { committed: successCount, failed: failCount })} ${summarizeFailures(failures)}`);
    }
    if (successCount > 0) {
      recordCommitGesture(undoItems);
      setCommitGlance({ committed: committedCandidates, failCount });
    }
    void refetch();
  }

  async function handleBatchReject() {
    if (selectedIds.length === 0 || isBulkProcessing || !bulkResolution) return;
    setIsBulkProcessing(true);
    setBulkAction('reject');
    setBulkError(null);
    setBulkProgress({ done: 0, total: selectedIds.length });

    const toReject = candidates.filter((c) => selectedIds.includes(c.id));
    let successCount = 0;
    let failCount = 0;

    const rejectFailures: Array<{ identifier: string; reason: string }> = [];
    const declined: DecisionUndoItem[] = [];
    for (let i = 0; i < toReject.length; i++) {
      const candidate = toReject[i];
      if (!candidate) continue;
      try {
        const result = await runReject({
          variables: {
            id: candidate.id,
            input: {
              expectedRevision: candidate.revision,
              resolution: bulkResolution,
              reason: t('candidates.batch.declinedReason'),
            },
          },
        });
        if (result?.data && !result.data.workReject.success) throw new Error(result.data.workReject.message ?? t('candidates.batch.refused'));
        if (result?.data?.workReject.issue) declined.push(declineUndoItem(result.data.workReject.issue, bulkResolution, t('candidates.batch.declinedReason')));
        successCount++;
      } catch (err) {
        failCount++;
        rejectFailures.push({ identifier: candidate.identifier, reason: isForbiddenError(err) ? readOnlyTeamMessage() : err instanceof Error ? err.message : t('candidates.batch.failed') });
      }
      setBulkProgress({ done: i + 1, total: toReject.length });
    }

    recordDecisionGesture(declined);
    setIsBulkProcessing(false);
    setBulkAction(null);
    setSelectedIds([]);
    if (failCount > 0) {
      setBulkError(`${t('candidates.batch.rejectedResult', { rejected: successCount, failed: failCount })} ${summarizeFailures(rejectFailures)}`);
    }
    void refetch();
  }

  const pageInfo = data?.issues.pageInfo;

  async function handleLoadMore() {
    if (!pageInfo?.hasNextPage || !pageInfo.endCursor) return;
    setLoadingMore(true);
    setPaginationError(false);
    try {
      await fetchMore({
        variables: { after: pageInfo.endCursor },
        updateQuery: (previous, { fetchMoreResult }) => {
          const summary = fetchMoreResult.candidateSummary ?? previous.candidateSummary ?? null;
          return {
            ...fetchMoreResult,
            ...(summary !== undefined ? { candidateSummary: summary } : {}),
            teams: previous.teams,
            issues: {
              ...fetchMoreResult.issues,
              nodes: [...previous.issues.nodes, ...fetchMoreResult.issues.nodes],
            },
          };
        },
      });
    } catch {
      setPaginationError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="observation-page">
      <PageHeader
        title={t('shell.nav.candidates')}
        count={currentProjectTotal}
        hint={t('candidates.page.hint')}
      />

      <PageToolbar
        aria-label={t('candidates.page.filtersLabel')}
        projects={
          repositories.length > 0 || noRepoCount > 0 || selectedProject ? (
            <ProjectFilterCombobox
              projects={projectOptions}
              selectedProjectKey={selectedProject}
              totalCount={totalCandidateCount}
              onSelectProject={selectProject}
              showQuickPills
              extraOptions={noRepoCount > 0 || selectedProject === '__none__' ? [{ key: '__none__', label: t('candidates.page.noRepository'), count: noRepoCount }] : []}
            />
          ) : null
        }
        filters={!showRejected ? <WorkFilterBar {...workFilters} /> : null}
        view={
          <Btn
            variant="subtle"
            active={showRejected}
            onClick={() =>
              setSearchParams((previous) => {
                const next = new URLSearchParams(previous);
                if (showRejected) next.delete('view');
                else next.set('view', 'rejected');
                return next;
              })
            }
          >
            {t('candidates.page.declined')}
          </Btn>
        }
      />

      <PageBody>
        {!showRejected ? <DeliveryChangeQueue repository={repositoryFilter?.eq} noRepository={repositoryFilter?.isNull} teamKey={teamKey} bugsOnly={bugsOnly} /> : null}
        {showRejected ? (
          <RejectedWorkList teamKey={teamKey} />
        ) : error ? (
          <div role="alert">
            <EmptyState
              title={t('candidates.page.loadFailedTitle')}
              body={t('candidates.page.loadFailedBody')}
              action={<Btn variant="subtle" onClick={() => void refetch()}>{t('common.retry')}</Btn>}
            />
          </div>
        ) : loading && candidates.length === 0 ? (
          <LoadingState>{t('candidates.page.loading')}</LoadingState>
        ) : candidates.length === 0 ? (
          <EmptyState title={t('candidates.page.emptyTitle')} body={t('candidates.page.emptyBody')} />
        ) : (
          <div className="observation-list">
            {bulkError && selectedIds.length === 0 ? <InlineError><WorkReferenceText text={bulkError} /></InlineError> : null}
            {filteredActiveCandidates.length > 0 ? (
              <div className="candidates-toolbar">
                <label className="candidates-toolbar__select-all">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someVisibleSelected && !allVisibleSelected;
                    }}
                    onChange={(e) => {
                      if (e.target.checked) {
                        selectAllVisible();
                      } else {
                        clearSelection();
                      }
                    }}
                  />
                  <span>{t('candidates.page.selectAllVisible', { count: filteredActiveCandidates.length })}</span>
                </label>
              </div>
            ) : null}

            {filteredActiveCandidates.map((candidate) => (
              <CandidateCard
                key={candidate.id}
                candidate={candidate}
                humans={humansByTeam.get(candidate.team.id) ?? []}
                states={statesByTeam.get(candidate.team.id) ?? []}
                otherCandidates={candidates.filter((other) => other.id !== candidate.id)}
                isSelected={selectedIds.includes(candidate.id)}
                needsAttention={attentionId === candidate.id}
                focused={listKeys.focusedId === candidate.id}
                onToggleSelect={toggleSelect}
                onCommitted={() => {
                  dropCandidateSelection(candidate.id);
                  void refetch();
                }}
                onRejected={() => {
                  dropCandidateSelection(candidate.id);
                  void refetch();
                }}
                onRefresh={() => {
                  dropCandidateSelection(candidate.id);
                  void refetch();
                }}
                onPriorityChange={(priority) =>
                  setPriorityById((curr) => ({ ...curr, [candidate.id]: priority }))
                }
              />
            ))}

            {filteredSnoozedCandidates.length > 0 ? (
              <>
                <h2 className="observation-section-title">
                  {t('candidates.page.snoozed', { count: filteredSnoozedCandidates.length })}
                </h2>
                {filteredSnoozedCandidates.map((candidate) => (
                  <CandidateCard
                    key={candidate.id}
                    candidate={candidate}
                    humans={humansByTeam.get(candidate.team.id) ?? []}
                    states={statesByTeam.get(candidate.team.id) ?? []}
                    otherCandidates={candidates.filter((other) => other.id !== candidate.id)}
                    isSelected={selectedIds.includes(candidate.id)}
                    needsAttention={attentionId === candidate.id}
                    onToggleSelect={toggleSelect}
                    onCommitted={() => {
                      dropCandidateSelection(candidate.id);
                      void refetch();
                    }}
                    onRejected={() => {
                      dropCandidateSelection(candidate.id);
                      void refetch();
                    }}
                    onRefresh={() => {
                      dropCandidateSelection(candidate.id);
                      void refetch();
                    }}
                  />
                ))}
              </>
            ) : null}

            {paginationError ? (
              <div role="alert" className="candidates-pagination">
                <InlineError role="none">{t('candidates.page.loadMoreFailed')}</InlineError>
                <Btn variant="subtle" disabled={loadingMore} onClick={() => void handleLoadMore()}>
                  {t('review.page.retryLoadMore')}
                </Btn>
              </div>
            ) : pageInfo?.hasNextPage ? (
              <div className="candidates-pagination">
                <span className="mono page-note">
                  {t('candidates.page.showing', { shown: candidates.length, total: currentProjectTotal })}
                  {currentProjectTotal > candidates.length ? t('candidates.page.remaining', { count: currentProjectTotal - candidates.length }) : ''}
                </span>
                <Btn variant="subtle" aria-label={t('board.loadMore')} disabled={loadingMore} onClick={() => void handleLoadMore()}>
                  {loadingMore ? t('common.loading') : t('board.loadMore')}
                </Btn>
              </div>
            ) : candidates.length > 50 ? (
              <div className="candidates-pagination">
                <span className="mono page-note">
                  {t('candidates.page.allLoaded', { count: candidates.length })}
                </span>
              </div>
            ) : null}
          </div>
        )}

        {!showRejected ? (
          <BulkActionBar
            count={selectedIds.length}
            onClear={clearSelection}
            clearLabel={t('candidates.page.clearSelection', { count: selectedIds.length })}
            status={
              bulkError ? (
                <span className="candidates-bulk-error" role="alert">
                  <WorkReferenceText text={bulkError} />
                  {acceptanceMissing.map((c) => (
                    <Btn key={c.id} variant="ghost" onClick={() => focusAcceptance(c)}>
                      {t('candidates.page.fillAcceptanceFor', { identifier: c.identifier })}
                    </Btn>
                  ))}
                </span>
              ) : null
            }
          >
            <span className="page-note">{t('candidates.card.owner')}</span>
            <Select
                size="sm"
                value={bulkAssigneeId}
                onChange={(e) => setBulkAssigneeId(e.target.value)}
                aria-label={t('candidates.page.batchOwner')}
              >
                <option value="">{t('candidates.batch.ownOwner')}</option>
                {allHumans.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name ?? u.email ?? u.id}
                  </option>
                ))}
              </Select>
            <Btn
              variant="accent"
              icon={<IcoCheck size={14} />}
              disabled={isBulkProcessing || selectedBugsNeedingPriority.length > 0}
              {...(selectedBugsNeedingPriority.length > 0
                ? { title: t('candidates.page.batchNeedPriority') }
                : {})}
              onClick={() => void handleBatchCommit()}
            >
              {isBulkProcessing && bulkAction === 'commit'
                ? t('candidates.page.batchCommitting', { done: bulkProgress.done, total: bulkProgress.total })
                : t('candidates.page.batchCommit', { count: selectedIds.length })}
            </Btn>
            <ResolutionSelect ariaLabel={t('candidates.page.batchResolution')} value={bulkResolution} disabled={isBulkProcessing} onChange={setBulkResolution} />
            <Btn
              variant="danger"
              icon={<IcoClose size={14} />}
              disabled={isBulkProcessing || !bulkResolution}
              {...(!bulkResolution ? { title: t('candidates.page.batchNeedResolution') } : {})}
              onClick={() => void handleBatchReject()}
            >
              {isBulkProcessing && bulkAction === 'reject'
                ? t('candidates.page.batchRejecting', { done: bulkProgress.done, total: bulkProgress.total })
                : t('candidates.page.batchDecline', { count: selectedIds.length })}
            </Btn>
          </BulkActionBar>
        ) : null}
      </PageBody>

      {commitGlance ? (
        <CommitGlanceDialog glance={commitGlance} onClose={() => setCommitGlance(null)} />
      ) : null}
    </div>
  );
}

/**
 * One line per distinct reason, naming the items it applies to: five items
 * refused for the same reason read as one reason, not five copies of it.
 */
export function summarizeFailures(failures: Array<{ identifier: string; reason: string }>): string {
  const byReason = new Map<string, string[]>();
  for (const failure of failures) {
    byReason.set(failure.reason, [...(byReason.get(failure.reason) ?? []), failure.identifier]);
  }
  return [...byReason.entries()].map(([reason, ids]) => `${reason} (${ids.join(', ')})`).join(' · ');
}
