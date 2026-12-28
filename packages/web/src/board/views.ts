import type { BoardGroupBy, BoardIssueGroup, FieldDefinitionSummary, IssueSummary, LabelSummary, UserSummary } from './types';
import { priorityLabel, stateLabel, t } from '../i18n';
import { readLocalStorageValue } from '../lib/storage';
import { newViewId } from '../lib/view-id';
import { NO_WORK_FILTERS, normalizeWorkFilters, type WorkFilters } from '../work/work-filters';
import { readPendingSavedViews, savedViewsStorageKey, writePendingSavedViews } from '../lib/saved-views-account';

export type BoardSortField = 'identifier' | 'title' | 'updatedAt' | 'createdAt' | 'priority';
export type BoardSortDirection = 'asc' | 'desc';
export type BoardViewMode = 'list' | 'board';

export interface BoardViewState {
  assigneeIds: string[];
  groupBy: BoardGroupBy;
  labelIds: string[];
  query: string;
  sortDirection: BoardSortDirection;
  sortField: BoardSortField;
  stateIds: string[];
  viewMode: BoardViewMode;
  projectKey?: string | null;
  /** Type, kind, priority, owner and text. While the board is open they live in the address; a saved view records them. */
  workFilters: WorkFilters;
}

export interface SavedBoardView {
  id: string;
  name: string;
  state: BoardViewState;
  /** PRIVATE (yours) or TEAM (shared); absent for a view the server has not seen yet (INV-1005). */
  visibility?: 'PRIVATE' | 'TEAM';
  ownerId?: string | null;
}

export interface ApplyBoardViewDetail {
  state: BoardViewState;
  viewId?: string;
}

export interface SavedBoardViewsEventDetail {
  teamKey: string | null;
  views: SavedBoardView[];
}

const DEFAULT_BOARD_VIEW_STATE: BoardViewState = {
  assigneeIds: [],
  groupBy: 'status',
  labelIds: [],
  query: '',
  sortDirection: 'desc',
  sortField: 'updatedAt',
  stateIds: [],
  viewMode: 'board',
  projectKey: null,
  workFilters: NO_WORK_FILTERS,
};

export const APPLY_BOARD_VIEW_EVENT = 'involute:apply-board-view';
export const BOARD_SAVED_VIEWS_EVENT = 'involute:board-saved-views';

function getBoardViewStateStorageKey(teamKey: string) {
  return `involute.board.viewState.${teamKey}`;
}

// Per account as well as per team (INV-1194); null while nobody is signed in.
function getSavedBoardViewsStorageKey(teamKey: string) {
  return savedViewsStorageKey('board', teamKey);
}

function isBoardSortField(value: unknown): value is BoardSortField {
  return value === 'identifier' || value === 'title' || value === 'updatedAt' || value === 'createdAt' || value === 'priority';
}

function isBoardSortDirection(value: unknown): value is BoardSortDirection {
  return value === 'asc' || value === 'desc';
}

function isBoardGroupBy(value: unknown): value is BoardGroupBy {
  return value === 'none' || value === 'project' || value === 'status' || value === 'priority' || value === 'assignee' || value === 'label'
    || (typeof value === 'string' && /^attr:[a-z][a-z0-9_]{1,39}$/.test(value));
}

function isBoardViewMode(value: unknown): value is BoardViewMode {
  return value === 'list' || value === 'board';
}

function normalizeBoardViewState(value: unknown): BoardViewState {
  if (!value || typeof value !== 'object') {
    return DEFAULT_BOARD_VIEW_STATE;
  }

  const candidate = value as Partial<BoardViewState>;

  return {
    assigneeIds: Array.isArray(candidate.assigneeIds)
      ? candidate.assigneeIds.filter((entry): entry is string => typeof entry === 'string')
      : [],
    groupBy: candidate.groupBy !== undefined && isBoardGroupBy(candidate.groupBy)
      ? candidate.groupBy
      : DEFAULT_BOARD_VIEW_STATE.groupBy,
    labelIds: Array.isArray(candidate.labelIds)
      ? candidate.labelIds.filter((entry): entry is string => typeof entry === 'string')
      : [],
    query: typeof candidate.query === 'string' ? candidate.query : '',
    sortDirection: isBoardSortDirection(candidate.sortDirection)
      ? candidate.sortDirection
      : DEFAULT_BOARD_VIEW_STATE.sortDirection,
    sortField: isBoardSortField(candidate.sortField)
      ? candidate.sortField
      : DEFAULT_BOARD_VIEW_STATE.sortField,
    stateIds: Array.isArray(candidate.stateIds)
      ? candidate.stateIds.filter((entry): entry is string => typeof entry === 'string')
      : [],
    viewMode: candidate.viewMode !== undefined && isBoardViewMode(candidate.viewMode)
      ? candidate.viewMode
      : DEFAULT_BOARD_VIEW_STATE.viewMode,
    projectKey: typeof candidate.projectKey === 'string' && candidate.projectKey.trim()
      ? candidate.projectKey.trim()
      : null,
    workFilters: normalizeWorkFilters(candidate.workFilters),
  };
}

function normalizeSavedBoardViews(value: unknown): SavedBoardView[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') {
      return [];
    }

    const candidate = entry as Partial<SavedBoardView>;

    if (typeof candidate.id !== 'string' || typeof candidate.name !== 'string') {
      return [];
    }

    return [
      {
        id: candidate.id,
        name: candidate.name,
        state: normalizeBoardViewState(candidate.state),
        ...(candidate.visibility === 'PRIVATE' || candidate.visibility === 'TEAM' ? { visibility: candidate.visibility } : {}),
        ...(typeof candidate.ownerId === 'string' ? { ownerId: candidate.ownerId } : {}),
      },
    ];
  });
}

export function getDefaultBoardViewState(): BoardViewState {
  return {
    ...DEFAULT_BOARD_VIEW_STATE,
  };
}

export function readStoredBoardViewState(teamKey: string | null): BoardViewState {
  if (typeof window === 'undefined' || !teamKey) {
    return getDefaultBoardViewState();
  }

  const rawValue = readLocalStorageValue(getBoardViewStateStorageKey(teamKey));

  if (!rawValue) {
    return getDefaultBoardViewState();
  }

  try {
    return normalizeBoardViewState(JSON.parse(rawValue));
  } catch {
    return getDefaultBoardViewState();
  }
}

/**
 * The board and the backlog share one project filter, kept with the board: a
 * backlog view that names its project, or none, sets it, or the board's last
 * project would come back on top of the view.
 */
export function storeProjectOfBacklogView(teamKey: string | null, projectKey: string | null | undefined): void {
  if (projectKey !== undefined) writeStoredBoardViewState(teamKey, { ...readStoredBoardViewState(teamKey), projectKey });
}

export function writeStoredBoardViewState(teamKey: string | null, state: BoardViewState): void {
  if (typeof window === 'undefined' || !teamKey) {
    return;
  }

  try {
    window.localStorage.setItem(getBoardViewStateStorageKey(teamKey), JSON.stringify(state));
  } catch {
    // Ignore storage failures in restricted browser contexts.
  }
}

export function readSavedBoardViews(teamKey: string | null): SavedBoardView[] {
  if (typeof window === 'undefined' || !teamKey) {
    return [];
  }

  const storageKey = getSavedBoardViewsStorageKey(teamKey);
  if (!storageKey) return normalizeSavedBoardViews(readPendingSavedViews('board', teamKey));
  const rawValue = readLocalStorageValue(storageKey);

  if (!rawValue) {
    return [];
  }

  try {
    return normalizeSavedBoardViews(JSON.parse(rawValue));
  } catch {
    return [];
  }
}

export function writeSavedBoardViews(teamKey: string | null, views: SavedBoardView[]): void {
  if (typeof window === 'undefined' || !teamKey) {
    return;
  }

  try {
    const storageKey = getSavedBoardViewsStorageKey(teamKey);
    if (storageKey) window.localStorage.setItem(storageKey, JSON.stringify(views));
    else writePendingSavedViews('board', teamKey, views);
  } catch {
    // Ignore storage failures in restricted browser contexts.
  }

  window.dispatchEvent(
    new CustomEvent<SavedBoardViewsEventDetail>(BOARD_SAVED_VIEWS_EVENT, {
      detail: {
        teamKey,
        views,
      },
    }),
  );
}

export function dispatchApplyBoardView(detail: ApplyBoardViewDetail): void {
  if (typeof window === 'undefined') {
    return;
  }

  window.dispatchEvent(
    new CustomEvent<ApplyBoardViewDetail>(APPLY_BOARD_VIEW_EVENT, {
      detail,
    }),
  );
}

/** The digits after the team key: `INV-602` → `602`; a bare number stays as is. */
export function identifierNumber(identifier: string): string {
  return /(\d+)\s*$/.exec(identifier)?.[1] ?? '';
}

export function applyBoardViewState(
  issues: IssueSummary[],
  state: BoardViewState,
  users: UserSummary[],
): IssueSummary[] {
  const normalizedQuery = state.query.trim().toLowerCase();
  // Digits alone mean "find by number" (INV-608): a person typing 602 wants
  // INV-602, not every title that mentions 602 and not INV-1602. The number
  // part of the identifier must start with what was typed, so each further
  // digit narrows the board instead of scattering it.
  const numericQuery = /^\d+$/.test(normalizedQuery) ? normalizedQuery : null;
  const usersById = new Map(users.map((user) => [user.id, user]));

  const nextIssues = issues.filter((issue) => {
    if (numericQuery) {
      // Digits still narrow the board here: the server matches the identifier
      // loosely ("contains -143"), this keeps the number a prefix (INV-608).
      if (!identifierNumber(issue.identifier).startsWith(numericQuery)) {
        return false;
      }
    }
    // Everything else is the server's search: it looked at the same fields
    // (identifier, title, description, parent, project, repository) and
    // returned what matched. The board keeps that answer instead of searching
    // again — the list does not carry the descriptions any more (INV-1470),
    // so a second pass would drop the issues the server matched on theirs.

    if (state.assigneeIds.length > 0) {
      const assigneeKey = issue.assignee?.id ?? 'unassigned';

      if (!state.assigneeIds.includes(assigneeKey)) {
        return false;
      }
    }

    if (state.labelIds.length > 0) {
      const issueLabelIds = issue.labels.nodes.map((label) => label.id);

      if (!state.labelIds.every((labelId) => issueLabelIds.includes(labelId))) {
        return false;
      }
    }

    if (state.stateIds.length > 0 && !state.stateIds.includes(issue.state.id)) {
      return false;
    }

    if (state.projectKey) {
      if (state.projectKey === '__none__') {
        if (issue.repository || issue.projectId || issue.project) {
          return false;
        }
      } else {
        const target = state.projectKey.toLowerCase().trim();
        const directMatch =
          issue.id.toLowerCase() === target ||
          issue.identifier.toLowerCase() === target ||
          (issue.repository && issue.repository.toLowerCase() === target) ||
          (issue.title && issue.title.toLowerCase() === target);

        const repoMatch = Boolean(
          issue.repository &&
          (issue.repository.toLowerCase().includes(target) || target.includes(issue.repository.toLowerCase()))
        );

        const parentMatch = Boolean(
          issue.parent &&
          (issue.parent.id.toLowerCase() === target ||
            issue.parent.identifier.toLowerCase() === target ||
            issue.parent.title.toLowerCase() === target ||
            issue.parent.title.toLowerCase().includes(target) ||
            target.includes(issue.parent.title.toLowerCase()))
        );

        const projectIdMatch = Boolean(
          issue.projectId && issue.projectId.toLowerCase() === target,
        );

        const projectMatch = Boolean(
          issue.project &&
          (issue.project.id.toLowerCase() === target ||
            issue.project.name.toLowerCase() === target ||
            issue.project.name.toLowerCase().includes(target) ||
            target.includes(issue.project.name.toLowerCase()))
        );

        // The server already filtered by the hierarchy; a project without a
        // repository is only recognised by what it says each item sits under (INV-1918).
        const workProjectMatch = Boolean(
          issue.workProject &&
          (issue.workProject.identifier.toLowerCase() === target || issue.workProject.title.toLowerCase() === target),
        );

        if (!directMatch && !workProjectMatch && !repoMatch && !projectIdMatch && !parentMatch && !projectMatch) {
          return false;
        }
      }
    }

    return true;
  });

  const direction = state.sortDirection === 'asc' ? 1 : -1;

  return [...nextIssues].sort((left, right) => {
    const comparison = compareIssuesForBoardSort(left, right, state.sortField, usersById);
    return comparison * direction;
  });
}

export function compareIssuesForBoardSort(
  left: IssueSummary,
  right: IssueSummary,
  sortField: BoardSortField,
  _usersById: Map<string, UserSummary>,
): number {
  let comparison: number;
  switch (sortField) {
    case 'title':
      comparison = left.title.localeCompare(right.title);
      break;
    case 'createdAt':
      comparison = new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
      break;
    case 'updatedAt':
      comparison = new Date(left.updatedAt).getTime() - new Date(right.updatedAt).getTime();
      break;
    case 'priority': {
      // Linear semantics: 1=urgent … 4=low, 0=none. Asc = urgent first, none sinks.
      const leftRank = left.priority === 0 ? 5 : left.priority;
      const rightRank = right.priority === 0 ? 5 : right.priority;
      comparison = leftRank - rightRank;
      break;
    }
    case 'identifier':
    default:
      comparison = left.identifier.localeCompare(right.identifier, undefined, {
        numeric: true,
      });
      break;
  }
  if (comparison !== 0) {
    return comparison;
  }
  // Stable tiebreak so equal keys (e.g. same priority) keep a visible, repeatable order.
  return left.identifier.localeCompare(right.identifier, undefined, { numeric: true });
}

export function buildBoardViewSummary(
  viewState: BoardViewState,
  team: { states: { nodes: Array<{ id: string; name: string }> } } | null,
  users: UserSummary[],
  labels: Array<{ id: string; name: string }>,
): string[] {
  const tokens: string[] = [];

  if (viewState.query.trim()) {
    tokens.push(t('board.summary.query', { value: viewState.query.trim() }));
  }

  if (viewState.projectKey) {
    tokens.push(t('board.summary.project', { value: viewState.projectKey }));
  }

  for (const assigneeId of viewState.assigneeIds) {
    if (assigneeId === 'unassigned') {
      tokens.push(t('board.summary.assignee', { name: t('assignee.unassigned') }));
      continue;
    }

    const user = users.find((candidate) => candidate.id === assigneeId);
    tokens.push(t('board.summary.assignee', { name: user?.name ?? user?.email ?? assigneeId }));
  }

  for (const stateId of viewState.stateIds) {
    const stateName = team?.states.nodes.find((state) => state.id === stateId)?.name;
    tokens.push(t('board.summary.state', { name: stateName ?? stateId }));
  }

  for (const labelId of viewState.labelIds) {
    const labelName = labels.find((label) => label.id === labelId)?.name;
    tokens.push(t('board.summary.label', { name: labelName ?? labelId }));
  }

  tokens.push(t('board.summary.sort', { field: viewState.sortField, direction: viewState.sortDirection }));

  return tokens;
}

export function createSavedBoardViewId(): string {
  return newViewId();
}

const PRIORITY_ORDER = [1, 2, 3, 4, 0];

/** Field types a board can group by: a bounded set of values (INV-1505). */
export const GROUPABLE_FIELD_TYPES = ['ENUM', 'BOOLEAN', 'USER_REF'] as const;

export function groupableFields(definitions: FieldDefinitionSummary[]): FieldDefinitionSummary[] {
  return definitions.filter((definition) => definition.searchable && (GROUPABLE_FIELD_TYPES as readonly string[]).includes(definition.type));
}

/** One group per option (list order), Yes / No, or person, then the items with no value. */
function groupByField(issues: IssueSummary[], definition: FieldDefinitionSummary | undefined, key: string, users: UserSummary[]): BoardIssueGroup[] {
  const valueOf = (issue: IssueSummary) => issue.attributes?.[key];
  const buckets: Array<{ id: string; label: string; match: (value: unknown) => boolean; value?: boolean }> = [];
  if (definition?.type === 'ENUM') {
    for (const option of definition.options) buckets.push({ id: option.value, label: option.label, match: (value) => value === option.value });
  } else if (definition?.type === 'BOOLEAN') {
    buckets.push({ id: 'true', label: t('common.yes'), match: (value) => value === true, value: true }, { id: 'false', label: t('common.no'), match: (value) => value === false, value: false });
  } else {
    const seen = [...new Set(issues.map(valueOf).filter((value): value is string => typeof value === 'string'))];
    for (const id of seen) {
      const user = users.find((entry) => entry.id === id);
      buckets.push({ id, label: user?.name ?? user?.email ?? id, match: (value) => value === id });
    }
  }
  const groups: BoardIssueGroup[] = buckets.map((bucket) => ({ id: `attr-${key}-${bucket.id}`, label: bucket.label, issues: issues.filter((issue) => bucket.match(valueOf(issue))), meta: { attribute: { key, value: bucket.value ?? bucket.id } } }))
    .filter((group) => group.issues.length > 0 || definition?.type !== 'USER_REF');
  const unset = issues.filter((issue) => !buckets.some((bucket) => bucket.match(valueOf(issue))));
  if (unset.length) groups.push({ id: `attr-${key}-none`, label: t('board.group.noValue', { field: definition?.label ?? key }), issues: unset, meta: { attribute: { key, value: null } } });
  return groups;
}

export function groupIssuesBy(
  issues: IssueSummary[],
  groupBy: BoardGroupBy,
  team: { states: { nodes: Array<{ id: string; name: string; type: string; position: number }> } } | null,
  users: UserSummary[],
  labels: LabelSummary[],
  fields: FieldDefinitionSummary[] = [],
): BoardIssueGroup[] {
  if (groupBy === 'none') {
    return [{ id: 'all', label: t('board.group.all'), issues }];
  }

  if (groupBy.startsWith('attr:')) {
    const key = groupBy.slice('attr:'.length);
    return groupByField(issues, fields.find((field) => field.key === key), key, users);
  }

  if (groupBy === 'project') {
    // A project without a repository is grouped by the project itself (INV-1918).
    const projectMap = new Map<string, { repository: string | null; label: string; issues: IssueSummary[] }>();
    const noProjectIssues: IssueSummary[] = [];

    for (const issue of issues) {
      const repo = issue.repository?.trim() || null;
      const key = repo ?? issue.workProject?.identifier;
      if (!key) {
        noProjectIssues.push(issue);
      } else {
        if (!projectMap.has(key)) {
          projectMap.set(key, { repository: repo, label: (repo ? repo.split('/')[1] ?? repo : issue.workProject?.title) || key, issues: [] });
        }
        projectMap.get(key)!.issues.push(issue);
      }
    }

    const sortedProjects = Array.from(projectMap.entries()).sort((a, b) =>
      a[1].label.localeCompare(b[1].label, undefined, { sensitivity: 'base' }));
    const groups: BoardIssueGroup[] = [];

    for (const [key, entry] of sortedProjects) {
      groups.push({
        id: `project-${key}`,
        label: entry.label,
        issues: entry.issues,
        meta: { repository: entry.repository, ...(entry.repository ? {} : { project: key }) },
      });
    }

    if (noProjectIssues.length > 0) {
      groups.push({
        id: 'project-none',
        label: t('board.group.noProject'),
        issues: noProjectIssues,
        meta: { repository: null },
      });
    }

    return groups;
  }

  if (groupBy === 'status') {
    const states = team?.states.nodes ?? [];
    const sortedStates = [...states].sort((a, b) => a.position - b.position);
    const grouped: Record<string, IssueSummary[]> = {};

    for (const state of sortedStates) {
      grouped[state.id] = [];
    }

    for (const issue of issues) {
      if (!grouped[issue.state.id]) {
        grouped[issue.state.id] = [];
      }
      grouped[issue.state.id]!.push(issue);
    }

    return sortedStates.map((state) => ({
      id: state.id,
      label: stateLabel(state),
      issues: grouped[state.id] ?? [],
      meta: { stateId: state.id },
    }));
  }

  if (groupBy === 'priority') {
    const grouped: Record<number, IssueSummary[]> = {};
    for (const p of PRIORITY_ORDER) {
      grouped[p] = [];
    }

    for (const issue of issues) {
      const p = issue.priority;
      if (!grouped[p]) {
        grouped[p] = [];
      }
      grouped[p]!.push(issue);
    }

    return PRIORITY_ORDER.map((p) => ({
      id: `priority-${p}`,
      label: priorityLabel(p),
      issues: grouped[p] ?? [],
      meta: { priority: p },
    }));
  }

  if (groupBy === 'assignee') {
    const assigneeMap = new Map<string, { user: UserSummary | null; issues: IssueSummary[] }>();
    assigneeMap.set('unassigned', { user: null, issues: [] });

    for (const user of users) {
      assigneeMap.set(user.id, { user, issues: [] });
    }

    for (const issue of issues) {
      const key = issue.assignee?.id ?? 'unassigned';
      if (!assigneeMap.has(key)) {
        assigneeMap.set(key, { user: issue.assignee, issues: [] });
      }
      assigneeMap.get(key)!.issues.push(issue);
    }

    const groups: BoardIssueGroup[] = [];

    for (const [key, entry] of assigneeMap) {
      if (entry.issues.length === 0 && key !== 'unassigned') {
        continue;
      }
      groups.push({
        id: `assignee-${key}`,
        label: key === 'unassigned' ? t('assignee.unassigned') : (entry.user?.name ?? entry.user?.email ?? key),
        issues: entry.issues,
        meta: { assigneeId: key === 'unassigned' ? null : key },
      });
    }

    return groups;
  }

  if (groupBy === 'label') {
    const labelMap = new Map<string, { label: LabelSummary; issues: IssueSummary[] }>();

    for (const label of labels) {
      labelMap.set(label.id, { label, issues: [] });
    }

    const noLabelIssues: IssueSummary[] = [];

    for (const issue of issues) {
      if (issue.labels.nodes.length === 0) {
        noLabelIssues.push(issue);
      } else {
        for (const issueLabel of issue.labels.nodes) {
          if (!labelMap.has(issueLabel.id)) {
            labelMap.set(issueLabel.id, { label: issueLabel, issues: [] });
          }
          labelMap.get(issueLabel.id)!.issues.push(issue);
        }
      }
    }

    const groups: BoardIssueGroup[] = [];

    for (const [, entry] of labelMap) {
      if (entry.issues.length === 0) {
        continue;
      }
      groups.push({
        id: `label-${entry.label.id}`,
        label: entry.label.name,
        issues: entry.issues,
        meta: { labelId: entry.label.id },
      });
    }

    if (noLabelIssues.length > 0) {
      groups.push({
        id: 'label-none',
        label: t('board.group.noLabel'),
        issues: noLabelIssues,
      });
    }

    return groups;
  }

  return [{ id: 'all', label: t('board.group.all'), issues }];
}
