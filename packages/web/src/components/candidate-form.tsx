import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useRef, useState } from 'react';

import { readStoredTeamKey } from '../board/utils';
import { kindLabel, useT, type PlainMessageKey } from '../i18n';
import { dropSent, useDraft } from '../lib/drafts';
import { refusal } from '../lib/failure';
import { changeFailure, changeFailureNaming } from '../lib/load-errors';
import { recordCommitGesture, recordDecisionGesture, recordFieldGesture, recordFinalDecision, type CommitUndoItem, type DecisionUndoItem } from '../undo/status-undo';
import { placementProjects, type CreatePlacement } from '../work/placement';
import { CLOSE_AS_DUPLICATE_MUTATION, GRAPH_PROJECTS_QUERY, ISSUE_SNOOZE_MUTATION, PLACEMENT_OPTIONS_QUERY, WORK_COMMIT_MUTATION, WORK_LINK_MUTATION, WORK_REJECT_MUTATION } from '../work/queries';
import type {
  CandidateWork,
  GraphProjectsQueryData,
  PlacementOptionsQueryData,
  WorkCommitMutationData,
  WorkCommitMutationVariables,
  WorkKind,
  WorkRejectMutationData,
  WorkRejectMutationVariables,
  WorkUserSummary,
} from '../work/types';
import type { WorkResolution } from './CloseReasonDialog';
import { Select } from './controls';
import { missingRequiredFields, type FieldValues } from './DialogFields';
import { PlacementPicker } from './PlacementPicker';
import { useFailure, type LateRefusal } from './use-failure';

/**
 * What a proposal holds while a person decides it, and the four things they
 * can do with it: commit, decline, snooze, close as a duplicate. The card on
 * the Candidates page and the decision in Needs you share it (INV-1092).
 */

export const COMMIT_ERROR_MESSAGE: PlainMessageKey = 'candidates.card.commitFailed';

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

export const REJECT_ERROR_MESSAGE: PlainMessageKey = 'candidates.card.declineFailed';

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
  workLink: {
    success: boolean;
    message?: string | null;
  };
}

interface WorkLinkMutationVariables {
  fromId: string;
  toId: string;
  type: 'BLOCKS';
}

interface CloseAsDuplicateMutationData {
  workLink: {
    success: boolean;
    message?: string | null;
    link?: { from?: { id: string; revision: number; commitmentStatus: string } | null; to?: { identifier: string } | null } | null;
  };
}

interface CloseAsDuplicateMutationVariables {
  fromId: string;
  toId: string;
  expectedRevision: number;
}

export function isSnoozed(candidate: CandidateWork): boolean {
  return Boolean(candidate.snoozedUntil && new Date(candidate.snoozedUntil).getTime() > Date.now());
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
 * Committed work needs a parent (INV-719). Shows where the candidate will live,
 * or — when it has none — offers the committed containers of its repository it
 * may legally go under; the choice is sent with the commit.
 */
export function ParentField({
  candidate,
  value,
  onChange,
}: {
  candidate: CandidateWork;
  value: CreatePlacement | null;
  onChange: (parent: CreatePlacement | null) => void;
}) {
  const t = useT();
  const missing = needsParent(candidate);
  const { data, loading } = useQuery<PlacementOptionsQueryData, { repository: string }>(PLACEMENT_OPTIONS_QUERY, {
    variables: { repository: candidate.repository ?? '' },
    skip: !missing || !candidate.repository,
  });
  const legal = LEGAL_PARENT_KINDS[candidate.kind];
  const options = [...(data?.projects?.nodes ?? []), ...(data?.milestones?.nodes ?? []), ...(data?.epics?.nodes ?? [])]
    .filter((option) => legal.includes(option.kind))
    .sort((left, right) => legal.indexOf(left.kind) - legal.indexOf(right.kind) || left.identifier.localeCompare(right.identifier, undefined, { numeric: true }));
  const chosen = value ? options.find((option) => option.id === value.parentId || option.identifier === value.parentId) : undefined;
  // A parent no longer offered here shows as an empty field, so it must not be sent either.
  const gone = Boolean(missing && candidate.repository && value && !loading && !chosen);
  useEffect(() => {
    if (gone) onChange(null);
  }, [gone, onChange]);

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
    return <UnscopedParentField candidate={candidate} value={value} onChange={onChange} />;
  }
  return (
    <label className="observation-field observation-parent observation-parent--missing">
      <span>{t('candidates.card.parentRequired')}</span>
      <Select
        size="sm"
        aria-label={t('candidates.card.parentFor', { identifier: candidate.identifier })}
        value={chosen?.id ?? ''}
        onChange={(event) => onChange(event.target.value ? { repository: candidate.repository ?? '', parentId: event.target.value } : null)}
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

export function isBugCandidate(candidate: CandidateWork): boolean {
  return (candidate.labels?.nodes ?? []).some((label) => label.name.trim().toLowerCase() === 'bug');
}

/** Who owns a proposal before anyone chooses: explicit human assignee, proposing human, proposing agent's human owner, or the only human in the team. */
export function startingOwner(candidate: CandidateWork, humans: WorkUserSummary[]): string {
  const assigned = candidate.assignee && candidate.assignee.actorKind !== 'AGENT' && candidate.assignee.actorKind !== 'SERVICE' ? candidate.assignee.id : '';
  if (assigned) return assigned;
  const proposer = candidate.proposedByActor;
  if (proposer) {
    if (proposer.actorKind !== 'AGENT' && proposer.actorKind !== 'SERVICE' && humans.some((h) => h.id === proposer.id)) {
      return proposer.id;
    }
    const agentOwner = proposer.owner;
    if (agentOwner && agentOwner.actorKind !== 'AGENT' && agentOwner.actorKind !== 'SERVICE' && humans.some((h) => h.id === agentOwner.id)) {
      return agentOwner.id;
    }
  }
  return humans.length === 1 ? humans[0]!.id : '';
}

/** Text typed on a proposal's card and not sent: its contract, and why it is declined. */
export type CandidateField = 'acceptance' | 'outcome' | 'scope' | 'constraints' | 'verification';
type CandidateDraft = Partial<Record<CandidateField | 'reason', string>> & {
  /** What each contract field said when the person started on it. */
  replaces?: Partial<Record<CandidateField, string>>;
};

export const CANDIDATE_FIELD_LABELS: Array<[CandidateField, PlainMessageKey]> = [
  ['outcome', 'issue.contract.outcome'],
  ['scope', 'issue.contract.scope'],
  ['constraints', 'issue.contract.constraints'],
  ['verification', 'issue.contract.verification'],
  ['acceptance', 'issue.contract.acceptance'],
];

const EMPTY_CANDIDATE_DRAFT: CandidateDraft = {};

/** A declined proposal as the undo stack keeps it. */
export function declineUndoItem(issue: { id: string; identifier: string; revision: number }, resolution: WorkResolution, reason: string): DecisionUndoItem {
  return { issueId: issue.id, identifier: issue.identifier, decision: 'DECLINED', phase: 'decided', revision: issue.revision, resolution, ...(reason ? { reason } : {}) };
}

function UnscopedParentField({ candidate, value, onChange }: { candidate: CandidateWork; value: CreatePlacement | null; onChange: (parent: CreatePlacement | null) => void }) {
  const t = useT();
  const teamKey = readStoredTeamKey();
  const { data } = useQuery<GraphProjectsQueryData>(GRAPH_PROJECTS_QUERY, {
    variables: teamKey ? { teamFilter: { key: { eq: teamKey } } } : {},
  });
  return (
    <div className="observation-field observation-parent observation-parent--missing" aria-label={t('candidates.card.parentFor', { identifier: candidate.identifier })}>
      <span>{t('candidates.card.parentRequired')}</span>
      <PlacementPicker
        projects={placementProjects(data?.projectSummary)}
        value={value}
        source={null}
        onChange={onChange}
      />
    </div>
  );
}

/** What was just done with a proposal. */
export type CandidateDone =
  | { kind: 'committed'; revision: number; undoId: string | null; assigneeId: string }
  | { kind: 'declined'; revision: number; undoId: string | null; resolution: WorkResolution; reason: string }
  | { kind: 'snoozed' | 'woken'; revision: number; undoId: string | null; until: string | null }
  | { kind: 'duplicate'; revision: number; undoId: null; of: string }
  | { kind: 'linked'; revision: number; undoId: null };

export function useCandidateForm({
  candidate,
  humans,
  states,
  quiet = false,
  onDone,
  onRefused,
}: {
  candidate: CandidateWork;
  humans: WorkUserSummary[];
  /** The team's workflow states; committing may start the work in any of the open ones (INV-792). */
  states: Array<{ id: string; name: string; type: string }>;
  /** The page shows the result itself, so no message comes up. */
  quiet?: boolean;
  onDone: (done: CandidateDone) => void;
  /** Hears of a refusal that comes once this is no longer on screen. */
  onRefused?: ((refusal: LateRefusal) => void) | undefined;
}) {
  const t = useT();
  const readOnly = candidate.viewerCanWrite === false;
  // Only what the person typed on this card, kept until it is committed or declined.
  const [draft, setDraft] = useDraft<CandidateDraft>(`proposal:${candidate.id}`, EMPTY_CANDIDATE_DRAFT);
  const acceptance = draft.acceptance ?? candidate.acceptance ?? '';
  // What was typed goes with the decision; an undo on the same page gives it back.
  const sent = useRef<CandidateDraft | null>(null);
  const clearDraft = () => { sent.current = draft; setDraft(dropSent(draft, EMPTY_CANDIDATE_DRAFT)); };
  const giveBackDraft = () => { if (sent.current) setDraft(sent.current); sent.current = null; };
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
  /** Fields whose text here is not what the proposal says: a commit sends these. */
  const unsent = CANDIDATE_FIELD_LABELS.filter(([field]) => draft[field] !== undefined && draft[field].trim() !== (candidate[field] ?? '').trim());
  const dropField = (field: CandidateField) => setDraft((current) => {
    const next: CandidateDraft = { ...current, replaces: { ...current.replaces } };
    delete next[field];
    delete next.replaces![field];
    return next;
  });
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
  const [chosenOwner, setAssigneeId] = useState<string | null>(null);
  const assigneeId = chosenOwner ?? startingOwner(candidate, humans);
  const missingOwner = !assigneeId;
  // Rejecting says why first (INV-1118): a resolution, then the reason.
  const [resolution, setResolution] = useState<WorkResolution | ''>('');
  const [error, setError] = useFailure(candidate.identifier, onRefused);
  const [pendingAction, setPendingAction] = useState<'commit' | 'reject' | 'snooze' | 'duplicate' | null>(null);
  const [duplicateOfId, setDuplicateOfId] = useState('');
  // Kept here and shown by the field, so what a commit sends is what the field says, after an undo too.
  const [parentChoice, setParentChoice] = useState<CreatePlacement | null>(null);
  const parentId = parentChoice?.parentId ?? '';
  const missingParent = needsParent(candidate);
  const unfixable = fixedBlockers(candidate);
  // Zero-bug (INV-750): a bug is committed with a priority (its SLA) or declined with a reason.
  const isBug = isBugCandidate(candidate);
  const [chosenPriority, setPriority] = useState<number | null>(null);
  const priority = chosenPriority ?? candidate.priority ?? 0;
  const needsPriority = isBug && !(priority >= 1 && priority <= 4);
  // Required fields are set before commit, like acceptance (INV-1505).
  const fieldDefinitions = candidate.fieldDefinitions ?? [];
  // Only what the person changed is kept and sent (null: emptied); the rest is what the proposal says now,
  // so a commit never writes back a value an agent has replaced meanwhile.
  const [fieldEdits, setFieldEdits] = useState<Record<string, { from: FieldValues[string] | null; to: FieldValues[string] | null }>>({});
  const fieldValues: FieldValues = Object.fromEntries(
    Object.entries({ ...candidate.attributes, ...Object.fromEntries(Object.entries(fieldEdits).map(([key, edit]) => [key, edit.to])) }).filter((entry): entry is [string, FieldValues[string]] => entry[1] !== null),
  );
  const setFieldValues = (next: FieldValues) => {
    const touched = [...new Set([...Object.keys(fieldValues), ...Object.keys(next)])].filter((key) => JSON.stringify(fieldValues[key]) !== JSON.stringify(next[key]));
    setFieldEdits((current) => {
      const edits = { ...current };
      for (const key of touched) {
        const from = current[key] ? current[key].from : candidate.attributes?.[key] ?? null;
        const to = next[key] ?? null;
        // Put back to what it was: no change of theirs is left.
        if (JSON.stringify(from) === JSON.stringify(to)) delete edits[key];
        else edits[key] = { from, to };
      }
      return edits;
    });
  };
  const missingFields = missingRequiredFields(fieldDefinitions, fieldValues);
  const changedFields = Object.fromEntries(
    Object.entries(fieldEdits).filter(([key, { to }]) => JSON.stringify(candidate.attributes?.[key] ?? null) !== JSON.stringify(to)).map(([key, { to }]) => [key, to]),
  );
  const needsReason = isBug && !reason.trim();
  const rejectBlockedReason = !resolution ? t('candidates.card.rejectNeedResolution') : needsReason ? t('candidates.card.rejectNeedReason') : null;
  const [runCommit] = useMutation<WorkCommitMutationData, WorkCommitMutationVariables>(WORK_COMMIT_MUTATION);
  const [runReject] = useMutation<WorkRejectMutationData, WorkRejectMutationVariables>(WORK_REJECT_MUTATION);
  const [runSnooze] = useMutation<SnoozeMutationData, SnoozeMutationVariables>(ISSUE_SNOOZE_MUTATION);
  const [runLink] = useMutation<WorkLinkMutationData, WorkLinkMutationVariables>(WORK_LINK_MUTATION);
  const [runCloseAsDuplicate] = useMutation<CloseAsDuplicateMutationData, CloseAsDuplicateMutationVariables>(CLOSE_AS_DUPLICATE_MUTATION);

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
      let undoId: string | null = null;
      if (written) {
        undoId = recordFieldGesture([{
          issueId: candidate.id,
          identifier: candidate.identifier,
          after: { snoozedUntil: written.snoozedUntil ?? null },
          before: { snoozedUntil: candidate.snoozedUntil ?? null },
          revision: written.revision,
          summary: days === null ? t('candidates.card.undo.unsnoozed') : t('candidates.card.undo.snoozed'),
          reverseSummary: days === null ? t('candidates.card.undo.snoozed') : t('candidates.card.undo.unsnoozed'),
        }], { quiet });
      }
      onDone({ kind: days === null ? 'woken' : 'snoozed', revision: written?.revision ?? candidate.revision, undoId, until: written?.snoozedUntil ?? null });
    } catch (err) {
      setError(changeFailure(err, 'candidates.card.snoozeFailed'));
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
      onDone({ kind: 'linked', revision: candidate.revision, undoId: null });
    } catch (failure) {
      setError(changeFailureNaming(failure, 'candidates.card.blockerFailed', identifier));
    } finally {
      setPendingAction(null);
    }
  }

  async function handleMarkDuplicate(ofId = duplicateOfId) {
    if (!ofId) return;
    setError(null);
    setPendingAction('duplicate');
    try {
      const result = await runCloseAsDuplicate({ variables: { fromId: candidate.id, toId: ofId, expectedRevision: candidate.revision } });
      if (!result.data?.workLink.success) {
        setError(refusal(result.data?.workLink.message, 'candidates.card.duplicateFailed'));
        return;
      }
      const { from, to } = result.data.workLink.link ?? {};
      if (from?.commitmentStatus === 'CANDIDATE') {
        // An agent had linked the two already, and only a person closes the proposal: this is that decline.
        await reject('DUPLICATE', candidate.revision, t('candidates.card.duplicateReason', { identifier: to?.identifier ?? ofId }));
        return;
      }
      if (from && from.commitmentStatus !== 'REJECTED') {
        setError({ key: 'common.save.changedMeanwhile' });
        return;
      }
      // The link and the closed proposal go together, so one undo cannot take both back.
      recordFinalDecision(t('issue.undo.closedAsDuplicate', { identifier: candidate.identifier }), { quiet });
      onDone({ kind: 'duplicate', revision: from?.revision ?? candidate.revision, undoId: null, of: to?.identifier ?? ofId });
    } catch (failure) {
      setError(changeFailure(failure, 'candidates.card.duplicateFailed'));
    } finally {
      setPendingAction(null);
    }
  }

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
            ...(missingParent && parentId ? { parentId } : {}),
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

      let undoId: string | null = null;
      if (committedIssue.revision) {
        undoId = recordCommitGesture([
          commitUndoItem(candidate, committedIssue.revision, {
            acceptance: acceptance.trim() || candidate.acceptance || '',
            assigneeId: assigneeId || candidate.assignee?.id || null,
            priority: isBug ? priority : (candidate.priority ?? null),
          }),
        ], { quiet });
      }
      clearDraft();
      onDone({ kind: 'committed', revision: committedIssue.revision ?? candidate.revision, undoId, assigneeId });
    } catch (err) {
      setError(changeFailure(err, COMMIT_ERROR_MESSAGE));
    } finally {
      setPendingAction(null);
    }
  }

  async function handleReject() {
    if (!resolution) return;
    setError(null);
    setPendingAction('reject');
    try {
      await reject(resolution, candidate.revision);
    } catch (err) {
      setError(changeFailure(err, REJECT_ERROR_MESSAGE));
    } finally {
      setPendingAction(null);
    }
  }

  async function reject(why: WorkResolution, expectedRevision: number, said = reason.trim()) {
    const result = await runReject({
      variables: {
        id: candidate.id,
        input: {
          expectedRevision,
          resolution: why,
          ...(said ? { reason: said } : {}),
        },
      },
    });

    if (!result.data?.workReject.success || !result.data.workReject.issue) {
      setError(refusal(result.data?.workReject.message, REJECT_ERROR_MESSAGE));
      return;
    }

    const undoId = recordDecisionGesture([declineUndoItem(result.data.workReject.issue, why, said)], { quiet });
    clearDraft();
    onDone({ kind: 'declined', revision: result.data.workReject.issue.revision, undoId, resolution: why, reason: said });
  }

  const commitBlocked = readOnly || pendingAction !== null || snoozed || (missingParent && !parentId) || missingOwner || needsPriority || missingFields.length > 0 || unfixable.length > 0;

  return {
    readOnly, acceptance, contract, reason, editField, setDraft, giveBackDraft, changedMeanwhile, takeTheirs, unsent, dropField,
    startStates, targetStateId, setTargetStateId, assigneeId, setAssigneeId, missingOwner,
    resolution, setResolution, needsReason, rejectBlockedReason, error, setError, pendingAction,
    duplicateOfId, setDuplicateOfId, parentId, parentChoice, setParentChoice, missingParent, unfixable,
    isBug, priority, setPriority, needsPriority, fieldDefinitions, fieldValues, setFieldValues, missingFields,
    snoozed, commitBlocked, handleCommit, handleReject, handleSnooze, handleRecordBlocker, handleMarkDuplicate,
  };
}
