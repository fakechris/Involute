import {
  closestCorners,
  DndContext,
  type DragOverEvent,
  DragEndEvent,
  DragOverlay,
  MouseSensor,
  PointerSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  type CollisionDetection,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { useApolloClient, useMutation, useQuery } from '@apollo/client/react';
import { NetworkStatus } from '@apollo/client';
import { canonicalStringify } from '@apollo/client/utilities';
import { FormEvent, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  closePeek,
  emptyPeekSession,
  followPeekRelation,
  openPeek,
  peekSnap,
  returnPeek,
  type PeekSaveRequest,
  type PeekSession,
} from '../board/issue-peek-edit';
import { IssuePeek, type PeekSaveResult } from '../components/IssuePeek';
import { NeighbourhoodTruncationHint } from '../components/graph/IssueNeighbourhood';
import { RouteIssueDrawer } from '../components/RouteIssueDrawer';
import { isEditableTarget } from '../components/IssueDrawerHost';

import { looksLikeIql, neighbourhoodIdentifierOf, withoutNeighbourhoodTerm } from '../board/iql-eval';
import { Message, kindLabel, priorityLabel, stateLabel, useLocale, useT, workTypeLabel, type PlainMessageKey } from '../i18n';
import {
  BOARD_FIELDS_QUERY,
  BOARD_PAGE_QUERY,
  COMMENT_DELETE_MUTATION,
  COMMENT_CREATE_MUTATION,
  ISSUE_DETAIL_QUERY,
  ISSUE_DELETE_MUTATION,
  ISSUE_CREATE_MUTATION,
  ISSUE_UPDATE_MUTATION,
  VIEWER_ID_QUERY,
} from '../board/queries';
import type {
  BoardGroupBy,
  FieldDefinitionSummary,
  FieldValue,
  BoardIssueGroup,
  BoardPageQueryData,
  BoardPageQueryVariables,
  CommentDeleteMutationData,
  CommentDeleteMutationVariables,
  CommentCreateMutationData,
  CommentCreateMutationVariables,
  Html5BoardDragPayload,
  IssueDeleteMutationData,
  IssueDeleteMutationVariables,
  IssueCreateMutationData,
  IssueCreateMutationVariables,
  IssueSummary,
  IssueUpdateMutationData,
  IssueUpdateMutationVariables,
} from '../board/types';
import {
  recordCommentGesture,
  recordDeleteGesture,
  recordFieldGesture,
  recordStatusGesture,
  registerStatusUndoApply,
  type StatusUndoApplied,
  type StatusUndoApply,
  type StatusUndoChange,
} from '../undo/status-undo';
import { COMMENTS_CHANGED_EVENT, type CommentsChangedDetail } from '../undo/CommentUndoHost';
import { ISSUE_UNDO_APPLIED_EVENT, type IssueUndoAppliedDetail } from '../undo/FieldUndoHost';
import { QuickPicker, type QuickPickerOption } from '../components/QuickPicker';
import { isGotoChordPending } from '../app/goto-chord';
import { BOARD_PICKER_EVENT } from './board-picker-event';
import { fieldChange, type FieldUndoChange } from '../undo/field-gesture';
import { isBugIssue, supersededPrefill, useCloseReason, useBatchCloseReason, type CloseReason } from '../components/CloseReasonDialog';
import {
  ACTIVE_TEAM_STORAGE_KEY,
  buildCommittedIssueFilter,
  normalizeRepositoryFilterKey,
  filterIssuesByTeam,
  areIssuesEquivalent,
  getBoardColumns,
  getInitialTeamKey,
  isTouchPointer,
  getStoredTeamKey,
  mergeBoardIssues,
  mergeBoardPageQueryResults,
  mergeChangedBoardIssues,
  newestUpdatedAt,
  mergeIssueWithPreservedComments,
  readStoredTeamKey,
  reconcileCreatedIssues,
  reconcileIssueOverrides,
  replaceIssueOverride,
  groupIssuesByState,
  OPEN_CREATE_ISSUE_EVENT,
  openWorkSearch,
  writeStoredTeamKey,
} from '../board/utils';
import {
  applyBoardViewState,
  APPLY_BOARD_VIEW_EVENT,
  buildBoardViewSummary,
  createSavedBoardViewId,
  getDefaultBoardViewState,
  groupIssuesBy,
  groupableFields,
  readSavedBoardViews,
  dispatchApplyBoardView,
  readStoredBoardViewState,
  type ApplyBoardViewDetail,
  type BoardViewMode,
  type BoardViewState,
  type SavedBoardView,
  writeSavedBoardViews,
  writeStoredBoardViewState,
  BOARD_SAVED_VIEWS_EVENT,
  type SavedBoardViewsEventDetail,
} from '../board/views';
import { PHONE_FORM_PARAM, PHONE_STATUS_PARAM, phoneStatusOf, rememberPhoneFilters, storePhoneStatus } from '../app/phone-work';
import { BootstrapErrorNotice } from '../components/BootstrapErrorNotice';
import { SessionEndedContext } from '../components/SessionEndedNotice';
import type { ContractValues } from '../components/ContractSection';
import { isAuthenticationError } from '../lib/apollo';
import { changeErrorMessage, getBoardBootstrapErrorMessage, readOnlyTeamMessage } from '../lib/load-errors';
import { IssueUpdateRefused, isRevisionConflict } from '../lib/refusal';
import { usePhoneScreen } from '../lib/phone-screen';
import { useDebouncedValue } from '../lib/use-debounced-value';
import { writeStoredShellIssues, writeStoredShellTeams } from '../lib/app-shell-state';
import { SAVED_VIEWS_ACCOUNT_EVENT } from '../lib/saved-views-account';
import { BoardCreateIssueDialog, DECISION_TEMPLATE, type CreatableKind } from '../components/BoardCreateIssueDialog';
import type { StructureUpdate } from '../components/WorkStructureEditor';
import {
  noMilestonePlacement,
  readLastPlacement,
  rememberPlacement,
  resolveInitialPlacement,
  findPlacementProject,
  placementProjects,
  projectPlacement,
  type CreatePlacement,
  type PlacementSource,
} from '../work/placement';
import { BoardLoadMoreNotice } from '../components/BoardLoadMoreNotice';
import { Column } from '../components/Column';
import { InlineCreate } from '../components/InlineCreate';
import { applyTextChange, type TextChange } from '../components/RichTextEditor';
import { useDraft } from '../lib/drafts';
import { IssueCard } from '../components/IssueCard';
import { IssueDetailDrawer } from '../components/IssueDetailDrawer';
import { PhoneCreate, startState, type CreateProperties } from '../components/PhoneCreate';
import { PhoneIssueDrawer } from '../components/PhoneIssueDrawer';
import { KanbanView } from '../components/KanbanView';
import { ProjectFilterCombobox } from '../components/ProjectFilterCombobox';
import { byPriority, PhoneWork } from '../components/PhoneWork';
import { ReportBugDialog } from '../components/ReportBugDialog';
import { ReportIncidentDialog } from '../components/ReportIncidentDialog';
import { BacklogPage } from './BacklogPage';
import { IcoFilter, IcoPlus, IcoBug, IcoBell, IcoList, IcoBoard, IcoChevR, IcoProject } from '../components/Icons';
import { Btn, PriorityIcon } from '../components/Primitives';
import { isSlashKey } from '../lib/keys';
import { Select } from '../components/controls';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { FilterChip, FilterMenu, FilterSearch, SavedViewControl, SortControl } from '../components/filters';
import { BulkActionBar, EmptyState, InlineError, LoadingState, SegmentedControl } from '../components/status';
import { WORK_FILTER_KEYS, WorkFilterBar, filtersToIql, hasWorkFilters, joinIql, useWorkFilters } from '../components/WorkFilterBar';
import { toggleLabelId } from '../work/labels';
import { priorityLevels, readWorkFilters, writeWorkFilters, type WorkFilters } from '../work/work-filters';
import { isWorkIdentifier } from '../work/work-reference';
import { projectsFromSummary } from './work-filter-match';
import { RefusalNotice, nextFor, type ShownRefusal } from '../components/RefusalNotice';
import { boardRefreshKey, COLUMN_PAGE_SIZE, nextColumnLoad, readColumnLoads, useColumnIssues, useUnloadedByState, withColumnIssues, writeColumnLoads, type ColumnLoads } from '../board/column-loads';
import { APPLY_BACKLOG_VIEW_EVENT, type ApplyBacklogViewDetail } from '../backlog/views';

const ISSUE_PAGE_SIZE = 200;
export const BOARD_SEARCH_DEBOUNCE_MS = 250;
const DND_ACTIVATION_DISTANCE = 1;

/* A finger that moves at once scrolls the board; one that rests on a card this long
   picks it up. The tolerance is how far a resting finger may drift. */
const DND_TOUCH_HOLD = { delay: 250, tolerance: 8 };

/**
 * Mouse only: a finger and a pen also raise pointer events, and would pick a card up on the first pixel of a swipe.
 * A pen that can scroll also raises touch events, so TouchSensor waits for its hold. One that cannot (a drawing
 * tablet) raises mouse events instead, and MouseSensor drags with it at once, as it did before.
 */
class MousePointerSensor extends PointerSensor {
  static override activators: typeof PointerSensor.activators = PointerSensor.activators.map((activator) => ({
    ...activator,
    handler: (event, options) => !isTouchPointer(event.nativeEvent.pointerType) && activator.handler(event, options),
  }));
}
const EMPTY_LABELS: BoardPageQueryData['issueLabels']['nodes'] = [];
const EMPTY_ISSUES: IssueSummary[] = [];
const EMPTY_IDS: string[] = [];
const EMPTY_TEAMS: BoardPageQueryData['teams']['nodes'] = [];
const EMPTY_USERS: BoardPageQueryData['users']['nodes'] = [];

function getStateIdFromData(data: unknown): string | null {
  if (data && typeof data === 'object' && 'stateId' in data && typeof data.stateId === 'string') {
    return data.stateId;
  }

  return null;
}

function getDropTargetStateId(
  event: Pick<DragEndEvent, 'over'> | Pick<DragOverEvent, 'over'>,
): string | null {
  const overData = event.over?.data.current;
  const explicitStateId = getStateIdFromData(overData);

  if (explicitStateId) {
    return explicitStateId;
  }

  return event.over ? String(event.over.id) : null;
}

function moveIssueToState(
  issues: IssueSummary[],
  issueId: string,
  state: IssueSummary['state'],
): IssueSummary[] {
  return issues.map((item) => (item.id === issueId ? { ...item, state } : item));
}

/**
 * The reference a ?issue= link carries, ready for the server: an identifier
 * (`INV-1446`, any casing — the server stores them uppercased) or a uuid.
 */
/** The board query failed because the IQL itself is wrong, not because the API is down. */
function iqlParseMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const record = error as {
    message?: unknown;
    errors?: Array<{ message?: string; extensions?: { code?: string } }>;
    graphQLErrors?: Array<{ message?: string; extensions?: { code?: string } }>;
  };
  const list = record.errors ?? record.graphQLErrors ?? [];
  const match = list.find((item) => item.extensions?.code === 'IQL_PARSE' || item.message?.startsWith('Invalid IQL query:'));
  if (match?.message) return match.message;
  return typeof record.message === 'string' && record.message.includes('Invalid IQL query:') ? record.message : null;
}

function normalizeIssueRef(ref: string): string {
  const trimmed = ref.trim();
  return isWorkIdentifier(trimmed) ? trimmed.toUpperCase() : trimmed;
}

/** A viewer's cards are not picked up at all. */
const NO_SENSORS: ReturnType<typeof useSensors> = [];

/** What someone has typed in the create dialog and not saved. */
interface CreateDraft {
  title: string;
  description: string;
  kind: CreatableKind;
  attributes: Record<string, FieldValue>;
  /** Chosen on a phone's page, which also keeps the place: Back closes it easily. */
  properties?: CreateProperties;
  placement?: CreatePlacement;
  /** The choices are the last created issue's, and nothing of the next one is there yet ("Create more"). */
  carried?: boolean;
}
const EMPTY_CREATE_DRAFT: CreateDraft = { title: '', description: '', kind: 'ISSUE', attributes: {} };
const NO_PROPERTIES: CreateProperties = {};

function hasCreateText(draft: CreateDraft): boolean {
  return Boolean(draft.title.trim() || (draft.description.trim() && draft.description !== DECISION_TEMPLATE));
}

/** On a phone the choices are part of what was started, also before there is any text. */
function hasPhoneDraft(draft: CreateDraft): boolean {
  return hasCreateText(draft) || (!draft.carried && Boolean(draft.placement || draft.kind !== 'ISSUE' || Object.keys(draft.properties ?? {}).length));
}

export function BoardPage() {
  const t = useT();
  // Labels read the language when they are computed, so the memoized ones follow a switch.
  const locale = useLocale();
  const isPhone = usePhoneScreen();
  const navigate = useNavigate();
  const sessionEndedSignInUrl = useContext(SessionEndedContext);
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTeam = searchParams.get('team');
  const urlProject = searchParams.get('project');
  const urlIssue = searchParams.get('issue');
  const urlQuery = searchParams.get('query');

  const [activeTeamKey, setActiveTeamKey] = useState<string | null>(() => urlTeam ?? readStoredTeamKey());
  const [pendingTeamKey, setPendingTeamKey] = useState<string | null>(null);
  const activeTeamKeyRef = useRef(activeTeamKey);
  activeTeamKeyRef.current = activeTeamKey;

  useEffect(() => {
    if (urlTeam && urlTeam !== activeTeamKey) {
      setPendingTeamKey(urlTeam);
    }
  }, [urlTeam, activeTeamKey]);

  useEffect(() => {
    function handleActiveTeamKeyChange(event: Event) {
      const nextTeamKey =
        event instanceof CustomEvent && (typeof event.detail === 'string' || event.detail === null)
          ? (event.detail as string | null)
          : readStoredTeamKey();

      if (nextTeamKey !== activeTeamKeyRef.current) {
        setPendingTeamKey(nextTeamKey);
      }
    }

    window.addEventListener('involute:active-team-key', handleActiveTeamKeyChange as EventListener);

    return () => {
      window.removeEventListener('involute:active-team-key', handleActiveTeamKeyChange as EventListener);
    };
  }, []);
  const [isLoadingMoreIssues, setIsLoadingMoreIssues] = useState(false);
  const [loadMoreIssuesError, setLoadMoreIssuesError] = useState<string | null>(null);
  const [boardViewState, setBoardViewState] = useState<BoardViewState>(() => {
    const state = readStoredBoardViewState(activeTeamKey);
    const initialProject = searchParams.get('project');
    const initialQuery = searchParams.get('query');
    return {
      ...state,
      ...(initialProject ? { projectKey: initialProject } : {}),
      ...(initialQuery !== null ? { query: initialQuery } : {}),
    };
  });

  const queryTeamKey = pendingTeamKey ?? activeTeamKey;
  const projectInput = boardViewState.projectKey ?? urlProject;

  const [resolvedMapping, setResolvedMapping] = useState<{ input: string; repo: string } | null>(null);

  const rawProjectKey = useMemo(() => {
    if (resolvedMapping && resolvedMapping.input === projectInput) {
      return resolvedMapping.repo;
    }
    return normalizeRepositoryFilterKey(projectInput);
  }, [projectInput, resolvedMapping]);

  const repositoryFilter = useMemo(() => {
    if (!rawProjectKey) return null;
    if (rawProjectKey === '__none__') {
      return { isNull: true };
    }
    return { eq: rawProjectKey };
  }, [rawProjectKey]);
  // A project without a repository (INV-1918) is its identifier: the board
  // then asks for the work under it. A repository is never written like one.
  const underFilter = rawProjectKey && isWorkIdentifier(rawProjectKey) ? rawProjectKey : null;

  // Type / kind / priority / owner / text from the shared filter bar (URL
  // params, INV-1077) join the board's own query as IQL, so the server filters.
  const workFilterState = useWorkFilters(() => setActiveSavedBoardViewId(''));
  const typedBoardQuery = joinIql(boardViewState.query, filtersToIql(workFilterState.filters));
  // Each key typed in the search box used to ask the server at once: typing
  // 235 first asked for "2" — a full page of 200 items — and the answer for
  // 235 waited behind it (INV-2488). The box shows each key; the board asks
  // once typing pauses. Anything else (a preset, a cleared box) asks at once.
  const [boardQueryTyped, setBoardQueryTyped] = useState(false);
  const effectiveBoardQuery = useDebouncedValue(typedBoardQuery, BOARD_SEARCH_DEBOUNCE_MS, boardQueryTyped && boardViewState.query.trim() !== '');
  // Once the typed text has reached the board, the next change — a saved
  // view, a filter chip — is not typing and applies at once.
  useEffect(() => {
    if (boardQueryTyped && effectiveBoardQuery === typedBoardQuery) setBoardQueryTyped(false);
  }, [boardQueryTyped, effectiveBoardQuery, typedBoardQuery]);
  // On a phone an owner in the address takes the place of the people picked before (INV-1385).
  const phoneOwner = isPhone ? workFilterState.filters.owner : '';
  const pickedPeople = phoneOwner ? EMPTY_IDS : boardViewState.assigneeIds;
  const boardQueryVariables = useMemo<BoardPageQueryVariables>(
    () => ({
      first: ISSUE_PAGE_SIZE,
      orderBy: 'UPDATED' as const,
      ...(queryTeamKey ? { teamFilter: { key: { eq: queryTeamKey } } } : {}),
      ...(looksLikeIql(effectiveBoardQuery) ? { query: effectiveBoardQuery } : {}),
      filter: {
        ...buildCommittedIssueFilter(queryTeamKey, repositoryFilter, underFilter),
        ...(effectiveBoardQuery && !looksLikeIql(effectiveBoardQuery) ? { text: effectiveBoardQuery } : {}),
        ...(boardViewState.stateIds.length ? { stateIds: boardViewState.stateIds } : {}),
        ...(pickedPeople.length ? { assigneeIds: pickedPeople } : {}),
        ...(boardViewState.labelIds.length ? { labelIds: boardViewState.labelIds } : {}),
      },
    }),
    [queryTeamKey, repositoryFilter, underFilter, effectiveBoardQuery, boardViewState.stateIds, pickedPeople, boardViewState.labelIds],
  );
  const location = useLocation();
  const isBacklogView = location.pathname === '/backlog';
  const { data, previousData, error, fetchMore, loading, refetch, networkStatus } = useQuery<
    BoardPageQueryData,
    BoardPageQueryVariables
  >(
    BOARD_PAGE_QUERY,
    {
      variables: boardQueryVariables,
      notifyOnNetworkStatusChange: true,
      fetchPolicy: 'cache-and-network',
    },
  );
  const boardQueryKey = canonicalStringify(boardQueryVariables);
  const lastBoardResult = useRef<{ key: string; data: BoardPageQueryData } | null>(null);
  useLayoutEffect(() => {
    if (data && !error) lastBoardResult.current = { key: boardQueryKey, data };
  }, [boardQueryKey, data, error]);
  const authenticationError = isAuthenticationError(error);
  // A failed refresh of a board already on screen keeps the cards: an ended
  // session (INV-2136) or any other failure — a rate-limited burst (INV-2312),
  // a dropped connection — says so in a notice instead of replacing the board.
  const retainedBoardData = error && lastBoardResult.current?.key === boardQueryKey
    ? lastBoardResult.current.data
    : undefined;
  const queryData = retainedBoardData ?? data ?? previousData;
  const inFlightUpdatesRef = useRef<Set<string>>(new Set());
  const dragSourceGroupRef = useRef<string | null>(null);
  const lastHandledDropRef = useRef<{ issueId: string; targetStateId: string; timestamp: number } | null>(null);
  // IQL can depend on graph joins and viewer identity unavailable locally.
  // Re-check membership on the server after mutations instead of admitting
  // local overlays into a result set they may no longer match.
  const iqlMutationOptions = looksLikeIql(effectiveBoardQuery)
    ? { refetchQueries: ['BoardPage'], awaitRefetchQueries: true }
    : undefined;
  const [runIssueUpdateRequest] = useMutation<IssueUpdateMutationData, IssueUpdateMutationVariables>(
    ISSUE_UPDATE_MUTATION,
    iqlMutationOptions,
  );
  const [runIssueCreate] = useMutation<IssueCreateMutationData, IssueCreateMutationVariables>(
    ISSUE_CREATE_MUTATION,
    iqlMutationOptions,
  );
  const [runCommentCreate] = useMutation<CommentCreateMutationData, CommentCreateMutationVariables>(
    COMMENT_CREATE_MUTATION,
    iqlMutationOptions,
  );
  const [runIssueDelete] = useMutation<IssueDeleteMutationData, IssueDeleteMutationVariables>(
    ISSUE_DELETE_MUTATION,
    iqlMutationOptions,
  );
  const [runCommentDelete] = useMutation<CommentDeleteMutationData, CommentDeleteMutationVariables>(
    COMMENT_DELETE_MUTATION,
    iqlMutationOptions,
  );
  const teams = queryData?.teams.nodes ?? EMPTY_TEAMS;
  const users = queryData?.users.nodes ?? EMPTY_USERS;
  const { data: viewerData } = useQuery<{ viewer?: { id: string } | null }>(VIEWER_ID_QUERY);
  const viewerId = viewerData?.viewer?.id ?? null;
  // S / P / A / L open a picker over the selected issues, or the focused one (INV-1087).
  const [picker, setPicker] = useState<null | { kind: 'state' | 'priority' | 'assignee' | 'label'; targetIds: string[] }>(null);
  const [peekIssueId, setPeekIssueId] = useState<string | null>(null);
  // The session ref is the source of truth. A function passed to updatePeek
  // runs once: React strict mode would run a setState updater twice and mint
  // two save generations for one click.
  const peekSessionRef = useRef<PeekSession>(emptyPeekSession());
  const [peekSession, setPeekSession] = useState<PeekSession>(emptyPeekSession);
  const [peekAsideNote, setPeekAsideNote] = useState<string | null>(null);
  const updatePeek = useCallback((update: PeekSession | ((current: PeekSession) => PeekSession)) => {
    const current = peekSessionRef.current;
    const next = typeof update === 'function' ? update(current) : update;
    if (next === current) return;
    peekSessionRef.current = next;
    setPeekSession(next);
  }, []);

  const labels = useMemo(() => {
    const seen = new Map<string, (typeof EMPTY_LABELS)[number]>();
    for (const l of queryData?.issueLabels.nodes ?? EMPTY_LABELS) {
      if (!seen.has(l.name)) seen.set(l.name, l);
    }
    return Array.from(seen.values());
  }, [queryData?.issueLabels.nodes]);
  // A column's own Load more (INV-1539): opened columns add their items to the board's page.
  const [columnLoads, setColumnLoads] = useState<ColumnLoads>(readColumnLoads);
  const columnRefreshKey = useMemo(() => boardRefreshKey(data?.issues.nodes, data?.issueStateCounts), [data]);
  // A phone shows one status, and asks for the rest of that one only (INV-1385).
  const phoneTeam = isPhone ? teams.find((team) => team.key === activeTeamKey) ?? teams[0] ?? null : null;
  const urlStatus = searchParams.get(PHONE_STATUS_PARAM);
  const phoneStatusId = useMemo(
    () => (phoneTeam ? phoneStatusOf(phoneTeam.states.nodes, phoneTeam.key, urlStatus, boardViewState.stateIds) : null),
    [phoneTeam, urlStatus, boardViewState.stateIds],
  );
  const shownColumnLoads = useMemo<ColumnLoads>(
    () => (!isPhone ? columnLoads : phoneStatusId && columnLoads[phoneStatusId] ? { [phoneStatusId]: columnLoads[phoneStatusId] } : {}),
    [columnLoads, isPhone, phoneStatusId],
  );
  const columnIssues = useColumnIssues(shownColumnLoads, boardQueryVariables, columnRefreshKey, Boolean(data) && !(pendingTeamKey && pendingTeamKey !== activeTeamKey), isPhone && Boolean(data));
  const baseIssues = useMemo(
    () => withColumnIssues(queryData?.issues.nodes ?? EMPTY_ISSUES, columnIssues.issues),
    [queryData, columnIssues.issues],
  );
  const [createdIssues, setCreatedIssues] = useState<IssueSummary[]>([]);
  const [issueOverrides, setIssueOverrides] = useState<Record<string, IssueSummary>>({});
  const [deletedIssueIds, setDeletedIssueIds] = useState<string[]>([]);
  const [activeIssueId, setActiveIssueId] = useState<string | null>(null);
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [focusedIssueId, setFocusedIssueId] = useState<string | null>(null);
  const [selectedIssueIds, setSelectedIssueIds] = useState<string[]>([]);
  // Where the pointer is: keys act on the card under it, and on the focused card
  // only when the pointer is elsewhere or the arrows moved the focus since. The
  // card is looked up when a key is pressed, since scrolling brings another one
  // under a pointer that stands still.
  const pointerRef = useRef<{ x: number; y: number; target: EventTarget | null } | null>(null);
  useEffect(() => {
    let last: { x: number; y: number } | null = null;
    const onMove = (event: PointerEvent) => {
      // Scrolling sends moves with the pointer standing still; those choose nothing.
      if (last && last.x === event.screenX && last.y === event.screenY) return;
      last = { x: event.screenX, y: event.screenY };
      pointerRef.current = { x: event.clientX, y: event.clientY, target: event.target };
    };
    const onLeave = () => { pointerRef.current = null; };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, []);
  const pickerTargetsRef = useRef<string[]>([]);
  pickerTargetsRef.current = selectedIssueIds.length > 0 ? selectedIssueIds : focusedIssueId ? [focusedIssueId] : [];
  useEffect(() => {
    const onPicker = (event: Event) => {
      const kind = (event as CustomEvent<{ kind: 'state' | 'priority' | 'assignee' | 'label' }>).detail?.kind;
      if (kind && pickerTargetsRef.current.length > 0 && !refuseReadOnlyRef.current()) setPicker({ kind, targetIds: pickerTargetsRef.current });
    };
    window.addEventListener(BOARD_PICKER_EVENT, onPicker);
    return () => window.removeEventListener(BOARD_PICKER_EVENT, onPicker);
  }, []);
  const [bulkTargetStateId, setBulkTargetStateId] = useState('');
  const { askCloseReason, closeReasonDialog } = useCloseReason();
  const { askBatchCloseReason, batchCloseReasonDialog } = useBatchCloseReason();
  const [bulkAssigneeId, setBulkAssigneeId] = useState('');
  const [bulkLabelId, setBulkLabelId] = useState('');
  const [bulkRemoveLabelId, setBulkRemoveLabelId] = useState('');
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [shownRefusal, setShownRefusal] = useState<ShownRefusal | null>(null);
  const [isSavingState, setIsSavingState] = useState(false);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isReportBugOpen, setIsReportBugOpen] = useState(false);
  const [isReportIncidentOpen, setIsReportIncidentOpen] = useState(false);
  const [reportBugPrefill, setReportBugPrefill] = useState({ description: '', title: '' });
  // What the create dialog holds. It outlives the dialog, so closing it by
  // accident, or a refused save, does not lose what was typed.
  const [createDraft, setCreateDraft] = useDraft<CreateDraft>('create', EMPTY_CREATE_DRAFT);
  const { title: createTitle, description: createDescription, kind: createKind, attributes: createAttributes } = createDraft;
  const editCreateDraft = (patch: Partial<CreateDraft>) => setCreateDraft(({ carried: _started, ...current }) => ({ ...current, ...patch }));
  /** The dialog opened with text left from last time, and says so. */
  const [createRestored, setCreateRestored] = useState(false);
  const [createPlacement, setCreatePlacement] = useState<CreatePlacement | null>(null);
  const [placementSource, setPlacementSource] = useState<PlacementSource | null>(null);
  const [createMore, setCreateMore] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const onPlacementChange = useCallback((placement: CreatePlacement | null) => {
    setCreatePlacement(placement);
    setPlacementSource(null);
    // A sub-issue's parent is where it was started from, not a choice to come back to.
    setCreateDraft(({ placement: _left, carried: _started, ...current }) => ({ ...current, ...(placement && !placement.parentLabel ? { placement } : {}) }));
  }, [setCreateDraft]);
  const [dragPreviewStateId, setDragPreviewStateId] = useState<string | null>(null);
  const [dragOriginStateId, setDragOriginStateId] = useState<string | null>(null);
  // Capture the selection before drag-over previews can hide a card or prune
  // its selection. These are also the authoritative pre-gesture undo states.
  const draggedIssuesRef = useRef<IssueSummary[]>([]);

  useEffect(() => {
    if (urlProject !== null) {
      if (boardViewState.projectKey !== urlProject) {
        setBoardViewState((s) => ({ ...s, projectKey: urlProject }));
      }
    } else if (boardViewState.projectKey && (!urlTeam || urlTeam === activeTeamKey)) {
      // Not while the address names another team: this one's project is not in it.
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('project', boardViewState.projectKey!);
          return next;
        },
        { replace: true },
      );
    }
  }, [urlProject]);

  const handleSelectProject = useCallback(
    (projectKey: string | null) => {
      setResolvedMapping(null);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (projectKey) {
            next.set('project', projectKey);
          } else {
            next.delete('project');
          }
          return next;
        },
        { replace: true },
      );
      setBoardViewState((s) => ({ ...s, projectKey }));
    },
    [setSearchParams],
  );

  const [savedBoardViews, setSavedBoardViews] = useState<SavedBoardView[]>(() =>
    readSavedBoardViews(activeTeamKey),
  );
  const [activeSavedBoardViewId, setActiveSavedBoardViewId] = useState('');
  const boardSearchInputRef = useRef<HTMLInputElement | null>(null);
  const boardMainRef = useRef<HTMLElement | null>(null);
  // Set when a digit was typed on the board itself (INV-608); the search box
  // may not be mounted yet, so the focus happens once the filter bar renders.
  const pendingSearchFocusRef = useRef(false);
  const [inlineCreateGroupId, setInlineCreateGroupId] = useState<string | null>(null);
  // Saved filters must never act unseen (INV-1086): the bar opens when any is set.
  const activeFilterCount =
    (boardViewState.query.trim() ? 1 : 0) +
    (boardViewState.projectKey ? 1 : 0) +
    boardViewState.assigneeIds.length +
    boardViewState.stateIds.length +
    boardViewState.labelIds.length +
    WORK_FILTER_KEYS.filter((key) => workFilterState.filters[key] !== '').length;
  const [filterBarVisible, setFilterBarVisible] = useState(() => activeFilterCount > 0);

  // A neighbourhood link lands as ?query=neighbourhood:INV-… (INV-1758).
  // Apply it when the address changes. Back, which drops the param, clears
  // the query. The first paint with no param keeps the stored board query.
  const previousUrlQuery = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const previous = previousUrlQuery.current;
    previousUrlQuery.current = urlQuery;
    if (urlQuery !== null) {
      setBoardViewState((current) => (current.query === urlQuery ? current : { ...current, query: urlQuery }));
      setFilterBarVisible(true);
      return;
    }
    if (previous === undefined || previous === null) return;
    setBoardViewState((current) => (current.query === '' ? current : { ...current, query: '' }));
  }, [urlQuery]);

  const replaceQueryParam = useCallback((query: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (query.trim()) next.set('query', query);
        else next.delete('query');
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  const writeBoardQuery = useCallback((query: string, typed = false) => {
    setBoardQueryTyped(typed);
    setBoardViewState((current) => ({ ...current, query }));
    setActiveSavedBoardViewId('');
    replaceQueryParam(query);
  }, [replaceQueryParam]);

  /** Puts a saved view's project, filters and query in the address in one update: two would overwrite each other. */
  const applyViewScope = useCallback((scope: { workFilters: WorkFilters; projectKey?: string | null | undefined; query?: string }) => {
    setResolvedMapping(null);
    const { projectKey, query } = scope;
    if (projectKey !== undefined) setBoardViewState((current) => ({ ...current, projectKey }));
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        writeWorkFilters(next, scope.workFilters);
        if (projectKey) next.set('project', projectKey);
        else if (projectKey === null) next.delete('project');
        if (query?.trim()) next.set('query', query);
        else if (query !== undefined) next.delete('query');
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  const clearAllFiltersRef = useRef<() => void>(() => undefined);
  const [collapsedColumns, setCollapsedColumns] = useState<Record<string, boolean>>(() => {
    try {
      const stored = localStorage.getItem('involute:collapsed-columns');
      return stored ? JSON.parse(stored) : {};
    } catch {
      return {};
    }
  });
  const collapsedColumnsInitialized = useRef(false);

  useLayoutEffect(() => {
    if (loading && !queryData) {
      return;
    }

    if (!teams.length) {
      if (activeTeamKey !== null) {
        setActiveTeamKey(null);
      }
      if (pendingTeamKey !== null) {
        setPendingTeamKey(null);
      }
      return;
    }

    const currentTeamKey = pendingTeamKey ?? activeTeamKey;
    const hasSelectedTeam = currentTeamKey ? teams.some((team) => team.key === currentTeamKey) : false;

    if (hasSelectedTeam) {
      return;
    }

    const nextTeamKey = getStoredTeamKey(teams) ?? getInitialTeamKey(teams);

    if (pendingTeamKey !== null) {
      setPendingTeamKey(null);
    }

    if (nextTeamKey !== activeTeamKey) {
      setActiveTeamKey(nextTeamKey);
    }
  }, [activeTeamKey, loading, pendingTeamKey, queryData, teams]);

  useLayoutEffect(() => {
    if (!pendingTeamKey || loading) {
      return;
    }

    if (!teams.some((team) => team.key === pendingTeamKey)) {
      setPendingTeamKey(null);
      return;
    }

    setActiveTeamKey(pendingTeamKey);
    setPendingTeamKey(null);
  }, [loading, pendingTeamKey, teams]);

  useEffect(() => {
    writeStoredTeamKey(activeTeamKey);
  }, [activeTeamKey]);

  useEffect(() => {
    if (teams.length === 0) {
      return;
    }

    writeStoredShellTeams(teams);
  }, [teams]);

  useEffect(() => {
    setIssueOverrides((currentOverrides) => reconcileIssueOverrides(baseIssues, currentOverrides));
    setCreatedIssues((currentIssues) => reconcileCreatedIssues(baseIssues, currentIssues));
  }, [baseIssues]);

  useEffect(() => {
    setLoadMoreIssuesError(null);
  }, [boardQueryVariables]);

  // A neighbourhood link, and a search typed while the team is still
  // resolving, stay in the address. Only a change from one real team to
  // another restores that team's stored query (INV-1758).
  const settledTeam = useRef<string | null>(null);
  const [settledTeamKey, setSettledTeamKey] = useState<string | null>(null);
  useLayoutEffect(() => {
    const stored = readStoredBoardViewState(activeTeamKey);
    const targetProject = (urlProject !== null ? urlProject : stored.projectKey) ?? null;
    const previousTeam = settledTeam.current;
    const switching = previousTeam !== null && previousTeam !== activeTeamKey;
    if (activeTeamKey) settledTeam.current = activeTeamKey;
    setSettledTeamKey(activeTeamKey);
    setBoardViewState({
      ...stored,
      projectKey: targetProject,
      ...(!switching && urlQuery !== null ? { query: urlQuery } : {}),
    });
    setSavedBoardViews(readSavedBoardViews(activeTeamKey));
    setActiveSavedBoardViewId('');
    const next = new URLSearchParams(searchParams);
    if (switching) {
      if (stored.query.trim()) next.set('query', stored.query);
      else next.delete('query');
    }
    if (urlProject === null && stored.projectKey) next.set('project', stored.projectKey);
    // What another page asked for (a report, a new issue) is in the state, and waits for the team.
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true, state: location.state as unknown });
  }, [activeTeamKey]);

  // The signed-in account's copy, once the session says who that is (INV-1194).
  useEffect(() => {
    function reloadSavedViews() {
      setSavedBoardViews(readSavedBoardViews(activeTeamKey));
    }
    // The server sync replaces the list (views saved on another device): a later save keeps them (INV-2157).
    function syncSavedViews(event: Event) {
      if ((event as CustomEvent<SavedBoardViewsEventDetail>).detail?.teamKey === activeTeamKey) reloadSavedViews();
    }
    window.addEventListener(SAVED_VIEWS_ACCOUNT_EVENT, reloadSavedViews);
    window.addEventListener(BOARD_SAVED_VIEWS_EVENT, syncSavedViews);
    return () => {
      window.removeEventListener(SAVED_VIEWS_ACCOUNT_EVENT, reloadSavedViews);
      window.removeEventListener(BOARD_SAVED_VIEWS_EVENT, syncSavedViews);
    };
  }, [activeTeamKey]);

  useEffect(() => {
    function handleApplyBoardView(event: Event) {
      const detail =
        event instanceof CustomEvent && event.detail
          ? (event.detail as ApplyBoardViewDetail)
          : null;

      if (!detail) {
        return;
      }

      setBoardViewState(detail.state);
      setActiveSavedBoardViewId(detail.viewId ?? '');
      applyViewScope({ workFilters: detail.state.workFilters, projectKey: detail.state.projectKey ?? null, query: detail.state.query });
    }

    // A backlog view opened from here: its project takes the place of this one's.
    function handleApplyBacklogView(event: Event) {
      const projectKey = (event as CustomEvent<ApplyBacklogViewDetail>).detail?.state.projectKey;
      if (projectKey !== undefined) setBoardViewState((current) => ({ ...current, projectKey }));
    }

    window.addEventListener(APPLY_BOARD_VIEW_EVENT, handleApplyBoardView as EventListener);
    window.addEventListener(APPLY_BACKLOG_VIEW_EVENT, handleApplyBacklogView);

    return () => {
      window.removeEventListener(APPLY_BACKLOG_VIEW_EVENT, handleApplyBacklogView);
      window.removeEventListener(APPLY_BOARD_VIEW_EVENT, handleApplyBoardView as EventListener);
    };
  }, [applyViewScope]);

  useEffect(() => {
    writeStoredBoardViewState(activeTeamKey, boardViewState);
  }, [activeTeamKey, boardViewState]);

  const selectedTeam =
    teams.find((team) => team.key === activeTeamKey) ??
    teams.find((team) => team.key === queryTeamKey) ??
    teams[0] ??
    null;
  // Creating work is a write on the team; the server decides who may (INV-836).
  const canWriteTeam = selectedTeam?.viewerCanWrite ?? false;
  const readOnlyTeam = selectedTeam?.viewerCanWrite === false;
  const noTeamYet = Boolean(queryData) && teams.length === 0;
  /** Says why this team's work cannot be changed here; true when it cannot. */
  function refuseReadOnly(): boolean {
    if (readOnlyTeam) setMutationError(readOnlyTeamMessage());
    return readOnlyTeam;
  }
  const refuseReadOnlyRef = useRef(refuseReadOnly);
  refuseReadOnlyRef.current = refuseReadOnly;
  const isTeamSwitching = Boolean(pendingTeamKey && pendingTeamKey !== activeTeamKey);
  const projectSummary = queryData?.projectSummary;
  const placeableProjects = useMemo(() => placementProjects(projectSummary), [projectSummary]);
  // Where new work starts (INV-744): entry-point context, else the board's
  // project filter, else this person's last choice on the team.
  const initialPlacement = (context?: CreatePlacement | null) =>
    resolveInitialPlacement({
      context: context ?? null,
      boardRepository: rawProjectKey && rawProjectKey !== '__none__' ? rawProjectKey : null,
      last: selectedTeam ? readLastPlacement(selectedTeam.key) : null,
      projects: placeableProjects,
    });
  const placeCreate = (context: CreatePlacement | null, draft: CreatePlacement | undefined) => {
    const initial = draft && !context && findPlacementProject(placeableProjects, draft) ? { placement: draft, source: null } : initialPlacement(context);
    setCreatePlacement(initial?.placement ?? null);
    setPlacementSource(initial?.source ?? null);
  };
  const startCreate = (context: CreatePlacement | null, title: string) => {
    const kept = !title && (isPhone ? hasPhoneDraft(createDraft) : hasCreateText(createDraft));
    if (!kept) setCreateDraft({ ...EMPTY_CREATE_DRAFT, title });
    setCreateRestored(kept);
    // Under an issue there are only issues, so a kept epic or decision becomes one there.
    if (kept && isPhone && context?.parentLabel && createKind !== 'ISSUE') changeCreateKind('ISSUE');
    placeCreate(context, kept && isPhone ? createDraft.placement : undefined);
    setCreateError(null);
    setMutationError(null);
  };
  /** Says why nothing opens instead of ignoring the key. */
  const refuseCreate = (): boolean => {
    if (noTeamYet) setMutationError(t('board.page.noTeam'));
    return noTeamYet || refuseReadOnly();
  };
  /** True when it is open, or about to be. */
  const openCreateDialog = (context: CreatePlacement | null = null, title = '', replace = false): boolean => {
    if (refuseCreate()) return false;
    if (isPhone) {
      setPhoneAsk({ form: 'issue', replace, context, title });
      return true;
    }
    startCreate(context, title);
    setIsCreateOpen(true);
    return true;
  };
  const openCreateDialogRef = useRef(openCreateDialog);
  openCreateDialogRef.current = openCreateDialog;

  // On a phone, creating and reporting a bug are steps of their own in the address
  // (INV-1385): Back closes them, and what was typed is kept.
  const formParam = searchParams.get(PHONE_FORM_PARAM);
  const wantedForm = formParam === 'issue' || formParam === 'bug' ? formParam : null;
  const phoneForm = isPhone ? wantedForm : null;
  const [phoneAsk, setPhoneAsk] = useState<{ form: 'issue' | 'bug'; replace: boolean; context: CreatePlacement | null; title: string } | null>(null);
  // Where it was started from (a sub-issue's parent) goes with the step, so a reload still knows it.
  const formPlacement = (location.state as { formPlacement?: CreatePlacement } | null)?.formPlacement ?? null;
  function showPhoneForm(form: 'issue' | 'bug' | null, replace: boolean, placement: CreatePlacement | null = null) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (form) next.set(PHONE_FORM_PARAM, form);
        else next.delete(PHONE_FORM_PARAM);
        return next;
      },
      { replace, state: placement ? { formPlacement: placement } : {} },
    );
  }
  function leavePhoneForm() {
    if ((window.history.state as { idx?: number } | null)?.idx) navigate(-1);
    else showPhoneForm(null, true);
  }
  // Filled in once the team, its projects and its own filters in the address are there: a
  // link, a reload or the Create tab of another page can be ahead of them. Another team
  // chosen in it has other places.
  const phoneFormReady = noTeamYet || (Boolean(queryData) && activeTeamKey !== null && settledTeamKey === activeTeamKey && !isTeamSwitching && !(boardViewState.projectKey && urlProject === null));
  const phoneCreateTeamRef = useRef<string | null>(null);
  // The address follows a render or two later: an ask, or a form turned away, is one step and not one for each.
  const phoneAskSentRef = useRef<typeof phoneAsk>(null);
  const turnedAwayRef = useRef<string | null>(null);
  useEffect(() => {
    if (phoneForm !== 'issue') phoneCreateTeamRef.current = null;
    if (!phoneFormReady) return;
    if (phoneAsk && phoneAsk.form !== phoneForm) {
      if (phoneAskSentRef.current === phoneAsk) return;
      phoneAskSentRef.current = phoneAsk;
      if (canWriteTeam && isPhone) showPhoneForm(phoneAsk.form, phoneAsk.replace, phoneAsk.context);
      else {
        setPhoneAsk(null);
        refuseCreate();
        showPhoneForm(null, true);
      }
      return;
    }
    if (!wantedForm) return;
    if (!canWriteTeam || !isPhone) {
      if (turnedAwayRef.current === location.key) return;
      turnedAwayRef.current = location.key;
      // A phone's link, or a window made wide: a computer has the dialog.
      if (!canWriteTeam) refuseCreate();
      else if (wantedForm === 'bug') setIsReportBugOpen(true);
      else openCreateDialog();
      showPhoneForm(null, true);
      return;
    }
    if (phoneForm !== 'issue' || phoneCreateTeamRef.current === activeTeamKey) {
      if (phoneAsk) setPhoneAsk(null);
      return;
    }
    if (phoneCreateTeamRef.current === null) startCreate(phoneAsk?.context ?? formPlacement, phoneAsk?.title ?? '');
    else placeCreate(null, undefined);
    phoneCreateTeamRef.current = activeTeamKey;
    setPhoneAsk(null);
  });
  // However the report was left, what it was opened with is not carried into the next one.
  useEffect(() => {
    if (phoneForm !== 'bug') return;
    return () => setReportBugPrefill({ description: '', title: '' });
  }, [phoneForm]);
  // Each answer of the board query from the server: the counts it carries
  // include every move sent before it (INV-2809).
  const [boardAnswer, setBoardAnswer] = useState(0);
  const lastNetworkStatus = useRef(networkStatus);
  useEffect(() => {
    if (networkStatus === NetworkStatus.ready && lastNetworkStatus.current !== NetworkStatus.ready) setBoardAnswer((answer) => answer + 1);
    lastNetworkStatus.current = networkStatus;
  }, [networkStatus]);
  // The cards as the columns show them: a move sent is already shown here
  // (issueOverrides) before the cache has the server's answer.
  const issuesAsShown = useMemo(
    () => (Object.keys(issueOverrides).length === 0 ? baseIssues : baseIssues.map((issue) => issueOverrides[issue.id] ?? issue)),
    [baseIssues, issueOverrides],
  );
  const { unloaded: unloadedByState, recordMove } = useUnloadedByState(queryData?.issueStateCounts, issuesAsShown, boardAnswer);
  const issuesForMovesRef = useRef(issuesAsShown);
  issuesForMovesRef.current = issuesAsShown;
  // Every state change on the board is an issueUpdate: record the move as it
  // is sent, so the column totals follow it before the server counts again.
  const runIssueUpdate = useCallback<typeof runIssueUpdateRequest>(async (options) => {
    const id = options?.variables?.id;
    const to = options?.variables?.input?.stateId;
    const from = id ? issuesForMovesRef.current.find((issue) => issue.id === id)?.state.id : undefined;
    const takeBack = to && from && to !== from ? recordMove(from, to) : null;
    try {
      const result = await runIssueUpdateRequest(options);
      if (takeBack && !result.data?.issueUpdate?.success) takeBack();
      return result;
    } catch (error) {
      takeBack?.();
      throw error;
    }
  }, [recordMove, runIssueUpdateRequest]);
  const allIssues = useMemo(
    () => mergeBoardIssues(baseIssues, issueOverrides, createdIssues, deletedIssueIds),
    [baseIssues, createdIssues, deletedIssueIds, issueOverrides],
  );
  const visibleIssues = useMemo(() => {
    return filterIssuesByTeam(allIssues, activeTeamKey ?? selectedTeam?.key ?? null);
  }, [activeTeamKey, allIssues, selectedTeam?.key]);

  const availableProjects = useMemo(() => {
    const named = projectsFromSummary(queryData?.projectSummary);
    if (named.length > 0) return named;

    const map = new Map<string, { id: string; identifier: string; name: string; title?: string; key: string; issueCount: number }>();

    for (const issue of visibleIssues) {
      if (issue.kind === 'PROJECT') {
        const name = issue.repository || issue.title;
        map.set(name, {
          id: issue.id,
          identifier: issue.identifier,
          name,
          title: issue.title,
          key: issue.repository || issue.identifier,
          issueCount: 0,
        });
      }
    }

    for (const issue of visibleIssues) {
      if (issue.repository && !map.has(issue.repository)) {
        map.set(issue.repository, {
          id: issue.id,
          identifier: issue.identifier,
          name: issue.repository,
          title: issue.repository,
          key: issue.repository,
          issueCount: 0,
        });
      }
    }

    const projects = Array.from(map.values());
    for (const p of projects) {
      const target = p.name.toLowerCase();
      const targetId = p.id.toLowerCase();
      const targetIdent = p.identifier.toLowerCase();

      let count = 0;
      for (const issue of visibleIssues) {
        const directMatch =
          issue.id.toLowerCase() === targetId ||
          issue.identifier.toLowerCase() === targetIdent ||
          (issue.repository && issue.repository.toLowerCase() === target) ||
          (issue.title && issue.title.toLowerCase() === target);

        const repoMatch = Boolean(
          issue.repository &&
          (issue.repository.toLowerCase().includes(target) || target.includes(issue.repository.toLowerCase()))
        );

        const parentMatch = Boolean(
          issue.parent &&
          (issue.parent.id.toLowerCase() === targetId ||
            issue.parent.identifier.toLowerCase() === targetIdent ||
            issue.parent.title.toLowerCase() === target ||
            issue.parent.title.toLowerCase().includes(target) ||
            target.includes(issue.parent.title.toLowerCase()))
        );

        const projectMatch = Boolean(
          issue.project &&
          (issue.project.id.toLowerCase() === targetId ||
            issue.project.name.toLowerCase() === target ||
            issue.project.name.toLowerCase().includes(target) ||
            target.includes(issue.project.name.toLowerCase()))
        );

        if (directMatch || repoMatch || parentMatch || projectMatch) {
          count++;
        }
      }
      p.issueCount = count;
    }

    return projects.sort((a, b) => a.name.localeCompare(b.name));
  }, [queryData?.projectSummary, visibleIssues]);

  useEffect(() => {
    if (!projectInput) {
      if (resolvedMapping !== null) {
        setResolvedMapping(null);
      }
      return;
    }
    if (availableProjects.length > 0) {
      const normalized = normalizeRepositoryFilterKey(projectInput, availableProjects);
      if (normalized && normalized !== projectInput && (!resolvedMapping || resolvedMapping.repo !== normalized)) {
        setResolvedMapping({ input: projectInput, repo: normalized });
      }
    }
  }, [projectInput, availableProjects, resolvedMapping]);

  const activeProject = useMemo(() => {
    if (!boardViewState.projectKey) return null;
    const target = boardViewState.projectKey.toLowerCase();
    return (
      availableProjects.find(
        (p) =>
          p.key.toLowerCase() === target ||
          p.name.toLowerCase() === target ||
          p.identifier.toLowerCase() === target,
      ) ?? null
    );
  }, [availableProjects, boardViewState.projectKey]);

  const prevUrlIssueRef = useRef<string | null>(null);
  // A link may name an issue the board does not show: a filter can hide it, or
  // it may sit beyond the first page. The drawer then asks the server for that
  // one issue on its own and opens it, so a shared ?issue= link opens what it
  // names whatever the board's filter says (INV-1469).
  const [linkedIssueRef, setLinkedIssueRef] = useState<string | null>(null);
  useEffect(() => {
    if (!urlIssue) {
      prevUrlIssueRef.current = null;
      setLinkedIssueRef(null);
      return;
    }
    if (urlIssue === prevUrlIssueRef.current) {
      return;
    }
    const match = allIssues.find(
      (i) => i.identifier.toLowerCase() === urlIssue.toLowerCase() || i.id === urlIssue,
    );
    // The link is remembered once it has been dealt with: either the board
    // holds the issue and opens it, or the drawer fetches that one issue.
    prevUrlIssueRef.current = urlIssue;
    if (match) {
      setFocusedIssueId(match.id);
      setSelectedIssueId(match.id);
      setLinkedIssueRef(null);
      return;
    }
    setFocusedIssueId(null);
    setSelectedIssueId(null);
    setLinkedIssueRef(normalizeIssueRef(urlIssue));
  }, [urlIssue, allIssues]);

  // On a phone the drawer covers the page, and Back is how a person leaves it (INV-1385).
  useEffect(() => {
    if (!isPhone) return;
    function closeOnBack() {
      if (!new URLSearchParams(window.location.search).has('issue')) setSelectedIssueId(null);
    }
    window.addEventListener('popstate', closeOnBack);
    return () => window.removeEventListener('popstate', closeOnBack);
  }, [isPhone]);

  // Closing the drawer a link opened takes only ?issue= away; the board's own
  // filters and the rest of the URL stay as they are (INV-1387).
  const closeLinkedIssue = useCallback(() => {
    setLinkedIssueRef(null);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('issue');
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  }, [setSearchParams]);

  // Esc closes it, the way it closes the drawer on every other route.
  useEffect(() => {
    if (!linkedIssueRef) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || isEditableTarget(event.target)) {
        return;
      }
      event.preventDefault();
      closeLinkedIssue();
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeLinkedIssue, linkedIssueRef]);

  const serverFilteredIssues = useMemo(
    () => {
      // On a phone also under the chips (INV-1385): an issue moved a moment ago is
      // counted only where the filter still lets it through.
      if (!looksLikeIql(isPhone ? effectiveBoardQuery : boardViewState.query)) return visibleIssues;
      const matchingIds = new Set(baseIssues.map((issue) => issue.id));
      return visibleIssues.filter((issue) => matchingIds.has(issue.id));
    },
    [baseIssues, boardViewState.query, effectiveBoardQuery, isPhone, visibleIssues],
  );
  const [backlogVisibleIssues, setBacklogVisibleIssues] = useState<IssueSummary[]>([]);
  const boardVisibleIssues = useMemo(
    () => isBacklogView ? backlogVisibleIssues : applyBoardViewState(serverFilteredIssues, { ...boardViewState, assigneeIds: pickedPeople, ...(looksLikeIql(boardViewState.query) ? { query: '' } : {}) }, users),
    [isBacklogView, backlogVisibleIssues, serverFilteredIssues, boardViewState, pickedPeople, users],
  );
  const boardViewTokens = useMemo(
    () => buildBoardViewSummary(boardViewState, selectedTeam, users, labels),
    [boardViewState, labels, selectedTeam, users, locale],
  );

  const visibleIssuesRef = useRef<IssueSummary[]>(visibleIssues);
  visibleIssuesRef.current = visibleIssues;
  const refetchRef = useRef<typeof refetch | undefined>(refetch);
  refetchRef.current = refetch;
  const baseIssuesRef = useRef<IssueSummary[]>(baseIssues);
  baseIssuesRef.current = baseIssues;
  const statusUndoApplyRef = useRef<StatusUndoApply>(async () => ({ applied: [], conflicts: [] }));
  statusUndoApplyRef.current = async (changes) => {
    const applied: StatusUndoApplied[] = [];
    const conflicts: string[] = [];
    const returnedIssues = await Promise.all(
      changes.map(async (change) => {
        try {
          const result = await runIssueUpdate({
            variables: {
              id: change.issueId,
              input: {
                expectedRevision: change.expectedRevision,
                stateId: change.stateId,
              },
            },
          });
          const issue = result.data?.issueUpdate.issue ?? null;
          if (!result.data?.issueUpdate.success || !issue) {
            conflicts.push(change.identifier);
            return null;
          }
          applied.push({ issueId: issue.id, revision: issue.revision, stateId: issue.state.id });
          return issue;
        } catch {
          conflicts.push(change.identifier);
          return null;
        }
      }),
    );

    setIssueOverrides((currentOverrides) => {
      let nextOverrides = currentOverrides;
      for (const issue of returnedIssues) {
        if (!issue) {
          continue;
        }
        const previous = nextOverrides[issue.id] ?? visibleIssues.find((item) => item.id === issue.id);
        if (!previous) {
          continue;
        }
        nextOverrides = replaceIssueOverride(
          nextOverrides,
          issue.id,
          mergeIssueWithPreservedComments(previous, issue),
        );
      }
      return nextOverrides;
    });

    const issueIds = changes.map((change) => change.issueId);
    setSelectedIssueIds(issueIds);
    setFocusedIssueId(issueIds[0] ?? null);
    setCollapsedColumns((current) => {
      const next = { ...current };
      for (const change of changes) {
        for (const stateId of change.revealStateIds) {
          next[stateId] = false;
        }
      }
      return next;
    });
    if (isBacklogView) {
      const teamQuery = selectedTeam ? `?team=${encodeURIComponent(selectedTeam.key)}` : '';
      navigate(`/${teamQuery}`, { state: { selectIssueIds: issueIds } });
    }
    return { applied, conflicts };
  };

  useEffect(() => registerStatusUndoApply((changes) => statusUndoApplyRef.current(changes)), []);

  // Names for undo toasts, resolved when the gesture is recorded.
  const fieldNames = {
    stateName: (id: string) => selectedTeam?.states.nodes.find((state) => state.id === id)?.name,
    userName: (id: string | null) => (id ? users.find((user) => user.id === id)?.name ?? undefined : undefined),
    labelNames: (ids: string[]) => labels.filter((label) => ids.includes(label.id)).map((label) => label.name),
  };

  /** One bulk gesture is one undo entry: a change per issue the server accepted (INV-839). */
  function bulkFieldChanges(
    issuesToUpdate: IssueSummary[],
    results: PromiseSettledResult<{ data?: IssueUpdateMutationData | null | undefined }>[],
    previousIssuesById: Map<string, IssueSummary>,
    patch?: Omit<IssueUpdateMutationVariables['input'], 'expectedRevision'>,
  ): FieldUndoChange[] {
    return results.flatMap((result, index) => {
      const issue = issuesToUpdate[index];
      if (!issue || result.status !== 'fulfilled') return [];
      const returned = result.value.data?.issueUpdate.success ? result.value.data.issueUpdate.issue : null;
      if (!returned) return [];
      const previous = previousIssuesById.get(issue.id) ?? issue;
      const after = patch ?? { labelIds: returned.labels.nodes.map((label) => label.id) };
      const change = fieldChange(previous, after, returned.revision, fieldNames);
      return change ? [change] : [];
    });
  }

  // An undo/redo posted a comment again or deleted one: reflect it on the card.
  useEffect(() => {
    const onComments = (event: Event) => {
      const detail = (event as CustomEvent<CommentsChangedDetail>).detail;
      if (!detail) return;
      setIssueOverrides((currentOverrides) => {
        const currentIssue = currentOverrides[detail.issueId] ?? visibleIssuesRef.current.find((item) => item.id === detail.issueId);
        if (!currentIssue) return currentOverrides;
        const nodes = detail.posted
          ? [...currentIssue.comments.nodes.filter((comment) => comment.id !== detail.posted?.id), detail.posted]
          : currentIssue.comments.nodes.filter((comment) => comment.id !== detail.deletedCommentId);
        return replaceIssueOverride(currentOverrides, detail.issueId, { ...currentIssue, comments: { nodes } });
      });
    };
    window.addEventListener(COMMENTS_CHANGED_EVENT, onComments);
    return () => window.removeEventListener(COMMENTS_CHANGED_EVENT, onComments);
  }, []);

  // An undo/redo rewrote issues on the server: show those versions and select them.
  useEffect(() => {
    const onApplied = (event: Event) => {
      const detail = (event as CustomEvent<IssueUndoAppliedDetail>).detail;
      if (!detail) return;
      if (detail.revealStateIds?.length) {
        setCollapsedColumns((current) => {
          const next = { ...current };
          for (const id of detail.revealStateIds!) next[id] = false;
          return next;
        });
        setSelectedIssueIds(detail.issueIds);
        setFocusedIssueId(detail.issueIds[0] ?? null);
      }
      const deletedIds = detail.deletedIds ?? [];
      if (deletedIds.length > 0) {
        setDeletedIssueIds((current) => [...new Set([...current, ...deletedIds])]);
        setIssueOverrides((current) => deletedIds.reduce((next, id) => replaceIssueOverride(next, id, null), current));
        setCreatedIssues((current) => current.filter((issue) => !deletedIds.includes(issue.id)));
        setSelectedIssueIds((current) => current.filter((id) => !deletedIds.includes(id)));
      }
      if (!detail.issues.length) {
        // A decision taken back (a commit, a decline) changes which work the board holds.
        if (!deletedIds.length) void refetchRef.current?.();
        return;
      }
      // A restored issue is no longer deleted on this board; a server-filtered
      // board only admits ids the query returned, so ask again.
      setDeletedIssueIds((current) => current.filter((id) => !detail.issues.some((issue) => issue.id === id)));
      void refetchRef.current?.();
      // A restored issue is no longer deleted on this board; one the query never
      // returned (created this session, undone, redone) shows as created.
      setDeletedIssueIds((current) => current.filter((id) => !detail.issues.some((issue) => issue.id === id)));
      setCreatedIssues((current) => {
        const missing = detail.issues.filter((issue) => !baseIssuesRef.current.some((base) => base.id === issue.id) && !current.some((item) => item.id === issue.id));
        return missing.length ? [...missing, ...current] : current;
      });
      setIssueOverrides((currentOverrides) => {
        let nextOverrides = currentOverrides;
        for (const issue of detail.issues) {
          const previous = nextOverrides[issue.id] ?? visibleIssuesRef.current.find((item) => item.id === issue.id);
          nextOverrides = replaceIssueOverride(nextOverrides, issue.id, previous ? mergeIssueWithPreservedComments(previous, issue) : issue);
        }
        return nextOverrides;
      });
      if (!detail.revealStateIds?.length) {
        setSelectedIssueIds(detail.issues.map((issue) => issue.id));
        setFocusedIssueId(detail.issues[0]?.id ?? null);
      }
    };
    window.addEventListener(ISSUE_UNDO_APPLIED_EVENT, onApplied);
    return () => window.removeEventListener(ISSUE_UNDO_APPLIED_EVENT, onApplied);
  }, []);

  useEffect(() => {
    const state = location.state as { selectIssueIds?: unknown } | null;
    const issueIds = state && Array.isArray(state.selectIssueIds)
      ? state.selectIssueIds.filter((issueId): issueId is string => typeof issueId === 'string')
      : [];
    if (issueIds.length === 0) {
      return;
    }
    setSelectedIssueIds(issueIds);
    setFocusedIssueId(issueIds[0] ?? null);
    navigate(`${location.pathname}${location.search}`, { replace: true, state: {} });
  }, [location.pathname, location.search, location.state, navigate]);

  useEffect(() => {
    if (visibleIssues.length === 0) {
      return;
    }

    writeStoredShellIssues(visibleIssues);
  }, [visibleIssues]);

  useEffect(() => {
    if (!isTeamSwitching) {
      return;
    }

    setSelectedIssueId(null);
    setFocusedIssueId(null);
    setSelectedIssueIds([]);
    setBulkTargetStateId('');
    setBulkAssigneeId('');
    setBulkLabelId('');
    setBulkRemoveLabelId('');
    setActiveIssueId(null);
    setIsCreateOpen(false);
    setDragPreviewStateId(null);
    setDragOriginStateId(null);
    setMutationError(null);
  }, [isTeamSwitching]);

  // Report bug and Report incident have no button on a phone's Work page: they are on More.
  const canReport = selectedTeam?.viewerCanWrite;
  useEffect(() => {
    const report = (location.state as { openReport?: unknown } | null)?.openReport;
    if (!report || canReport === undefined) return;
    if (canReport) {
      if (report === 'bug' && isPhone) {
        setPhoneAsk({ form: 'bug', replace: true, context: null, title: '' });
        return;
      }
      if (report === 'bug') setIsReportBugOpen(true);
      if (report === 'incident') setIsReportIncidentOpen(true);
    } else {
      refuseReadOnlyRef.current();
    }
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: {} });
  }, [canReport, isPhone, location.pathname, location.search, location.state, navigate]);

  useEffect(() => {
    function handleOpenCreateIssue(event: Event) {
      event.preventDefault();
      const detail = (event as CustomEvent<{ placement?: CreatePlacement; title?: string } | null>).detail;
      openCreateDialogRef.current(detail?.placement ?? null, detail?.title ?? '');
    }

    if (
      !isBacklogView &&
      location.state &&
      typeof location.state === 'object' &&
      'openCreateIssue' in location.state &&
      location.state.openCreateIssue
    ) {
      const state = location.state as { createPlacement?: CreatePlacement };
      const opened = openCreateDialogRef.current(state.createPlacement ?? null, '', true);
      // On a phone its own address takes the place of this one.
      if (!opened || !isPhone) navigate({ pathname: location.pathname, search: location.search }, {
        replace: true,
        state: {},
      });
    }

    window.addEventListener(OPEN_CREATE_ISSUE_EVENT, handleOpenCreateIssue as EventListener);

    return () => {
      window.removeEventListener(OPEN_CREATE_ISSUE_EVENT, handleOpenCreateIssue as EventListener);
    };
  }, [isBacklogView, isPhone, location.pathname, location.search, location.state, navigate]);

  useEffect(() => {
    const visibleIssueIds = new Set(boardVisibleIssues.map((issue) => issue.id));

    setSelectedIssueIds((currentIssueIds) =>
      {
        const nextIssueIds = currentIssueIds.filter((issueId) => visibleIssueIds.has(issueId));

        return nextIssueIds.length === currentIssueIds.length &&
          nextIssueIds.every((issueId, index) => issueId === currentIssueIds[index])
          ? currentIssueIds
          : nextIssueIds;
      },
    );
    setFocusedIssueId((currentIssueId) =>
      {
        const nextIssueId =
          currentIssueId && visibleIssueIds.has(currentIssueId)
            ? currentIssueId
            : boardVisibleIssues[0]?.id ?? null;

        return currentIssueId === nextIssueId ? currentIssueId : nextIssueId;
      },
    );
  }, [boardVisibleIssues]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target;

      const isTypingField =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.getAttribute('contenteditable') === 'true');

      if (isTypingField || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (isSlashKey(event)) {
        event.preventDefault();
        // The search box only exists while the bar is open: open it first (INV-1086).
        if (boardSearchInputRef.current) {
          boardSearchInputRef.current.focus();
          boardSearchInputRef.current.select();
        } else if (!isBacklogView) {
          pendingSearchFocusRef.current = true;
          setFilterBarVisible(true);
        }
        return;
      }

      if (!isBacklogView && event.key.toLowerCase() === 'f' && !isGotoChordPending() && !event.defaultPrevented) {
        event.preventDefault();
        if (event.shiftKey) clearAllFiltersRef.current();
        else setFilterBarVisible((visible) => !visible);
        return;
      }

      // A digit typed on the board starts a search by issue number (INV-608):
      // the filter bar opens with that digit and the caret after it, so the
      // rest of the number just keeps typing.
      if (/^[0-9]$/.test(event.key) && !isBacklogView) {
        event.preventDefault();
        pendingSearchFocusRef.current = true;
        setFilterBarVisible(true);
        writeBoardQuery(event.key, true);
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isBacklogView, writeBoardQuery]);

  useEffect(() => {
    if (!pendingSearchFocusRef.current || !filterBarVisible) {
      return;
    }
    const input = boardSearchInputRef.current;
    if (!input) {
      return;
    }
    pendingSearchFocusRef.current = false;
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }, [filterBarVisible, boardViewState.query]);

  useEffect(() => {
    if (!selectedTeam || collapsedColumnsInitialized.current) {
      return;
    }
    collapsedColumnsInitialized.current = true;
    const stored = collapsedColumns;
    const hasAnyStored = selectedTeam.states.nodes.some((s) => s.id in stored);
    if (hasAnyStored) {
      return;
    }
    const defaults: Record<string, boolean> = {};
    for (const state of selectedTeam.states.nodes) {
      if (state.type === 'COMPLETED' || state.type === 'CANCELED') {
        defaults[state.id] = true;
      }
    }
    if (Object.keys(defaults).length > 0) {
      setCollapsedColumns((prev) => ({ ...prev, ...defaults }));
    }
  }, [selectedTeam, collapsedColumns]);

  useEffect(() => {
    try {
      localStorage.setItem('involute:collapsed-columns', JSON.stringify(collapsedColumns));
    } catch { /* ignore */ }
  }, [collapsedColumns]);

  const toggleColumnCollapse = useCallback((stateId: string) => {
    setCollapsedColumns((prev) => ({ ...prev, [stateId]: !prev[stateId] }));
  }, []);

  const columns = useMemo(() => getBoardColumns(selectedTeam, visibleIssues), [selectedTeam, visibleIssues, locale]);
  // Preview only in the rendered columns and lists. Writing the hover into issueOverrides
  // would hide the source state from recordMove when the card is dropped (INV-3306).
  const previewIssues = useMemo(() => {
    const preview = dragPreviewStateId && selectedTeam?.states.nodes.find((state) => state.id === dragPreviewStateId);
    return activeIssueId && preview
      ? moveIssueToState(boardVisibleIssues, activeIssueId, preview)
      : boardVisibleIssues;
  }, [activeIssueId, boardVisibleIssues, dragPreviewStateId, selectedTeam]);
  const issuesByState = useMemo(() => groupIssuesByState(previewIssues, columns), [previewIssues, columns]);
  // Searchable list / yes-no / person fields the board can group by (INV-1505).
  const { data: boardFieldsData } = useQuery<{ applicableFieldDefinitions: FieldDefinitionSummary[] }, { teamId: string }>(BOARD_FIELDS_QUERY, {
    variables: { teamId: selectedTeam?.id ?? '' },
    skip: !selectedTeam?.id,
  });
  const groupFields = useMemo(() => groupableFields(boardFieldsData?.applicableFieldDefinitions ?? []), [boardFieldsData]);
  const issueGroups = useMemo(
    () => groupIssuesBy(previewIssues, boardViewState.groupBy, selectedTeam, users, labels, groupFields),
    [previewIssues, boardViewState.groupBy, selectedTeam, users, labels, groupFields, locale],
  );
  const activeIssue = useMemo(
    () => visibleIssues.find((issue) => issue.id === activeIssueId) ?? null,
    [activeIssueId, visibleIssues],
  );
  const selectedIssue = useMemo(
    () => visibleIssues.find((issue) => issue.id === selectedIssueId) ?? null,
    [selectedIssueId, visibleIssues],
  );
  const phoneIssues = useMemo(
    () => (phoneStatusId ? [...(issuesByState[phoneStatusId] ?? EMPTY_ISSUES)].sort(byPriority) : EMPTY_ISSUES),
    [issuesByState, phoneStatusId],
  );
  // Previous and next in the drawer follow the list the person sees.
  const steppedIssues = isPhone ? phoneIssues : boardVisibleIssues;
  const selectedBoardIssueIndex = useMemo(
    () => steppedIssues.findIndex((issue) => issue.id === selectedIssueId),
    [steppedIssues, selectedIssueId],
  );
  const previousBoardIssue =
    selectedBoardIssueIndex > 0 ? steppedIssues[selectedBoardIssueIndex - 1] ?? null : null;
  const nextBoardIssue =
    selectedBoardIssueIndex >= 0 ? steppedIssues[selectedBoardIssueIndex + 1] ?? null : null;
  // On a phone the issue stays open when a change takes it out of the filter.
  const phoneIssueRef = linkedIssueRef ?? selectedIssueId;
  const hasMoreIssues = !isTeamSwitching && (queryData?.issues.pageInfo.hasNextPage ?? false);

  // A column only holds what the board has loaded (200 at a time). The board
  // query also returns how many each state really has under the same filter,
  // so a column never looks empty while its items are on a later page (INV-1516).
  const loadedByState = useMemo(() => {
    const loaded: Record<string, number> = {};
    for (const issue of baseIssues) loaded[issue.state.id] = (loaded[issue.state.id] ?? 0) + 1;
    return loaded;
  }, [baseIssues]);


  // One click shows the rest of this column (up to a server page), and stays shown (INV-1539).
  function loadColumn(stateId: string) {
    setColumnLoads((current) => {
      const next = { ...current, [stateId]: nextColumnLoad(loadedByState[stateId] ?? 0, unloadedByState[stateId] ?? 0) };
      writeColumnLoads(next);
      return next;
    });
  }

  // The phone's list is in order of priority, so it needs the whole status, not only
  // what changed lately: open work loads by itself up to a few pages, finished work one.
  const phoneStatusUnloaded = !isPhone || isTeamSwitching || !phoneStatusId ? 0 : unloadedByState[phoneStatusId] ?? 0;
  const phoneStatusType = phoneTeam?.states.nodes.find((state) => state.id === phoneStatusId)?.type;
  const phoneStatusPages = phoneStatusType === 'COMPLETED' || phoneStatusType === 'CANCELED' ? 1 : 3;
  useEffect(() => {
    if (!phoneStatusId || phoneStatusUnloaded === 0) return;
    const wanted = phoneStatusPages * COLUMN_PAGE_SIZE;
    setColumnLoads((current) => ((current[phoneStatusId] ?? 0) >= wanted ? current : { ...current, [phoneStatusId]: wanted }));
  }, [phoneStatusId, phoneStatusPages, phoneStatusUnloaded]);

  // The status in the address, picked here or named by a link, is the one the tab comes back to.
  const phoneTeamKey = isTeamSwitching ? null : phoneTeam?.key ?? null;
  useEffect(() => {
    if (urlStatus && phoneTeamKey && phoneStatusId) storePhoneStatus(phoneTeamKey, phoneStatusId);
  }, [phoneStatusId, phoneTeamKey, urlStatus]);

  function pickPhoneStatus(stateId: string) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set(PHONE_STATUS_PARAM, stateId);
        return next;
      },
      { replace: true, state: location.state as unknown },
    );
  }

  const filterSearch = location.search;
  useEffect(() => {
    if (isPhone) rememberPhoneFilters(filterSearch);
  }, [isPhone, filterSearch]);

  // "Assigned to me" and the people in the filter sheet are one choice on a phone:
  // the address's owner (a link to one's own work) or people picked before, never both.
  const onlyMe = phoneOwner === 'me' || (viewerId !== null && pickedPeople.length === 1 && pickedPeople[0] === viewerId);
  const phoneAssignees = phoneOwner === 'none' ? ['unassigned'] : onlyMe && viewerId ? [viewerId] : pickedPeople;

  function setPhoneFilters(patch: Partial<WorkFilters>) {
    setActiveSavedBoardViewId('');
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        writeWorkFilters(next, { ...readWorkFilters(prev), ...patch });
        return next;
      },
      { replace: true },
    );
  }

  /** The people chosen, and whatever else changes with them: the address takes one update at a time. */
  function setPhoneAssignees(ids: string[], patch: Partial<WorkFilters> = {}) {
    const mine = viewerId !== null && ids.length === 1 && ids[0] === viewerId;
    setBoardViewState((current) => ({ ...current, assigneeIds: mine ? [] : ids }));
    setPhoneFilters({ ...patch, owner: mine ? 'me' : '' });
  }

  async function changePhoneStatus(issue: IssueSummary, stateId: string) {
    // As it stands now: a change may have arrived while the sheet was open.
    await persistStateChange(visibleIssuesRef.current.find((candidate) => candidate.id === issue.id) ?? issue, stateId).catch(() => undefined);
  }

  useEffect(() => {
    if (!selectedIssueId || isBacklogView) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target;

      const isTypingField =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.getAttribute('contenteditable') === 'true');

      if (isTypingField || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if ((event.key === '[' || event.key === 'ArrowLeft') && previousBoardIssue) {
        event.preventDefault();
        openIssue(previousBoardIssue);
        return;
      }

      if ((event.key === ']' || event.key === 'ArrowRight') && nextBoardIssue) {
        event.preventDefault();
        openIssue(nextBoardIssue);
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isBacklogView, nextBoardIssue, previousBoardIssue, selectedIssueId]);

  const sensors = useSensors(
    useSensor(MousePointerSensor, { activationConstraint: { distance: DND_ACTIVATION_DISTANCE } }),
    useSensor(MouseSensor, { activationConstraint: { distance: DND_ACTIVATION_DISTANCE } }),
    useSensor(TouchSensor, { activationConstraint: DND_TOUCH_HOLD }),
  );

  async function handleLoadMoreIssues() {
    if (isTeamSwitching) {
      return;
    }

    const pageInfo = queryData?.issues.pageInfo;

    if (!pageInfo?.hasNextPage || !pageInfo.endCursor || isLoadingMoreIssues) {
      return;
    }

    setLoadMoreIssuesError(null);
    setIsLoadingMoreIssues(true);

    try {
      // Items changed after the board loaded sit above the cursor now; fetch them first (INV-1526).
      const since = newestUpdatedAt(queryData?.issues.nodes ?? []);
      if (since) {
        await fetchMore({
          variables: { ...boardQueryVariables, filter: { ...boardQueryVariables.filter, updatedAt: { gte: since } } },
          updateQuery: (previousResult, { fetchMoreResult }) => mergeChangedBoardIssues(previousResult, fetchMoreResult),
        });
      }
      await fetchMore({
        variables: {
          ...boardQueryVariables,
          after: pageInfo.endCursor,
        },
        updateQuery: (previousResult, { fetchMoreResult }) =>
          mergeBoardPageQueryResults(previousResult, fetchMoreResult),
      });
    } catch {
      setLoadMoreIssuesError(t('board.page.loadMoreFailed'));
    } finally {
      setIsLoadingMoreIssues(false);
    }
  }

  function toggleIssueSelection(issue: IssueSummary) {
    setFocusedIssueId(issue.id);
    setSelectedIssueIds((currentIssueIds) =>
      currentIssueIds.includes(issue.id)
        ? currentIssueIds.filter((issueId) => issueId !== issue.id)
        : [...currentIssueIds, issue.id],
    );
  }

  function showCreatedIssue(issue: IssueSummary) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete(PHONE_FORM_PARAM);
        next.set('issue', issue.identifier);
        next.set(PHONE_STATUS_PARAM, issue.state.id);
        return next;
      },
      { replace: true },
    );
  }

  function openIssue(issue: IssueSummary) {
    setMutationError(null);
    setFocusedIssueId(issue.id);
    setSelectedIssueId(issue.id);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('issue', issue.identifier);
        return next;
      },
      { replace: false },
    );
  }

  function selectAllVisibleIssues() {
    setSelectedIssueIds(boardVisibleIssues.map((issue) => issue.id));
  }

  /**
   * One keyboard gesture over several issues (INV-1087): each write is the
   * same guarded issueUpdate the drawer uses, and the whole gesture is one
   * entry on the undo stack.
   */
  async function applyFieldToIssues(
    ids: string[],
    patchFor: (issue: IssueSummary) => Omit<IssueUpdateMutationVariables['input'], 'expectedRevision'> | null,
    optimistic: (issue: IssueSummary) => IssueSummary,
  ) {
    const targets = ids
      .map((id) => issueOverrides[id] ?? boardVisibleIssues.find((issue) => issue.id === id))
      .filter((issue): issue is IssueSummary => Boolean(issue));
    const results = await Promise.all(targets.map(async (issue) => {
      const patch = patchFor(issue);
      if (!patch) return null;
      const updated = await persistIssueUpdate(issue, patch, optimistic, false).catch(() => null);
      return updated ? fieldChange(issue, patch, updated.revision, fieldNames) : null;
    }));
    recordFieldGesture(results.filter((change): change is FieldUndoChange => Boolean(change)));
  }

  function pickerOptions(kind: 'state' | 'priority' | 'assignee' | 'label', ids: string[]): QuickPickerOption[] {
    const targets = ids.map((id) => boardVisibleIssues.find((issue) => issue.id === id)).filter((issue): issue is IssueSummary => Boolean(issue));
    const all = <T,>(predicate: (issue: IssueSummary) => T) => targets.length > 0 && targets.every((issue) => predicate(issue));
    if (kind === 'state') return (selectedTeam?.states.nodes ?? []).map((state) => ({ id: state.id, label: stateLabel(state), checked: all((issue) => issue.state.id === state.id) }));
    if (kind === 'priority') return [1, 2, 3, 4, 0].map((value) => ({ id: String(value), label: priorityLabel(value), hotkey: String(value), checked: all((issue) => issue.priority === value) }));
    if (kind === 'assignee') return [{ id: 'unassigned', label: t('assignee.unassigned'), checked: all((issue) => !issue.assignee) }, ...users.map((user) => ({ id: user.id, label: user.name ?? user.email ?? user.id, checked: all((issue) => issue.assignee?.id === user.id) }))];
    return labels.map((label) => ({ id: label.id, label: label.name, checked: all((issue) => issue.labels.nodes.some((item) => item.id === label.id)) }));
  }

  function applyPick(kind: 'state' | 'priority' | 'assignee' | 'label', ids: string[], option: QuickPickerOption) {
    if (kind === 'state') {
      const state = selectedTeam?.states.nodes.find((item) => item.id === option.id);
      if (!state) return;
      void (async () => {
        const moving = ids
          .map((id) => boardVisibleIssues.find((issue) => issue.id === id))
          .filter((issue): issue is IssueSummary => Boolean(issue) && issue?.state.id !== state.id);
        const closing = cancelingIssues(state, moving);
        const close = closing.length ? await askToCancel(closing) : {};
        if (!close) return;
        if (state.type === 'CANCELED' && ids.length > 1) {
          await applyBulkStateChange(state.id, moving, close);
          return;
        }
        await applyFieldToIssues(ids, (issue) => (issue.state.id === state.id ? null : { stateId: state.id, ...close[issue.id] }), (issue) => ({ ...issue, state }));
      })();
      return;
    }
    if (kind === 'priority') {
      const priority = Number(option.id);
      void applyFieldToIssues(ids, (issue) => (issue.priority === priority ? null : { priority }), (issue) => ({ ...issue, priority }));
      return;
    }
    if (kind === 'assignee') {
      const assigneeId = option.id === 'unassigned' ? null : option.id;
      const assignee = assigneeId ? users.find((user) => user.id === assigneeId) ?? null : null;
      void applyFieldToIssues(ids, (issue) => ((issue.assignee?.id ?? null) === assigneeId ? null : { assigneeId }), (issue) => ({ ...issue, assignee }));
      return;
    }
    // A label toggles: off when every target has it, otherwise on for all.
    const label = labels.find((item) => item.id === option.id);
    if (!label) return;
    const remove = Boolean(option.checked);
    void applyFieldToIssues(
      ids,
      (issue) => {
        const has = issue.labels.nodes.some((item) => item.id === label.id);
        if (remove ? !has : has) return null;
        const next = remove ? issue.labels.nodes.filter((item) => item.id !== label.id) : [...issue.labels.nodes, label];
        return { labelIds: next.map((item) => item.id) };
      },
      (issue) => ({ ...issue, labels: { nodes: remove ? issue.labels.nodes.filter((item) => item.id !== label.id) : [...issue.labels.nodes, label] } }),
    );
  }

  async function applyBulkStateChange(targetStateId = bulkTargetStateId, moving?: IssueSummary[], confirmed?: Record<string, CloseReason>): Promise<string[] | undefined> {
    if (refuseReadOnly()) return undefined;
    if (!targetStateId) {
      return;
    }

    const targetState =
      selectedTeam?.states.nodes.find((state) => state.id === targetStateId) ?? null;

    if (!targetState) {
      return;
    }

    const selectedIssueIdSet = new Set(selectedIssueIds);
    const requested = (moving ?? boardVisibleIssues.filter((issue) => selectedIssueIdSet.has(issue.id))).filter(
      (issue) => issue.state.id !== targetStateId,
    );

    if (requested.length === 0) {
      return [];
    }
    const closing = cancelingIssues(targetState, requested);
    const close = confirmed ?? (closing.length ? await askToCancel(closing) : {});
    if (!close) {
      return;
    }
    const skipped: string[] = [];
    const issuesToUpdate = requested.filter((issue) => {
      if (targetState.type !== 'CANCELED') return true;
      if (issue.claim && new Date(issue.claim.leaseUntil).getTime() > Date.now()) {
        skipped.push(t('board.bulk.skipped', { identifier: issue.identifier, reason: t('board.bulk.reasonActiveClaim') }));
        return false;
      }
      if (issue.state.type !== 'CANCELED' && !close[issue.id]) {
        skipped.push(t('board.bulk.skipped', { identifier: issue.identifier, reason: t('board.bulk.reasonNeedsReason') }));
        return false;
      }
      return true;
    });

    const previousIssuesById = new Map(
      issuesToUpdate.map((issue) => [issue.id, issue]),
    );
    const optimisticIssuesById = new Map(
      issuesToUpdate.map((issue) => [issue.id, { ...issue, state: targetState }]),
    );

    setMutationError(null);
    setIsSavingState(true);

    setIssueOverrides((currentOverrides) => {
      let nextOverrides = currentOverrides;

      for (const [issueId, optimisticIssue] of optimisticIssuesById) {
        nextOverrides = replaceIssueOverride(nextOverrides, issueId, optimisticIssue);
      }

      return nextOverrides;
    });

    const results = await Promise.allSettled(
      issuesToUpdate.map((issue) =>
        runIssueUpdate({
          variables: {
            id: issue.id,
            input: {
              expectedRevision: issue.revision,
              stateId: targetStateId,
              ...close[issue.id],
            },
          },
        }),
      ),
    );

    const undoChanges: StatusUndoChange[] = [];
    const returnedById = new Map<string, IssueSummary>();

    results.forEach((result, index) => {
      const issue = issuesToUpdate[index]!;
      const previousIssue = previousIssuesById.get(issue.id) ?? issue;
      if (
        result.status === 'fulfilled' &&
        result.value.data?.issueUpdate.success &&
        result.value.data.issueUpdate.issue
      ) {
        const returnedIssue = result.value.data.issueUpdate.issue;
        returnedById.set(issue.id, returnedIssue);
        undoChanges.push({
          issueId: issue.id,
          identifier: issue.identifier,
          stateId: targetState.id,
          stateName: targetState.name,
          previousStateId: previousIssue.state.id,
          previousStateName: previousIssue.state.name,
          revision: returnedIssue.revision,
        });
        return;
      }
      skipped.push(t('board.bulk.skipped', { identifier: issue.identifier, reason: result.status === 'fulfilled' ? (result.value.data?.issueUpdate.message ?? t('board.bulk.reasonUpdateRefused')) : t('board.bulk.reasonCouldNotSave') }));
    });

    setIssueOverrides((currentOverrides) => {
      let nextOverrides = currentOverrides;

      results.forEach((result, index) => {
        const issue = issuesToUpdate[index]!;
        const previousIssue = previousIssuesById.get(issue.id) ?? issue;
        const optimisticIssue = optimisticIssuesById.get(issue.id) ?? issue;
        const returnedIssue = returnedById.get(issue.id);

        if (returnedIssue) {
          const currentIssue = nextOverrides[issue.id] ?? optimisticIssue;
          nextOverrides = replaceIssueOverride(
            nextOverrides,
            issue.id,
            mergeIssueWithPreservedComments(currentIssue, returnedIssue),
          );
          return;
        }

        nextOverrides = replaceIssueOverride(nextOverrides, issue.id, previousIssue);
      });

      return nextOverrides;
    });

    if (targetState.type === 'CANCELED') {
      // Retain each item's close payload for redo as well as its prior state
      // for undo. Reopening clears resolution, so a state-only redo is refused.
      recordFieldGesture(undoChanges.flatMap((change) => {
        const previous = previousIssuesById.get(change.issueId)!;
        const field = fieldChange(previous, { stateId: targetStateId, ...close[change.issueId] }, change.revision, fieldNames);
        return field ? [field] : [];
      }));
    } else {
      recordStatusGesture(undoChanges);
    }

    setIsSavingState(false);
    setSelectedIssueIds([]);
    setBulkTargetStateId('');

    if (skipped.length > 0) {
      setMutationError(t('board.bulk.keptOpen', { items: skipped.join('; ') }));
    }
    return requested.filter((issue) => !returnedById.has(issue.id)).map((issue) => issue.id);
  }

  async function applyBulkAssigneeChange() {
    if (!bulkAssigneeId) {
      return;
    }

    const nextAssigneeId = bulkAssigneeId === 'unassigned' ? null : bulkAssigneeId;
    const nextAssignee = nextAssigneeId ? users.find((user) => user.id === nextAssigneeId) ?? null : null;
    const selectedIssueIdSet = new Set(selectedIssueIds);
    const issuesToUpdate = boardVisibleIssues.filter(
      (issue) => selectedIssueIdSet.has(issue.id) && (issue.assignee?.id ?? null) !== nextAssigneeId,
    );

    if (issuesToUpdate.length === 0) {
      return;
    }

    const previousIssuesById = new Map(
      issuesToUpdate.map((issue) => [issue.id, issueOverrides[issue.id] ?? issue]),
    );
    const optimisticIssuesById = new Map(
      issuesToUpdate.map((issue) => [
        issue.id,
        { ...(issueOverrides[issue.id] ?? issue), assignee: nextAssignee },
      ]),
    );

    setMutationError(null);
    setIsSavingState(true);

    setIssueOverrides((currentOverrides) => {
      let nextOverrides = currentOverrides;

      for (const [issueId, optimisticIssue] of optimisticIssuesById) {
        nextOverrides = replaceIssueOverride(nextOverrides, issueId, optimisticIssue);
      }

      return nextOverrides;
    });

    const results = await Promise.allSettled(
      issuesToUpdate.map((issue) =>
        runIssueUpdate({
          variables: {
            id: issue.id,
            input: {
              expectedRevision: issue.revision,
              assigneeId: nextAssigneeId,
            },
          },
        }),
      ),
    );

    let hadFailure = false;

    setIssueOverrides((currentOverrides) => {
      let nextOverrides = currentOverrides;

      results.forEach((result, index) => {
        const issue = issuesToUpdate[index]!;
        const previousIssue = previousIssuesById.get(issue.id) ?? issue;
        const optimisticIssue = optimisticIssuesById.get(issue.id) ?? issue;

        if (
          result.status === 'fulfilled' &&
          result.value.data?.issueUpdate.success &&
          result.value.data.issueUpdate.issue
        ) {
          const currentIssue = nextOverrides[issue.id] ?? optimisticIssue;
          nextOverrides = replaceIssueOverride(
            nextOverrides,
            issue.id,
            mergeIssueWithPreservedComments(currentIssue, result.value.data.issueUpdate.issue),
          );
          return;
        }

        hadFailure = true;
        nextOverrides = replaceIssueOverride(nextOverrides, issue.id, previousIssue);
      });

      return nextOverrides;
    });

    setIsSavingState(false);
    setBulkAssigneeId('');
    recordFieldGesture(bulkFieldChanges(issuesToUpdate, results, previousIssuesById, { assigneeId: nextAssigneeId }));

    if (hadFailure) {
      setMutationError(t('board.page.assigneesUpdateFailed'));
    }
  }

  async function applyBulkLabelAdd() {
    if (!bulkLabelId) {
      return;
    }

    const labelToAdd = labels.find((label) => label.id === bulkLabelId) ?? null;

    if (!labelToAdd) {
      return;
    }

    const selectedIssueIdSet = new Set(selectedIssueIds);
    const issuesToUpdate = boardVisibleIssues.filter(
      (issue) =>
        selectedIssueIdSet.has(issue.id) &&
        !issue.labels.nodes.some((label) => label.id === bulkLabelId),
    );

    if (issuesToUpdate.length === 0) {
      return;
    }

    const previousIssuesById = new Map(
      issuesToUpdate.map((issue) => [issue.id, issueOverrides[issue.id] ?? issue]),
    );
    const optimisticIssuesById = new Map(
      issuesToUpdate.map((issue) => {
        const currentIssue = issueOverrides[issue.id] ?? issue;

        return [
          issue.id,
          {
            ...currentIssue,
            labels: {
              nodes: [...currentIssue.labels.nodes, labelToAdd],
            },
          },
        ];
      }),
    );

    setMutationError(null);
    setIsSavingState(true);

    setIssueOverrides((currentOverrides) => {
      let nextOverrides = currentOverrides;

      for (const [issueId, optimisticIssue] of optimisticIssuesById) {
        nextOverrides = replaceIssueOverride(nextOverrides, issueId, optimisticIssue);
      }

      return nextOverrides;
    });

    const results = await Promise.allSettled(
      issuesToUpdate.map((issue) => {
        const labelIds = [...issue.labels.nodes.map((label) => label.id), bulkLabelId].sort();

        return runIssueUpdate({
          variables: {
            id: issue.id,
            input: {
              expectedRevision: issue.revision,
              labelIds,
            },
          },
        });
      }),
    );

    let hadFailure = false;

    setIssueOverrides((currentOverrides) => {
      let nextOverrides = currentOverrides;

      results.forEach((result, index) => {
        const issue = issuesToUpdate[index]!;
        const previousIssue = previousIssuesById.get(issue.id) ?? issue;
        const optimisticIssue = optimisticIssuesById.get(issue.id) ?? issue;

        if (
          result.status === 'fulfilled' &&
          result.value.data?.issueUpdate.success &&
          result.value.data.issueUpdate.issue
        ) {
          const currentIssue = nextOverrides[issue.id] ?? optimisticIssue;
          nextOverrides = replaceIssueOverride(
            nextOverrides,
            issue.id,
            mergeIssueWithPreservedComments(currentIssue, result.value.data.issueUpdate.issue),
          );
          return;
        }

        hadFailure = true;
        nextOverrides = replaceIssueOverride(nextOverrides, issue.id, previousIssue);
      });

      return nextOverrides;
    });

    setIsSavingState(false);
    setBulkLabelId('');
    recordFieldGesture(bulkFieldChanges(issuesToUpdate, results, previousIssuesById));

    if (hadFailure) {
      setMutationError(t('board.page.labelAddFailed'));
    }
  }

  async function applyBulkLabelRemove() {
    if (!bulkRemoveLabelId) {
      return;
    }

    const selectedIssueIdSet = new Set(selectedIssueIds);
    const issuesToUpdate = boardVisibleIssues.filter(
      (issue) =>
        selectedIssueIdSet.has(issue.id) &&
        issue.labels.nodes.some((label) => label.id === bulkRemoveLabelId),
    );

    if (issuesToUpdate.length === 0) {
      return;
    }

    const previousIssuesById = new Map(
      issuesToUpdate.map((issue) => [issue.id, issueOverrides[issue.id] ?? issue]),
    );
    const optimisticIssuesById = new Map(
      issuesToUpdate.map((issue) => {
        const currentIssue = issueOverrides[issue.id] ?? issue;

        return [
          issue.id,
          {
            ...currentIssue,
            labels: {
              nodes: currentIssue.labels.nodes.filter((label) => label.id !== bulkRemoveLabelId),
            },
          },
        ];
      }),
    );

    setMutationError(null);
    setIsSavingState(true);

    setIssueOverrides((currentOverrides) => {
      let nextOverrides = currentOverrides;

      for (const [issueId, optimisticIssue] of optimisticIssuesById) {
        nextOverrides = replaceIssueOverride(nextOverrides, issueId, optimisticIssue);
      }

      return nextOverrides;
    });

    const results = await Promise.allSettled(
      issuesToUpdate.map((issue) => {
        const labelIds = issue.labels.nodes
          .map((label) => label.id)
          .filter((labelId) => labelId !== bulkRemoveLabelId)
          .sort();

        return runIssueUpdate({
          variables: {
            id: issue.id,
            input: {
              expectedRevision: issue.revision,
              labelIds,
            },
          },
        });
      }),
    );

    let hadFailure = false;

    setIssueOverrides((currentOverrides) => {
      let nextOverrides = currentOverrides;

      results.forEach((result, index) => {
        const issue = issuesToUpdate[index]!;
        const previousIssue = previousIssuesById.get(issue.id) ?? issue;
        const optimisticIssue = optimisticIssuesById.get(issue.id) ?? issue;

        if (
          result.status === 'fulfilled' &&
          result.value.data?.issueUpdate.success &&
          result.value.data.issueUpdate.issue
        ) {
          const currentIssue = nextOverrides[issue.id] ?? optimisticIssue;
          nextOverrides = replaceIssueOverride(
            nextOverrides,
            issue.id,
            mergeIssueWithPreservedComments(currentIssue, result.value.data.issueUpdate.issue),
          );
          return;
        }

        hadFailure = true;
        nextOverrides = replaceIssueOverride(nextOverrides, issue.id, previousIssue);
      });

      return nextOverrides;
    });

    setIsSavingState(false);
    setBulkRemoveLabelId('');
    recordFieldGesture(bulkFieldChanges(issuesToUpdate, results, previousIssuesById));

    if (hadFailure) {
      setMutationError(t('board.page.labelRemoveFailed'));
    }
  }

  function toggleBoardFilterValue(key: 'assigneeIds' | 'labelIds' | 'stateIds', value: string) {
    setBoardViewState((currentState) => {
      const currentValues = currentState[key];

      return {
        ...currentState,
        [key]: currentValues.includes(value)
          ? currentValues.filter((entry) => entry !== value)
          : [...currentValues, value],
      };
    });
    setActiveSavedBoardViewId('');
  }

  clearAllFiltersRef.current = () => {
    resetBoardViewState();
    // One URL update for the project and the shared filters, so neither
    // write overwrites the other.
    setResolvedMapping(null);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('project');
        next.delete('query');
        for (const key of WORK_FILTER_KEYS) next.delete(key);
        return next;
      },
      { replace: true },
    );
    setBoardViewState((s) => ({ ...s, projectKey: null }));
  };

  function resetBoardViewState() {
    setBoardViewState(getDefaultBoardViewState());
    setActiveSavedBoardViewId('');
  }

  function clearBoardQuery() {
    writeBoardQuery('');
  }

  function removeBoardFilterToken(token: string) {
    if (token.startsWith('Query: ')) {
      clearBoardQuery();
      return;
    }

    if (token.startsWith('Assignee: ')) {
      const targetLabel = token.slice('Assignee: '.length);

      setBoardViewState((currentState) => ({
        ...currentState,
        assigneeIds: currentState.assigneeIds.filter((assigneeId) => {
          if (targetLabel === 'Unassigned') {
            return assigneeId !== 'unassigned';
          }

          const user = users.find((candidate) => candidate.id === assigneeId);
          return (user?.name ?? user?.email ?? assigneeId) !== targetLabel;
        }),
      }));
      setActiveSavedBoardViewId('');
      return;
    }

    if (token.startsWith('State: ')) {
      const targetStateName = token.slice('State: '.length);

      setBoardViewState((currentState) => ({
        ...currentState,
        stateIds: currentState.stateIds.filter((stateId) => {
          const state = selectedTeam?.states.nodes.find((candidate) => candidate.id === stateId);
          return (state?.name ?? stateId) !== targetStateName;
        }),
      }));
      setActiveSavedBoardViewId('');
      return;
    }

    if (token.startsWith('Label: ')) {
      const targetLabelName = token.slice('Label: '.length);

      setBoardViewState((currentState) => ({
        ...currentState,
        labelIds: currentState.labelIds.filter((labelId) => {
          const label = labels.find((candidate) => candidate.id === labelId);
          return (label?.name ?? labelId) !== targetLabelName;
        }),
      }));
      setActiveSavedBoardViewId('');
    }
  }

  function saveBoardView() {
    if (!activeTeamKey) {
      return;
    }

    const viewName = window.prompt(t('board.page.saveViewPrompt'), selectedTeam ? t('board.page.saveViewDefault', { team: selectedTeam.name }) : t('board.page.saveViewDefaultPlain'));
    const trimmedName = viewName?.trim();

    if (!trimmedName) {
      return;
    }

    const nextView: SavedBoardView = {
      id: createSavedBoardViewId(),
      name: trimmedName,
      state: boardViewState,
    };
    const nextSavedViews = [nextView, ...savedBoardViews].slice(0, 12);
    setSavedBoardViews(nextSavedViews);
    setActiveSavedBoardViewId(nextView.id);
    writeSavedBoardViews(activeTeamKey, nextSavedViews);
  }

  function loadBoardView(nextViewId: string) {
    setActiveSavedBoardViewId(nextViewId);

    if (!nextViewId) {
      const stored = readStoredBoardViewState(activeTeamKey);
      setBoardViewState(stored);
      replaceQueryParam(stored.query);
      return;
    }

    const nextView = savedBoardViews.find((view) => view.id === nextViewId);

    if (nextView) {
      setBoardViewState(nextView.state);
      replaceQueryParam(nextView.state.query);
    }
  }

  function deleteBoardView() {
    if (!activeTeamKey || !activeSavedBoardViewId) {
      return;
    }

    const nextSavedViews = savedBoardViews.filter((view) => view.id !== activeSavedBoardViewId);
    setSavedBoardViews(nextSavedViews);
    setActiveSavedBoardViewId('');
    writeSavedBoardViews(activeTeamKey, nextSavedViews);
  }

  async function persistIssueUpdate(
    issue: IssueSummary,
    input: IssueUpdateMutationVariables['input'],
    applyOptimisticIssue: (current: IssueSummary) => IssueSummary,
    // Drags record their own status entry; everything else is one field entry (INV-839).
    record = true,
  ): Promise<IssueSummary | null> {
    if (inFlightUpdatesRef.current.has(issue.id) || refuseReadOnly()) {
      return null;
    }
    inFlightUpdatesRef.current.add(issue.id);

    const previousOverride = issueOverrides[issue.id];
    const optimisticIssue = applyOptimisticIssue(issue);

    setMutationError(null);
    setIsSavingState(true);
    setIssueOverrides((currentOverrides) =>
      replaceIssueOverride(currentOverrides, issue.id, optimisticIssue),
    );

    try {
      const result = await runIssueUpdate({
        variables: {
          id: issue.id,
          input: { ...input, expectedRevision: issue.revision },
        },
      });

      if (!result.data?.issueUpdate.success || !result.data.issueUpdate.issue) {
        const refusal = result.data?.issueUpdate.message ?? null;
        const next = result.data?.issueUpdate.next ?? null;
        setShownRefusal(refusal && next ? { message: refusal, next } : null);
        throw new IssueUpdateRefused(refusal, next);
      }

      const returnedIssue = result.data.issueUpdate.issue;
      let merged = returnedIssue;

      setIssueOverrides((currentOverrides) => {
        const currentIssue = currentOverrides[issue.id] ?? optimisticIssue;
        merged = mergeIssueWithPreservedComments(currentIssue, returnedIssue);

        const baseIssue = baseIssues.find((b) => b.id === issue.id);
        if (baseIssue && areIssuesEquivalent(baseIssue, merged)) {
          return replaceIssueOverride(currentOverrides, issue.id, null);
        }

        return replaceIssueOverride(currentOverrides, issue.id, merged);
      });
      if (record) {
        const change = fieldChange(issue, input, returnedIssue.revision, fieldNames);
        if (change) recordFieldGesture([change]);
      }
      if ('parentId' in input) {
        // The work under it moved along, on the server: read it again, then let go of
        // the older copies this session holds of it.
        void Promise.resolve(refetch()).then(() => setIssueOverrides((current) =>
          Object.fromEntries(Object.entries(current).filter(([id]) => id === issue.id || inFlightUpdatesRef.current.has(id))),
        )).catch(() => undefined);
      }
      return merged;
    } catch (mutationIssue) {
      setIssueOverrides((currentOverrides) =>
        replaceIssueOverride(currentOverrides, issue.id, previousOverride ?? null),
      );
      setMutationError(changeErrorMessage(mutationIssue, t('board.page.saveChangesFailed')));
      void refetch();
      throw mutationIssue;
    } finally {
      inFlightUpdatesRef.current.delete(issue.id);
      setIsSavingState(false);
    }
  }

  async function persistStateChange(issue: IssueSummary, stateId: string) {
    const state = selectedTeam?.states.nodes.find((item) => item.id === stateId) ?? null;

    if (!state || issue.state.id === stateId) {
      return;
    }
    const closing = cancelingIssues(state, [issue]);
    const close = closing.length ? await askToCancel(closing) : {};
    if (!close) {
      return;
    }

    await persistIssueUpdate(issue, { stateId, ...close[issue.id] }, (current) => ({
      ...current,
      state,
    }));
  }

  /**
   * Moving work into a Canceled state asks why first (INV-1118). The items
   * this move would cancel (none when the target is not Canceled), checked
   * synchronously so ordinary moves save without waiting.
   */
  function cancelingIssues(target: { type: string }, moving: IssueSummary[]): IssueSummary[] {
    return target.type === 'CANCELED' ? moving.filter((issue) => issue.state.type !== 'CANCELED') : [];
  }

  /** The resolution (and reason) to send, or null when the person keeps the work open. */
  async function askToCancel(closing: IssueSummary[]): Promise<Record<string, CloseReason> | null> {
    if (closing.length > 1) return askBatchCloseReason(closing);
    const answer = await askCloseReason({
      title: closing.length === 1 ? t('close.title.one', { identifier: closing[0]!.identifier }) : t('close.batch.title', { count: closing.length }),
      needsReason: closing.some(isBugIssue),
      // An item replaced by other work arrives with its resolution and reason filled in (INV-1498).
      ...(closing.length === 1 && supersededPrefill(closing[0]!) ? { prefill: supersededPrefill(closing[0]!)! } : {}),
    });
    if (!answer) return null;
    return { [closing[0]!.id]: answer };
  }

  async function persistTitleChange(issue: IssueSummary, title: string) {
    if (issue.title === title) {
      return;
    }

    const saved = await persistIssueUpdate(issue, { title }, (current) => ({
      ...current,
      title,
    }));
    // Another save of this issue was still on its way, so this one was not sent.
    if (!saved) throw new IssueUpdateRefused(null);
  }

  async function persistDescriptionChange(issue: IssueSummary, description: string) {
    if ((issue.description ?? '') === description) {
      return;
    }

    const saved = await persistIssueUpdate(issue, { description }, (current) => ({
      ...current,
      description,
    }));
    if (!saved) throw new IssueUpdateRefused(null);
  }

  async function persistContractChange(issue: IssueSummary, changes: ContractValues) {
    const saved = await persistIssueUpdate(issue, changes, (current) => ({ ...current, ...changes }));
    if (!saved) throw new Error(t('common.mutation.contractNotSaved'));
  }

  async function persistLabelsChange(issue: IssueSummary, labelIds: string[]) {
    const nextLabels = labels.filter((label) => labelIds.includes(label.id));
    const currentLabelIds = issue.labels.nodes.map((label) => label.id).sort();
    const nextLabelIds = [...labelIds].sort();

    if (JSON.stringify(currentLabelIds) === JSON.stringify(nextLabelIds)) {
      return;
    }

    await persistIssueUpdate(issue, { labelIds }, (current) => ({
      ...current,
      labels: {
        nodes: nextLabels,
      },
    }));
  }

  async function persistStructureChange(issue: IssueSummary, update: StructureUpdate) {
    await persistIssueUpdate(issue, update, (current) => ({
      ...current,
      ...(update.priority !== undefined ? { priority: update.priority } : {}),
      ...(update.severity !== undefined ? { severity: update.severity } : {}),
      ...(update.reproducibility !== undefined ? { reproducibility: update.reproducibility } : {}),
      ...(update.foundInSha !== undefined ? { foundInSha: update.foundInSha } : {}),
      ...(update.kind ? { kind: update.kind } : {}),
    }));
  }

  async function persistFieldsChange(issue: IssueSummary, attributes: Record<string, FieldValue | null>) {
    await persistIssueUpdate(issue, { attributes }, (current) => {
      const next: Record<string, FieldValue> = { ...(current.attributes ?? {}) };
      for (const [key, value] of Object.entries(attributes)) {
        if (value === null) delete next[key];
        else next[key] = value;
      }
      return { ...current, attributes: next };
    });
  }

  async function persistAssigneeChange(issue: IssueSummary, assigneeId: string | null) {
    if ((issue.assignee?.id ?? null) === assigneeId) {
      return;
    }

    await persistIssueUpdate(issue, { assigneeId }, (current) => ({
      ...current,
      assignee: assigneeId ? users.find((user) => user.id === assigneeId) ?? null : null,
    }));
  }

  async function persistCommentCreate(issue: IssueSummary, body: string) {
    const trimmedBody = body.trim();
    const previousOverride = issueOverrides[issue.id];

    if (!trimmedBody) {
      return;
    }

    setMutationError(null);
    setIsSavingState(true);

    try {
      const result = await runCommentCreate({
        variables: {
          input: {
            issueId: issue.id,
            body: trimmedBody,
          },
        },
      });

      if (!result.data?.commentCreate.success || !result.data.commentCreate.comment) {
        throw new IssueUpdateRefused(result.data?.commentCreate.message ?? null);
      }

      setIssueOverrides((currentOverrides) => {
        const currentIssue = currentOverrides[issue.id] ?? issue;

        return replaceIssueOverride(currentOverrides, issue.id, {
          ...currentIssue,
          comments: {
            nodes: [...currentIssue.comments.nodes, result.data!.commentCreate.comment!].sort(
              (left, right) =>
                new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime(),
            ),
          },
        });
      });
    } catch (mutationIssue) {
      setIssueOverrides((currentOverrides) =>
        replaceIssueOverride(currentOverrides, issue.id, previousOverride ?? null),
      );
      setMutationError(changeErrorMessage(mutationIssue, t('issue.page.commentFailed')));
      throw mutationIssue;
    } finally {
      setIsSavingState(false);
    }
  }

  function dropDeletedIssue(issue: IssueSummary) {
    setDeletedIssueIds((currentIssueIds) =>
      currentIssueIds.includes(issue.id) ? currentIssueIds : [...currentIssueIds, issue.id],
    );
    setIssueOverrides((currentOverrides) => replaceIssueOverride(currentOverrides, issue.id, null));
    setCreatedIssues((currentIssues) => currentIssues.filter((currentIssue) => currentIssue.id !== issue.id));
    setSelectedIssueId((currentIssueId) => (currentIssueId === issue.id ? null : currentIssueId));
    setActiveIssueId((currentIssueId) => (currentIssueId === issue.id ? null : currentIssueId));
    setDragPreviewStateId(null);
    setDragOriginStateId(null);
  }

  /** The phone's issue page saves on its own; the list under it shows what the server answered. */
  function showSavedIssue(saved: IssueSummary, before: IssueSummary) {
    // The column totals follow the move before the server counts again.
    if (before.state.id !== saved.state.id && issuesForMovesRef.current.some((issue) => issue.id === saved.id)) recordMove(before.state.id, saved.state.id);
    setIssueOverrides((currentOverrides) => {
      const previous = currentOverrides[saved.id] ?? visibleIssuesRef.current.find((issue) => issue.id === saved.id);
      return previous ? replaceIssueOverride(currentOverrides, saved.id, mergeIssueWithPreservedComments(previous, saved)) : currentOverrides;
    });
    // Only the server knows whether it still belongs under a filter, as for the board's own saves.
    if (looksLikeIql(effectiveBoardQuery)) void refetchRef.current?.();
  }

  async function persistIssueDelete(issue: IssueSummary) {
    setMutationError(null);
    setIsSavingState(true);

    try {
      const result = await runIssueDelete({
        variables: {
          id: issue.id,
        },
      });

      if (!result.data?.issueDelete.success || !result.data.issueDelete.issueId) {
        throw new IssueUpdateRefused(result.data?.issueDelete.message ?? null);
      }

      dropDeletedIssue(issue);
      recordDeleteGesture([{ issueId: issue.id, identifier: issue.identifier, phase: 'deleted' }]);
    } catch (failure) {
      setMutationError(changeErrorMessage(failure, t('board.page.deleteFailed')));
      throw failure;
    } finally {
      setIsSavingState(false);
    }
  }

  async function persistCommentDelete(issue: IssueSummary, commentId: string) {
    setMutationError(null);
    setIsSavingState(true);

    try {
      const result = await runCommentDelete({
        variables: {
          id: commentId,
        },
      });

      if (!result.data?.commentDelete.success || !result.data.commentDelete.commentId) {
        throw new IssueUpdateRefused(result.data?.commentDelete.message ?? null);
      }

      setIssueOverrides((currentOverrides) => {
        const currentIssue = currentOverrides[issue.id] ?? issue;

        return replaceIssueOverride(currentOverrides, issue.id, {
          ...currentIssue,
          comments: {
            nodes: currentIssue.comments.nodes.filter((comment) => comment.id !== commentId),
          },
        });
      });
      const deleted = (issueOverrides[issue.id] ?? issue).comments.nodes.find((comment) => comment.id === commentId);
      if (deleted) {
        recordCommentGesture([{ commentId, issueId: issue.id, issueIdentifier: issue.identifier, body: deleted.body, parentCommentId: null, phase: 'deleted' }]);
      }
    } catch (failure) {
      setMutationError(changeErrorMessage(failure, t('board.page.deleteCommentFailed')));
      throw failure;
    } finally {
      setIsSavingState(false);
    }
  }

  const changeCreateKind = (kind: CreatableKind) => setCreateDraft((current) => ({
    ...current,
    kind,
    description:
      kind === 'DECISION' && !current.description.trim() ? DECISION_TEMPLATE
      : kind !== 'DECISION' && current.description === DECISION_TEMPLATE ? ''
      : current.description,
  }));
  const changeCreateDescription = (change: TextChange) => setCreateDraft((current) => ({ ...current, description: applyTextChange(change, current.description) }));
  const changeCreateTeam = (teamKey: string) => {
    // More links to a team by its address, which would lead back to it: the address of a phone's page says the team too.
    if (isPhone && teamKey !== activeTeamKey) setSearchParams({ team: teamKey, [PHONE_FORM_PARAM]: 'issue' }, { replace: true });
    else setPendingTeamKey(teamKey === activeTeamKey ? null : teamKey);
  };
  function startEmptyCreate() {
    setCreateDraft(EMPTY_CREATE_DRAFT);
    setCreateRestored(false);
  }
  /** Bug from the create form: carry what was typed over to Report bug (INV-1132). */
  function reportBugInstead() {
    setReportBugPrefill({ description: createDescription, title: createTitle });
    setCreateDraft(EMPTY_CREATE_DRAFT);
    setIsCreateOpen(false);
    if (isPhone) showPhoneForm('bug', true);
    else setIsReportBugOpen(true);
  }

  // Not the browser's own address: another page's says nothing about this one, which is then gone.
  const searchRef = useRef('');
  useEffect(() => {
    searchRef.current = location.search;
    return () => { searchRef.current = ''; };
  }, [location.search]);
  /** Back can leave a phone's page while its issue is being saved: the answer then moves nothing, and a refusal is said on the board. */
  const onCreatePage = () => new URLSearchParams(searchRef.current).get(PHONE_FORM_PARAM) === 'issue';
  const createRefused = (message: string) => (isPhone && !onCreatePage() ? setMutationError(message) : setCreateError(message));

  /** What the phone's page chose, as far as the team still has it. */
  function phoneCreateInput() {
    const { stateId, priority, assigneeId, typeId } = createDraft.properties ?? NO_PROPERTIES;
    const state = startState(selectedTeam, stateId);
    return {
      ...(state ? { stateId: state.id } : {}),
      ...(priority ? { priority } : {}),
      ...(users.some((user) => user.id === assigneeId) ? { assigneeId: assigneeId! } : {}),
      ...(createKind === 'ISSUE' && labels.some((label) => label.id === typeId) ? { labelIds: [typeId!] } : {}),
    };
  }

  async function handleCreateIssueSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const nextTitle = createTitle.trim();

    if (!selectedTeam || !nextTitle || !createPlacement) {
      return;
    }

    setMutationError(null);
    setCreateError(null);
    setIsSavingState(true);

    try {
      const trimmedDescription = createDescription.trim();
      const result = await runIssueCreate({
        variables: {
          input: {
            teamId: selectedTeam.id,
            title: nextTitle,
            parentId: createPlacement.parentId,
            ...(createKind !== 'ISSUE' ? { kind: createKind } : {}),
            ...(trimmedDescription ? { description: trimmedDescription } : {}),
            ...(Object.keys(createAttributes).length ? { attributes: createAttributes } : {}),
            ...(isPhone ? phoneCreateInput() : {}),
          },
        },
      });

      if (!result.data?.issueCreate.success || !result.data.issueCreate.issue) {
        createRefused(result.data?.issueCreate.message ?? t('board.page.createFailed'));
        return;
      }
      rememberPlacement(selectedTeam.key, createPlacement);

      setIssueOverrides((currentOverrides) =>
        replaceIssueOverride(currentOverrides, result.data!.issueCreate.issue!.id, result.data!.issueCreate.issue!),
      );
      setCreatedIssues((currentIssues) => [
        result.data!.issueCreate.issue!,
        ...currentIssues.filter((issue) => issue.id !== result.data!.issueCreate.issue!.id),
      ]);
      setFocusedIssueId(result.data.issueCreate.issue.id);
      if (isPhone && createMore && onCreatePage()) pickPhoneStatus(result.data.issueCreate.issue.state.id);
      recordDeleteGesture([{ issueId: result.data.issueCreate.issue.id, identifier: result.data.issueCreate.issue.identifier, phase: 'restored', origin: 'created' }]);
      setCreateDraft((current) => ({
        ...EMPTY_CREATE_DRAFT,
        kind: createKind,
        description: createKind === 'DECISION' ? DECISION_TEMPLATE : '',
        // The next one often shares these, as it shares the place.
        ...(createMore && isPhone ? { carried: true, ...(current.properties ? { properties: current.properties } : {}), ...(current.placement ? { placement: current.placement } : {}) } : {}),
      }));
      setCreateRestored(false);
      if (createMore) {
        // Keep the placement for the next one, as Linear's "Create more" does.
        setPlacementSource(null);
      } else {
        if (!isPhone || onCreatePage()) setSelectedIssueId(result.data.issueCreate.issue.id);
        // On a phone it takes the place of the form: Back leads to where creating it began.
        if (isPhone && onCreatePage()) showCreatedIssue(result.data.issueCreate.issue);
        setIsCreateOpen(false);
      }
    } catch (failure) {
      createRefused(changeErrorMessage(failure, t('board.page.createFailed')));
    } finally {
      setIsSavingState(false);
    }
  }

  async function handleInlineCreate(title: string, groupMeta?: BoardIssueGroup['meta']): Promise<boolean> {
    if (!selectedTeam || !title.trim() || refuseReadOnly()) {
      return false;
    }
    // Inline create has no picker to catch a remembered milestone that has
    // since finished, so it goes in at project level ("No milestone").
    // A list grouped by project creates in that group's project, as in Linear.
    const groupProject = groupMeta?.repository || groupMeta?.project ? noMilestonePlacement(placeableProjects, (groupMeta.repository ?? groupMeta.project)!) : null;
    const resolved = initialPlacement(groupProject);
    const placement =
      resolved?.source === 'last'
        ? projectPlacement(findPlacementProject(placeableProjects, resolved.placement))
        : (resolved?.placement ?? null);
    if (!placement) {
      // Nowhere to put it yet: finish in the dialog, which asks for a project. One
      // being written there stays, and this title stays where it was typed.
      if (hasCreateText(createDraft)) {
        openCreateDialog();
        return false;
      }
      openCreateDialog(null, title.trim());
      return true;
    }

    setMutationError(null);
    setIsSavingState(true);

    try {
      const result = await runIssueCreate({
        variables: {
          input: {
            teamId: selectedTeam.id,
            title: title.trim(),
            parentId: placement.parentId,
            ...(groupMeta?.stateId ? { stateId: groupMeta.stateId } : {}),
            ...(groupMeta?.priority !== undefined ? { priority: groupMeta.priority } : {}),
          },
        },
      });

      if (!result.data?.issueCreate.success || !result.data.issueCreate.issue) {
        setMutationError(result.data?.issueCreate.message ?? t('board.page.createFailed'));
        return false;
      }

      const newIssue = result.data.issueCreate.issue;

      setIssueOverrides((currentOverrides) =>
        replaceIssueOverride(currentOverrides, newIssue.id, newIssue),
      );
      setCreatedIssues((currentIssues) => [
        newIssue,
        ...currentIssues.filter((issue) => issue.id !== newIssue.id),
      ]);
      setFocusedIssueId(newIssue.id);
      recordDeleteGesture([{ issueId: newIssue.id, identifier: newIssue.identifier, phase: 'restored', origin: 'created' }]);
      return true;
    } catch (failure) {
      setMutationError(changeErrorMessage(failure, t('board.page.createFailed')));
      return false;
    } finally {
      setIsSavingState(false);
    }
  }

  function snapshotDragSelection(issueId: string) {
    draggedIssuesRef.current = selectedIssueIds.includes(issueId)
      ? boardVisibleIssues.filter((issue) => selectedIssueIds.includes(issue.id))
      : [];
  }

  async function handleDragEnd(event: DragEndEvent) {
    const issueId = String(event.active.id);
    const targetStateId = getDropTargetStateId(event);
    const originStateId = dragOriginStateId;
    const originState =
      originStateId
        ? selectedTeam?.states.nodes.find((item) => item.id === originStateId) ?? null
        : null;

    setActiveIssueId(null);
    setDragPreviewStateId(null);
    setDragOriginStateId(null);

    // If this drop was already processed by handleNativeDropIssue recently, do nothing
    if (
      lastHandledDropRef.current &&
      lastHandledDropRef.current.issueId === issueId &&
      Date.now() - lastHandledDropRef.current.timestamp < 1000
    ) {
      return;
    }

    const issue = visibleIssues.find((item) => item.id === issueId);

    // Grouped by anything but state, the columns are not states: the drop sets the
    // grouped field, and never the state of the card it landed on.
    if (boardViewState.groupBy !== 'status') {
      const groupId = (event.over?.data.current as { groupId?: unknown } | undefined)?.groupId;
      const group = issueGroups.find((candidate) => candidate.id === groupId);
      if (group) await applyGroupDrop(issueId, group);
      return;
    }

    if (!targetStateId) return;

    if (collapsedColumns[targetStateId]) {
      setCollapsedColumns((prev) => ({ ...prev, [targetStateId]: false }));
    }

    const now = Date.now();
    if (
      lastHandledDropRef.current &&
      lastHandledDropRef.current.issueId === issueId &&
      lastHandledDropRef.current.targetStateId === targetStateId &&
      now - lastHandledDropRef.current.timestamp < 1000
    ) {
      return;
    }
    lastHandledDropRef.current = { issueId, targetStateId, timestamp: now };

    if (!issue || originStateId === targetStateId) {
      return;
    }

    const targetState =
      selectedTeam?.states.nodes.find((item) => item.id === targetStateId) ?? null;

    if (!targetState) {
      return;
    }

    if (draggedIssuesRef.current.length > 1) {
      await applyBulkStateChange(targetStateId, draggedIssuesRef.current);
      return;
    }

    const closing = cancelingIssues(targetState, [issue]);
    const close = closing.length ? await askToCancel(closing) : {};
    if (!close) return;

    try {
      const updated = await persistIssueUpdate(issue, { stateId: targetStateId, ...close[issue.id] }, (current) => ({
        ...current,
        state: targetState,
      }), false);
      if (updated && originState && originStateId !== targetStateId) {
        recordStatusGesture([
          {
            issueId: issue.id,
            identifier: updated.identifier,
            stateId: targetState.id,
            stateName: targetState.name,
            previousStateId: originState.id,
            previousStateName: originState.name,
            revision: updated.revision,
          },
        ]);
      }
    } catch {
      // persistIssueUpdate already restored the previous issue override.
    }
  }

  useEffect(() => {
    if (boardVisibleIssues.length === 0) {
      return;
    }

    function handleBoardKeyboardShortcuts(event: KeyboardEvent) {
      const target = event.target;
      const isElementTarget = target instanceof HTMLElement;
      const tagName = isElementTarget ? target.tagName : null;
      const isTypingField =
        (tagName === 'INPUT' && !['checkbox', 'radio'].includes((target as HTMLInputElement).type)) ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        (isElementTarget && target.closest('[contenteditable]:not([contenteditable="false"])'));

      if (isTypingField || document.querySelector('[role="dialog"]:not(.issue-peek), dialog[open]') || selectedIssueId || isCreateOpen || picker) {
        return;
      }
      if (isElementTarget && target.closest('button, a[href], input, select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"]') && (event.key === ' ' || event.key === 'Enter')) return;

      const pointer = pointerRef.current;
      const under = pointer ? document.elementFromPoint?.(pointer.x, pointer.y) ?? pointer.target : null;
      const hovered = under instanceof Element ? under.closest<HTMLElement>('[data-issue-id]')?.dataset.issueId : undefined;
      const currentIssueId = hovered && boardVisibleIssues.some((issue) => issue.id === hovered) ? hovered : focusedIssueId;
      // The highlight follows, so the person sees which card the key is about.
      if (currentIssueId !== focusedIssueId && !['Meta', 'Control', 'Shift', 'Alt'].includes(event.key)) setFocusedIssueId(currentIssueId);

      // Copy the focused issue's identifier (⌘.) or link (⌘⇧, or ⌘⇧C) (INV-1087).
      if ((event.metaKey || event.ctrlKey) && currentIssueId) {
        const focused = boardVisibleIssues.find((issue) => issue.id === currentIssueId);
        if (focused && event.key === '.' && !event.shiftKey) {
          event.preventDefault();
          void navigator.clipboard?.writeText(focused.identifier);
          return;
        }
        if (focused && event.shiftKey && (event.key === ',' || event.key === '<' || event.key.toLowerCase() === 'c')) {
          event.preventDefault();
          void navigator.clipboard?.writeText(`${window.location.origin}/issue/${focused.id}`);
          return;
        }
      }
      // Whoever ran first, the `g` chord owns the key after it (App marks it handled).
      if (event.metaKey || event.ctrlKey || event.altKey || isGotoChordPending() || event.defaultPrevented) {
        return;
      }

      const fieldKeys: Record<string, 'state' | 'priority' | 'assignee' | 'label'> = { s: 'state', p: 'priority', a: 'assignee', l: 'label' };
      const targetIds = selectedIssueIds.length > 0 ? selectedIssueIds : currentIssueId ? [currentIssueId] : [];
      if (!event.shiftKey && fieldKeys[event.key] && targetIds.length > 0) {
        event.preventDefault();
        if (refuseReadOnlyRef.current()) return;
        setPeekIssueId(null);
        setPicker({ kind: fieldKeys[event.key]!, targetIds });
        return;
      }
      if (!event.shiftKey && event.key === 'i' && targetIds.length > 0 && viewerId) {
        event.preventDefault();
        if (refuseReadOnlyRef.current()) return;
        void applyFieldToIssues(targetIds, (issue) => (issue.assignee?.id === viewerId ? null : { assigneeId: viewerId }), (issue) => ({ ...issue, assignee: users.find((user) => user.id === viewerId) ?? issue.assignee }));
        return;
      }
      if (event.key === ' ' && currentIssueId) {
        event.preventDefault();
        setPeekAsideNote(null);
        setPeekIssueId((current) => (current ? null : currentIssueId));
        return;
      }
      if (event.key === 'Escape' && peekIssueId) {
        event.preventDefault();
        setPeekIssueId(null);
        return;
      }

      const currentIndex = boardVisibleIssues.findIndex((issue) => issue.id === currentIssueId);
      const safeIndex = currentIndex >= 0 ? currentIndex : 0;

      if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault();
        pointerRef.current = null;
        const nextIssue = boardVisibleIssues[Math.min(boardVisibleIssues.length - 1, safeIndex + 1)];
        setFocusedIssueId(nextIssue?.id ?? currentIssueId);
        if (peekIssueId && nextIssue) {
          setPeekAsideNote(null);
          setPeekIssueId(nextIssue.id);
        }
        return;
      }

      if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        pointerRef.current = null;
        const nextIssue = boardVisibleIssues[Math.max(0, safeIndex - 1)];
        setFocusedIssueId(nextIssue?.id ?? currentIssueId);
        if (peekIssueId && nextIssue) {
          setPeekAsideNote(null);
          setPeekIssueId(nextIssue.id);
        }
        return;
      }

      if (event.key === 'x' && currentIssueId) {
        event.preventDefault();
        const focusedIssue = boardVisibleIssues.find((issue) => issue.id === currentIssueId);

        if (focusedIssue) {
          toggleIssueSelection(focusedIssue);
        }
        return;
      }

      if (event.key === 'X' && event.shiftKey) {
        event.preventDefault();
        setSelectedIssueIds([]);
        return;
      }

      if ((event.key === 'Enter' || event.key === 'o') && currentIssueId) {
        event.preventDefault();
        const focusedIssue = boardVisibleIssues.find((issue) => issue.id === currentIssueId);

        if (focusedIssue) {
          openIssue(focusedIssue);
        }
        return;
      }

      if (event.key === 'A' && event.shiftKey) {
        event.preventDefault();
        selectAllVisibleIssues();
      }
    }

    window.addEventListener('keydown', handleBoardKeyboardShortcuts);

    return () => {
      window.removeEventListener('keydown', handleBoardKeyboardShortcuts);
    };
  }, [boardVisibleIssues, focusedIssueId, isBacklogView, isCreateOpen, selectedIssueId, picker, selectedIssueIds, viewerId, peekIssueId, users]);

  /** A card dropped on a group: it, and what is selected with it, takes that group's value of the grouped field. */
  async function applyGroupDrop(issueId: string, group: BoardIssueGroup) {
    const now = Date.now();
    const last = lastHandledDropRef.current;
    if (last && last.issueId === issueId && now - last.timestamp < 1000) return;
    lastHandledDropRef.current = { issueId, targetStateId: group.id, timestamp: now };
    const sourceId = dragSourceGroupRef.current;
    if (sourceId === group.id || refuseReadOnly()) return;

    const ids = draggedIssuesRef.current.length > 1 ? draggedIssuesRef.current.map((issue) => issue.id) : [issueId];
    const meta = group.meta ?? {};
    if (meta.priority !== undefined) {
      const priority = meta.priority;
      await applyFieldToIssues(ids, (issue) => (issue.priority === priority ? null : { priority }), (issue) => ({ ...issue, priority }));
      return;
    }
    if (meta.assigneeId !== undefined) {
      const assigneeId = meta.assigneeId;
      const assignee = users.find((user) => user.id === assigneeId) ?? null;
      await applyFieldToIssues(ids, (issue) => ((issue.assignee?.id ?? null) === assigneeId ? null : { assigneeId }), (issue) => ({ ...issue, assignee }));
      return;
    }
    if (meta.attribute) {
      const { key, value } = meta.attribute;
      await applyFieldToIssues(
        ids,
        (issue) => ((issue.attributes?.[key] ?? null) === value ? null : { attributes: { [key]: value } }),
        (issue) => {
          const attributes = { ...(issue.attributes ?? {}) };
          if (value === null) delete attributes[key];
          else attributes[key] = value;
          return { ...issue, attributes };
        },
      );
      return;
    }
    if (boardViewState.groupBy === 'label') {
      // Out of the label it was dragged from, into the one it was dropped on; "No label" takes them all off.
      const from = issueGroups.find((candidate) => candidate.id === sourceId)?.meta?.labelId;
      const labelsAfter = (issue: IssueSummary) => {
        if (!meta.labelId) return [];
        const kept = issue.labels.nodes.map((label) => label.id).filter((id) => id !== from);
        return kept.includes(meta.labelId) ? kept : toggleLabelId(kept, meta.labelId, true, labels);
      };
      await applyFieldToIssues(
        ids,
        (issue) => {
          const labelIds = labelsAfter(issue);
          const before = issue.labels.nodes.map((label) => label.id);
          return labelIds.length === before.length && labelIds.every((id) => before.includes(id)) ? null : { labelIds };
        },
        (issue) => ({ ...issue, labels: { nodes: labelsAfter(issue).flatMap((id) => [...labels, ...issue.labels.nodes].find((label) => label.id === id) ?? []) } }),
      );
      return;
    }
    if (boardViewState.groupBy === 'project') {
      const projectKey = meta.repository ?? meta.project;
      const placement = projectKey ? noMilestonePlacement(placeableProjects, projectKey) : null;
      if (!placement) {
        setMutationError(t(projectKey ? 'board.page.dropUnknownProject' : 'board.page.dropNoProject'));
        return;
      }
      const repository = placement.repository || null;
      // Work already there keeps its place in a milestone or epic, and work under
      // something else that is moving goes along with it.
      const there = new Set(group.issues.map((issue) => issue.id));
      const moving = new Set(ids);
      const parentOf = new Map(visibleIssues.map((issue) => [issue.id, issue.parent?.id ?? null]));
      const movesAlong = (id: string) => {
        for (let parent = parentOf.get(id); parent; parent = parentOf.get(parent)) if (moving.has(parent)) return true;
        return false;
      };
      await applyFieldToIssues(
        ids.filter((id) => !there.has(id) && !movesAlong(id)),
        (issue) => ({ parentId: placement.parentId, ...(repository !== (issue.repository || null) ? { repository, cascadeRepository: true } : {}) }),
        (issue) => issue,
      );
    }
  }

  async function handleNativeDropIssue(payload: Html5BoardDragPayload, targetStateId: string) {
    const issue = visibleIssues.find((item) => item.id === payload.issueId);
    const targetState =
      selectedTeam?.states.nodes.find((state) => state.id === targetStateId) ?? null;

    setActiveIssueId(null);
    setDragPreviewStateId(null);
    setDragOriginStateId(null);

    if (collapsedColumns[targetStateId]) {
      setCollapsedColumns((prev) => ({ ...prev, [targetStateId]: false }));
    }

    const now = Date.now();
    if (
      lastHandledDropRef.current &&
      lastHandledDropRef.current.issueId === payload.issueId &&
      lastHandledDropRef.current.targetStateId === targetStateId &&
      now - lastHandledDropRef.current.timestamp < 1000
    ) {
      return;
    }
    lastHandledDropRef.current = { issueId: payload.issueId, targetStateId, timestamp: now };
    if (refuseReadOnly()) return;

    if (!issue || !targetState || payload.stateId === targetStateId) {
      return;
    }

    const originState =
      selectedTeam?.states.nodes.find((state) => state.id === payload.stateId) ?? null;
    if (draggedIssuesRef.current.length > 1) {
      const moving = draggedIssuesRef.current;
      const original = moving.find((item) => item.id === issue.id)!;
      setIssueOverrides((current) => replaceIssueOverride(current, issue.id, original));
      await applyBulkStateChange(targetStateId, moving);
      return;
    }
    const closing = cancelingIssues(targetState, [originState ? { ...issue, state: originState } : issue]);
    const close = closing.length ? await askToCancel(closing) : {};
    if (!close) {
      return;
    }

    try {
      const updated = await persistIssueUpdate(issue, { stateId: targetStateId, ...close[issue.id] }, (current) => ({
        ...current,
        state: targetState,
      }), false);
      if (updated && originState) {
        recordStatusGesture([
          {
            issueId: issue.id,
            identifier: updated.identifier,
            stateId: targetState.id,
            stateName: targetState.name,
            previousStateId: originState.id,
            previousStateName: originState.name,
            revision: updated.revision,
          },
        ]);
      }
    } catch {
      // persistIssueUpdate already restored the previous issue override.
    }
  }

  function handleDragOver(event: DragOverEvent) {
    setDragPreviewStateId(boardViewState.groupBy === 'status' ? getDropTargetStateId(event) : null);
  }

  const peekIssue = peekIssueId ? boardVisibleIssues.find((issue) => issue.id === peekIssueId) ?? null : null;
  // The peek shows the issue's opening lines, and the board list does not
  // carry descriptions (INV-1470): it asks for the peeked one.
  const peekClient = useApolloClient();
  const { data: peekDetailData, loading: peekDetailLoading } = useQuery<
    { issue: { id: string; revision: number; description?: string | null; parent?: { id: string; identifier: string; title: string } | null } | null },
    { id: string }
  >(ISSUE_DETAIL_QUERY, {
    variables: { id: peekIssueId ?? '' },
    skip: !peekIssueId,
    fetchPolicy: 'no-cache',
  });
  const rawPeekDetail = peekDetailData?.issue?.id === peekIssueId ? peekDetailData.issue : null;
  const peekDetail = peekDetailLoading && rawPeekDetail?.description == null ? null : rawPeekDetail;
  const peekIssueRef = useRef(peekIssue);
  const peekDetailRef = useRef(peekDetail);
  peekIssueRef.current = peekIssue;
  peekDetailRef.current = peekDetail;
  useEffect(() => {
    if (!peekIssueId) {
      updatePeek(closePeek);
      return;
    }
    const issue = peekIssueRef.current;
    if (!issue || issue.id !== peekIssueId) return;
    const snap = peekSnap(issue, peekDetailRef.current);
    if (!snap) {
      updatePeek((current) => {
        const retained = current.drafts[issue.id];
        return retained ? openPeek(current, { id: issue.id, identifier: issue.identifier, description: retained.savedText, revision: retained.baseRevision }) : closePeek(current);
      });
      return;
    }
    updatePeek((current) => openPeek(current, snap));
  }, [
    peekIssueId,
    peekIssue?.id,
    peekIssue?.identifier,
    peekIssue?.description,
    peekIssue?.revision,
    peekDetail?.id,
    peekDetail?.description,
    peekDetail?.revision,
    updatePeek,
  ]);

  // A bad neighbourhood id is an IQL error. Keep the filter bar so it can be
  // edited or cleared, instead of replacing the board with "Board unavailable".
  const iqlError = iqlParseMessage(error);
  // A phone loses its connection more often: a filter that could not be asked for
  // leaves the last list and its controls in place, with Retry (INV-1385).
  const phoneKeepsList = isPhone && Boolean(queryData) && !authenticationError;
  if (error && !iqlError && !retainedBoardData && !phoneKeepsList) {
    return (
      <main className="board-page board-page--state">
        <PageHeader title={t(isPhone ? 'shell.nav.work' : 'shell.nav.board')} />
        {authenticationError && sessionEndedSignInUrl !== undefined ? (
          <InlineError variant="block" role="none">
            {sessionEndedSignInUrl ? t('board.page.sessionEndedSignIn') : t('board.page.sessionEnded')}
          </InlineError>
        ) : (
          <BootstrapErrorNotice state={getBoardBootstrapErrorMessage(error)} />
        )}
      </main>
    );
  }
  const pickerTitles = { state: 'board.quickPicker.state', priority: 'board.quickPicker.priority', assignee: 'board.quickPicker.assignee', label: 'board.quickPicker.label' } as const satisfies Record<'state' | 'priority' | 'assignee' | 'label', PlainMessageKey>;
  const headerActions = (
    <>
      {isTeamSwitching ? (
        <span className="page-note" aria-live="polite">
          {t('board.page.switchingTo', { team: teams.find((team) => team.key === pendingTeamKey)?.name ?? (pendingTeamKey ?? '') })}
        </span>
      ) : null}
      {teams.length > 1 ? (
        <Select
          size="sm"
          aria-label={t('board.page.selectTeam')}
          value={pendingTeamKey ?? activeTeamKey ?? selectedTeam?.key ?? ''}
          onChange={(event) => {
            const nextTeamKey = event.target.value;
            if (nextTeamKey === activeTeamKey) {
              setPendingTeamKey(null);
              return;
            }
            setPendingTeamKey(nextTeamKey);
          }}
        >
          {teams.map((team) => (
            <option key={team.id} value={team.key}>{team.name}</option>
          ))}
        </Select>
      ) : null}
      {!isBacklogView ? (
        <Btn variant="ghost" icon={<IcoFilter size={14} />} size="sm" onClick={() => setFilterBarVisible((v) => !v)}>{filterBarVisible ? t('board.page.hideFilters') : t('board.page.filter')}</Btn>
      ) : null}
      {!isBacklogView && !filterBarVisible && activeFilterCount > 0 ? (
        <span className="board-filter-indicator" role="status">
          <button type="button" className="board-filter-indicator__open" onClick={() => setFilterBarVisible(true)}>
            {t.plural('board.page.filterCount', activeFilterCount)}
          </button>
          <button type="button" className="board-filter-indicator__clear" aria-label={t('board.page.clearAllFilters')} title={t('board.page.clearAllFiltersShortcut')} onClick={() => clearAllFiltersRef.current()}>
            {t('common.clear')}
          </button>
        </span>
      ) : null}
      {canWriteTeam ? (
        <>
          <span className="page-header__divider" aria-hidden="true" />
          {/* On a phone the Create tab does this. */}
          {isPhone ? null : (
            <Btn
              variant="subtle"
              icon={<IcoPlus size={12} />}
              kbd="C"
              size="sm"
              onClick={() => openCreateDialog()}
            >{t('board.create.title')}</Btn>
          )}
          <Btn
            variant="ghost"
            icon={<IcoBug size={12} />}
            size="sm"
            onClick={() => {
              setMutationError(null);
              setIsReportBugOpen(true);
            }}
          >{t('board.page.reportBug')}</Btn>
          <Btn
            variant="ghost"
            icon={<IcoBell size={12} />}
            size="sm"
            onClick={() => {
              setMutationError(null);
              setIsReportIncidentOpen(true);
            }}
          >{t('board.page.reportIncident')}</Btn>
        </>
      ) : null}
    </>
  );

  // Project scope: one combobox with quick pills, on the Board and the Backlog alike.
  const projectFilter = availableProjects.length > 0 ? (
    <ProjectFilterCombobox
      projects={availableProjects}
      selectedProjectKey={rawProjectKey}
      totalCount={queryData?.projectSummary?.totalCount ?? visibleIssues.length}
      onSelectProject={handleSelectProject}
      showQuickPills
    />
  ) : null;

  const userName = (userId: string) => {
    if (userId === 'unassigned') return t('assignee.unassigned');
    const user = users.find((candidate) => candidate.id === userId);
    return user?.name ?? user?.email ?? userId;
  };
  const teamStates = selectedTeam?.states.nodes ?? [];
  const neighbourhoodId = neighbourhoodIdentifierOf(boardViewState.query);
  const hasBoardFilters = Boolean(
    boardViewState.query || boardViewState.projectKey || boardViewState.assigneeIds.length > 0
    || boardViewState.stateIds.length > 0 || boardViewState.labelIds.length > 0 || hasWorkFilters(workFilterState.filters),
  );

  const neighbourhoodChip = neighbourhoodId ? (
    <FilterChip
      removeLabel={t('board.page.removeNeighbourhood', { identifier: neighbourhoodId })}
      onRemove={() => writeBoardQuery(withoutNeighbourhoodTerm(boardViewState.query))}
    >
      {t('board.page.neighbourhood', { identifier: neighbourhoodId })}
    </FilterChip>
  ) : null;
  const stateChips = boardViewState.stateIds.map((stateId) => {
    const chipState = teamStates.find((state) => state.id === stateId);
    const stateName = chipState ? stateLabel(chipState) : stateId;
    return (
      <FilterChip key={stateId} removeLabel={t('board.page.removeState', { name: stateName })} onRemove={() => toggleBoardFilterValue('stateIds', stateId)}>
        {t('board.summary.state', { name: stateName })}
      </FilterChip>
    );
  });
  const labelChips = boardViewState.labelIds.map((labelId) => {
    const labelName = labels.find((label) => label.id === labelId)?.name ?? labelId;
    return (
      <FilterChip key={labelId} removeLabel={t('board.page.removeLabel', { name: labelName })} onRemove={() => toggleBoardFilterValue('labelIds', labelId)}>
        {t('board.summary.label', { name: labelName })}
      </FilterChip>
    );
  });
  // Saved filters must never act unseen (INV-1086): on a phone those without a control of
  // their own (a link's query, a kind or label chosen on a computer) show beside the chips.
  const { type, kind, q } = workFilterState.filters;
  const typedQuery = withoutNeighbourhoodTerm(boardViewState.query).trim();
  const phoneFilterChips = isPhone ? (
    <>
      {[
        type && type !== 'bug' ? { key: 'type', label: type === 'untyped' ? t('board.workFilter.noType') : workTypeLabel(type), clear: () => setPhoneFilters({ type: '' }) } : null,
        kind ? { key: 'kind', label: kindLabel(kind), clear: () => setPhoneFilters({ kind: '' }) } : null,
        q ? { key: 'q', label: q, clear: () => setPhoneFilters({ q: '' }) } : null,
        typedQuery ? { key: 'query', label: typedQuery, clear: () => writeBoardQuery(neighbourhoodId ? `neighbourhood:${neighbourhoodId}` : '') } : null,
      ].map((chip) => (chip ? <FilterChip key={chip.key} removeLabel={t('board.phone.removeFilter', { name: chip.label })} onRemove={chip.clear}>{chip.label}</FilterChip> : null))}
      {neighbourhoodChip}
      {stateChips}
      {labelChips}
    </>
  ) : null;

  const boardFilters = filterBarVisible ? (
    <>
      {iqlError ? <InlineError>{iqlError}</InlineError> : null}
      <FilterSearch
        ref={boardSearchInputRef}
        aria-label={t('board.page.searchLabel')}
        placeholder={t('board.page.searchPlaceholder')}
        value={boardViewState.query}
        shortcut="/"
        blurOnEmptyEscape
        onChange={(query) => {
          writeBoardQuery(query, true);
        }}
        trailing={(
          // Search across all work, including candidates outside this board.
          <button type="button" className="search-all-work" onClick={() => openWorkSearch(boardViewState.query.trim())}>
            {t('board.page.searchAllWork')}
          </button>
        )}
      />
      <WorkFilterBar {...workFilterState} />
      <Btn variant="subtle" size="sm" onClick={() => writeBoardQuery('superseded:yes -state-type:canceled,completed')}>{t('board.page.supersededOpen')}</Btn>
      <FilterMenu
        label={t('board.page.states')}
        options={teamStates.map((state) => ({ value: state.id, label: stateLabel(state) }))}
        selected={boardViewState.stateIds}
        onToggle={(stateId) => toggleBoardFilterValue('stateIds', stateId)}
      />
      <FilterMenu
        label={t('board.page.labels')}
        options={labels.map((label) => ({ value: label.id, label: label.name }))}
        selected={boardViewState.labelIds}
        onToggle={(labelId) => toggleBoardFilterValue('labelIds', labelId)}
      />
      <FilterMenu
        label={t('board.page.assignees')}
        options={[
          { value: 'unassigned', label: t('assignee.unassigned') },
          ...users.map((user) => ({ value: user.id, label: user.name ?? user.email ?? user.id, 'aria-label': user.name ?? user.email ?? user.id })),
        ]}
        selected={boardViewState.assigneeIds}
        onToggle={(assigneeId) => toggleBoardFilterValue('assigneeIds', assigneeId)}
      />
      {neighbourhoodChip}
      {neighbourhoodId ? <NeighbourhoodTruncationHint identifier={neighbourhoodId} /> : null}
      {boardViewState.projectKey ? (
        <FilterChip removeLabel={t('board.page.removeProject', { value: activeProject?.name ?? boardViewState.projectKey })} onRemove={() => handleSelectProject(null)}>
          {t('board.summary.project', { value: activeProject?.name ?? boardViewState.projectKey })}
        </FilterChip>
      ) : null}
      {stateChips}
      {boardViewState.assigneeIds.map((assigneeId) => (
        <FilterChip key={assigneeId} removeLabel={t('board.page.removeAssignee', { name: userName(assigneeId) })} onRemove={() => toggleBoardFilterValue('assigneeIds', assigneeId)}>
          {t('board.summary.assignee', { name: userName(assigneeId) })}
        </FilterChip>
      ))}
      {labelChips}
      {hasBoardFilters ? (
        <button type="button" className="filter-clear" title={t('board.page.clearAllFiltersShortcut')} onClick={() => clearAllFiltersRef.current()}>{t('board.page.clearAll')}</button>
      ) : null}
      {activeSavedBoardViewId ? (
        <span className="page-note">
          {t('board.page.loadedView', { name: savedBoardViews.find((v) => v.id === activeSavedBoardViewId)?.name ?? t('board.page.unknownView') })}
        </span>
      ) : null}
    </>
  ) : null;

  const boardViewControls = (
    <>
      {filterBarVisible ? (
        <>
          <SortControl
            sort={{
              'aria-label': t('board.sort.sortBy'),
              value: boardViewState.sortField,
              options: [
                { value: 'updatedAt', label: t('board.sort.updated') },
                { value: 'createdAt', label: t('board.sort.created') },
                { value: 'priority', label: t('board.sort.priority') },
                { value: 'identifier', label: t('board.sort.identifier') },
                { value: 'title', label: t('board.sort.title') },
              ],
              onChange: (sortField: BoardViewState['sortField']) => {
                setBoardViewState((currentState) => ({ ...currentState, sortField }));
                setActiveSavedBoardViewId('');
              },
            }}
            direction={{
              'aria-label': t('board.sort.direction'),
              value: boardViewState.sortDirection,
              onChange: (sortDirection) => {
                setBoardViewState((currentState) => ({ ...currentState, sortDirection }));
                setActiveSavedBoardViewId('');
              },
            }}
            group={{
              'aria-label': t('board.sort.groupBy'),
              value: boardViewState.groupBy,
              options: [
                { value: 'status', label: t('board.sort.status') },
                { value: 'project', label: kindLabel('PROJECT') },
                { value: 'priority', label: t('board.sort.priority') },
                { value: 'assignee', label: t('assignee.label') },
                { value: 'label', label: t('board.sort.label') },
                ...groupFields.map((field) => ({ value: `attr:${field.key}` as BoardGroupBy, label: field.label })),
                { value: 'none', label: t('board.group.none') },
              ],
              onChange: (groupBy: BoardGroupBy) => {
                setBoardViewState((currentState) => ({ ...currentState, groupBy }));
                setActiveSavedBoardViewId('');
                setInlineCreateGroupId(null);
              },
            }}
          />
          <FilterMenu
            label={t('board.page.columns')}
            align="end"
            hideCount
            options={teamStates.map((state) => ({ value: state.id, label: stateLabel(state), 'aria-label': t('board.column.toggleNamed', { title: stateLabel(state) }) }))}
            selected={teamStates.filter((state) => !collapsedColumns[state.id]).map((state) => state.id)}
            onToggle={toggleColumnCollapse}
          />
          <SavedViewControl
            aria-label={t('board.page.loadSavedView')}
            placeholder={t('board.filter.viewsPlaceholder')}
            views={savedBoardViews}
            activeViewId={activeSavedBoardViewId}
            onLoad={(viewId) => {
              setActiveSavedBoardViewId(viewId);
              const view = savedBoardViews.find((v) => v.id === viewId);
              if (view) { dispatchApplyBoardView({ state: view.state, viewId: view.id }); }
            }}
            onSave={() => {
              const name = window.prompt(t('board.page.viewNamePrompt'));
              if (!name) return;
              const nextView: SavedBoardView = { id: crypto.randomUUID(), name, state: { ...boardViewState, projectKey: rawProjectKey, workFilters: workFilterState.filters } };
              const nextViews = [...savedBoardViews, nextView];
              setSavedBoardViews(nextViews);
              writeSavedBoardViews(activeTeamKey, nextViews);
              setActiveSavedBoardViewId(nextView.id);
            }}
            onDelete={() => {
              const nextViews = savedBoardViews.filter((view) => view.id !== activeSavedBoardViewId);
              setSavedBoardViews(nextViews);
              writeSavedBoardViews(activeTeamKey, nextViews);
              setActiveSavedBoardViewId('');
            }}
            onClear={() => clearAllFiltersRef.current()}
          />
        </>
      ) : null}
      <SegmentedControl
        aria-label={t('board.page.layout')}
        value={boardViewState.viewMode}
        options={[
          { value: 'list' as BoardViewMode, label: t('board.page.layoutList'), icon: <IcoList size={12} /> },
          { value: 'board' as BoardViewMode, label: t('shell.nav.board'), icon: <IcoBoard size={12} /> },
        ]}
        onChange={(viewMode) => {
          setBoardViewState((s) => ({ ...s, viewMode }));
          setInlineCreateGroupId(null);
        }}
      />
    </>
  );

  const alerts = (
    <>
      {readOnlyTeam ? <p className="page-note page-note--wrap page-note--panel" role="note">{readOnlyTeamMessage()}</p> : null}
      {error && (retainedBoardData || phoneKeepsList) && !authenticationError && !iqlError ? (
        <InlineError>
          {t('board.page.staleData')}{' '}
          <Btn variant="subtle" onClick={() => void refetch().catch(() => undefined)}>{t('common.retry')}</Btn>
        </InlineError>
      ) : null}
      {mutationError ? (
        // Floats in view: a refused drag may happen far down the board (INV-1534).
        <RefusalNotice
          placement="floating"
          message={mutationError}
          next={nextFor(shownRefusal, mutationError)}
          onDismiss={() => setMutationError(null)}
        />
      ) : null}
    </>
  );
  const notices = (
    <>
      {alerts}
      <BoardLoadMoreNotice
        errorMessage={loadMoreIssuesError}
        hasMoreIssues={hasMoreIssues}
        isLoadingMoreIssues={isLoadingMoreIssues}
        loadedCount={visibleIssues.length}
        scope={rawProjectKey ? 'project' : 'team'}
        totalCount={
          rawProjectKey
            ? (availableProjects.find(
                (p) =>
                  p.key.toLowerCase() === rawProjectKey.toLowerCase() ||
                  p.name.toLowerCase() === rawProjectKey.toLowerCase(),
              )?.issueCount ?? undefined)
            : (queryData?.projectSummary?.totalCount ?? undefined)
        }
        onLoadMore={() => void handleLoadMoreIssues()}
      />
    </>
  );

  const phonePage = isPhone ? (
    <PhoneWork
      teamKey={teams.length > 1 ? selectedTeam?.key : undefined}
      loading={loading && !queryData}
      busy={isTeamSwitching || (loading && !data)}
      empty={noTeamYet ? <EmptyState title={t('board.page.noTeamTitle')} body={t('board.page.noTeam')} /> : undefined}
      notices={(
        <>
          {iqlError ? <InlineError>{iqlError}</InlineError> : null}
          {neighbourhoodId ? <NeighbourhoodTruncationHint identifier={neighbourhoodId} /> : null}
          {/* A server that does not count each status can only be asked for the board's next page. */}
          {queryData?.issueStateCounts ? alerts : notices}
        </>
      )}
      projects={availableProjects}
      projectKey={rawProjectKey}
      projectTotal={queryData?.projectSummary?.totalCount ?? visibleIssues.length}
      onProject={handleSelectProject}
      mine={onlyMe}
      onMine={() => {
        setBoardViewState((current) => ({ ...current, assigneeIds: [] }));
        setPhoneFilters({ owner: onlyMe ? '' : 'me' });
      }}
      bugs={type === 'bug'}
      onBugs={() => setPhoneFilters({ type: type === 'bug' ? '' : 'bug' })}
      priorities={priorityLevels(workFilterState.filters.priority)}
      onPriorities={(levels) => setPhoneFilters({ priority: priorityLevels(levels.join(',')).join(',') })}
      assignees={phoneAssignees}
      onAssignees={(ids) => setPhoneAssignees(ids)}
      onClearChosen={() => setPhoneAssignees(onlyMe ? phoneAssignees : [], { priority: '' })}
      users={users}
      otherFilters={phoneFilterChips}
      filtered={hasBoardFilters}
      onClear={() => clearAllFiltersRef.current()}
      statuses={columns.flatMap((column) => {
        const state = teamStates.find((candidate) => candidate.id === column.stateId);
        return state ? [{ state, count: (issuesByState[state.id]?.length ?? 0) + (isTeamSwitching ? 0 : unloadedByState[state.id] ?? 0) }] : [];
      })}
      statusId={phoneStatusId}
      onStatus={pickPhoneStatus}
      issues={phoneIssues}
      unloaded={phoneStatusUnloaded}
      loadingMore={phoneStatusId !== null && columnIssues.loading.has(phoneStatusId)}
      onLoadMore={() => { if (phoneStatusId) loadColumn(phoneStatusId); }}
      onOpen={openIssue}
      onChangeStatus={canWriteTeam ? (issue, stateId) => void changePhoneStatus(issue, stateId) : undefined}
    />
  ) : null;

  const bulkActionBar = (
    <BulkActionBar count={selectedIssueIds.length} onSelectAll={selectAllVisibleIssues} onClear={() => setSelectedIssueIds([])}>
      <Select size="sm" disabled={readOnlyTeam} aria-label={t('board.bulk.moveLabel')} value={bulkTargetStateId} onChange={(event) => setBulkTargetStateId(event.target.value)}>
        <option value="">{t('board.bulk.moveTo')}</option>
        {teamStates.map((state) => (<option key={state.id} value={state.id}>{stateLabel(state)}</option>))}
      </Select>
      {bulkTargetStateId ? (
        <Btn variant="accent" disabled={isSavingState} onClick={() => void applyBulkStateChange()}>{t('board.bulk.applyToSelected')}</Btn>
      ) : null}
      <Select size="sm" disabled={readOnlyTeam} aria-label={t('board.bulk.assignLabel')} value={bulkAssigneeId} onChange={(event) => setBulkAssigneeId(event.target.value)}>
        <option value="">{t('board.bulk.assignTo')}</option>
        <option value="unassigned">{t('assignee.unassigned')}</option>
        {users.map((user) => (<option key={user.id} value={user.id}>{user.name ?? user.email ?? user.id}</option>))}
      </Select>
      {bulkAssigneeId ? (
        <Btn variant="subtle" disabled={isSavingState} onClick={() => void applyBulkAssigneeChange()}>{t('board.bulk.applyAssignee')}</Btn>
      ) : null}
      <Select size="sm" disabled={readOnlyTeam} aria-label={t('board.bulk.addLabelLabel')} value={bulkLabelId} onChange={(event) => setBulkLabelId(event.target.value)}>
        <option value="">{t('board.bulk.addLabelOption')}</option>
        {labels.map((label) => (<option key={label.id} value={label.id}>{label.name}</option>))}
      </Select>
      {bulkLabelId ? (
        <Btn variant="subtle" disabled={isSavingState} onClick={() => void applyBulkLabelAdd()}>{t('board.bulk.addLabel')}</Btn>
      ) : null}
      <Select size="sm" disabled={readOnlyTeam} aria-label={t('board.bulk.removeLabelLabel')} value={bulkRemoveLabelId} onChange={(event) => setBulkRemoveLabelId(event.target.value)}>
        <option value="">{t('board.bulk.removeLabelOption')}</option>
        {labels.map((label) => (<option key={label.id} value={label.id}>{label.name}</option>))}
      </Select>
      {bulkRemoveLabelId ? (
        <Btn variant="subtle" disabled={isSavingState} onClick={() => void applyBulkLabelRemove()}>{t('board.bulk.removeLabel')}</Btn>
      ) : null}
    </BulkActionBar>
  );


  const peekParent = peekDetail?.parent ?? peekIssue?.parent ?? null;
  const peekReturnTo = peekSession.returnStack.at(-1) ?? null;

  async function loadPeekServerCopy(issueId: string): Promise<{ description: string; revision: number } | null> {
    try {
      const result = await peekClient.query<{ issue: { id: string; description?: string | null; revision: number } | null }>({ query: ISSUE_DETAIL_QUERY, variables: { id: issueId }, fetchPolicy: 'no-cache' });
      const issue = result.data?.issue;
      if (!issue || issue.id !== issueId || typeof issue.revision !== 'number') return null;
      return { description: issue.description ?? '', revision: issue.revision };
    } catch {
      return null;
    }
  }

  // Description saves do not go through persistIssueUpdate: that helper rolls
  // the card back on failure, which would throw away the draft the conflict
  // panel has to keep. A late response is applied by generation, so a switch
  // during the wait cannot land it on the issue now on screen.
  async function savePeekDescription(request: PeekSaveRequest): Promise<PeekSaveResult> {
    const known = issueOverrides[request.issueId] ?? baseIssues.find((item) => item.id === request.issueId) ?? null;
    try {
      const result = await runIssueUpdate({
        variables: {
          id: request.issueId,
          input: { description: request.text, expectedRevision: request.expectedRevision },
        },
      });
      const payload = result.data?.issueUpdate;
      if (!payload?.success || !payload.issue) {
        const message = payload?.message ?? t('board.page.couldNotSave');
        const conflict = isRevisionConflict(message);
        return { ok: false, conflict, message, server: conflict ? await loadPeekServerCopy(request.issueId) : null };
      }
      const returned = payload.issue;
      setIssueOverrides((current) => {
        const base = current[request.issueId] ?? baseIssues.find((item) => item.id === request.issueId) ?? returned;
        return replaceIssueOverride(current, request.issueId, mergeIssueWithPreservedComments(base, {
          ...returned,
          description: returned.description ?? request.text,
        }));
      });
      const savedText = peekSessionRef.current.drafts[request.issueId]?.savedText;
      if (known) {
        const change = fieldChange(
          { ...known, description: savedText ?? known.description ?? null },
          { description: request.text },
          returned.revision,
          fieldNames,
        );
        if (change) recordFieldGesture([change]);
      }
      return { ok: true, revision: returned.revision, description: returned.description ?? request.text };
    } catch (caught) {
      const conflict = caught instanceof IssueUpdateRefused && isRevisionConflict(caught.reason);
      const message = changeErrorMessage(caught, t('board.page.couldNotSave'));
      return { ok: false, conflict, message, server: conflict ? await loadPeekServerCopy(request.issueId) : null };
    }
  }

  async function savePeekField(patch: { stateId?: string; assigneeId?: string | null }): Promise<{ revision: number; description: string } | { message: string }> {
    const issue = peekIssue;
    if (!issue || !canWriteTeam) return { message: t('board.page.cannotEdit') };
    try {
      if (patch.stateId && patch.stateId !== issue.state.id) {
        const state = selectedTeam?.states.nodes.find((item) => item.id === patch.stateId) ?? null;
        if (!state) return { message: t('board.page.stateNotOnBoard') };
        if (state.type === 'CANCELED') return { message: t('board.page.cancelFromBoard') };
        const updated = await persistIssueUpdate(issue, { stateId: patch.stateId }, (current) => ({ ...current, state }));
        if (!updated) return { message: t('board.page.statusSaveFailed') };
        return { revision: updated.revision, description: updated.description ?? peekSessionRef.current.drafts[issue.id]?.savedText ?? '' };
      }
      if (patch.assigneeId !== undefined && patch.assigneeId !== (issue.assignee?.id ?? null)) {
        const assigneeId = patch.assigneeId;
        const updated = await persistIssueUpdate(issue, { assigneeId }, (current) => ({
          ...current,
          assignee: assigneeId ? users.find((user) => user.id === assigneeId) ?? null : null,
        }));
        if (!updated) return { message: t('board.page.assigneeSaveFailed') };
        return { revision: updated.revision, description: updated.description ?? peekSessionRef.current.drafts[issue.id]?.savedText ?? '' };
      }
      return { revision: issue.revision, description: issue.description ?? peekSessionRef.current.drafts[issue.id]?.savedText ?? '' };
    } catch (caught) {
      const message = changeErrorMessage(caught, t('board.page.couldNotSave'));
      if (caught instanceof IssueUpdateRefused && isRevisionConflict(caught.reason)) {
        const server = await loadPeekServerCopy(issue.id);
        if (server) return server;
      }
      return { message };
    }
  }

  function followPeekParent() {
    if (!peekParent) return;
    const onBoard = boardVisibleIssues.find((item) => item.id === peekParent.id);
    if (!onBoard) {
      setPeekAsideNote(t('board.page.notOnBoard', { identifier: peekParent.identifier }));
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('issue', peekParent.identifier);
        return next;
      });
      return;
    }
    setPeekAsideNote(null);
    const snap = peekSnap(onBoard, peekDetail?.id === onBoard.id ? peekDetail : null);
    updatePeek((current) => followPeekRelation(current, snap ?? {
      id: onBoard.id,
      identifier: onBoard.identifier,
      description: onBoard.description ?? '',
      revision: onBoard.revision,
    }));
    setPeekIssueId(onBoard.id);
    setFocusedIssueId(onBoard.id);
  }

  function backFromPeek() {
    const target = peekSessionRef.current.returnStack.at(-1);
    if (!target) return;
    setPeekAsideNote(null);
    updatePeek(returnPeek);
    setPeekIssueId(target.id);
    setFocusedIssueId(target.id);
  }

  return (
    <main ref={boardMainRef} className="board-page" tabIndex={-1}>
      {picker ? (
        <QuickPicker
          title={`${t(pickerTitles[picker.kind])}${picker.targetIds.length > 1 ? t('board.quickPicker.issueCount', { count: picker.targetIds.length }) : ` · ${boardVisibleIssues.find((issue) => issue.id === picker.targetIds[0])?.identifier ?? ''}`}`}
          options={pickerOptions(picker.kind, picker.targetIds)}
          onPick={(option) => applyPick(picker.kind, picker.targetIds, option)}
          onClose={() => setPicker(null)}
        />
      ) : null}
      {peekIssue ? (
        <IssuePeek
          issue={peekIssue}
          parent={peekParent}
          session={peekSession}
          onSession={updatePeek}
          canWrite={canWriteTeam}
          ready={peekSnap(peekIssue, peekDetail) != null}
          states={selectedTeam?.states.nodes ?? []}
          users={users}
          returnTo={peekReturnTo}
          asideNote={peekAsideNote}
          saveDescription={savePeekDescription}
          saveField={savePeekField}
          loadServerCopy={loadPeekServerCopy}
          onFollow={followPeekParent}
          onBack={backFromPeek}
          onOpenAside={() => openIssue(peekIssue)}
          onClose={() => setPeekIssueId(null)}
        />
      ) : null}
      {phonePage}
      {phonePage ? null : (
        <PageHeader
          crumbs={(
            <>
              {selectedTeam ? (
                <Link to={`/?team=${encodeURIComponent(selectedTeam.key)}`} className="mono page-header__crumb-key">
                  {selectedTeam.key}
                </Link>
              ) : null}
              <span className="page-header__crumb">{selectedTeam?.name ?? t('common.appName')}</span>
              <span className="page-header__crumb-sep" aria-hidden="true"><IcoChevR size={12} /></span>
            </>
          )}
          title={activeProject ? activeProject.name : isBacklogView ? t('shell.nav.backlog') : t('board.group.all')}
          count={activeProject
            ? activeProject.issueCount
            : (queryData?.projectSummary?.totalCount ?? boardVisibleIssues.length)}
          hint={isBacklogView ? (
            <>
              <span>{t('board.page.backlogHint', { team: selectedTeam?.name ?? t('board.page.yourWorkspace') })}</span>{' '}
              <span><Message id="board.page.proposalsHint" values={{ link: <Link to="/candidates">{t('shell.nav.candidates')}</Link> }} /></span>
            </>
          ) : (
            <span>{t('board.page.overviewHint', { team: selectedTeam?.name ?? t('board.page.yourWorkspace') })}</span>
          )}
          actions={headerActions}
        />
      )}

      {phonePage ? null : isBacklogView ? (
        <BacklogPage
          issues={serverFilteredIssues}
          labels={labels}
          selectedTeam={selectedTeam}
          users={users}
          onSelectIssue={openIssue}
          focusedIssueId={focusedIssueId}
          selectedIds={selectedIssueIds}
          setSelectedIds={setSelectedIssueIds}
          onVisibleIssuesChange={setBacklogVisibleIssues}
          projectFilter={projectFilter}
          projectKey={rawProjectKey}
          workFilterState={workFilterState}
          onApplyScope={applyViewScope}
          notices={notices}
          loading={loading && !queryData}
          onBulkStateChange={(stateId, issues) => applyBulkStateChange(stateId, issues)}
          onSupersededFilter={() => writeBoardQuery('superseded:yes -state-type:canceled,completed')}
        />
      ) : (
        <>
          <PageToolbar aria-label={t('board.page.toolbarLabel')} projects={projectFilter} filters={boardFilters} view={boardViewControls} />
          {notices}
        </>
      )}

      {phonePage || isBacklogView ? null : loading && !queryData ? (
        <PageBody>
          <LoadingState>{t('board.page.loading')}</LoadingState>
        </PageBody>
      ) : noTeamYet ? (
        <PageBody>
          <EmptyState title={t('board.page.noTeamTitle')} body={t('board.page.noTeam')} />
        </PageBody>
      ) : (
        <PageBody width="full" padding="none">
        <DndContext
          sensors={readOnlyTeam ? NO_SENSORS : sensors}
          collisionDetection={kanbanCollisionDetection}
          onDragStart={(event) => {
            const draggedId = String(event.active.id);
            const draggedIssue = visibleIssues.find((item) => item.id === draggedId);
            // By touch or keyboard a card shown in several groups does not say which copy
            // was picked up, so then nothing is taken off it, only added.
            const shownIn = issueGroups.filter((group) => group.issues.some((issue) => issue.id === draggedId));
            dragSourceGroupRef.current = shownIn.length === 1 ? shownIn[0]!.id : null;
            snapshotDragSelection(draggedId);
            setActiveIssueId(draggedId);
            setDragOriginStateId(draggedIssue?.state.id ?? null);
            setDragPreviewStateId(null);
            setMutationError(null);
          }}
          onDragOver={handleDragOver}
          onDragCancel={() => {
            setActiveIssueId(null);
            setDragPreviewStateId(null);
            setDragOriginStateId(null);
          }}
          onDragEnd={(event) => void handleDragEnd(event)}
        >
          {boardViewState.viewMode === 'board' && boardViewState.groupBy === 'status' ? (
            <section className="board-grid" aria-label={t('board.page.kanbanLabel')}>
              {columns.map((column) => (
                <Column
                  key={column.stateId}
                  title={column.name}
                  stateId={column.stateId}
                  focusedIssueId={focusedIssueId}
                  collapsed={!!collapsedColumns[column.stateId]}
                  onToggleCollapse={() => toggleColumnCollapse(column.stateId)}
                  issues={issuesByState[column.stateId] ?? EMPTY_ISSUES}
                  unloadedCount={isTeamSwitching ? 0 : unloadedByState[column.stateId] ?? 0}
                  loadingMore={columnIssues.loading.has(column.stateId)}
                  onLoadMore={() => loadColumn(column.stateId)}
                  onToggleIssueSelection={toggleIssueSelection}
                  selectedIssueIds={selectedIssueIds}
                  onNativeDragStart={(payload) => {
                    snapshotDragSelection(payload.issueId);
                    setActiveIssueId(payload.issueId);
                    setDragOriginStateId(payload.stateId);
                    setDragPreviewStateId(payload.stateId);
                    setMutationError(null);
                  }}
                  onNativeDragEnd={() => {
                    setActiveIssueId(null);
                    setDragPreviewStateId(null);
                    setDragOriginStateId(null);
                  }}
                  onNativeDropIssue={(payload, targetStateId) => {
                    void handleNativeDropIssue(payload, targetStateId);
                  }}
                  onSelectIssue={openIssue}
                  onFilterProject={handleSelectProject}
                />
              ))}
            </section>
          ) : boardViewState.viewMode === 'board' ? (
            <KanbanView
              groups={issueGroups}
              focusedIssueId={focusedIssueId}
              selectedIssueIds={selectedIssueIds}
              onSelectIssue={openIssue}
              onToggleIssueSelection={toggleIssueSelection}
              onInlineCreate={handleInlineCreate}
              onNativeDragStart={(payload, groupId) => {
                dragSourceGroupRef.current = groupId ?? null;
                snapshotDragSelection(payload.issueId);
                setActiveIssueId(payload.issueId);
                setDragOriginStateId(payload.stateId);
                setMutationError(null);
              }}
              onNativeDragEnd={() => {
                setActiveIssueId(null);
                setDragPreviewStateId(null);
                setDragOriginStateId(null);
              }}
              onNativeDropGroup={(payload, group) => void applyGroupDrop(payload.issueId, group)}
              onFilterProject={handleSelectProject}
            />
          ) : (
            <section className="board-list" aria-label={t('board.page.listLabel')}>
              {issueGroups.map((group: BoardIssueGroup) => (
                <div key={group.id}>
                  {boardViewState.groupBy !== 'none' && (
                    <div className="issue-group-header">
                      {group.meta?.priority !== undefined && (
                        <PriorityIcon level={group.meta.priority} size={13} />
                      )}
                      {group.meta?.repository !== undefined && (
                        <span className="issue-group-header__icon">
                          <IcoProject size={13} />
                        </span>
                      )}
                      <span className="issue-group-header__label">{group.label}</span>
                      <span className="issue-group-header__count">{group.issues.length}</span>
                      {group.meta?.repository !== undefined && group.issues.length > 0 && (
                        <span className="issue-group-header__progress">
                          {t('board.page.completedCount', { done: group.issues.filter((i) => i.state.type === 'COMPLETED').length, total: group.issues.length })}
                        </span>
                      )}
                      <button
                        type="button"
                        className="issue-group-header__create"
                        onClick={() => setInlineCreateGroupId(
                          inlineCreateGroupId === group.id ? null : group.id,
                        )}
                        title={t('board.group.create')}
                      >
                        <IcoPlus size={12} />
                      </button>
                    </div>
                  )}
                  {inlineCreateGroupId === group.id && (
                    <InlineCreate
                      contextLabel={group.label}
                      onSubmit={(title) => handleInlineCreate(title, group.meta)}
                      onCancel={() => setInlineCreateGroupId(null)}
                    />
                  )}
                  {group.issues.map((issue: IssueSummary) => (
                    <IssueCard
                      key={issue.id}
                      issue={issue}
                      isFocused={focusedIssueId === issue.id}
                      isSelected={selectedIssueIds.includes(issue.id)}
                      onSelect={openIssue}
                      onToggleSelected={toggleIssueSelection}
                      onFilterProject={handleSelectProject}
                      groupId={group.id}
                      onNativeDragStart={(payload, groupId) => {
                        dragSourceGroupRef.current = groupId ?? null;
                        snapshotDragSelection(payload.issueId);
                        setActiveIssueId(payload.issueId);
                        setDragOriginStateId(payload.stateId);
                        setDragPreviewStateId(boardViewState.groupBy === 'status' ? payload.stateId : null);
                        setMutationError(null);
                      }}
                      onNativeDragEnd={() => {
                        setActiveIssueId(null);
                        setDragPreviewStateId(null);
                        setDragOriginStateId(null);
                      }}
                    />
                  ))}
                  {group.issues.length === 0 && boardViewState.groupBy !== 'none' && inlineCreateGroupId !== group.id && (
                    <div className="issue-group-empty">{t('board.group.empty')}</div>
                  )}
                </div>
              ))}
            </section>
          )}

          <DragOverlay>
            {activeIssue ? <IssueCard issue={activeIssue} sortable={false} /> : null}
          </DragOverlay>
        </DndContext>
        {bulkActionBar}
        </PageBody>
      )}

      {closeReasonDialog}
      {batchCloseReasonDialog}
      {isPhone ? (phoneIssueRef ? (
        <PhoneIssueDrawer
          issueRef={phoneIssueRef}
          onClose={() => {
            setSelectedIssueId(null);
            closeLinkedIssue();
          }}
          onChanged={showSavedIssue}
          onDeleted={dropDeletedIssue}
          returnFocusFallback={boardMainRef}
        />
      ) : null) : linkedIssueRef ? (
        // The issue a link named is not among the board's cards — a filter hid
        // it, or it sits beyond the first page. The drawer asks for that one
        // issue itself and opens it (INV-1469).
        <RouteIssueDrawer key={linkedIssueRef} issueRef={linkedIssueRef} onClose={closeLinkedIssue} returnFocusFallback={boardMainRef} />
      ) : (
        <IssueDetailDrawer
          issue={selectedIssue}
          team={selectedTeam}
          labels={labels}
          users={users}
          savingState={isSavingState}
          errorMessage={mutationError}
          errorNext={nextFor(shownRefusal, mutationError)}
          returnFocusFallback={boardMainRef}
          onClose={() => {
            setSelectedIssueId(null);
            setSearchParams(
              (prev) => {
                const next = new URLSearchParams(prev);
                next.delete('issue');
                return next;
              },
              { replace: true, preventScrollReset: true },
            );
          }}
          onStateChange={persistStateChange}
          onTitleSave={persistTitleChange}
          onDescriptionSave={persistDescriptionChange}
          onContractSave={persistContractChange}
          onLabelsChange={persistLabelsChange}
          onStructureChange={persistStructureChange}
          onFieldsChange={persistFieldsChange}
          onAssigneeChange={persistAssigneeChange}
          onCommentCreate={persistCommentCreate}
          onCommentDelete={persistCommentDelete}
          onIssueDelete={persistIssueDelete}
          {...(!isBacklogView ? { previousIssue: previousBoardIssue } : {})}
          {...(previousBoardIssue ? { onPreviousIssue: () => openIssue(previousBoardIssue) } : {})}
          {...(!isBacklogView ? { nextIssue: nextBoardIssue } : {})}
          {...(nextBoardIssue ? { onNextIssue: () => openIssue(nextBoardIssue) } : {})}
        />
      )}
      {isPhone ? null : <BoardCreateIssueDialog
        // Open state is kept as requested (a shortcut or the graph page may ask before
        // teams load); it only shows for someone who may write in the team.
        isOpen={isCreateOpen && canWriteTeam}
        isSaving={isSavingState}
        teams={teams}
        selectedTeam={selectedTeam}
        createTitle={createTitle}
        createDescription={createDescription}
        projects={placeableProjects}
        placement={createPlacement}
        placementSource={placementSource}
        createMore={createMore}
        errorMessage={createError}
        onPlacementChange={onPlacementChange}
        onCreateMoreChange={setCreateMore}
        createKind={createKind}
        onCreateKindChange={changeCreateKind}
        onClose={() => setIsCreateOpen(false)}
        onSubmit={(event) => void handleCreateIssueSubmit(event)}
        onTitleChange={(value) => editCreateDraft({ title: value })}
        onDescriptionChange={changeCreateDescription}
        restored={createRestored}
        onStartEmpty={startEmptyCreate}
        attributes={createAttributes}
        onAttributesChange={(attributes) => editCreateDraft({ attributes })}
        onTeamChange={changeCreateTeam}
        onReportBug={reportBugInstead}
      />}
      {phoneForm === 'issue' && canWriteTeam ? (
        <PhoneCreate
          title={createTitle}
          description={createDescription}
          kind={createKind}
          properties={createDraft.properties ?? NO_PROPERTIES}
          attributes={createAttributes}
          team={selectedTeam}
          teams={teams}
          users={users}
          viewerId={viewerId}
          labels={labels}
          projects={placeableProjects}
          placement={createPlacement}
          placementSource={placementSource}
          createMore={createMore}
          saving={isSavingState}
          error={createError}
          restored={createRestored}
          onStartEmpty={startEmptyCreate}
          onTitle={(title) => editCreateDraft({ title })}
          onDescription={changeCreateDescription}
          onKind={changeCreateKind}
          onProperties={(properties) => editCreateDraft({ properties })}
          onAttributes={(attributes) => editCreateDraft({ attributes })}
          onTeam={changeCreateTeam}
          onPlacement={(placement) => {
            onPlacementChange(placement);
            // Another place was chosen: a reload does not bring the first one back.
            if (formPlacement) showPhoneForm('issue', true);
          }}
          onCreateMore={setCreateMore}
          onReportBug={reportBugInstead}
          onSubmit={(event) => void handleCreateIssueSubmit(event)}
          onClose={leavePhoneForm}
        />
      ) : null}
      {selectedTeam ? (
        <ReportBugDialog
          initialTitle={reportBugPrefill.title}
          initialDescription={reportBugPrefill.description}
          isOpen={isPhone ? phoneForm === 'bug' && canWriteTeam : isReportBugOpen}
          ownStep={isPhone}
          teamId={selectedTeam.id}
          teamKey={selectedTeam.key}
          projects={placeableProjects}
          labels={labels}
          boardRepository={rawProjectKey}
          onClose={() => {
            setReportBugPrefill({ description: '', title: '' });
            if (isPhone) leavePhoneForm();
            else setIsReportBugOpen(false);
          }}
        />
      ) : null}
      {selectedTeam ? (
        <ReportIncidentDialog
          isOpen={isReportIncidentOpen}
          teamId={selectedTeam.id}
          teamKey={selectedTeam.key}
          projects={placeableProjects}
          labels={labels}
          boardRepository={rawProjectKey}
          onClose={() => setIsReportIncidentOpen(false)}
        />
      ) : null}
    </main>
  );
}

export { getDropTargetStateId };
export { moveIssueToState };
export { DND_ACTIVATION_DISTANCE, DND_TOUCH_HOLD, MousePointerSensor };
export const kanbanCollisionDetection: CollisionDetection = (args) => {
  const pointerMatches = pointerWithin(args);

  if (pointerMatches.length > 0) {
    return pointerMatches;
  }

  const rectMatches = rectIntersection(args);

  if (rectMatches.length > 0) {
    return rectMatches;
  }

  return closestCorners(args);
};
