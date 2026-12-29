import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { phoneStatusOf, phoneWorkAddress, phoneWorkTabPath, rememberPhoneFilters } from './app/phone-work';
import { getDefaultBacklogViewState, writeStoredBacklogViewState } from './backlog/views';
import type { BoardPageQueryVariables, IssueSummary } from './board/types';
import { writeStoredTeamKey } from './board/utils';
import { getDefaultBoardViewState, readStoredBoardViewState, writeStoredBoardViewState } from './board/views';
import { filtersToIql } from './components/WorkFilterBar';
import { PHONE_SCREEN } from './lib/phone-screen';
import { apolloMocks, boardQueryResult, getDocumentSource, getIssue, renderApp } from './test/app-test-helpers';
import { NO_WORK_FILTERS, readWorkFilters } from './work/work-filters';

function screenIs(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === PHONE_SCREEN,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

const states = boardQueryResult.teams.nodes[0]!.states.nodes;
const progress = states.find((state) => state.id === 'state-progress')!;
const issue = (n: number, patch: Partial<IssueSummary>): IssueSummary => ({ ...getIssue('issue-1'), id: `p-${n}`, identifier: `INV-3${n}`, title: `Item ${n}`, state: progress, ...patch });
const data = {
  ...boardQueryResult,
  issueStateCounts: [{ stateId: 'state-progress', count: 3 }, { stateId: 'state-ready', count: 1 }, { stateId: 'state-backlog', count: 1 }],
  issues: {
    ...boardQueryResult.issues,
    nodes: [
      ...boardQueryResult.issues.nodes,
      issue(1, { priority: 0 }),
      issue(2, { priority: 3, repository: 'acme/shop' }),
      issue(3, { priority: 1, labels: { nodes: [{ id: 'label-bug', name: 'Bug' }] }, severity: 'SEV1' }),
    ],
  },
};

const statusButton = (name: RegExp | string) => within(screen.getByRole('group', { name: 'Status' })).getByRole('button', { name });
const rows = () => screen.getAllByRole('button', { name: /^Change status/ }).map((button) => /INV-\d+/.exec(button.getAttribute('aria-label') ?? '')?.[0]);
/** What the board last asked the server for. */
function asked(): BoardPageQueryVariables {
  const calls = apolloMocks.useQuery.mock.calls.filter(([document]) => getDocumentSource(document).includes('query BoardPage('));
  return (calls.at(-1)?.[1] as { variables: BoardPageQueryVariables }).variables;
}
const open = async (path = '/') => {
  renderApp({ data, loading: false }, [path]);
  await screen.findByRole('group', { name: 'Status' });
};

describe('the Work page of a phone (INV-1385)', () => {
  const before = window.matchMedia;
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    screenIs(true);
  });
  afterEach(() => {
    cleanup();
    window.matchMedia = before;
  });

  it('shows one status at a time, work in progress first, in order of priority', async () => {
    await open();
    expect(statusButton('In Progress 3')).toHaveAttribute('aria-pressed', 'true');
    expect(rows()).toEqual(['INV-33', 'INV-32', 'INV-31']);
    expect(screen.queryByRole('region', { name: /column/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Item 3/ })).toHaveTextContent('Bug SEV1 Critical');
    expect(screen.getByRole('link', { name: /Item 2/ })).toHaveTextContent('shop');

    fireEvent.click(statusButton('Ready 1'));
    expect(rows()).toEqual(['INV-2']);
    fireEvent.click(statusButton('Done 0'));
    expect(screen.getByText('No issues here')).toBeInTheDocument();
  });

  it('opens an issue here, and leaves its link to the browser', async () => {
    await open();
    const link = screen.getByRole('link', { name: /Item 3/ });
    expect(link).toHaveAttribute('href', '/issue/INV-33');
    expect(fireEvent.click(link)).toBe(false);
    expect(await screen.findByRole('dialog', { name: 'Issue detail drawer' })).toBeInTheDocument();
  });

  it('comes back to the status a link named', async () => {
    await open('/?status=state-done');
    cleanup();
    await open();
    expect(statusButton('Done 0')).toHaveAttribute('aria-pressed', 'true');
  });

  it('comes back to the status looked at last', async () => {
    await open();
    fireEvent.click(statusButton('Ready 1'));
    cleanup();
    await open();
    expect(statusButton('Ready 1')).toHaveAttribute('aria-pressed', 'true');
  });

  it('changes a status from a sheet', async () => {
    const ready = states.find((state) => state.id === 'state-ready')!;
    const update = vi.fn().mockResolvedValue({ data: { issueUpdate: { success: true, message: null, issue: { ...data.issues.nodes.at(-1)!, state: ready, revision: 2 } } } });
    const mutations = apolloMocks.useMutation.getMockImplementation() as (...args: unknown[]) => unknown;
    apolloMocks.useMutation.mockImplementation((...args: unknown[]) => (getDocumentSource(args[0]).includes('mutation IssueUpdate') ? [update] : mutations(...args)));
    try {
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Change status: In Progress, INV-33' }));
      const sheet = screen.getByRole('dialog', { name: 'Change status' });
      expect(within(sheet).getByRole('button', { name: /In Progress/ })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(within(sheet).getByRole('button', { name: /Ready/ }));
      await waitFor(() => expect(rows()).toEqual(['INV-32', 'INV-31']));
      expect(update).toHaveBeenCalledWith({ variables: { id: 'p-3', input: { stateId: 'state-ready', expectedRevision: 1 } } });
      expect(screen.queryByRole('dialog', { name: 'Change status' })).not.toBeInTheDocument();
    } finally {
      apolloMocks.useMutation.mockImplementation(mutations);
    }
  });

  it('filters by several priorities, by people, and by what is mine', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const sheet = screen.getByRole('dialog', { name: 'Filter' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'High' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Urgent' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Unassigned' }));
    expect(asked()).toMatchObject({ query: '-priority:3 -priority:4 -priority:0', filter: { assigneeIds: ['unassigned'] } });
    fireEvent.click(within(sheet).getByRole('button', { name: /^Show \d+ issues?$/ }));
    expect(screen.getByRole('button', { name: 'Filter, 3 chosen' })).toBeInTheDocument();

    // "Assigned to me" is a choice of people too, so it takes the place of Unassigned.
    fireEvent.click(screen.getByRole('button', { name: 'Assigned to me' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bugs' }));
    expect(asked().query).toBe('label:bug -priority:3 -priority:4 -priority:0 assignee:me');
    expect(asked().filter).not.toHaveProperty('assigneeIds');

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(asked()).not.toHaveProperty('query');
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
  });

  it('shows a filter it has no control for, and lets go of it', async () => {
    await open('/?kind=EPIC&query=refund');
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter: Epic' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter: refund' }));
    expect(screen.queryByRole('button', { name: /^Remove filter/ })).not.toBeInTheDocument();
    expect(asked()).not.toHaveProperty('query');
  });

  it('is where Backlog and My Issues lead, with their filters', async () => {
    writeStoredTeamKey('INV');
    writeStoredBacklogViewState('INV', { ...getDefaultBacklogViewState(), labelIds: ['label-task'] });
    await open('/backlog');
    expect(statusButton('Backlog 1')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Remove Label: task' })).toBeInTheDocument();
    cleanup();

    writeStoredBoardViewState('INV', { ...getDefaultBoardViewState(), projectKey: 'acme/shop', assigneeIds: ['user-1'], sortField: 'title' });
    await open('/my-issues');
    expect(screen.getByRole('button', { name: 'Assigned to me' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All projects' })).toBeInTheDocument();
    expect(readStoredBoardViewState('INV')).toMatchObject({ projectKey: null, assigneeIds: [], sortField: 'title' });
  });

  it('is not on a computer', async () => {
    screenIs(false);
    renderApp({ data, loading: false }, ['/backlog']);
    expect(await screen.findByRole('heading', { name: 'Backlog' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Status' })).not.toBeInTheDocument();
  });
});

describe('where the Work page is', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('keeps the personal views on their own page', () => {
    expect(phoneWorkAddress('/my-issues', '?personal=due', 'INV')).toBeNull();
    expect(phoneWorkAddress('/my-issues', '?personal=', 'INV')).toBe('/?owner=me&status=started');
    expect(phoneWorkAddress('/backlog', '?type=bug', 'INV')).toBe('/?type=bug&status=backlog');
    expect(phoneWorkAddress('/projects', '', 'INV')).toBeNull();
  });

  it('opens a backlog view on the state it names', () => {
    writeStoredBacklogViewState('INV', { ...getDefaultBacklogViewState(), stateIds: ['state-ready'] });
    expect(phoneWorkAddress('/backlog', '', 'INV')).toBe('/?status=state-ready');
  });

  it('brings the Work tab back to the filters left there', () => {
    rememberPhoneFilters('?owner=me&priority=2,1&issue=INV-1&project=a%2Fb');
    expect(phoneWorkTabPath('/inbox', '')).toBe('/?priority=1%2C2&owner=me');
    expect(phoneWorkTabPath('/', '?type=bug&issue=INV-1')).toBe('/?type=bug');
    rememberPhoneFilters('');
    expect(phoneWorkTabPath('/inbox', '')).toBe('/');
  });

  it('finds the status an address names, by id or by type', () => {
    expect(phoneStatusOf(states, 'INV', 'state-done', [])).toBe('state-done');
    expect(phoneStatusOf(states, 'INV', 'backlog', [])).toBe('state-backlog');
    expect(phoneStatusOf(states, 'INV', 'gone', ['state-ready'])).toBe('state-ready');
    expect(phoneStatusOf(states, 'INV', null, [])).toBe('state-progress');
    expect(phoneStatusOf([], 'INV', null, [])).toBeNull();
  });
});

describe('several priorities in one filter', () => {
  it('ask for any of them', () => {
    const iql = (priority: string) => filtersToIql({ ...NO_WORK_FILTERS, priority });
    expect(iql('2')).toBe('priority:2');
    expect(iql('1,0')).toBe('-priority:2 -priority:3 -priority:4');
    expect(iql('1,2,3,4,0')).toBe('');
    expect(readWorkFilters(new URLSearchParams('priority=0,9,1')).priority).toBe('1,0');
  });
});
