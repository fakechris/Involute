import { readStoredBacklogViewState } from '../backlog/views';
import type { WorkflowStateSummary } from '../board/types';
import { getDefaultBoardViewState, readStoredBoardViewState, writeStoredBoardViewState } from '../board/views';
import { readLocalStorageValue } from '../lib/storage';
import { readWorkFilters, writeWorkFilters } from '../work/work-filters';

/**
 * A phone has one Work page (INV-1385), at `/`: it shows one status at a time,
 * and the Backlog and My Issues of a computer are that page with a status or a
 * filter chosen. Which status, and which filters the Work tab returns to, is
 * kept here.
 */

/** The address of the Work page's status: a state's id, or its type (`backlog`) in a link. */
export const PHONE_STATUS_PARAM = 'status';

/** What the Work page has open over it: `issue` creates one, `bug` reports one. In the address, so Back closes it. */
export const PHONE_FORM_PARAM = 'create';

const FILTERS_KEY = 'involute.phone.workFilters';
const statusKey = (teamKey: string) => `involute.phone.status.${teamKey}`;

/** The state the Work page shows: the address's, else the one a filter names, else the last one looked at, else work in progress. */
export function phoneStatusOf(states: readonly WorkflowStateSummary[], teamKey: string | null, wanted: string | null, filteredTo: readonly string[]): string | null {
  const byId = (id: string | null | undefined) => (id ? states.find((state) => state.id === id) : undefined);
  const found =
    byId(wanted) ??
    (wanted ? states.find((state) => state.type.toLowerCase() === wanted.toLowerCase()) : undefined) ??
    byId(filteredTo[0]) ??
    byId(teamKey ? readLocalStorageValue(statusKey(teamKey)) : null) ??
    states.find((state) => state.type === 'STARTED') ??
    states[0];
  return found?.id ?? null;
}

export function storePhoneStatus(teamKey: string, stateId: string): void {
  try {
    window.localStorage.setItem(statusKey(teamKey), stateId);
  } catch {
    // Storage full or blocked: the address still holds it for this visit.
  }
}

function filtersOf(search: string): string {
  const params = new URLSearchParams();
  writeWorkFilters(params, readWorkFilters(new URLSearchParams(search)));
  return params.toString();
}

/** Kept while the person looks at other tabs, as the board keeps its project and people. */
export function rememberPhoneFilters(search: string): void {
  try {
    window.sessionStorage.setItem(FILTERS_KEY, filtersOf(search));
  } catch {
    // The Work tab then opens without them.
  }
}

/** Where the Work tab leads: the Work page as it was left. */
export function phoneWorkTabPath(pathname: string, search: string): string {
  let filters = '';
  if (pathname === '/') {
    filters = filtersOf(search);
  } else {
    try {
      filters = window.sessionStorage.getItem(FILTERS_KEY) ?? '';
    } catch {
      filters = '';
    }
  }
  return filters ? `/?${filters}` : '/';
}

const PERSONAL_VIEWS = ['delegated', 'waiting', 'following', 'due'];

/** The Work page's address for a page that is part of it on a phone; null for any other. */
export function phoneWorkAddress(pathname: string, search: string, teamKey: string | null): string | null {
  const params = new URLSearchParams(search);
  if (pathname === '/backlog') {
    params.set(PHONE_STATUS_PARAM, readStoredBacklogViewState(teamKey).stateIds[0] ?? 'backlog');
  } else if (pathname === '/my-issues' && !PERSONAL_VIEWS.includes(params.get('personal') ?? '')) {
    params.delete('personal');
    params.set('owner', 'me');
    params.set(PHONE_STATUS_PARAM, 'started');
  } else {
    return null;
  }
  return `/?${params.toString()}`;
}

/** What the page kept its filters in, handed to the board's: the Work page reads those. */
export function carryFiltersToWork(pathname: string, teamKey: string | null): void {
  const board = readStoredBoardViewState(teamKey);
  if (pathname === '/my-issues') {
    // All of a person's work: what the board was narrowed to before does not carry over.
    const { sortField, sortDirection, groupBy, viewMode } = board;
    writeStoredBoardViewState(teamKey, { ...getDefaultBoardViewState(), sortField, sortDirection, groupBy, viewMode });
  } else {
    // A saved backlog view keeps its people, labels, states and words here, not in the address.
    const { assigneeIds, labelIds, stateIds, query } = readStoredBacklogViewState(teamKey);
    writeStoredBoardViewState(teamKey, { ...board, assigneeIds, labelIds, stateIds, query });
  }
}
