/** Session undo for status changes. One gesture is one entry. Refresh clears it. */
import { t } from '../i18n';
import type { WorkResolution } from '../work/resolution';
import { formatFieldChanges, type FieldUndoChange } from './field-gesture';

export const STATUS_UNDO_LIMIT = 50;
const TOAST_MS = 8000;

export interface StatusUndoChange {
  issueId: string;
  identifier: string;
  /** State this gesture wrote. */
  stateId: string;
  stateName: string;
  /** State to put back when this gesture is reversed. */
  previousStateId: string;
  previousStateName: string;
  /** Revision after this gesture. The reverse write sends it as expectedRevision. */
  revision: number;
}

export interface StatusUndoEntry {
  id: string;
  changes: StatusUndoChange[];
}

export interface StatusUndoApplyChange {
  issueId: string;
  identifier: string;
  stateId: string;
  expectedRevision: number;
  /** Columns to open so the issue stays visible after the reverse write. */
  revealStateIds: string[];
}

export interface StatusUndoApplied {
  issueId: string;
  revision: number;
  stateId: string;
}

export interface StatusUndoApplyResult {
  applied: StatusUndoApplied[];
  conflicts: string[];
}

export type StatusUndoApply = (changes: StatusUndoApplyChange[]) => Promise<StatusUndoApplyResult>;

export interface CommitUndoItem {
  acceptance: string;
  assigneeId: string | null;
  identifier: string;
  issueId: string;
  phase: 'committed' | 'candidate';
  priority: number | null;
  /** Revision to send as expectedRevision when reversing this phase. */
  revision: number;
}

export interface CommitUndoEntry {
  id: string;
  items: CommitUndoItem[];
}

/** Any field edits of one gesture (INV-839): state, priority, assignee, labels, title, … */
export interface FieldUndoEntry {
  id: string;
  fields: FieldUndoChange[];
}

export interface FieldUndoApplyResult {
  applied: Array<{ issueId: string; revision: number }>;
  conflicts: string[];
}

export type FieldUndoApply = (changes: Array<FieldUndoChange & { expectedRevision: number; patch: FieldUndoChange['before'] }>) => Promise<FieldUndoApplyResult>;

/** One deleted (or, after undo, restored) work item (INV-840). */
export interface DeleteUndoItem {
  issueId: string;
  identifier: string;
  /** 'deleted': undo restores it; 'restored': undo deletes it again. */
  phase: 'deleted' | 'restored';
  /** Revision of the restored item; deleting it again is refused if someone edited it since. */
  revision?: number;
  /** The gesture that put it on the stack was creating it (INV-841), so the toast says so. */
  origin?: 'created';
}

export interface DeleteUndoEntry {
  id: string;
  deletions: DeleteUndoItem[];
}

export interface DeleteUndoApplyResult {
  /** Issue ids the server applied; for restores, with the restored revision. */
  applied: Array<{ issueId: string; revision?: number }>;
  conflicts: string[];
  /** Issue ids the request never reached the server for (network); they stay on the stack. */
  retryable?: string[];
}

export type DeleteUndoApply = (items: DeleteUndoItem[]) => Promise<DeleteUndoApplyResult>;

/** One work relation a gesture added or removed (INV-842). */
export interface LinkUndoItem {
  /** Known once the link exists; null for a removed link until redo recreates it. */
  linkId: string | null;
  fromId: string;
  toId: string;
  type: string;
  /** "INV-2 blocked by INV-42" — how the relation reads from the issue it was changed on. */
  summary: string;
  /** Issues whose Relations sections show this link, for refresh. */
  issueIds: string[];
  /** 'linked': undo removes it; 'unlinked': undo adds it back. */
  phase: 'linked' | 'unlinked';
}

export interface LinkUndoEntry {
  id: string;
  links: LinkUndoItem[];
}

export interface LinkUndoApplyResult {
  /** Index into the items given, with the link id after the write (a re-added link has a new id). */
  applied: Array<{ index: number; linkId: string | null }>;
  conflicts: string[];
  retryable?: number[];
}

export type LinkUndoApply = (items: LinkUndoItem[]) => Promise<LinkUndoApplyResult>;

/** One comment a gesture deleted; undo posts the same text again as a new comment (INV-843). */
export interface CommentUndoItem {
  /** The comment that exists now: the original before undo, the re-posted one after. Null once deleted. */
  commentId: string | null;
  issueId: string;
  issueIdentifier: string;
  body: string;
  parentCommentId: string | null;
  /** 'deleted': undo re-posts it; 'restored': undo deletes the re-posted one. */
  phase: 'deleted' | 'restored';
}

export interface CommentUndoEntry {
  id: string;
  comments: CommentUndoItem[];
}

export interface CommentUndoApplyResult {
  applied: Array<{ index: number; commentId: string | null }>;
  conflicts: string[];
  retryable?: number[];
}

export type CommentUndoApply = (items: CommentUndoItem[]) => Promise<CommentUndoApplyResult>;

/** One proposal declined, or one piece of finished work accepted or returned. */
export interface DecisionUndoItem {
  issueId: string;
  identifier: string;
  decision: 'DECLINED' | 'ACCEPTED' | 'RETURNED';
  /** 'decided': undo takes the decision back; 'undone': redo makes it again. */
  phase: 'decided' | 'undone';
  revision: number;
  reason?: string;
  /** Why a proposal was declined; needed to decline it again. */
  resolution?: WorkResolution;
  /** The review state an accepted or returned item goes back to. */
  reviewStateId?: string;
  maxComments?: number;
}

export interface DecisionUndoEntry {
  id: string;
  decisions: DecisionUndoItem[];
}

export interface DecisionUndoApplyResult {
  applied: Array<{ issueId: string; revision: number }>;
  conflicts: string[];
  /** Issue ids the request never reached the server for (network); they stay on the stack. */
  retryable?: string[];
}

export type DecisionUndoApply = (items: DecisionUndoItem[]) => Promise<DecisionUndoApplyResult>;

/**
 * A decision nothing takes back. It is on the stack so that undo right after it
 * says so, instead of quietly undoing the decision before it.
 */
export interface FinalUndoEntry {
  id: string;
  final: string;
}

export type SessionUndoEntry = StatusUndoEntry | CommitUndoEntry | FieldUndoEntry | DeleteUndoEntry | LinkUndoEntry | CommentUndoEntry | DecisionUndoEntry | FinalUndoEntry;

export interface CommitUndoApplyResult {
  applied: Array<{ issueId: string; revision: number }>;
  conflicts: string[];
}

export type CommitUndoApply = (items: CommitUndoItem[]) => Promise<CommitUndoApplyResult>;

export interface StatusUndoToast {
  entry: SessionUndoEntry;
  action: 'undo' | 'redo' | 'none';
  conflicts: string[];
  message?: string;
}

export interface StatusUndoSnapshot {
  undo: SessionUndoEntry[];
  redo: SessionUndoEntry[];
  toast: StatusUndoToast | null;
}

const EMPTY: StatusUndoSnapshot = { undo: [], redo: [], toast: null };

let snapshot: StatusUndoSnapshot = EMPTY;
let applyStatus: StatusUndoApply | null = null;
let applyCommit: CommitUndoApply | null = null;
let applyField: FieldUndoApply | null = null;
let applyDelete: DeleteUndoApply | null = null;
let applyLink: LinkUndoApply | null = null;
let applyComment: CommentUndoApply | null = null;
let applyDecision: DecisionUndoApply | null = null;
const listeners = new Set<() => void>();
let toastTimer: number | null = null;
let chain: Promise<void> = Promise.resolve();

function emit(next: StatusUndoSnapshot) {
  snapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

function scheduleToastDismiss() {
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toastTimer = null;
    if (snapshot.toast) {
      emit({ ...snapshot, toast: null });
    }
  }, TOAST_MS);
}

export function subscribeStatusUndo(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getStatusUndoSnapshot(): StatusUndoSnapshot {
  return snapshot;
}

export function resetStatusUndo() {
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  applyStatus = null;
  applyCommit = null;
  applyField = null;
  applyDelete = null;
  applyLink = null;
  applyComment = null;
  applyDecision = null;
  chain = Promise.resolve();
  emit(EMPTY);
}

export function registerStatusUndoApply(apply: StatusUndoApply) {
  applyStatus = apply;
  return () => {
    if (applyStatus === apply) {
      applyStatus = null;
    }
  };
}

export function registerFieldUndoApply(apply: FieldUndoApply) {
  applyField = apply;
  return () => {
    if (applyField === apply) {
      applyField = null;
    }
  };
}

export function registerCommentUndoApply(apply: CommentUndoApply) {
  applyComment = apply;
  return () => {
    if (applyComment === apply) {
      applyComment = null;
    }
  };
}

export function registerDecisionUndoApply(apply: DecisionUndoApply) {
  applyDecision = apply;
  return () => {
    if (applyDecision === apply) {
      applyDecision = null;
    }
  };
}

export function registerLinkUndoApply(apply: LinkUndoApply) {
  applyLink = apply;
  return () => {
    if (applyLink === apply) {
      applyLink = null;
    }
  };
}

export function registerDeleteUndoApply(apply: DeleteUndoApply) {
  applyDelete = apply;
  return () => {
    if (applyDelete === apply) {
      applyDelete = null;
    }
  };
}

export function registerCommitUndoApply(apply: CommitUndoApply) {
  applyCommit = apply;
  return () => {
    if (applyCommit === apply) {
      applyCommit = null;
    }
  };
}

export function isTextEditingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  return (
    tagName === 'INPUT' ||
    tagName === 'TEXTAREA' ||
    tagName === 'SELECT' ||
    target.getAttribute('contenteditable') === 'true'
  );
}

function whoText(ids: string[]): string {
  const shown = ids.slice(0, 3);
  const extra = ids.length - shown.length;
  return extra > 0 ? t('issue.undo.andMore', { list: shown.join(', '), count: extra }) : shown.join(', ');
}

export function formatStatusMove(entry: StatusUndoEntry): string {
  const who = whoText(entry.changes.map((change) => change.identifier));
  const names = [...new Set(entry.changes.map((change) => change.stateName))];
  const states = names.length === 1 ? names[0]! : t('issue.undo.updatedStates');
  return t('issue.undo.movedToStates', { who, states });
}

export function formatCommitGesture(entry: CommitUndoEntry): string {
  const who = whoText(entry.items.map((item) => item.identifier));
  return entry.items[0]?.phase === 'candidate'
    ? t('issue.undo.returnedToCandidates', { who })
    : t('issue.undo.committed', { who });
}

export function formatDecisionGesture(entry: DecisionUndoEntry): string {
  const who = whoText(entry.decisions.map((item) => item.identifier));
  const first = entry.decisions[0];
  if (first?.phase === 'undone') return first.decision === 'DECLINED' ? t('issue.undo.returnedToCandidates', { who }) : t('issue.undo.backInReview', { who });
  if (first?.decision === 'ACCEPTED') return t('issue.undo.accepted', { who });
  return first?.decision === 'RETURNED' ? t('issue.undo.returned', { who }) : t('issue.undo.declined', { who });
}

export function formatDeleteGesture(entry: DeleteUndoEntry): string {
  const who = whoText(entry.deletions.map((item) => item.identifier));
  const first = entry.deletions[0];
  if (first?.phase !== 'restored') return t('issue.undo.deleted', { who });
  return first.origin === 'created' ? t('issue.undo.created', { who }) : t('issue.undo.restored', { who });
}

export function formatCommentGesture(entry: CommentUndoEntry): string {
  const ids = [...new Set(entry.comments.map((item) => item.issueIdentifier))];
  const where = ids.length === 1 ? t('issue.undo.onItem', { identifier: ids[0]! }) : t('issue.undo.onItems', { count: ids.length });
  const count = t.plural('issue.undo.commentCount', entry.comments.length);
  return entry.comments[0]?.phase === 'restored'
    ? t('issue.undo.commentPostedAgain', { count, where })
    : t('issue.undo.commentDeleted', { count, where });
}

export function formatLinkGesture(entry: LinkUndoEntry): string {
  const what = whoText(entry.links.map((item) => item.summary));
  return entry.links[0]?.phase === 'unlinked'
    ? t('issue.undo.linkRemoved', { what })
    : t('issue.undo.linkAdded', { what });
}

function entrySize(entry: SessionUndoEntry): number {
  if ('decisions' in entry) return entry.decisions.length;
  if ('final' in entry) return 0;
  if ('comments' in entry) return entry.comments.length;
  if ('links' in entry) return entry.links.length;
  if ('deletions' in entry) return entry.deletions.length;
  if ('items' in entry) return entry.items.length;
  if ('fields' in entry) return entry.fields.length;
  return entry.changes.length;
}

export function formatUndoEntry(entry: SessionUndoEntry): string {
  if ('decisions' in entry) return formatDecisionGesture(entry);
  if ('final' in entry) return entry.final;
  if ('comments' in entry) return formatCommentGesture(entry);
  if ('links' in entry) return formatLinkGesture(entry);
  if ('deletions' in entry) return formatDeleteGesture(entry);
  if ('items' in entry) return formatCommitGesture(entry);
  if ('fields' in entry) return formatFieldChanges(entry.fields);
  return formatStatusMove(entry);
}

export function formatStatusToast(toast: StatusUndoToast): string {
  const described = entrySize(toast.entry) > 0;
  if (toast.message && !described && toast.conflicts.length === 0) {
    return toast.message;
  }
  const move = described ? formatUndoEntry(toast.entry) : '';
  const conflict = toast.conflicts.length > 0 ? t('issue.undo.conflict', { conflicts: toast.conflicts.join(', ') }) : '';
  return [toast.message, move, conflict].filter(Boolean).join(' ');
}

/** Only a state gesture is taken back by the board itself; everything else is undone on the page the person is on. */
export function undoNeedsBoard(direction: 'undo' | 'redo'): boolean {
  const top = snapshot[direction].at(-1);
  return Boolean(top && 'changes' in top);
}

export function handleSessionUndoKey(event: KeyboardEvent): boolean {
  if (!((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'z')) {
    return false;
  }
  if (isTextEditingTarget(event.target)) {
    return false;
  }
  event.preventDefault();
  void (event.shiftKey ? redoStatusGesture() : undoStatusGesture());
  return true;
}

function entryId() {
  return globalThis.crypto?.randomUUID?.() ?? `undo-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function recordCommitGesture(items: CommitUndoItem[], { quiet = false }: { quiet?: boolean } = {}): string | null {
  if (items.length === 0) {
    return null;
  }
  const entry: CommitUndoEntry = { id: entryId(), items };
  emit({
    undo: [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT),
    redo: [],
    toast: quiet ? null : { entry, action: 'undo', conflicts: [] },
  });
  if (!quiet) scheduleToastDismiss();
  return entry.id;
}

/** Proposals declined, or work accepted or returned, in one gesture: the next undo takes back exactly these. */
export function recordDecisionGesture(decisions: DecisionUndoItem[], { quiet = false }: { quiet?: boolean } = {}): string | null {
  if (decisions.length === 0) {
    return null;
  }
  const entry: DecisionUndoEntry = { id: entryId(), decisions };
  emit({
    undo: [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT),
    redo: [],
    toast: quiet ? null : { entry, action: 'undo', conflicts: [] },
  });
  if (!quiet) scheduleToastDismiss();
  return entry.id;
}

/**
 * Shows the message of a decision that was recorded quietly, because the page
 * showed its result in place, once the person moves on. Nothing when something
 * else was done, or undone, since.
 */
export function announceGesture(entryIdentifier: string | null) {
  const entry = snapshot.undo.at(-1);
  if (!entry || entry.id !== entryIdentifier) return;
  emit({ ...snapshot, toast: { entry, action: 'undo', conflicts: [] } });
  scheduleToastDismiss();
}

/** A decision that stands: the message says so, and so does the next undo. */
export function recordFinalDecision(what: string, { quiet = false }: { quiet?: boolean } = {}) {
  const entry: FinalUndoEntry = { id: entryId(), final: t('issue.undo.final', { what }) };
  emit({
    undo: [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT),
    redo: [],
    toast: quiet ? null : { entry, action: 'none', conflicts: [], message: entry.final },
  });
  if (!quiet) scheduleToastDismiss();
}

/** A deleted comment becomes one undo entry; undo posts its text again (INV-843). */
export function recordCommentGesture(comments: CommentUndoItem[]) {
  if (comments.length === 0) {
    return;
  }
  const entry: CommentUndoEntry = { id: entryId(), comments };
  emit({
    undo: [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT),
    redo: [],
    toast: { entry, action: 'undo', conflicts: [] },
  });
  scheduleToastDismiss();
}

/** Relations added or removed in one gesture become one undo entry (INV-842). */
export function recordLinkGesture(links: LinkUndoItem[]) {
  if (links.length === 0) {
    return;
  }
  const entry: LinkUndoEntry = { id: entryId(), links };
  emit({
    undo: [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT),
    redo: [],
    toast: { entry, action: 'undo', conflicts: [] },
  });
  scheduleToastDismiss();
}

/** A deletion that the server can take back by id becomes one undo entry (INV-840). */
export function recordDeleteGesture(deletions: DeleteUndoItem[]) {
  if (deletions.length === 0) {
    return;
  }
  const entry: DeleteUndoEntry = { id: entryId(), deletions };
  emit({
    undo: [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT),
    redo: [],
    toast: { entry, action: 'undo', conflicts: [] },
  });
  scheduleToastDismiss();
}

/** One gesture's field edits become one undo entry (INV-839). */
export function recordFieldGesture(fields: FieldUndoChange[], { quiet = false }: { quiet?: boolean } = {}): string | null {
  if (fields.length === 0) {
    return null;
  }
  const entry: FieldUndoEntry = { id: entryId(), fields };
  emit({
    undo: [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT),
    redo: [],
    toast: quiet ? null : { entry, action: 'undo', conflicts: [] },
  });
  if (!quiet) scheduleToastDismiss();
  return entry.id;
}

export function recordStatusGesture(changes: StatusUndoChange[]) {
  if (changes.length === 0) {
    return;
  }
  const entry: StatusUndoEntry = { id: entryId(), changes };
  emit({
    undo: [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT),
    redo: [],
    toast: { entry, action: 'undo', conflicts: [] },
  });
  scheduleToastDismiss();
}

function reverseApplied(entry: StatusUndoEntry, applied: StatusUndoApplied[]): StatusUndoEntry {
  const appliedById = new Map(applied.map((item) => [item.issueId, item]));
  return {
    id: entryId(),
    changes: entry.changes.flatMap((change) => {
      const next = appliedById.get(change.issueId);
      if (!next) {
        return [];
      }
      return [
        {
          issueId: change.issueId,
          identifier: change.identifier,
          stateId: change.previousStateId,
          stateName: change.previousStateName,
          previousStateId: change.stateId,
          previousStateName: change.stateName,
          revision: next.revision,
        },
      ];
    }),
  };
}

async function waitForApply(): Promise<StatusUndoApply | null> {
  if (applyStatus) {
    return applyStatus;
  }
  const started = Date.now();
  return new Promise((resolve) => {
    const timer = window.setInterval(() => {
      if (applyStatus) {
        window.clearInterval(timer);
        resolve(applyStatus);
        return;
      }
      if (Date.now() - started > 2000) {
        window.clearInterval(timer);
        resolve(null);
      }
    }, 40);
  });
}

function showToast(toast: StatusUndoToast, next: Omit<StatusUndoSnapshot, 'toast'>) {
  emit({ ...next, toast });
  scheduleToastDismiss();
}

async function perform(direction: 'undo' | 'redo') {
  const source = direction === 'undo' ? snapshot.undo : snapshot.redo;
  const entry = source[source.length - 1];
  if (!entry) {
    showToast(
      {
        entry: { id: 'empty', changes: [] },
        action: 'none',
        conflicts: [],
        message: direction === 'undo' ? t('issue.undo.nothingToUndo') : t('issue.undo.nothingToRedo'),
      },
      { undo: snapshot.undo, redo: snapshot.redo },
    );
    return;
  }

  const poppedUndo = direction === 'undo' ? source.slice(0, -1) : snapshot.undo;
  const poppedRedo = direction === 'redo' ? source.slice(0, -1) : snapshot.redo;
  emit({ undo: poppedUndo, redo: poppedRedo, toast: snapshot.toast });

  if ('final' in entry) {
    showToast({ entry, action: 'none', conflicts: [], message: entry.final }, { undo: poppedUndo, redo: poppedRedo });
    return;
  }
  if ('decisions' in entry) {
    await performDecisions(entry, direction, poppedUndo, poppedRedo);
    return;
  }
  if ('items' in entry) {
    await performCommit(entry, direction, poppedUndo, poppedRedo);
    return;
  }
  if ('fields' in entry) {
    await performFields(entry, direction, poppedUndo, poppedRedo);
    return;
  }
  if ('deletions' in entry) {
    await performDeletions(entry, direction, poppedUndo, poppedRedo);
    return;
  }
  if ('links' in entry) {
    await performLinks(entry, direction, poppedUndo, poppedRedo);
    return;
  }
  if ('comments' in entry) {
    await performComments(entry, direction, poppedUndo, poppedRedo);
    return;
  }

  const apply = await waitForApply();
  if (!apply) {
    emit({
      undo: direction === 'undo' ? [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.undo,
      redo: direction === 'redo' ? [...snapshot.redo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.redo,
      toast: {
        entry: { id: 'unavailable', changes: [] },
        action: 'none',
        conflicts: [],
        message: t('issue.undo.openBoardToUndo'),
      },
    });
    scheduleToastDismiss();
    return;
  }

  const result = await apply(
    entry.changes.map((change) => ({
      issueId: change.issueId,
      identifier: change.identifier,
      stateId: change.previousStateId,
      expectedRevision: change.revision,
      revealStateIds: [change.previousStateId, change.stateId],
    })),
  );
  const reversed = reverseApplied(entry, result.applied);
  const gestureArrived = snapshot.undo.length > poppedUndo.length || snapshot.redo.length !== poppedRedo.length;
  const undo = direction === 'redo' && reversed.changes.length > 0 && !gestureArrived
    ? [...snapshot.undo, reversed].slice(-STATUS_UNDO_LIMIT)
    : snapshot.undo;
  const redo = direction === 'undo' && reversed.changes.length > 0 && !gestureArrived
    ? [...snapshot.redo, reversed].slice(-STATUS_UNDO_LIMIT)
    : snapshot.redo;

  showToast(
    {
      entry: reversed.changes.length > 0 ? reversed : { id: entry.id, changes: [] },
      action: reversed.changes.length > 0 ? (direction === 'undo' ? 'redo' : 'undo') : 'none',
      conflicts: result.conflicts,
    },
    { undo, redo },
  );
}

async function performFields(
  entry: FieldUndoEntry,
  direction: 'undo' | 'redo',
  poppedUndo: SessionUndoEntry[],
  poppedRedo: SessionUndoEntry[],
) {
  const apply = applyField;
  if (!apply) {
    emit({
      undo: direction === 'undo' ? [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.undo,
      redo: direction === 'redo' ? [...snapshot.redo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.redo,
      toast: { entry: { id: 'unavailable', changes: [] }, action: 'none', conflicts: [], message: t('issue.undo.notReady') },
    });
    scheduleToastDismiss();
    return;
  }
  // Undo writes `before`; the reversed entry (for redo) writes `after` again.
  const result = await apply(entry.fields.map((change) => ({ ...change, expectedRevision: change.revision, patch: change.before })));
  const appliedById = new Map(result.applied.map((item) => [item.issueId, item]));
  const reversed: FieldUndoEntry = {
    id: entryId(),
    fields: entry.fields.flatMap((change) => {
      const next = appliedById.get(change.issueId);
      if (!next) return [];
      return [{ ...change, before: change.after, after: change.before, summary: change.reverseSummary, reverseSummary: change.summary, revision: next.revision }];
    }),
  };
  const gestureArrived = snapshot.undo.length > poppedUndo.length || snapshot.redo.length !== poppedRedo.length;
  const undo = direction === 'redo' && reversed.fields.length > 0 && !gestureArrived
    ? [...snapshot.undo, reversed].slice(-STATUS_UNDO_LIMIT)
    : snapshot.undo;
  const redo = direction === 'undo' && reversed.fields.length > 0 && !gestureArrived
    ? [...snapshot.redo, reversed].slice(-STATUS_UNDO_LIMIT)
    : snapshot.redo;
  showToast(
    {
      entry: reversed.fields.length > 0 ? reversed : { id: entry.id, fields: [] },
      action: reversed.fields.length > 0 ? (direction === 'undo' ? 'redo' : 'undo') : 'none',
      conflicts: result.conflicts,
    },
    { undo, redo },
  );
}

async function performDecisions(
  entry: DecisionUndoEntry,
  direction: 'undo' | 'redo',
  poppedUndo: SessionUndoEntry[],
  poppedRedo: SessionUndoEntry[],
) {
  const apply = applyDecision;
  if (!apply) {
    emit({
      undo: direction === 'undo' ? [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.undo,
      redo: direction === 'redo' ? [...snapshot.redo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.redo,
      toast: { entry: { id: 'unavailable', changes: [] }, action: 'none', conflicts: [], message: t('issue.undo.notReady') },
    });
    scheduleToastDismiss();
    return;
  }
  const result = await apply(entry.decisions);
  const appliedById = new Map(result.applied.map((item) => [item.issueId, item]));
  const reversed: DecisionUndoEntry = {
    id: entryId(),
    decisions: entry.decisions.flatMap((item) => {
      const next = appliedById.get(item.issueId);
      if (!next) return [];
      return [{ ...item, phase: item.phase === 'decided' ? 'undone' as const : 'decided' as const, revision: next.revision }];
    }),
  };
  const retryable = new Set(result.retryable ?? []);
  const retry: DecisionUndoEntry = { id: entryId(), decisions: entry.decisions.filter((item) => retryable.has(item.issueId)) };
  const gestureArrived = snapshot.undo.length > poppedUndo.length || snapshot.redo.length !== poppedRedo.length;
  let undo = snapshot.undo;
  let redo = snapshot.redo;
  if (!gestureArrived) {
    if (direction === 'redo' && reversed.decisions.length > 0) undo = [...undo, reversed].slice(-STATUS_UNDO_LIMIT);
    if (direction === 'undo' && reversed.decisions.length > 0) redo = [...redo, reversed].slice(-STATUS_UNDO_LIMIT);
    if (retry.decisions.length > 0) {
      if (direction === 'undo') undo = [...undo, retry].slice(-STATUS_UNDO_LIMIT);
      else redo = [...redo, retry].slice(-STATUS_UNDO_LIMIT);
    }
  }
  showToast(
    {
      entry: reversed.decisions.length > 0 ? reversed : { id: entry.id, decisions: [] },
      action: reversed.decisions.length > 0 ? (direction === 'undo' ? 'redo' : 'undo') : 'none',
      conflicts: result.conflicts,
      ...(retry.decisions.length > 0 ? { message: t('issue.undo.unreachable') } : {}),
    },
    { undo, redo },
  );
}

async function performComments(
  entry: CommentUndoEntry,
  direction: 'undo' | 'redo',
  poppedUndo: SessionUndoEntry[],
  poppedRedo: SessionUndoEntry[],
) {
  const apply = applyComment;
  if (!apply) {
    emit({
      undo: direction === 'undo' ? [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.undo,
      redo: direction === 'redo' ? [...snapshot.redo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.redo,
      toast: { entry: { id: 'unavailable', changes: [] }, action: 'none', conflicts: [], message: t('issue.undo.notReady') },
    });
    scheduleToastDismiss();
    return;
  }
  const result = await apply(entry.comments);
  const applied = new Map(result.applied.map((item) => [item.index, item.commentId]));
  const retryable = new Set(result.retryable ?? []);
  const reversed: CommentUndoEntry = {
    id: entryId(),
    comments: entry.comments.flatMap((item, index) => {
      if (!applied.has(index)) return [];
      return [{ ...item, commentId: applied.get(index) ?? null, phase: item.phase === 'deleted' ? 'restored' as const : 'deleted' as const }];
    }),
  };
  const retry: CommentUndoEntry = { id: entryId(), comments: entry.comments.filter((_, index) => retryable.has(index)) };
  const gestureArrived = snapshot.undo.length > poppedUndo.length || snapshot.redo.length !== poppedRedo.length;
  let undo = snapshot.undo;
  let redo = snapshot.redo;
  if (!gestureArrived) {
    if (direction === 'redo' && reversed.comments.length > 0) undo = [...undo, reversed].slice(-STATUS_UNDO_LIMIT);
    if (direction === 'undo' && reversed.comments.length > 0) redo = [...redo, reversed].slice(-STATUS_UNDO_LIMIT);
    if (retry.comments.length > 0) {
      if (direction === 'undo') undo = [...undo, retry].slice(-STATUS_UNDO_LIMIT);
      else redo = [...redo, retry].slice(-STATUS_UNDO_LIMIT);
    }
  }
  showToast(
    {
      entry: reversed.comments.length > 0 ? reversed : { id: entry.id, comments: [] },
      action: reversed.comments.length > 0 ? (direction === 'undo' ? 'redo' : 'undo') : 'none',
      conflicts: result.conflicts,
      ...(retry.comments.length > 0 ? { message: t('issue.undo.unreachable') } : {}),
    },
    { undo, redo },
  );
}

async function performLinks(
  entry: LinkUndoEntry,
  direction: 'undo' | 'redo',
  poppedUndo: SessionUndoEntry[],
  poppedRedo: SessionUndoEntry[],
) {
  const apply = applyLink;
  if (!apply) {
    emit({
      undo: direction === 'undo' ? [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.undo,
      redo: direction === 'redo' ? [...snapshot.redo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.redo,
      toast: { entry: { id: 'unavailable', changes: [] }, action: 'none', conflicts: [], message: t('issue.undo.notReady') },
    });
    scheduleToastDismiss();
    return;
  }
  const result = await apply(entry.links);
  const applied = new Map(result.applied.map((item) => [item.index, item.linkId]));
  const retryable = new Set(result.retryable ?? []);
  const reversed: LinkUndoEntry = {
    id: entryId(),
    links: entry.links.flatMap((item, index) => {
      if (!applied.has(index)) return [];
      return [{ ...item, linkId: applied.get(index) ?? null, phase: item.phase === 'linked' ? 'unlinked' as const : 'linked' as const }];
    }),
  };
  const retry: LinkUndoEntry = { id: entryId(), links: entry.links.filter((_, index) => retryable.has(index)) };
  const gestureArrived = snapshot.undo.length > poppedUndo.length || snapshot.redo.length !== poppedRedo.length;
  let undo = snapshot.undo;
  let redo = snapshot.redo;
  if (!gestureArrived) {
    if (direction === 'redo' && reversed.links.length > 0) undo = [...undo, reversed].slice(-STATUS_UNDO_LIMIT);
    if (direction === 'undo' && reversed.links.length > 0) redo = [...redo, reversed].slice(-STATUS_UNDO_LIMIT);
    if (retry.links.length > 0) {
      if (direction === 'undo') undo = [...undo, retry].slice(-STATUS_UNDO_LIMIT);
      else redo = [...redo, retry].slice(-STATUS_UNDO_LIMIT);
    }
  }
  showToast(
    {
      entry: reversed.links.length > 0 ? reversed : { id: entry.id, links: [] },
      action: reversed.links.length > 0 ? (direction === 'undo' ? 'redo' : 'undo') : 'none',
      conflicts: result.conflicts,
      ...(retry.links.length > 0 ? { message: t('issue.undo.unreachable') } : {}),
    },
    { undo, redo },
  );
}

async function performDeletions(
  entry: DeleteUndoEntry,
  direction: 'undo' | 'redo',
  poppedUndo: SessionUndoEntry[],
  poppedRedo: SessionUndoEntry[],
) {
  const apply = applyDelete;
  if (!apply) {
    emit({
      undo: direction === 'undo' ? [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.undo,
      redo: direction === 'redo' ? [...snapshot.redo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.redo,
      toast: { entry: { id: 'unavailable', changes: [] }, action: 'none', conflicts: [], message: t('issue.undo.notReady') },
    });
    scheduleToastDismiss();
    return;
  }
  const result = await apply(entry.deletions);
  const applied = new Map(result.applied.map((item) => [item.issueId, item]));
  const retryable = new Set(result.retryable ?? []);
  const reversed: DeleteUndoEntry = {
    id: entryId(),
    deletions: entry.deletions.flatMap((item) => {
      const next = applied.get(item.issueId);
      if (!next) return [];
      return [{
        ...item,
        phase: item.phase === 'deleted' ? 'restored' as const : 'deleted' as const,
        ...(next.revision !== undefined ? { revision: next.revision } : {}),
      }];
    }),
  };
  // A request that never reached the server leaves its item where it was, to try again.
  const retry: DeleteUndoEntry = { id: entryId(), deletions: entry.deletions.filter((item) => retryable.has(item.issueId)) };
  const gestureArrived = snapshot.undo.length > poppedUndo.length || snapshot.redo.length !== poppedRedo.length;
  let undo = snapshot.undo;
  let redo = snapshot.redo;
  if (!gestureArrived) {
    if (direction === 'redo' && reversed.deletions.length > 0) undo = [...undo, reversed].slice(-STATUS_UNDO_LIMIT);
    if (direction === 'undo' && reversed.deletions.length > 0) redo = [...redo, reversed].slice(-STATUS_UNDO_LIMIT);
    if (retry.deletions.length > 0) {
      if (direction === 'undo') undo = [...undo, retry].slice(-STATUS_UNDO_LIMIT);
      else redo = [...redo, retry].slice(-STATUS_UNDO_LIMIT);
    }
  }
  showToast(
    {
      entry: reversed.deletions.length > 0 ? reversed : { id: entry.id, deletions: [] },
      action: reversed.deletions.length > 0 ? (direction === 'undo' ? 'redo' : 'undo') : 'none',
      conflicts: result.conflicts,
      ...(retry.deletions.length > 0 ? { message: t('issue.undo.unreachable') } : {}),
    },
    { undo, redo },
  );
}

async function performCommit(
  entry: CommitUndoEntry,
  direction: 'undo' | 'redo',
  poppedUndo: SessionUndoEntry[],
  poppedRedo: SessionUndoEntry[],
) {
  const apply = applyCommit;
  if (!apply) {
    emit({
      undo: direction === 'undo' ? [...snapshot.undo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.undo,
      redo: direction === 'redo' ? [...snapshot.redo, entry].slice(-STATUS_UNDO_LIMIT) : snapshot.redo,
      toast: {
        entry: { id: 'unavailable', changes: [] },
        action: 'none',
        conflicts: [],
        message: t('issue.undo.commitNotReady'),
      },
    });
    scheduleToastDismiss();
    return;
  }

  const result = await apply(entry.items);
  const appliedById = new Map(result.applied.map((item) => [item.issueId, item]));
  const reversed: CommitUndoEntry = {
    id: entryId(),
    items: entry.items.flatMap((item) => {
      const next = appliedById.get(item.issueId);
      if (!next) return [];
      return [{
        ...item,
        phase: item.phase === 'committed' ? 'candidate' as const : 'committed' as const,
        revision: next.revision,
      }];
    }),
  };
  const gestureArrived = snapshot.undo.length > poppedUndo.length || snapshot.redo.length !== poppedRedo.length;
  const undo = direction === 'redo' && reversed.items.length > 0 && !gestureArrived
    ? [...snapshot.undo, reversed].slice(-STATUS_UNDO_LIMIT)
    : snapshot.undo;
  const redo = direction === 'undo' && reversed.items.length > 0 && !gestureArrived
    ? [...snapshot.redo, reversed].slice(-STATUS_UNDO_LIMIT)
    : snapshot.redo;
  showToast(
    {
      entry: reversed.items.length > 0 ? reversed : { id: entry.id, items: [] },
      action: reversed.items.length > 0 ? (direction === 'undo' ? 'redo' : 'undo') : 'none',
      conflicts: result.conflicts,
    },
    { undo, redo },
  );
}

function enqueue(task: () => Promise<void>) {
  chain = chain.then(task, task);
  return chain;
}

export function undoStatusGesture() {
  return enqueue(() => perform('undo'));
}

export function redoStatusGesture() {
  return enqueue(() => perform('redo'));
}
