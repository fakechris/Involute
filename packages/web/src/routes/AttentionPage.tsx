import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useMemo, useRef, useState, type FocusEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';

import { CandidateDecision } from '../components/CandidateDecision';
import { ContractChangeDecision } from '../components/ContractChangeDecision';
import { sendDecisionKey, type DecisionOutcome } from '../components/DecisionFrame';
import { DeliveryChangeQueue } from '../components/DeliveryPanel';
import { FinishedWorkReview } from '../components/FinishedWorkReview';
import { IcoChevL } from '../components/Icons';
import { PageBody, PageHeader } from '../components/layout';
import { Btn } from '../components/Primitives';
import { ProjectBadge } from '../components/ProjectBadge';
import { QuestionDecision } from '../components/QuestionDecision';
import { ListRow } from '../components/list';
import { Badge, BulkActionBar, EmptyState, InlineError, LoadingState, QueryErrorState, SegmentedControl, type BadgeTone } from '../components/status';
import { WorkReferenceText } from '../components/WorkReference';
import type { LateRefusal } from '../components/use-failure';
import { useListKeys } from '../components/useListKeys';
import { Message, formatDateTime, stateLabel, useLocale, useT, type PlainMessageKey, type Translate } from '../i18n';
import { fetchSessionState, type SessionViewer } from '../lib/session';
import { failureText } from '../lib/failure';
import { changeErrorMessage } from '../lib/load-errors';
import { ASK_AGAIN } from '../lib/newest-answer';
import { usePhoneScreen } from '../lib/phone-screen';
import { recordReviewGesture } from '../undo/review-gesture';
import { announceGesture, recordCommitGesture, undoStatusGesture, type CommitUndoItem } from '../undo/status-undo';
import { useUndoApplied } from '../undo/useUndoRefresh';
import { NEEDS_YOU_PATH, decisionPath, decisionRef, findDecision, isFirstOnWork } from '../work/decision-address';
import { ATTENTION_PAGE_QUERY, CONTRACT_AMENDMENT_REOPEN_MUTATION, DECIDED_WORK_QUERY, WORK_COMMIT_MUTATION, WORK_REVIEW_MUTATION, WORK_UNCOMMIT_MUTATION } from '../work/queries';
import { ISSUE_UPDATE_MUTATION } from '../board/queries';
import { SECTIONS, formatWait, packSummary } from '../work/attention-text';
import type {
  HandledItemNode,
  AttentionItemNode,
  AttentionKind,
  AttentionPageQueryData,
  DecidedWorkQueryData,
  WorkCommitMutationData,
  WorkCommitMutationVariables,
  WorkReviewMutationData,
  WorkReviewMutationVariables,
  WorkKind,
  WorkUserSummary,
} from '../work/types';
import { commitUndoItem, humanUsers } from '../components/candidate-form';
import { splitLeadingReference } from '../work/work-reference';
import { useDecidedHere } from '../work/use-decided-here';
import { isRefreshing, useRestOfQueue } from '../work/use-rest-of-queue';

// The page's tests read these two as the page's own.
export { formatWait, packSummary };

/** Unknown review eligibility and final decisions stay on the individual confirmation path. */
function canDecideTogether(item: AttentionItemNode): boolean {
  if (!item.work || item.work.viewerCanWrite === false || item.waitingOn?.length) return false;
  if (item.kind === 'CANDIDATE_COMMIT') return item.actions.includes('COMMIT');
  return item.kind === 'WORK_REVIEW' && item.reversibleReviewRevision != null && item.reversibleReviewRevision === item.work.revision && item.actions.includes('ACCEPT');
}

// One empty list, so a render without data does not look like a new list.
const NO_ITEMS: AttentionItemNode[] = [];

interface Section {
  key: string;
  title: string;
  /** Work-tree view: the container this pack belongs to. */
  kind?: WorkKind | null;
  count: number;
  oldestSince: string | null;
  groups: Array<{ key: string; label: string | null; kind: WorkKind | null; items: AttentionItemNode[] }>;
  /** Work-tree view: one sentence on what the pack holds (INV-1094). */
  summary?: string;
}

export type AttentionView = 'kind' | 'tree';
const VIEW_STORAGE_KEY = 'involute.todo.view';
/** Where styles/app.css shows either the list or one decision. */
const NARROW_SCREEN = '(max-width: 900px)';
const isNarrow = () => Boolean(window.matchMedia?.(NARROW_SCREEN).matches);

/** Group header kind chip (INV-1385): a project reads as success, a milestone as accent. */
const KIND_TONE: Partial<Record<WorkKind, BadgeTone>> = {
  PROJECT: 'success',
  MILESTONE: 'accent',
};

const KIND_LABEL: Partial<Record<WorkKind, PlainMessageKey>> = {
  EPIC: 'kind.epic',
  MILESTONE: 'kind.milestone',
  PROJECT: 'kind.project',
};
/** The kind a group heading's label starts with: "Milestone INV-12 Ship it". */
function kindWord(t: Translate, kind: WorkKind | null): string {
  const key = kind ? KIND_LABEL[kind] : undefined;
  return key ? `${t(key)} ` : '';
}

/** A container heading is its own row: identifier, kind, then the title. A long title wraps inside the list column. */
export function groupHeading(group: { identifier: string; title: string; kind: WorkKind } | null): { label: string; kind: WorkKind | null } {
  if (!group) return { kind: null, label: '' };
  return { kind: group.kind, label: `${group.identifier} ${group.title}` };
}

/**
 * Inside a pack: what just became ready first (everything before it is done),
 * then in BLOCKS order — an item waiting on another item of the pack comes
 * after it — then the longest wait (INV-1094).
 */
export function orderPack(items: AttentionItemNode[]): AttentionItemNode[] {
  const byWait = [...items].sort((a, b) => Number(Boolean(b.unblocked)) - Number(Boolean(a.unblocked)) || a.since.localeCompare(b.since));
  const ordered: AttentionItemNode[] = [];
  const remaining = new Set(byWait);
  while (remaining.size > 0) {
    const pending = new Set([...remaining].flatMap((item) => (item.work ? [item.work.id] : [])));
    const next = [...remaining].find((item) => !(item.waitingOn ?? []).some((blocker) => pending.has(blocker.id))) ?? [...remaining][0]!;
    ordered.push(next);
    remaining.delete(next);
  }
  return ordered;
}

/** One pack per work tree (nearest EPIC/MILESTONE, else PROJECT); packs with anything overdue first, then the oldest. An item already decided is not counted. */
function buildPacks(items: AttentionItemNode[], t: Translate, heldId: string | null): Section[] {
  const packs = new Map<string, AttentionItemNode[]>();
  for (const item of items) {
    const key = item.groupKey ?? '';
    packs.set(key, [...(packs.get(key) ?? []), item]);
  }
  return [...packs.entries()]
    .map(([key, entries]) => {
      const ordered = orderPack(entries);
      const group = entries.find((entry) => entry.group)?.group ?? null;
      const oldest = (among: AttentionItemNode[]) => [...among].sort((a, b) => a.since.localeCompare(b.since))[0]?.since ?? null;
      const waiting = entries.filter((entry) => entry.id !== heldId);
      return {
        count: waiting.length,
        groups: [{ items: ordered, key, label: null, kind: null }],
        key: `pack:${key}`,
        oldestSince: oldest(waiting),
        summary: packSummary(waiting),
        title: group ? `${group.identifier} ${group.title}` : t('attention.pack.notPlaced'),
        kind: group?.kind ?? null,
        // The pack keeps its place while its decided item is still on screen.
        place: { overdue: entries.some((entry) => entry.overdue), since: oldest(entries) ?? '' },
      };
    })
    .sort((a, b) => Number(b.place.overdue) - Number(a.place.overdue) || a.place.since.localeCompare(b.place.since))
    .map(({ place: _place, ...section }) => section);
}

// A tree group offers only commitments. Approvals and reviews need individual attention here.
export function suggestedDecisions(items: AttentionItemNode[]): AttentionItemNode[] {
  return items.filter((item) => item.kind === 'CANDIDATE_COMMIT' && canDecideTogether(item));
}

/** Sections in fixed order; inside one, items under the same EPIC/MILESTONE sit together, longest wait first. `flat` (a phone) leaves the grouping out. */
function buildSections(items: AttentionItemNode[], t: Translate, heldId: string | null, flat = false): Section[] {
  return SECTIONS.flatMap(({ kind, title }) => {
    const ofKind = items.filter((item) => item.kind === kind).sort((a, b) => a.since.localeCompare(b.since));
    if (ofKind.length === 0) return [];
    const groups = new Map<string, { key: string; label: string | null; kind: WorkKind | null; items: AttentionItemNode[] }>();
    for (const item of ofKind) {
      const key = flat ? '' : item.groupKey ?? '';
      if (!groups.has(key)) {
        const heading = groupHeading(flat ? null : item.group);
        groups.set(key, { key, label: heading.label || null, kind: heading.kind, items: [] });
      }
      groups.get(key)!.items.push(item);
    }
    // Groups follow their oldest item; Map keeps first-seen order, which is that.
    const waiting = ofKind.filter((item) => item.id !== heldId);
    return [{ count: waiting.length, groups: [...groups.values()], key: kind, oldestSince: waiting[0]?.since ?? null, title: t(title) }];
  });
}

/** The kinds with a full view of their own, which owns what the keys do (INV-1092). */
const DECIDED_ON_ONE_PAGE = new Set<AttentionKind>(['WORK_REVIEW', 'CANDIDATE_COMMIT', 'CONTRACT_AMENDMENT', 'AGENT_REQUEST', 'DECISION_REQUESTED']);

/** An item just decided: it keeps its place, with its result, until the person moves on. */
type Held = { item: AttentionItemNode; outcome: DecisionOutcome } | null;

/** Work decided in one press, undone in one press. */
interface DecidedTogether {
  reviews: Parameters<typeof recordReviewGesture>[0];
  commits: CommitUndoItem[];
}

function recordTogether({ reviews, commits }: DecidedTogether): void {
  recordCommitGesture(commits);
  if (reviews.length) recordReviewGesture(reviews);
}

/**
 * Needs you (INV-1092): everything waiting on this person's decision, in one
 * list. J/K move, the decision is made on the right without leaving the page,
 * and the next item comes up. The count beside "Needs you" in the sidebar is
 * the same list (INV-1091).
 */
export function AttentionPage() {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const location = useLocation();
  /** The decision the address names (`/todo/INV-20`); none is the list. */
  const { ref: address } = useParams<{ ref?: string }>();
  const [viewer, setViewer] = useState<SessionViewer | null>(null);
  useEffect(() => {
    fetchSessionState()
      .then((session) => setViewer(session.viewer))
      .catch(() => setViewer(null));
  }, []);

  const { client, data, error, loading, networkStatus, refetch, fetchMore } = useQuery<AttentionPageQueryData, { first: number; after?: string }>(ATTENTION_PAGE_QUERY, {
    variables: { first: 200 },
    fetchPolicy: 'cache-and-network',
    // A list asked for before a decision or an undo must not stand in for the one after it.
    context: ASK_AGAIN,
  });
  const firstItems = data?.attention.nodes ?? NO_ITEMS;
  const [heldState, setHeld] = useState<Held>(null);
  // An address may name a decision past the first page: then the whole queue is read, and stays read.
  const [wholeQueue, setWholeQueue] = useState(false);
  const queue = useRestOfQueue({ data, error, networkStatus }, wholeQueue, async (after) => (await fetchMore({ variables: { after }, context: ASK_AGAIN, updateQuery: (shown) => shown as AttentionPageQueryData })).data);
  const refreshing = isRefreshing(networkStatus);
  const decidedHere = useDecidedHere({ refreshing, complete: wholeQueue ? queue.complete : !refreshing && !error });
  const refresh = () => {
    decidedHere.asked();
    return refetch();
  };
  // Left before the list came back: the copy that the next visit starts from must not have these any more.
  const leaving = useRef(() => {});
  leaving.current = () => { for (const id of decidedHere.left.keys()) client?.cache.evict({ id: `AttentionItem:${id}` }); };
  useEffect(() => () => leaving.current(), []);
  useUndoApplied((workIds) => {
    decidedHere.add(...workIds);
    void refresh().catch(() => undefined);
  });
  const loadedItems = useMemo(() => {
    const shown = new Set(firstItems.map((item) => item.id));
    const all = queue.rest?.length ? [...firstItems, ...queue.rest.filter((item) => !shown.has(item.id))] : firstItems;
    const waits = (item: AttentionItemNode) => item.id === heldState?.item.id || !decidedHere.left.has(item.id);
    return all.every(waits) ? all : all.filter(waits);
  }, [decidedHere.left, firstItems, heldState, queue.rest]);
  // Undone: the server lists it again with a newer revision than the decision left. What is final stays decided.
  const takenBack = Boolean(heldState && !heldState.outcome.final && loadedItems.some((item) => item.id === heldState.item.id && (item.work?.revision ?? 0) > heldState.outcome.revision));
  const held = takenBack ? null : heldState;
  const heldId = held?.item.id ?? null;
  const items = useMemo(
    () => (held && !loadedItems.some((item) => item.id === held.item.id) ? [...loadedItems, held.item] : loadedItems),
    [held, loadedItems],
  );
  // By kind (decide one sort of thing in a row) or by work tree (decide one piece of work at once), remembered (INV-1094).
  const [storedView, setView] = useState<AttentionView>(() => (window.localStorage.getItem(VIEW_STORAGE_KEY) === 'tree' ? 'tree' : 'kind'));
  useEffect(() => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, storedView);
  }, [storedView]);
  // A phone has one plain list by kind: no tree, no boxes to tick (INV-1385).
  const isPhone = usePhoneScreen();
  const view = isPhone ? 'kind' : storedView;
  // Named in the language shown now, so the names are made again when it changes.
  const sections = useMemo(() => (view === 'tree' ? buildPacks(items, t, heldId) : buildSections(items, t, heldId, isPhone)), [items, heldId, isPhone, view, t, locale]);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  function toggleGroup(groupKey: string) {
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }
  const allItems = useMemo(() => sections.flatMap((section) => section.groups.flatMap((group) => group.items)), [sections]);
  const ordered = useMemo(
    () =>
      sections.flatMap((section) => {
        if (collapsedGroups.has(section.key)) return [];
        return section.groups.flatMap((group) => {
          if (group.label && collapsedGroups.has(`${section.key}:${group.key}`)) return [];
          return group.items;
        });
      }),
    [collapsedGroups, sections],
  );

  const humansByTeam = useMemo(() => {
    const result = new Map<string, WorkUserSummary[]>();
    for (const team of data?.teams.nodes ?? []) {
      result.set(team.id, humanUsers(team.memberships.nodes.map((membership) => membership.user)));
    }
    return result;
  }, [data?.teams.nodes]);
  const statesByTeam = useMemo(
    () => new Map((data?.teams.nodes ?? []).map((team) => [team.id, team.states?.nodes ?? []])),
    [data?.teams.nodes],
  );

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // A batch decides on what was there when each item was ticked, and leaves out what has changed since.
  const tickedAt = useRef(new Map<string, number>());
  const rememberVersions = (ticked: AttentionItemNode[]) => { for (const { id, work } of ticked) if (work) tickedAt.current.set(id, work.revision); };
  const [notice, setNotice] = useState<string | null>(null);
  const [refused, setRefused] = useState<LateRefusal | null>(null);
  const decisionPane = useRef<HTMLDivElement>(null);
  const [batchResults, setBatchResults] = useState<Array<{ id: string; label: string; message: string | null }>>([]);
  const [batchPending, setBatchPending] = useState(false);

  const [runReview] = useMutation<WorkReviewMutationData, WorkReviewMutationVariables>(WORK_REVIEW_MUTATION);
  const [runCommit] = useMutation<WorkCommitMutationData, WorkCommitMutationVariables>(WORK_COMMIT_MUTATION);
  const [packConfirm, setPackConfirm] = useState<{ key: string; title: string; items: AttentionItemNode[] } | null>(null);

  useEffect(() => {
    setSelectedIds((current) => {
      const kept = current.filter((id) => allItems.some((item) => item.id === id));
      return kept.length === current.length ? current : kept;
    });
  }, [allItems]);

  async function accept(item: AttentionItemNode, batch: DecidedTogether): Promise<string | null> {
    if (!canDecideTogether(item)) return t('attention.decision.decideOnRight');
    if (item.kind === 'WORK_REVIEW' && item.work) {
      try {
        const result = await runReview({ variables: { id: item.work.id, input: { decision: 'ACCEPTED', expectedRevision: item.work.revision, maxComments: 100 } } });
        if (!result.data?.workReview.success) return result.data?.workReview.message ?? t('attention.accept.workFailed');
        const review = { review: result.data.workReview, decision: 'ACCEPTED' as const, maxComments: 100 };
        batch.reviews.push(review);
        return null;
      } catch (failure) {
        return changeErrorMessage(failure, t('attention.accept.sendFailed'));
      }
    }
    if (item.kind === 'CANDIDATE_COMMIT' && item.work) {
      const work = item.work;
      // Whoever decides from the queue owns it unless it already has an owner.
      const assigneeId = work.assignee?.actorKind === 'HUMAN' ? work.assignee.id : viewer?.id ?? null;
      const priority = work.priority ?? 0;
      try {
        const result = await runCommit({
          variables: {
            id: work.id,
            input: { expectedRevision: work.revision, ...(assigneeId ? { assigneeId } : {}), ...(priority >= 1 && priority <= 4 ? { priority } : {}) },
          },
        });
        const committed = result.data?.workCommit.issue;
        if (!result.data?.workCommit.success || !committed) return result.data?.workCommit.message ?? t('attention.accept.commitFailed');
        if (committed.revision) {
          const commit = commitUndoItem(work, committed.revision, { acceptance: work.acceptance ?? '', assigneeId, priority: work.priority ?? null });
          batch.commits.push(commit);
        }
        return null;
      } catch (failure) {
        return changeErrorMessage(failure, t('attention.accept.sendCommitFailed'));
      }
    }
    return t('attention.decision.decideOnRight');
  }

  // A pack's suggested decisions, after the person saw the list: stops at the first refusal (INV-1094).
  async function runPack(entries: AttentionItemNode[]) {
    setBatchPending(true);
    const results: Array<{ id: string; label: string; message: string | null }> = [];
    let stopped = false;
    const together: DecidedTogether = { reviews: [], commits: [] };
    for (const item of entries) {
      const label = item.work?.identifier ?? item.reason;
      if (stopped) {
        results.push({ id: item.id, label, message: t('attention.pack.notDone') });
        continue;
      }
      const message = await accept(item, together);
      results.push({ id: item.id, label, message });
      if (message) stopped = true;
      else decidedHere.add(item.id);
    }
    recordTogether(together);
    setBatchResults(results);
    setPackConfirm(null);
    setBatchPending(false);
    await refresh();
  }

  /** What a key does to the item in focus: its view decides, and says what is missing. */
  function pressKey(item: AttentionItemNode, key: 'main' | 'other' | 'snooze'): boolean {
    if (item.work && DECIDED_ON_ONE_PAGE.has(item.kind)) {
      sendDecisionKey(item.id, key);
      return true;
    }
    if (key === 'main') setNotice(t('attention.decision.decideOnRight'));
    return key === 'main';
  }

  function toggleSelected(id: string) {
    if (id === heldId || isPhone) return;
    rememberVersions(items.filter((item) => item.id === id));
    setSelectedIds((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
  }

  // A phone decides one at a time: what was ticked before the window became one is not decided unseen.
  useEffect(() => { if (isPhone) setSelectedIds([]); }, [isPhone]);

  /** The list was read on this visit, or the person has begun on what it shows. */
  const atWork = useRef(false);
  const listKeys = useListKeys(ordered, {
    onToggle: (item) => toggleSelected(item.id),
    onSelectAll: () => {
      if (isPhone) return;
      rememberVersions(ordered.filter((item) => !selectedIds.includes(item.id)));
      setSelectedIds(ordered.filter((item) => item.id !== heldId).map((item) => item.id));
    },
    onClear: () => setSelectedIds([]),
    onOpen: (item) => (listOnly() ? openDecision(item) : navigate(item.work ? `/work/${item.work.id}` : item.kind === 'GITHUB_DISCONNECTED' ? '/settings?tab=github' : item.kind === 'AGENT_UNREACHABLE' ? '/agents' : '/ops')),
    onPrimary: (item) => (listOnly() ? openDecision(item) : void pressKey(item, 'main')),
    onKey: (key, item) => {
      // With only the list on screen, a decision is opened before it is made.
      if (listOnly() && ['a', 'r', 'h'].includes(key)) {
        openDecision(item);
        return true;
      }
      // C is the shell's create-issue key, so A is every item's main decision.
      if (key === 'a') return pressKey(item, 'main');
      if (key === 'r') {
        if (pressKey(item, 'other')) return true;
        // A decline needs words: put the cursor where they go.
        const field = document.querySelector<HTMLElement>('#attention-decision textarea, #attention-decision input:not([type="checkbox"])');
        field?.focus();
        return Boolean(field);
      }
      if (key === 'h') return pressKey(item, 'snooze');
      if (key === 'z') {
        void undoStatusGesture();
        return true;
      }
      return false;
    },
    // With only the list on screen a key opens an item, and decides nothing.
    // An item in a folded group still waits, and what the person decided is no surprise.
    // Nor is what was gone before this visit, when the page has only shown the last visit's copy so far.
    onOthersTook: (item) => atWork.current && !listOnly() && !loadedItems.some((entry) => entry.id === item.id) && !decidedHere.left.has(item.id) && !decidedHere.left.has(item.work?.id ?? '')
      && !(item.kind === 'DECISION_REQUESTED' && decidedHere.left.has(`answered:${item.work?.id}`)),
  });

  // After useListKeys, which must still see the first list come in.
  useEffect(() => { if (!refreshing && !error) atWork.current = true; }, [error, refreshing]);
  useEffect(() => {
    const begin = () => { atWork.current = true; };
    window.addEventListener('keydown', begin, true);
    window.addEventListener('pointerdown', begin, true);
    return () => {
      window.removeEventListener('keydown', begin, true);
      window.removeEventListener('pointerdown', begin, true);
    };
  }, []);

  const { focusedId, setFocusedId, taken, choose } = listKeys;
  // Working in the decision chooses it. The notice above goes only when a press
  // is over: gone sooner, it would move the button from under the pointer.
  const pressing = useRef(false);
  const choosing = {
    onPointerDownCapture: () => { pressing.current = true; },
    onPointerUpCapture: () => { pressing.current = false; },
    onPointerCancelCapture: () => { pressing.current = false; },
    onClickCapture: () => choose(),
    onFocusCapture: (event: FocusEvent) => { if (!pressing.current && event.target !== decisionPane.current) choose(); },
  };

  // The address and the item in focus follow each other: opening an address
  // brings its decision up, and moving to another decision writes its address.
  const named = useMemo(() => (address ? findDecision(items, address) : null), [address, items]);
  // A page further down can hold the decision to make first on the same work.
  const addressed = named && address && (named.id === focusedId || !queue.long || queue.complete || isFirstOnWork(named, address)) ? named : null;
  /** The address the focus has already gone to. */
  const [lastFollowed, setFollowed] = useState<string | null>(null);
  // A cached question may disappear on refresh. Resolve its history before
  // the list's automatic focus advance can replace the original address.
  const followed = address?.startsWith('AGENT_REQUEST:') && !named ? null : lastFollowed;
  /** An address nothing waits at: decided, someone else's, or never there. */
  const [goneAddress, setGoneAddress] = useState<string | null>(null);
  const arriving = Boolean(address && address !== followed && addressed?.id !== focusedId);
  const gone = Boolean(address && address === goneAddress && !focusedId);

  const settled = queue.complete;
  const morePages = queue.long && !queue.complete;
  const couldNotCheck = Boolean(error) || queue.failed;
  const checkAgain = async () => { if (error) await refresh(); else queue.retry(); };

  function goTo(item: AttentionItemNode, options: { push?: boolean } = {}) {
    void navigate(
      { pathname: decisionPath(decisionRef(item, items)), search: location.search },
      options.push ? { state: { fromList: true } } : { replace: true, state: location.state },
    );
  }

  /** On a narrow screen a decision takes the whole page, and going back returns to the list. */
  function openDecision(item: AttentionItemNode) {
    setFocusedId(item.id);
    choose();
    goTo(item, { push: listOnly() });
  }

  function backToList() {
    if ((location.state as { fromList?: boolean } | null)?.fromList) void navigate(-1);
    else void navigate(NEEDS_YOU_PATH, { replace: true });
  }

  function listOnly(): boolean {
    return !address && isNarrow();
  }

  useEffect(() => {
    if (!address) {
      setFollowed(null);
      setGoneAddress(null);
      return;
    }
    if (address === followed) return;
    if (addressed) {
      setFollowed(address);
      setGoneAddress(null);
      setFocusedId(addressed.id);
      // A group folded earlier must not hide what the address opens.
      setCollapsedGroups((current) => (current.size ? new Set() : current));
    } else if (morePages) {
      setWholeQueue(true);
    } else if (settled && goneAddress !== address) {
      setFollowed(null);
      setGoneAddress(address);
      setFocusedId(null);
    }
  }, [address, addressed, followed, goneAddress, morePages, setFocusedId, settled]);

  // The queue opens on its first item, so the first J goes to the second. That one is not written to the address.
  const openedOn = useRef<string | null>(null);
  useEffect(() => {
    if (focusedId || address || !ordered[0]) return;
    openedOn.current = ordered[0].id;
    setFocusedId(ordered[0].id);
  }, [address, focusedId, setFocusedId, ordered]);

  useEffect(() => {
    if (address && address === followed && settled && items.length === 0) {
      void navigate(NEEDS_YOU_PATH, { replace: true });
      return;
    }
    const current = focusedId ? items.find((item) => item.id === focusedId) : undefined;
    if (!current) return;
    const moved = address
      ? (address === followed || address === goneAddress) && addressed?.id !== current.id
      : !isNarrow() && current.id !== openedOn.current;
    if (moved) goTo(current);
  }, [address, addressed, focusedId, followed, goneAddress, items, settled]);

  const focused = arriving || gone ? addressed : ordered.find((item) => item.id === focusedId) ?? ordered[0] ?? null;
  const onScreen = useRef<string | null>(null);
  onScreen.current = focused?.id ?? null;
  useEffect(() => {
    if (decisionPane.current) decisionPane.current.scrollTop = 0;
    setNotice(null);
    setRefused(null);
  }, [focused?.id]);

  // On a narrow screen the list and the decision take turns on the page: a
  // decision starts at its top, and the list comes back at the row it was left on.
  // It comes after useListKeys, which first brings the chosen row into view.
  const shownDecision = address ? focused?.id ?? null : null;
  const wasShown = useRef<string | null>(null);
  useEffect(() => {
    const before = wasShown.current;
    wasShown.current = shownDecision;
    if (!isNarrow()) return;
    if (shownDecision) {
      decisionPane.current?.scrollIntoView?.({ block: 'start' });
      // Chosen from the list, which is no longer there to hold the focus.
      if ((location.state as { fromList?: boolean } | null)?.fromList && !decisionPane.current?.contains(document.activeElement)) decisionPane.current?.focus({ preventScroll: true });
    } else if (before) {
      document.querySelector(`[data-list-key-id="${CSS.escape(before)}"]`)?.scrollIntoView?.({ block: 'center' });
    }
  }, [shownDecision]);

  // Moving to another item lets the decided one go; its message, with Undo, comes up instead.
  const { focusedId: shownId } = listKeys;
  useEffect(() => {
    if (!heldState) return;
    if (takenBack) {
      decidedHere.waitsAgain(heldState.item.id);
      setHeld(null);
    } else if ((shownId && shownId !== heldState.item.id) || (!address && isNarrow())) {
      announceGesture(heldState.outcome.undoId);
      setHeld(null);
    }
  }, [address, heldState, shownId, takenBack]);

  // The next item still waiting, after the one in focus, else the first.
  const focusedIndex = focused ? ordered.findIndex((item) => item.id === focused.id) : -1;
  const waitingItems = ordered.filter((item) => item.id !== heldId);
  const nextItem = ordered.slice(focusedIndex + 1).find((item) => item.id !== heldId) ?? waitingItems[0] ?? null;

  function moveOn() {
    if (nextItem) {
      setFocusedId(nextItem.id);
    } else {
      announceGesture(held?.outcome.undoId ?? null);
      setHeld(null);
    }
    decisionPane.current?.focus({ preventScroll: true });
  }

  const selected = ordered.filter((item) => selectedIds.includes(item.id) && item.id !== heldId);
  const eligible = selected.filter(canDecideTogether);
  const mixed = eligible.some((item) => item.kind !== eligible[0]?.kind);
  const batchable = mixed ? [] : eligible;
  const oneByOne = selected.length - batchable.length;

  async function runBatch() {
    if (!batchable.length || batchPending) return;
    setBatchPending(true);
    const results: Array<{ id: string; label: string; message: string | null }> = [];
    const together: DecidedTogether = { reviews: [], commits: [] };
    for (const item of batchable) {
      const changed = tickedAt.current.has(item.id) && tickedAt.current.get(item.id) !== item.work?.revision;
      const message = changed ? t('common.save.changedMeanwhile') : await accept(item, together);
      // Told once: the next press is for the version on screen by then.
      if (message) tickedAt.current.delete(item.id);
      results.push({ id: item.id, label: item.work?.identifier ?? item.reason, message });
      if (!message) decidedHere.add(item.id);
    }
    recordTogether(together);
    setBatchResults(results);
    const decided = new Set(results.filter((result) => !result.message).map((result) => result.id));
    setSelectedIds((ids) => ids.filter((id) => !decided.has(id)));
    setBatchPending(false);
    await refresh();
  }

  if (error && !data) {
    return (
      <div className="observation-page">
        <PageHeader title={t('attention.page.title')} />
        <PageBody>
          <div role="alert">
            <EmptyState title={t('attention.page.loadFailed')} action={<Btn variant="subtle" onClick={() => void refetch()}>{t('common.retry')}</Btn>} />
          </div>
        </PageBody>
      </div>
    );
  }

  return (
    <div className={`observation-page attention-page${address ? ' attention-page--open' : ''}`}>
      <PageHeader
        back={address ? (
          <Btn className="attention-page__back" variant="ghost" icon={<IcoChevL size={isPhone ? 20 : 14} />} aria-label={t('attention.page.back')} onClick={backToList} />
        ) : undefined}
        title={t('attention.page.title')}
        hint={data ? t('attention.page.waiting', { total: data.attentionSummary.total }) : undefined}
        actions={isPhone ? undefined :
          <>
          <span className="page-note attention-page__keys">{t('attention.page.keys')}</span>
          <SegmentedControl
            aria-label={t('attention.page.groupBy')}
            semantics="tabs"
            options={[{ value: 'kind', label: t('attention.page.byKind') }, { value: 'tree', label: t('attention.page.byTree') }]}
            value={view}
            onChange={setView}
          />
          </>
        }
      />
      <PageBody width="full">
      {loading && !data ? <LoadingState>{t('common.loading')}</LoadingState> : null}
      {gone && !error && allItems.length === 0 ? <DecisionGone address={address!} othersWait={false} /> : null}
      {(error || (queue.failed && !arriving)) && allItems.length > 0 ? (
        <div className="attention-stale">
          <InlineError>{t('attention.page.refreshFailed')}</InlineError>
          <Btn variant="subtle" onClick={() => void checkAgain().catch(() => undefined)}>{t('common.retry')}</Btn>
        </div>
      ) : null}
      {error && allItems.length === 0 ? <QueryErrorState title={t('attention.page.loadFailed')} onRetry={checkAgain} /> : null}
      {data && !error && !settled && !gone && allItems.length === 0 ? <LoadingState>{t('common.loading')}</LoadingState> : null}
      {data && !error && settled && allItems.length === 0 ? (
        <EmptyState
          title={t('attention.page.empty')}
          body={<Message id="attention.page.emptyBody" values={{ activity: <Link to="/inbox">{t('activity.page.title')}</Link> }} />}
          action={isPhone ? <Link className="ui-action ui-action--subtle ui-action--md" to="/">{t('attention.page.openWork')}</Link> : undefined}
        />
      ) : null}
      {allItems.length > 0 ? (
        <div className={`attention-layout${address ? ' attention-layout--open' : ''}`}>
          <div className="attention-list" role="region" aria-label={t('attention.page.listLabel')} tabIndex={0}>
            {sections.map((section) => {
              const isSectionParent = view === 'tree';
              const isSectionCollapsed = isSectionParent && collapsedGroups.has(section.key);
              return (
                <section
                  key={section.key}
                  className={`attention-section${isSectionParent ? ` attention-group attention-group--parent${isSectionCollapsed ? ' attention-group--collapsed' : ''}` : ''}`}
                  aria-label={section.title}
                >
                  {isSectionParent ? (
                    <h2 className="attention-section__title attention-section__title--parent">
                      <button
                        type="button"
                        className="attention-group__header attention-group__label"
                        aria-expanded={!isSectionCollapsed}
                        aria-label={t(isSectionCollapsed ? 'attention.group.expand' : 'attention.group.collapse', { title: section.title })}
                        onClick={() => toggleGroup(section.key)}
                      >
                        <span className="attention-group__caret" aria-hidden="true">{isSectionCollapsed ? '▸' : '▾'}</span>
                        <GroupLabel className="attention-section__heading" kind={section.kind ?? null} text={section.title} />
                        <span className="attention-section__count attention-group__count">{section.count}</span>
                        {section.oldestSince ? <span className="observation-card__meta">{t('attention.group.oldest', { wait: formatWait(section.oldestSince) })}</span> : null}
                      </button>
                    </h2>
                  ) : (
                    <h2 className="attention-section__title">
                      <GroupLabel className="attention-section__heading" kind={section.kind ?? null} text={section.title} />
                      <span className="attention-section__count">{section.count}</span>
                      {section.oldestSince && !isPhone ? <span className="observation-card__meta">{t('attention.group.oldest', { wait: formatWait(section.oldestSince) })}</span> : null}
                    </h2>
                  )}
                  {!isSectionCollapsed ? (
                    <div className={isSectionParent ? 'attention-section__body' : undefined}>
                      {section.summary ? <p className="attention-section__summary">{section.summary}</p> : null}
                      {view === 'tree' && suggestedDecisions(section.groups[0]?.items ?? []).length > 0 ? (
                        <div className="attention-section__actions">
                          <Btn
                            variant="subtle"
                            onClick={() => setPackConfirm({ items: suggestedDecisions(section.groups[0]!.items), key: section.key, title: section.title })}
                          >
                            {t('attention.pack.apply', { count: suggestedDecisions(section.groups[0]!.items).length })}
                          </Btn>
                        </div>
                      ) : null}
                      {packConfirm?.key === section.key ? (
                        <div className="attention-pack-confirm" role="dialog" aria-label={t('attention.pack.confirmLabel', { title: section.title })}>
                          <p>{t('attention.pack.note')}</p>
                          <ul>
                            {packConfirm.items.map((entry) => (
                              <li key={entry.id}>
                                <span className="mono">{entry.work?.identifier}</span> {t('attention.pack.verb.commit')}
                              </li>
                            ))}
                          </ul>
                          <Btn variant="accent" disabled={batchPending} onClick={() => void runPack(packConfirm.items)}>
                            {batchPending ? t('attention.pack.deciding') : t('attention.pack.confirm', { count: packConfirm.items.length })}
                          </Btn>
                          <Btn variant="ghost" onClick={() => setPackConfirm(null)}>{t('common.cancel')}</Btn>
                        </div>
                      ) : null}
                      {section.groups.map((group) => {
                        const groupCollapseKey = `${section.key}:${group.key}`;
                        const hasParentHeader = Boolean(group.label);
                        const isGroupCollapsed = hasParentHeader && collapsedGroups.has(groupCollapseKey);
                        return (
                          <div
                            key={group.key}
                            className={`attention-group${hasParentHeader ? ' attention-group--parent' : ''}${isGroupCollapsed ? ' attention-group--collapsed' : ''}`}
                          >
                            {group.label ? (
                              <button
                                type="button"
                                className="attention-group__header attention-group__label"
                                aria-expanded={!isGroupCollapsed}
                                aria-label={t(isGroupCollapsed ? 'attention.group.expand' : 'attention.group.collapse', { title: `${kindWord(t, group.kind)}${group.label}` })}
                                onClick={() => toggleGroup(groupCollapseKey)}
                              >
                                <span className="attention-group__caret" aria-hidden="true">{isGroupCollapsed ? '▸' : '▾'}</span>
                                <GroupLabel className="attention-group__heading" kind={group.kind} text={group.label} />
                                <span className="attention-group__count">
                                  {t.plural('attention.group.items', group.items.filter((item) => item.id !== heldId).length)}
                                </span>
                              </button>
                            ) : null}
                            {!isGroupCollapsed ? (
                              <ul className={hasParentHeader || isSectionParent ? 'attention-group__children' : isPhone ? 'list-rows' : undefined}>
                                {group.items.map((item) => (
                                  <ListRow
                                    key={item.id}
                                    data-list-key-id={item.id}
                                    aria-current={focused?.id === item.id ? 'true' : undefined}
                                    current={!isPhone && focused?.id === item.id}
                                    alert={item.overdue && item.id !== heldId}
                                    // On a phone the whole row is one button, which a screen reader finds too.
                                    {...(isPhone ? { onOpen: () => openDecision(item) } : { onClick: () => openDecision(item) })}
                                    leading={isPhone ? undefined :
                                      <input
                                        type="checkbox"
                                        aria-label={t('board.card.select', { identifier: item.work?.identifier ?? item.reason })}
                                        checked={selectedIds.includes(item.id)}
                                        disabled={item.id === heldId}
                                        onClick={(event) => event.stopPropagation()}
                                        onChange={() => toggleSelected(item.id)}
                                      />
                                    }
                                    id={item.work?.identifier}
                                    title={item.work?.title ?? item.reason}
                                    meta={
                                      <>
                                        {isPhone && item.work ? <ProjectBadge repository={item.work.repository} name={item.group?.kind === 'PROJECT' ? item.group.title : null} /> : null}
                                        <span title={formatDateTime(item.since)}>{formatWait(item.since)}</span>
                                      </>
                                    }
                                    detail={
                                      <>
                                        <span className="list-row__note" title={item.reason}>{item.reason}</span>
                                        {item.unblocked ? <Badge tone="accent">{t('attention.item.unblocked')}</Badge> : null}
                                        {(item.waitingOn ?? []).length > 0 ? (
                                          <Badge>{t('attention.item.waitingOn', { identifiers: (item.waitingOn ?? []).map((blocker) => blocker.identifier).join(', ') })}</Badge>
                                        ) : null}
                                        {item.id === heldId && held ? (
                                          <Badge tone="success">{t(held.outcome.badge)}</Badge>
                                        ) : item.overdue ? <Badge tone="danger">{t('attention.item.overdue')}</Badge> : null}
                                        {item.wouldBeAutomatic ? <Badge title={item.wouldBeAutomatic}>{item.wouldBeAutomatic}</Badge> : null}
                                      </>
                                    }
                                  />
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
          <div ref={decisionPane} id="attention-decision" className="attention-decision" role="region" aria-label={t('attention.decision.label')} tabIndex={0} {...choosing}>
            {taken && focused ? <p className="attention-notice" role="status"><WorkReferenceText text={t('attention.page.taken', { from: taken.work?.identifier ?? taken.reason, identifier: focused.work?.identifier ?? focused.reason })} />{isNarrow() ? null : ` ${t('attention.page.takenKeys')}`}</p> : null}
            {notice ? <p className="attention-notice" role="status">{notice}</p> : null}
            {refused ? <p className="attention-notice" role="status"><WorkReferenceText text={`${refused.identifier}: ${failureText(refused.failure) ?? ''}`} /></p> : null}
            {focused ? (
              <AttentionDecision
                key={focused.id}
                item={focused}
                viewer={viewer}
                humans={focused.work ? humansByTeam.get(focused.work.team.id) ?? [] : []}
                states={focused.work ? statesByTeam.get(focused.work.team.id) ?? [] : []}
                refresh={refresh}
                outcome={focused.id === heldId ? held?.outcome ?? null : null}
                nextLabel={nextItem ? nextItem.work?.identifier ?? nextItem.reason : null}
                onDecided={(outcome) => {
                  setSelectedIds((current) => current.filter((id) => id !== focused.id));
                  decidedHere.add(focused.id);
                  // Any answer on a piece of work settles what its runs asked there.
                  if (focused.work && (focused.kind === 'AGENT_REQUEST' || focused.kind === 'DECISION_REQUESTED')) decidedHere.add(`answered:${focused.work.id}`);
                  choose(focused.id);
                  // It came through after the person moved on: the result on screen belongs to another item.
                  if (onScreen.current === focused.id) setHeld({ item: focused, outcome });
                  else announceGesture(outcome.undoId);
                }}
                onCardDecided={() => {
                  decidedHere.add(focused.work?.id);
                  void refresh().catch(() => undefined);
                }}
                onNext={moveOn}
                onRefused={setRefused}
              />
            ) : gone ? (
              <DecisionGone address={address!} othersWait />
            ) : arriving && couldNotCheck ? (
              <QueryErrorState title={t('attention.page.loadFailed')} onRetry={checkAgain} />
            ) : arriving ? (
              <LoadingState>{t('common.loading')}</LoadingState>
            ) : (
              <EmptyState size="inline" title={t('attention.decision.choose')} />
            )}
          </div>
        </div>
      ) : null}
      <HandledForYou items={data?.handledForYou ?? []} reviewStateFor={(teamId) => statesByTeam.get(teamId)?.find((state) => state.type === 'REVIEW')?.id ?? null} onChanged={refresh} />
      {batchResults.length > 0 ? (
        <div className="attention-batch-results" role="status" aria-label={t('attention.results.label')}>
          <ul>
            {batchResults.map((result) => (
              <li key={result.id}>
                <span className="mono">{result.label}</span> {result.message ? <InlineError role="none">{result.message}</InlineError> : t('attention.results.done')}
              </li>
            ))}
          </ul>
          <Btn variant="ghost" onClick={() => setBatchResults([])}>{t('attention.results.dismiss')}</Btn>
        </div>
      ) : null}
      <BulkActionBar
        aria-label={t('attention.batch.label')}
        count={selected.length}
        onClear={() => setSelectedIds([])}
        status={mixed ? t('attention.batch.sameKind') : oneByOne > 0 ? t('attention.batch.oneByOne', { count: oneByOne }) : undefined}
      >
        {batchable.length > 0 ? (
          <Btn variant="accent" disabled={batchPending} onClick={() => void runBatch()}>
            {batchPending ? t('attention.pack.deciding') : t(batchable[0]?.kind === 'CANDIDATE_COMMIT' ? 'attention.batch.commit' : 'attention.batch.accept', { count: batchable.length })}
          </Btn>
        ) : null}
      </BulkActionBar>
      </PageBody>
    </div>
  );
}

/** An address nothing waits at: says where the work stands instead of showing another decision. */
function DecisionGone({ address, othersWait }: { address: string; othersWait: boolean }) {
  const t = useT();
  // A decision's own id is `<kind>:<id>`. For a review or a candidate that id is the work's.
  const id = address.slice(address.indexOf(':') + 1);
  const question = address.startsWith('AGENT_REQUEST:');
  const { data, error, loading, refetch } = useQuery<DecidedWorkQueryData, { id: string; question: boolean }>(
    DECIDED_WORK_QUERY, { variables: { id, question }, fetchPolicy: 'no-cache' },
  );
  const discussion = question ? data?.attentionQuestion : null;
  const work = question ? discussion?.work : data?.issue;
  if (loading && !work) return <LoadingState>{t('common.loading')}</LoadingState>;
  if (error && !work) return <QueryErrorState title={t('attention.gone.loadFailed')} onRetry={() => refetch()} />;
  const state = work ? stateLabel(work.state) : '';
  return (
    <div className="attention-gone" role="status">
      <EmptyState
        title={work ? <WorkReferenceText text={t('attention.gone.title', { identifier: work.identifier })} /> : t('attention.gone.titleUnknown')}
        body={work ? (
          <WorkReferenceText
            text={work.state.type === 'REVIEW'
              ? t('attention.gone.review', { title: work.title, state, who: work.assignee?.name ?? work.assignee?.email ?? t('review.finished.nobody') })
              : t('attention.gone.state', { title: work.title, state })}
          />
        ) : t('attention.gone.unknown')}
        action={(
          <span className="attention-gone__links">
            {work ? <Link className="ui-action ui-action--subtle" to={`/issue/${work.id}`}>{t('attention.gone.openIssue')}</Link> : null}
            {work ? <Link className="ui-action ui-action--subtle" to={`/work/${work.id}`}>{t('attention.decision.runs')}</Link> : null}
            {othersWait ? <Link className="ui-action ui-action--accent" to={NEEDS_YOU_PATH}>{t('attention.gone.openList')}</Link> : null}
          </span>
        )}
      />
      {discussion ? (
        <section aria-label={t('attention.gone.discussion')}>
          <h3>{t('attention.gone.discussion')}</h3>
          <p><WorkReferenceText text={discussion.body} /></p>
          {discussion.replies.map((reply) => <blockquote key={reply.id}><WorkReferenceText text={reply.body} /></blockquote>)}
        </section>
      ) : null}
    </div>
  );
}

function GroupLabel({ className, kind, text }: { className?: string; kind?: WorkKind | null; text: string }) {
  const t = useT();
  const leading = splitLeadingReference(text);
  const identifier = leading?.reference ?? null;
  const title = leading?.rest ?? text;
  const kindKey = kind ? KIND_LABEL[kind] : undefined;
  // A group heading is a collapsible parent container header, not a body paragraph.
  // The kind is a badge; the title takes the remaining column and wraps there,
  // so a long milestone or epic name cannot paint across the decision pane (INV-1302).
  return (
    <span className={className}>
      {identifier ? <span className="mono attention-group__id">{identifier}</span> : null}
      {kindKey && kind ? <Badge tone={KIND_TONE[kind] ?? 'neutral'}>{t(kindKey)}</Badge> : null}
      {identifier ? <span className="attention-group__name">{title}</span> : <span className="attention-group__name">{text}</span>}
    </span>
  );
}

function AttentionDecision({
  item,
  viewer,
  humans,
  states,
  refresh,
  outcome,
  nextLabel,
  onDecided,
  onCardDecided,
  onNext,
  onRefused,
}: {
  item: AttentionItemNode;
  viewer: SessionViewer | null;
  humans: WorkUserSummary[];
  states: Array<{ id: string; name: string; type: string }>;
  refresh: () => Promise<unknown>;
  outcome: DecisionOutcome | null;
  nextLabel: string | null;
  onDecided: (outcome: DecisionOutcome) => void;
  /** Decided on a card of its own, which says itself what came of it. */
  onCardDecided: () => void;
  onNext: () => void;
  onRefused: (refusal: LateRefusal) => void;
}) {
  const t = useT();
  const header = item.work ? (
    <div className="attention-decision__header">
      <Link className="mono" to={`/work/${item.work.id}`}>{item.work.identifier}</Link>
      <strong className="attention-decision__title">{item.work.title}</strong>
    </div>
  ) : null;

  const decision = { item, viewer, outcome, nextLabel, onDecided, onNext, refresh, onRefused };
  switch (item.kind) {
    case 'CANDIDATE_COMMIT':
      return item.work ? <CandidateDecision {...decision} humans={humans} states={states} /> : null;
    case 'WORK_REVIEW':
      return item.work ? <FinishedWorkReview {...decision} /> : null;
    case 'CONTRACT_AMENDMENT':
      return item.work ? <ContractChangeDecision {...decision} /> : null;
    case 'AGENT_REQUEST':
    case 'DECISION_REQUESTED':
      return item.work ? <QuestionDecision {...decision} /> : null;
    case 'DELIVERY_CHANGE':
      return item.work ? (
        <>
          {header}
          <DeliveryChangeQueue workId={item.work.id} heading="delivery.change.title" onDecided={onCardDecided} />
        </>
      ) : null;
    case 'SCHEDULE_MISSED':
      return (
        <>
          {header}
          <p>{item.reason}</p>
          {item.work ? <Link className="ui-action ui-action--accent" to={`/issue/${item.work.id}`}>{t('attention.decision.openSchedule')}</Link> : null}
        </>
      );
    case 'GITHUB_DISCONNECTED':
      return (
        <>
          <p>{item.reason}</p>
          <Link className="ui-action ui-action--accent" to="/settings?tab=github">{t('attention.decision.openGithub')}</Link>
        </>
      );
    case 'AGENT_UNREACHABLE':
      return (
        <>
          <p>{item.reason}</p>
          <Link className="ui-action ui-action--accent" to="/agents">{t('attention.decision.openAgents')}</Link>
        </>
      );
    case 'OPS':
      return (
        <>
          <p>{item.reason}</p>
          <Link className="ui-action ui-action--accent" to="/ops">{t('attention.decision.openOps')}</Link>
        </>
      );
    default:
      return null;
  }
}

/**
 * Handled for you (INV-1491, docs/autonomy-policy.md §4): what the autonomy
 * policy decided on its own in the last week, each with why and a one-click
 * return. Collapsed by default: it is information, not a queue.
 */
function HandledForYou({ items, reviewStateFor, onChanged }: { items: HandledItemNode[]; reviewStateFor: (teamId: string) => string | null; onChanged: () => unknown }) {
  const [runReopenWork] = useMutation<{ issueUpdate: { success: boolean; message?: string | null } }, { id: string; input: { stateId: string; expectedRevision: number } }>(ISSUE_UPDATE_MUTATION);
  const [runUncommit] = useMutation<{ workUncommit: { success: boolean; message?: string | null } }, { id: string; expectedRevision: number }>(WORK_UNCOMMIT_MUTATION);
  const [runReopen] = useMutation<{ contractAmendmentReopen: { success: boolean; message?: string | null } }, { input: { amendmentId: string; reason: string } }>(CONTRACT_AMENDMENT_REOPEN_MUTATION);
  const [notice, setNotice] = useState<{ id: string; text: string; ok: boolean } | null>(null);
  const [reasonFor, setReasonFor] = useState<{ id: string; text: string } | null>(null);
  const t = useT();
  if (items.length === 0) return null;

  async function returnToCandidates(item: HandledItemNode) {
    const result = await runUncommit({ variables: { id: item.work.id, expectedRevision: item.work.revision } });
    const payload = result.data?.workUncommit;
    setNotice({ id: item.id, ok: Boolean(payload?.success), text: payload?.success ? t('attention.handled.backToCandidates', { identifier: item.work.identifier }) : payload?.message ?? t('attention.handled.returnFailed') });
    if (payload?.success) await onChanged();
  }

  // Return to Review (INV-1492): the same state change the issue page offers; counted as an override.
  async function returnToReview(item: HandledItemNode) {
    const stateId = reviewStateFor(item.work.team.id);
    if (!stateId) { setNotice({ id: item.id, ok: false, text: t('attention.handled.noReviewState') }); return; }
    const result = await runReopenWork({ variables: { id: item.work.id, input: { stateId, expectedRevision: item.work.revision } } });
    const payload = result.data?.issueUpdate;
    setNotice({ id: item.id, ok: Boolean(payload?.success), text: payload?.success ? t('attention.handled.backToReview', { identifier: item.work.identifier }) : payload?.message ?? t('attention.handled.returnFailed') });
    if (payload?.success) await onChanged();
  }

  async function returnToMe(item: HandledItemNode, reason: string) {
    if (!item.amendmentId) return;
    const result = await runReopen({ variables: { input: { amendmentId: item.amendmentId, reason } } });
    const payload = result.data?.contractAmendmentReopen;
    setNotice({ id: item.id, ok: Boolean(payload?.success), text: payload?.success ? t('attention.handled.amendmentReopened', { identifier: item.work.identifier }) : payload?.message ?? t('attention.handled.returnFailed') });
    setReasonFor(null);
    if (payload?.success) await onChanged();
  }

  return (
    <details className="attention-handled" aria-label={t('attention.handled.title')}>
      <summary>{t('attention.handled.summary', { count: items.length })}</summary>
      <ul className="attention-handled__list">
        {items.map((item) => (
          <li key={item.id} className="attention-handled__row">
            <span className="mono">{item.work.identifier}</span>{' '}
            <span>{item.gate === 'candidate_commit' ? t('attention.handled.committed') : item.gate === 'contract_amendment' ? t('attention.handled.approved') : t('attention.handled.accepted')}</span>{' '}
            <span className="list-row__note" title={item.reason}>{item.reason.replace(/^policy\.auto_decision:\s*/, t('attention.handled.why'))}</span>{' '}
            <span title={formatDateTime(item.at)}>{t('attention.handled.ago', { wait: formatWait(item.at) })}</span>{' '}
            {item.undone ? <Badge>{t('attention.handled.undone')}</Badge> : item.reversible ? (
              item.gate === 'contract_amendment' ? (
                reasonFor?.id === item.id ? (
                  <span className="inline-form">
                    <input aria-label={t('attention.handled.undoReason', { identifier: item.work.identifier })} value={reasonFor.text} placeholder={t('attention.handled.whyPlaceholder')} onChange={(event) => setReasonFor({ id: item.id, text: event.target.value })} />
                    <Btn size="sm" variant="accent" disabled={!reasonFor.text.trim()} onClick={() => void returnToMe(item, reasonFor.text.trim())}>{t('attention.handled.undo')}</Btn>
                    <span className="list-row__note">{t('attention.handled.undoNote')}</span>
                  </span>
                ) : (
                  <Btn size="sm" variant="ghost" onClick={() => setReasonFor({ id: item.id, text: '' })}>{t('attention.handled.undoAndDecide')}</Btn>
                )
              ) : item.gate === 'review_accept' ? (
                <Btn size="sm" variant="ghost" onClick={() => void returnToReview(item)}>{t('attention.handled.moveToReview')}</Btn>
              ) : (
                <Btn size="sm" variant="ghost" onClick={() => void returnToCandidates(item)}>{t('attention.handled.returnToCandidates')}</Btn>
              )
            ) : <Badge>{t('attention.handled.cannotUndo')}</Badge>}
            {notice?.id === item.id ? <span role={notice.ok ? 'status' : 'alert'} className="list-row__note">{notice.text}</span> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}
