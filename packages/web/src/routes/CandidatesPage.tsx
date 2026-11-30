import { DeliveryChangeQueue } from '../components/DeliveryPanel';
import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { TriageSuggestions } from '../components/TriageSuggestions';

import { readStoredTeamKey } from '../board/utils';
import { recordCommitGesture, recordFieldGesture, type CommitUndoItem } from '../undo/status-undo';
import { selectCandidatesEventName } from '../undo/CommitUndoHost';
import { IcoCheck, IcoClose } from '../components/Icons';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { Btn } from '../components/Primitives';
import { ProjectFilterCombobox, type AvailableProject } from '../components/ProjectFilterCombobox';
import { Badge, BulkActionBar, EmptyState, InlineError, LoadingState } from '../components/status';
import { filtersToIql, useWorkFilters, WorkFilterBar } from '../components/WorkFilterBar';
import { useListKeys } from '../components/useListKeys';
import { changeErrorMessage, isForbiddenError, READ_ONLY_TEAM_MESSAGE } from '../lib/apollo';

export const COMMIT_CANDIDATE_EVENT = 'involute:commit-candidate';
/** H on a focused candidate in Needs you snoozes it for a week, the card's shortest Snooze (INV-1092). */
export const SNOOZE_CANDIDATE_EVENT = 'involute:snooze-candidate';
import { PlacementPicker } from '../components/PlacementPicker';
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

const COMMIT_ERROR_MESSAGE = 'We could not commit this candidate. Check acceptance, owner, and revision.';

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
const REJECT_ERROR_MESSAGE = 'We could not reject this candidate. Please try again.';

export function humanUsers(users: WorkUserSummary[]): WorkUserSummary[] {
  return users.filter((user) => user.actorKind !== 'AGENT' && user.actorKind !== 'SERVICE');
}

interface SnoozeMutationData {
  issueUpdate: { issue: { id: string; revision: number; snoozedUntil: string | null } | null; success: boolean };
}

interface SnoozeMutationVariables {
  id: string;
  input: { expectedRevision: number; snoozedUntil?: string | null };
}

interface WorkLinkMutationData {
  workLink: { success: boolean };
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
function targetStateBadge(candidate: CandidateWork): { label: string; title: string } | null {
  const type = candidate.state?.type;
  if (type === 'REVIEW') {
    return { label: 'Target: In Review', title: 'State after commit: In Review' };
  }
  if (type === 'STARTED') {
    return { label: 'Target: In Progress', title: 'State after commit: In Progress' };
  }
  if (type === 'BACKLOG') {
    return candidate.source?.includes('initial_state=BACKLOG')
      ? { label: 'Target: Backlog', title: 'State after commit: stays parked in Backlog' }
      : { label: 'Target: Ready', title: 'State after commit: Ready (moved out of Backlog)' };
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
      ariaLabel="Batch commit summary"
      backdropLabel="Close commit summary"
      eyebrow="Involute"
      title={`Committed ${successCount} work item${successCount === 1 ? '' : 's'}`}
      onClose={onClose}
      footer={
        <Link className="ui-action ui-action--accent" to={`/?team=${teamKey ?? ''}`} onClick={onClose}>
          View all on board
        </Link>
      }
    >
      {glance.failCount > 0 ? (
        <InlineError>{glance.failCount} failed — they remain in the queue.</InlineError>
      ) : null}
      <ul className="commit-glance__list">
        {groups.map(([repository, count]) => {
          const shortName = repository ? repository.split('/').pop() || repository : 'No project';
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
  const missing = needsParent(candidate);
  const { data, loading } = useQuery<PlacementOptionsQueryData, { repository: string }>(PLACEMENT_OPTIONS_QUERY, {
    variables: { repository: candidate.repository ?? '' },
    skip: !missing || !candidate.repository,
  });

  if (candidate.kind === 'PROJECT') return null;
  if (candidate.parent) {
    return (
      <p className="observation-field observation-parent">
        <span>Parent</span>
        <span>
          <span className="mono">{candidate.parent.identifier}</span> {candidate.parent.title}{' '}
          <span className="observation-card__meta">{candidate.parent.kind}</span>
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
      <span>Parent (required to commit)</span>
      <Select
        size="sm"
        aria-label={`Parent for ${candidate.identifier}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={loading}
      >
        <option value="">{loading ? 'Loading…' : options.length ? 'Choose where this belongs' : 'No committed container in this repository'}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.kind === 'PROJECT' && candidate.kind === 'ISSUE' ? `No milestone (${option.identifier})` : `${option.identifier} — ${option.title}`}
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
  const { data, loading, error, refetch } = useQuery<
    { issues: { nodes: Array<{ id: string; identifier: string; title: string; kind: WorkKind; repository?: string | null; updatedAt: string; rejectionReason?: string | null }> } },
    { filter: Record<string, unknown> }
  >(REJECTED_WORK_QUERY, {
    variables: { filter: { commitmentStatus: 'REJECTED', ...(teamKey ? { team: { key: { eq: teamKey } } } : {}) } },
  });
  const items = data?.issues.nodes ?? [];
  if (error) return <InlineError>Could not load rejected work.</InlineError>;
  if (loading && items.length === 0) return <LoadingState>Loading rejected work…</LoadingState>;
  if (items.length === 0) {
    return <EmptyState title="No rejected work" body="Rejected candidates appear here, with the reason, so a wrong call can be undone." />;
  }
  return (
    <div className="observation-list" role="list" aria-label="Rejected work">
      {items.map((item) => (
        <RejectedWorkRow key={item.id} item={item} onRestored={() => void refetch()} />
      ))}
    </div>
  );
}

function RejectedWorkRow({
  item,
  onRestored,
}: {
  item: { id: string; identifier: string; title: string; repository?: string | null; rejectionReason?: string | null };
  onRestored: () => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [runRestore, state] = useMutation<{ workRestore: { success: boolean; message?: string | null } }, { id: string; reason: string }>(
    WORK_RESTORE_MUTATION,
  );
  async function restore() {
    setError(null);
    try {
      const result = await runRestore({ variables: { id: item.id, reason: reason.trim() } });
      if (!result.data?.workRestore.success) {
        setError(result.data?.workRestore.message ?? 'Could not restore this work.');
        return;
      }
      onRestored();
    } catch {
      setError('Could not restore this work.');
    }
  }
  return (
    <article className="observation-card" role="listitem" aria-label={`${item.identifier} rejected`}>
      <header className="observation-card__header">
        <span className="observation-card__id">{item.identifier}</span>
        <Badge tone="danger">rejected</Badge>
        {item.repository ? <span className="observation-card__meta">{item.repository}</span> : null}
      </header>
      <h2 className="observation-card__title">{item.title}</h2>
      <p className="observation-card__body">Why: {item.rejectionReason ?? 'no reason recorded'}</p>
      <label className="observation-field">
        <span>Reason to restore</span>
        <input aria-label={`Reason to restore ${item.identifier}`} value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      {error ? <InlineError>{error}</InlineError> : null}
      <div className="observation-card__actions">
        <Btn variant="accent" disabled={!reason.trim() || Boolean(state?.loading)} onClick={() => void restore()}>
          Restore to candidate
        </Btn>
      </div>
    </article>
  );
}

function UnscopedParentField({ candidate, onChange }: { candidate: CandidateWork; onChange: (parentId: string) => void }) {
  const teamKey = readStoredTeamKey();
  const [placement, setPlacement] = useState<CreatePlacement | null>(null);
  const { data } = useQuery<GraphProjectsQueryData>(GRAPH_PROJECTS_QUERY, {
    variables: teamKey ? { teamFilter: { key: { eq: teamKey } } } : {},
  });
  return (
    <div className="observation-field observation-parent observation-parent--missing" aria-label={`Parent for ${candidate.identifier}`}>
      <span>Parent (required to commit)</span>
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
  const navigate = useNavigate();
  const readOnly = candidate.viewerCanWrite === false;
  // Linking a duplicate changes both items, so only work the viewer may change is offered.
  const duplicateTargets = otherCandidates.filter((other) => other.viewerCanWrite !== false);
  const [acceptance, setAcceptance] = useState(candidate.acceptance ?? '');
  // The whole contract can be settled at commit, not only acceptance (INV-792).
  const [contract, setContract] = useState({
    outcome: candidate.outcome ?? '',
    scope: candidate.scope ?? '',
    constraints: candidate.constraints ?? '',
    verification: candidate.verification ?? '',
  });
  const [targetStateId, setTargetStateId] = useState('');
  const startStates = states.filter((state) => state.type === 'UNSTARTED' || state.type === 'STARTED' || state.type === 'REVIEW' || state.type === 'BACKLOG');
  const [assigneeId, setAssigneeId] = useState(candidate.assignee?.id ?? humans[0]?.id ?? '');
  const [reason, setReason] = useState('');
  // Rejecting says why first (INV-1118): a resolution, then the reason.
  const [resolution, setResolution] = useState<WorkResolution | ''>('');
  const [error, setError] = useState<string | null>(null);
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
  const rejectBlockedReason = !resolution ? 'Choose a resolution first: why is it closed?' : needsReason ? 'Say why this bug will not be fixed.' : null;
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
        setError('We could not snooze this candidate. Please try again.');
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
          summary: days === null ? 'unsnoozed' : 'snoozed',
          reverseSummary: days === null ? 'snoozed' : 'unsnoozed',
        }]);
      }
      onRefresh();
    } catch (err) {
      setError(changeErrorMessage(err, 'We could not snooze this candidate. Please try again.'));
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
        setError(`We could not record ${identifier} as a blocker.`);
        return;
      }
      onRefresh();
    } catch {
      setError(`We could not record ${identifier} as a blocker.`);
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
        setError('We could not mark this candidate as a duplicate. Please try again.');
        return;
      }
      onRefresh();
    } catch {
      setError('We could not mark this candidate as a duplicate. Please try again.');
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
        setError(result.data?.workCommit.message || COMMIT_ERROR_MESSAGE);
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
      onCommitted();
    } catch (err) {
      setError(changeErrorMessage(err, COMMIT_ERROR_MESSAGE));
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
        setError(result.data?.workReject.message || REJECT_ERROR_MESSAGE);
        return;
      }

      onRejected();
    } catch (err) {
      setError(changeErrorMessage(err, REJECT_ERROR_MESSAGE));
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <article
      className={`observation-card${isSelected ? ' observation-card--selected' : ''}${needsAttention ? ' observation-card--attention' : ''}${focused ? ' observation-card--focused' : ''}`}
      data-list-key-id={candidate.id}
      aria-current={focused ? 'true' : undefined}
      aria-label={`${candidate.identifier} candidate`}
      id={`candidate-${candidate.id}`}
    >
      <header className="observation-card__header">
        {onToggleSelect && !readOnly ? (
          <label className="candidates-select-checkbox" title={`Select ${candidate.identifier}`}>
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
        <Badge tone="accent">{snoozed ? 'snoozed candidate' : 'candidate'}</Badge>
        {!acceptance.trim() ? (
          <Badge tone="danger" title="Committing needs acceptance criteria; fill the Acceptance box on this card.">
            Needs acceptance
          </Badge>
        ) : null}
        {missingParent && !parentChoice ? (
          <Badge tone="danger" title="Committing needs a parent; choose where it belongs on this card.">
            Needs a parent
          </Badge>
        ) : null}
        {missingFields.length > 0 ? (
          <Badge tone="danger" title={`Committing needs the required fields: ${missingFields.join(', ')}.`}>
            Needs fields
          </Badge>
        ) : null}
        {(() => {
          const badge = targetStateBadge(candidate);
          return badge ? (
            <Badge tone="accent" title={badge.title}>
              {badge.label}
            </Badge>
          ) : null;
        })()}
        <span className="observation-card__meta">{candidate.team.key}</span>
        {candidate.repository ? (
          <span className="observation-card__meta observation-card__repo">{candidate.repository}</span>
        ) : null}
        <span className="observation-card__meta">rev {candidate.revision}</span>
      </header>
      <h2 className="observation-card__title">{candidate.title}</h2>
      {candidate.description ? <MarkdownRenderer content={candidate.description} clamp={6} size="sm" className="observation-card__body" /> : null}
      {candidate.attachments?.length ? (
        <div className="observation-card__files">
          <span className="observation-card__meta">Files</span>
          <ul role="list" aria-label={`Files on ${candidate.identifier}`}>
            {candidate.attachments.map((file) => (
              <li key={file.id}>
                <a href={file.url} target="_blank" rel="noreferrer">{file.filename}</a>{' '}
                <span className="observation-card__meta">{Math.max(1, Math.round(file.size / 1024))} KB</span>
              </li>
            ))}
          </ul>
          <Link to={`/issues/${candidate.identifier}`}>Preview files on the issue page</Link>
        </div>
      ) : null}
      <TriageSuggestions key={`${candidate.id}:${candidate.revision}`} workId={candidate.id} />
      {/* A team Viewer reads the card but cannot commit or decline it (INV-2159). */}
      <fieldset className="observation-fieldset" disabled={readOnly}>
        <div className="observation-contract observation-contract--edit">
          {(
            [
              ['outcome', 'Outcome'],
              ['scope', 'Scope'],
              ['constraints', 'Constraints'],
              ['verification', 'Verification'],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="observation-field">
              <span>{label}</span>
              <textarea
                aria-label={`${label} for ${candidate.identifier}`}
                value={contract[field]}
                rows={2}
                onChange={(event) => setContract((current) => ({ ...current, [field]: event.target.value }))}
              />
            </label>
          ))}
        </div>
        <label className="observation-field">
          <span>Acceptance</span>
          <textarea
            id={`acceptance-${candidate.id}`}
            aria-label={`Acceptance for ${candidate.identifier}`}
            value={acceptance}
            onChange={(event) => setAcceptance(event.target.value)}
            rows={3}
          />
        </label>
        {startStates.length > 0 ? (
          <label className="observation-field">
            <span>Starts in</span>
            <Select
              size="sm"
              aria-label={`Starting state for ${candidate.identifier}`}
              value={targetStateId}
              onChange={(event) => setTargetStateId(event.target.value)}
            >
              <option value="">Default (as proposed, or Ready)</option>
              {startStates.map((state) => (
                <option key={state.id} value={state.id}>
                  {state.name}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        <label className="observation-field">
          <span>Human owner</span>
          <Select
            size="sm"
            aria-label={`Owner for ${candidate.identifier}`}
            value={assigneeId}
            onChange={(event) => setAssigneeId(event.target.value)}
          >
            <option value="">Select owner</option>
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
            <span>Priority (sets the SLA)</span>
            <Select
              size="sm"
              aria-label={`Priority for ${candidate.identifier}`}
              value={priority}
              onChange={(event) => {
                const next = Number(event.target.value);
                setPriority(next);
                onPriorityChange?.(next);
              }}
            >
              <option value={0} disabled>
                Choose a priority
              </option>
              <option value={1}>Urgent — 24h</option>
              <option value={2}>High — 48h</option>
              <option value={3}>Medium — 7 days</option>
              <option value={4}>Low — 7 days</option>
            </Select>
          </label>
        ) : null}
        {(candidate.dependencyHints ?? []).length > 0 ? (
          <div className="observation-dependency-hint" role="note" aria-label={`Dependency hints for ${candidate.identifier}`}>
            <span>Reads like it depends on</span>
            {(candidate.dependencyHints ?? []).map((identifier) => (
              <Btn
                key={identifier}
                variant="subtle"
                disabled={pendingAction !== null}
                title={`Link: ${identifier} blocks ${candidate.identifier}`}
                onClick={() => void handleRecordBlocker(identifier)}
              >
                {identifier} blocks this
              </Btn>
            ))}
            <span className="observation-card__meta">Not linked as blocking yet. Link it if this item must wait.</span>
          </div>
        ) : null}
        <label className="observation-field">
          <span>Resolution</span>
          <ResolutionSelect ariaLabel={`Resolution for ${candidate.identifier}`} value={resolution} onChange={setResolution} />
        </label>
        <label className="observation-field">
          <span>Reject reason</span>
          <input
            aria-label={`Decline reason for ${candidate.identifier}`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={isBug ? 'Required to decline a bug' : 'Optional'}
          />
        </label>
      </fieldset>
      {readOnly ? <p className="page-note page-note--wrap" role="note">{READ_ONLY_TEAM_MESSAGE}</p> : null}
      {unfixable.map((blocker) => (
        <InlineError key={blocker.code}>{blocker.message}</InlineError>
      ))}
      {error ? <InlineError>{error}</InlineError> : null}
      <div className="observation-card__actions">
        {(() => {
          const blocked = readOnly || pendingAction !== null || snoozed || (missingParent && !parentChoice) || needsPriority || missingFields.length > 0 || unfixable.length > 0;
          commitRef.current = () => {
            if (!blocked) void handleCommit();
            else document.getElementById(`acceptance-${candidate.id}`)?.focus();
          };
          snoozeRef.current = () => {
            if (!readOnly && pendingAction === null && !snoozed) void handleSnooze(7);
          };
          return null;
        })()}
        <Btn
          variant="accent"
          icon={<IcoCheck size={12} />}
          disabled={readOnly || pendingAction !== null || snoozed || (missingParent && !parentChoice) || needsPriority || missingFields.length > 0 || unfixable.length > 0}
          {...(unfixable.length
            ? { title: unfixable[0]!.message }
            : missingParent && !parentChoice
            ? { title: 'Choose a parent first: committed work must belong somewhere.' }
            : needsPriority
              ? { title: 'Choose a priority first: it sets the bug SLA.' }
              : missingFields.length
                ? { title: `Fill the required fields first: ${missingFields.join(', ')}.` }
                : {})}
          onClick={() => void handleCommit()}
        >
          {pendingAction === 'commit' ? 'Committing…' : 'Commit'}
        </Btn>
        <Btn
          variant="danger"
          icon={<IcoClose size={12} />}
          disabled={readOnly || pendingAction !== null || Boolean(rejectBlockedReason)}
          {...(rejectBlockedReason ? { title: rejectBlockedReason } : {})}
          onClick={() => void handleReject()}
        >
          {pendingAction === 'reject' ? 'Declining…' : 'Decline'}
        </Btn>
        {snoozed ? (
          <Btn variant="ghost" disabled={readOnly || pendingAction !== null} onClick={() => void handleSnooze(null)}>
            Wake now
          </Btn>
        ) : (
          <>
            <Btn variant="ghost" disabled={readOnly || pendingAction !== null} onClick={() => void handleSnooze(7)}>
              Snooze 7d
            </Btn>
            <Btn variant="ghost" disabled={readOnly || pendingAction !== null} onClick={() => void handleSnooze(30)}>
              Snooze 30d
            </Btn>
          </>
        )}
        <Btn variant="ghost" onClick={() => navigate(`/work/${candidate.id}`)}>
          Open context
        </Btn>
      </div>
      {!snoozed && !readOnly && duplicateTargets.length > 0 ? (
        <label className="observation-field observation-field--inline">
          <span>Mark duplicate of</span>
          <Select
            size="sm"
            aria-label={`Mark ${candidate.identifier} as duplicate of`}
            value={duplicateOfId}
            onChange={(event) => setDuplicateOfId(event.target.value)}
          >
            <option value="">Select work</option>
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
            {pendingAction === 'duplicate' ? 'Linking…' : 'Link duplicate'}
          </Btn>
        </label>
      ) : null}
    </article>
  );
}

export function CandidatesPage() {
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

  useEffect(() => {
    if (!bulkAssigneeId && allHumans.length > 0 && allHumans[0]) {
      setBulkAssigneeId(allHumans[0].id);
    }
  }, [allHumans, bulkAssigneeId]);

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
        `Committed 0, failed ${selectedBugsNeedingPriority.length}. ${selectedBugsNeedingPriority
          .map((c) => `${c.identifier}: Committing a bug needs a priority (Urgent, High, Medium or Low): it sets the SLA.`)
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
        `Committed 0, failed ${selectedNeedingAcceptance.length}: ${selectedNeedingAcceptance
          .map((c) => `${c.identifier} needs acceptance criteria`)
          .join(' · ')}. Fill the Acceptance box on the card below, then Commit there or batch again.`,
      );
      focusAcceptance(selectedNeedingAcceptance[0]!);
      return;
    }
    setAcceptanceMissing([]);
    // A parent, a required field or a state commit refuses (INV-2193): stop
    // here and say which, instead of committing some and failing the rest.
    const selectedBlocked = candidates
      .filter((c) => selectedIds.includes(c.id))
      .flatMap((c) => batchCommitBlockers(c).map((blocker) => ({ identifier: c.identifier, message: blocker.message })));
    if (selectedBlocked.length > 0) {
      const count = new Set(selectedBlocked.map((item) => item.identifier)).size;
      setBulkError(
        `Nothing committed: ${count} selected ${count === 1 ? 'item needs' : 'items need'} attention first. ${selectedBlocked
          .map((item) => `${item.identifier}: ${item.message}`)
          .join(' · ')} Fix ${count === 1 ? 'it' : 'them'} on the card, or clear ${count === 1 ? 'it' : 'them'} from the selection.`,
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
      const teamHumans = humansByTeam.get(candidate.team.id) ?? [];
      const assigneeId = bulkAssigneeId || candidate.assignee?.id || teamHumans[0]?.id || allHumans[0]?.id;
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
          failures.push({ identifier: candidate.identifier, reason: result.data?.workCommit.message ?? 'refused' });
        }
      } catch (err) {
        failCount++;
        failures.push({ identifier: candidate.identifier, reason: isForbiddenError(err) ? READ_ONLY_TEAM_MESSAGE : err instanceof Error ? err.message : 'failed' });
      }
      setBulkProgress({ done: i + 1, total: toCommit.length });
    }

    setIsBulkProcessing(false);
    setBulkAction(null);
    setSelectedIds([]);
    if (failCount > 0) {
      setBulkError(`Committed ${successCount}, failed ${failCount}. ${summarizeFailures(failures)}`);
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
              reason: 'Declined in a batch',
            },
          },
        });
        if (result?.data && !result.data.workReject.success) throw new Error(result.data.workReject.message ?? 'refused');
        successCount++;
      } catch (err) {
        failCount++;
        rejectFailures.push({ identifier: candidate.identifier, reason: isForbiddenError(err) ? READ_ONLY_TEAM_MESSAGE : err instanceof Error ? err.message : 'failed' });
      }
      setBulkProgress({ done: i + 1, total: toReject.length });
    }

    setIsBulkProcessing(false);
    setBulkAction(null);
    setSelectedIds([]);
    if (failCount > 0) {
      setBulkError(`Rejected ${successCount}, failed ${failCount}. ${summarizeFailures(rejectFailures)}`);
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
        title="Candidates"
        count={currentProjectTotal}
        hint="Proposed work waits here until a human commits it."
      />

      <PageToolbar
        aria-label="Candidate filters"
        projects={
          repositories.length > 0 || noRepoCount > 0 || selectedProject ? (
            <ProjectFilterCombobox
              projects={projectOptions}
              selectedProjectKey={selectedProject}
              totalCount={totalCandidateCount}
              onSelectProject={selectProject}
              showQuickPills
              extraOptions={noRepoCount > 0 || selectedProject === '__none__' ? [{ key: '__none__', label: 'No repository', count: noRepoCount }] : []}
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
            Declined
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
              title="Could not load candidates"
              body="The request failed before the candidate queue could be read."
              action={<Btn variant="subtle" onClick={() => void refetch()}>Retry</Btn>}
            />
          </div>
        ) : loading && candidates.length === 0 ? (
          <LoadingState>Loading candidates…</LoadingState>
        ) : candidates.length === 0 ? (
          <EmptyState title="No candidate work" body="Agents propose here. The board only shows committed issues." />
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
                  <span>Select all visible ({filteredActiveCandidates.length})</span>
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
                  Snoozed ({filteredSnoozedCandidates.length})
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
                <InlineError role="none">Could not load more candidates.</InlineError>
                <Btn variant="subtle" disabled={loadingMore} onClick={() => void handleLoadMore()}>
                  Retry loading more
                </Btn>
              </div>
            ) : pageInfo?.hasNextPage ? (
              <div className="candidates-pagination">
                <span className="mono page-note">
                  Showing {candidates.length} of {currentProjectTotal} candidates
                  {currentProjectTotal > candidates.length ? ` (${currentProjectTotal - candidates.length} remaining)` : ''}
                </span>
                <Btn variant="subtle" aria-label="Load more" disabled={loadingMore} onClick={() => void handleLoadMore()}>
                  {loadingMore ? 'Loading…' : 'Load more'}
                </Btn>
              </div>
            ) : candidates.length > 50 ? (
              <div className="candidates-pagination">
                <span className="mono page-note">
                  All {candidates.length} candidates loaded
                </span>
              </div>
            ) : null}
          </div>
        )}

        {!showRejected ? (
          <BulkActionBar
            count={selectedIds.length}
            onClear={clearSelection}
            clearLabel={`Clear selection (${selectedIds.length})`}
            status={
              bulkError ? (
                <span className="candidates-bulk-error" role="alert">
                  <WorkReferenceText text={bulkError} />
                  {acceptanceMissing.map((c) => (
                    <Btn key={c.id} variant="ghost" onClick={() => focusAcceptance(c)}>
                      Fill acceptance for {c.identifier}
                    </Btn>
                  ))}
                </span>
              ) : null
            }
          >
            <span className="page-note">Owner</span>
            <Select
                size="sm"
                value={bulkAssigneeId}
                onChange={(e) => setBulkAssigneeId(e.target.value)}
                aria-label="Batch commit owner"
              >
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
                ? { title: 'Choose a priority on each bug card first: it sets the SLA.' }
                : {})}
              onClick={() => void handleBatchCommit()}
            >
              {isBulkProcessing && bulkAction === 'commit'
                ? `Committing ${bulkProgress.done}/${bulkProgress.total}…`
                : `Batch Commit (${selectedIds.length})`}
            </Btn>
            <ResolutionSelect ariaLabel="Resolution for batch reject" value={bulkResolution} disabled={isBulkProcessing} onChange={setBulkResolution} />
            <Btn
              variant="danger"
              icon={<IcoClose size={14} />}
              disabled={isBulkProcessing || !bulkResolution}
              {...(!bulkResolution ? { title: 'Choose a resolution first: why are these closed?' } : {})}
              onClick={() => void handleBatchReject()}
            >
              {isBulkProcessing && bulkAction === 'reject'
                ? `Rejecting ${bulkProgress.done}/${bulkProgress.total}…`
                : `Batch Decline (${selectedIds.length})`}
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
