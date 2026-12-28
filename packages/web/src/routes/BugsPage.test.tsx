import { useQuery } from '@apollo/client/react';
import { BUGS_PAGE_QUERY } from '../board/queries';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CombinedGraphQLErrors } from '@apollo/client/errors';

import { readOnlyTeamMessage } from '../lib/load-errors';
import { BugsPage } from './BugsPage';
import { writeStoredTeamKey } from '../board/utils';
import { expectRowOpensDrawer, renderWithDrawerHost } from '../test/drawer-host-harness';
import { GRAPH_PROJECTS_QUERY } from '../work/queries';

vi.mock('../components/RouteIssueDrawer', () => import('../test/route-issue-drawer-stub'));

const bugsPageData = {
  bugSummary: {
    openCount: 3,
    closedCount: 2,
    byPriority: [
      { priority: 1, count: 1 },
      { priority: 2, count: 1 },
      { priority: 0, count: 1 },
    ],
    byRepository: [
      { repository: 'fakechris/Involute', openCount: 2, closedCount: 2 },
      { repository: null, project: { identifier: 'INV-200', title: 'Internal project' }, openCount: 1, closedCount: 0 },
      { repository: null, project: null, openCount: 0, closedCount: 1 },
    ],
    byTypeLabel: [{ label: 'ui', count: 2 }],
    unclaimedOpenCount: 2,
    oldestOpenAgeDays: 12.4,
    avgOpenAgeDays: 6.1,
    createdPerWeek: [
      { weekStart: '2026-07-20', count: 0 },
      { weekStart: '2026-07-27', count: 1 },
      { weekStart: '2026-08-03', count: 0 },
      { weekStart: '2026-08-10', count: 0 },
      { weekStart: '2026-08-17', count: 3 },
      { weekStart: '2026-08-24', count: 0 },
      { weekStart: '2026-08-31', count: 1 },
      { weekStart: '2026-09-07', count: 2 },
    ],
    mostDuplicated: [
      { id: 'issue-high', identifier: 'INV-32', title: 'High wrong totals', priority: 2, duplicateCount: 3 },
      { id: 'issue-urgent', identifier: 'INV-30', title: 'Urgent crash on save', priority: 1, duplicateCount: 1 },
    ],
    metrics: {
      regression: {
        windowDays: 30, deliveredCount: 4, regressedCount: 1, regressionCount: 2, regressionRate: 0.25,
        byProject: [{ id: 'p', identifier: 'INV-1', title: 'Regression QA project', deliveredCount: 4, regressedCount: 1, regressionRate: 0.25 }],
        byMilestone: [{ id: null, identifier: null, title: 'No milestone', deliveredCount: 4, regressedCount: 1, regressionRate: 0.25 }],
      },
      triageHoursP50: 3.5,
      triageHoursP90: 70,
      triagedCount: 4,
      untriagedCount: 2,
      slaMetCount: 3,
      slaBreachedClosedCount: 1,
      slaMetRate: 0.75,
      atRiskOpenCount: 1,
      breachedOpen: [{ id: 'issue-urgent', identifier: 'INV-30', title: 'Urgent crash on save', overdueHours: 5.5 }],
      bySource: [
        { source: 'HUMAN_REPORT', count: 3 },
        { source: 'AGENT', count: 2 },
      ],
      byResolution: [
        { resolution: 'INVALID', source: 'AGENT', count: 1 },
        { resolution: 'WONT_DO', source: 'HUMAN_REPORT', count: 1 },
      ],
      unplacedOpenCount: 1,
      closedEverCount: 8,
      reopenedCount: 2,
      reopenRate: 0.25,
      autoAcceptedCount: 4,
      reopenedAfterAutoAcceptCount: 1,
      reopenedAfterAutoAcceptRate: 0.25,
    },
  },
  issues: {
    nodes: [
      {
        id: 'issue-low',
        identifier: 'INV-31',
        title: 'Low priority polish',
        priority: 0,
        repository: null,
        createdAt: '2026-08-01T10:00:00.000Z',
        updatedAt: '2026-09-09T10:00:00.000Z',
        state: { id: 'state-ready', name: 'Ready', type: 'UNSTARTED', position: 1 },
        team: { id: 'team-1', key: 'INV' },
        labels: { nodes: [{ id: 'label-bug', name: 'bug' }] },
      },
      {
        id: 'issue-urgent',
        identifier: 'INV-30',
        title: 'Urgent crash on save',
        revision: 4,
        priority: 1,
        repository: 'fakechris/Involute',
        createdAt: '2026-08-02T10:00:00.000Z',
        updatedAt: '2026-09-01T10:00:00.000Z',
        state: { id: 'state-ready', name: 'Ready', type: 'UNSTARTED', position: 1 },
        team: { id: 'team-1', key: 'INV' },
        labels: { nodes: [{ id: 'label-bug', name: 'bug' }] },
      },
      {
        id: 'issue-high',
        identifier: 'INV-32',
        title: 'High wrong totals',
        priority: 2,
        repository: 'fakechris/Involute',
        createdAt: '2026-08-03T10:00:00.000Z',
        updatedAt: '2026-09-05T10:00:00.000Z',
        state: { id: 'state-progress', name: 'In Progress', type: 'STARTED', position: 2 },
        team: { id: 'team-1', key: 'INV' },
        labels: { nodes: [{ id: 'label-bug', name: 'bug' }] },
      },
      {
        id: 'issue-done',
        identifier: 'INV-10',
        title: 'Fixed last week',
        priority: 1,
        repository: 'fakechris/Involute',
        createdAt: '2026-07-01T10:00:00.000Z',
        updatedAt: '2026-08-20T10:00:00.000Z',
        state: { id: 'state-done', name: 'Done', type: 'COMPLETED', position: 4 },
        team: { id: 'team-1', key: 'INV' },
        labels: { nodes: [{ id: 'label-bug', name: 'bug' }] },
      },
    ],
    pageInfo: { endCursor: null, hasNextPage: false },
  },
  teams: {
    nodes: [{
      id: 'team-1',
      key: 'INV',
      viewerCanWrite: true,
      states: {
        nodes: [
          { id: 'state-backlog', name: 'Backlog', type: 'BACKLOG', position: 0 },
          { id: 'state-ready', name: 'Ready', type: 'UNSTARTED', position: 1 },
          { id: 'state-progress', name: 'In Progress', type: 'STARTED', position: 2 },
        ],
      },
    }],
  },
};

const mockUpdate = vi.fn();

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
});

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn(() => ({
    data: bugsPageData,
    loading: false,
    error: undefined,
    refetch: vi.fn(),
  })),
  useMutation: vi.fn(() => [mockUpdate, { loading: false }]),
  useLazyQuery: vi.fn(() => [vi.fn(), { data: undefined, loading: false, error: undefined }]),
}));

vi.mock('../lib/session', () => ({
  fetchSessionState: vi.fn().mockResolvedValue({ authenticated: true, authMode: 'session', googleOAuthConfigured: false, viewer: { email: 'me@test', globalRole: 'USER', id: 'user-me', name: 'Me' } }),
}));

function LocationState() {
  const { pathname, search } = useLocation();
  return <pre data-testid="location-state">{pathname}{search}</pre>;
}

describe('BugsPage', () => {
  it('asks for the project of each bug, which the project filter reads', () => {
    const source = BUGS_PAGE_QUERY.loc?.source.body ?? '';
    expect(source.slice(source.indexOf('issues('), source.indexOf('pageInfo'))).toContain('workProject');
  });

  it('renders the regression rate and delivery distributions (INV-752)', () => {
    render(<MemoryRouter><BugsPage /></MemoryRouter>);
    expect(screen.getByLabelText('Triage and SLA')).toHaveTextContent('25%Regression rate: 1 of 4 items Done in the last 30 days');
    expect(screen.getByLabelText('Regressions by project')).toHaveTextContent('Regression QA project4125%');
    const disclosure = screen.getByText('Trends, breakdowns and deployment comparison');
    expect(disclosure.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(disclosure);
    const distribution = screen.getByRole('region', { name: 'Regression distribution by project' });
    expect(distribution).toHaveClass('bugs-table-scroll');
    expect(distribution).toHaveAttribute('tabindex', '0');
    expect(within(distribution).getByRole('columnheader', { name: 'Rate' })).toBeVisible();
    expect(screen.getByLabelText('Regressions by milestone')).toHaveTextContent('No milestone4125%');
  });
  it('shows triage time, SLA outcomes, breaches, sources and unplaced bugs (INV-751)', () => {
    render(
      <MemoryRouter>
        <BugsPage />
      </MemoryRouter>,
    );
    const triage = screen.getByLabelText('Triage and SLA');
    expect(triage).toHaveTextContent('2Candidates waiting for triage');
    expect(triage).toHaveTextContent('3.5h / 3dTime to triage, median / 90th percentile (4 triaged)');
    expect(triage).toHaveTextContent('75%Closed within SLA (3 of 4 closed)');
    expect(screen.getByLabelText('Bug statistics')).toHaveTextContent('1 / 1Open bugs past SLA / near the SLA deadline');
    expect(triage).toHaveTextContent('1Open bugs not in any project tree (goal 0)');
    expect(within(triage).getByRole('link', { name: /Candidates waiting for triage/ })).toHaveAttribute('href', '/candidates?type=bug');
    const breaches = screen.getByLabelText('Open bugs past their SLA');
    expect(breaches).toHaveTextContent('INV-30');
    expect(breaches).toHaveTextContent('5.5h over');
    expect(screen.getByLabelText('Bugs by source')).toHaveTextContent('Reported by people3Filed by agents2');
  });

  it('shows the reopen rate and reopens after the Auto-Accept Gate accepted (INV-1120)', () => {
    render(
      <MemoryRouter>
        <BugsPage />
      </MemoryRouter>,
    );
    const triage = screen.getByLabelText('Triage and SLA');
    expect(triage).toHaveTextContent('25%Reopened (2 of 8 closed)');
    expect(triage).toHaveTextContent('25%Reopened after auto-accept (1 of 4)');
  });

  it('shows why bugs were closed without a fix, by reporter, with the false-report rate (INV-1118)', () => {
    render(
      <MemoryRouter>
        <BugsPage />
      </MemoryRouter>,
    );
    const panel = screen.getByLabelText('Bugs closed without a fix');
    const rows = within(panel).getAllByRole('row').map((row) => row.textContent);
    expect(rows).toEqual([
      'ResolutionReported by peopleFiled by agentsOther',
      "Won't do100",
      'Invalid (not a real problem)010',
      'Invalid or not reproducible, share of all reported0%50%—',
    ]);
  });

  it('lists the open bugs reported again most, most duplicates first (INV-1124)', () => {
    render(
      <MemoryRouter>
        <BugsPage />
      </MemoryRouter>,
    );
    const panel = screen.getByLabelText('Most duplicated open bugs');
    const rows = within(panel).getAllByRole('row').map((row) => row.textContent);
    expect(rows).toEqual(['BugDuplicates', 'INV-32 High wrong totals3', 'INV-30 Urgent crash on save1']);
    expect(within(panel).getByRole('link', { name: /INV-32/ }).closest('.list-row')).toHaveAttribute('title', expect.stringMatching(/raising its priority/));
  });

  it('renders the header stat cards', () => {
    render(
      <MemoryRouter>
        <BugsPage />
      </MemoryRouter>,
    );

    const stats = screen.getByLabelText('Bug statistics');
    expect(stats).toBeVisible();
    expect(stats.closest('details')).toBeNull();
    const cards = within(stats).getAllByText(/./, { selector: '.stat-tile__label' });
    expect(cards.map((card) => card.textContent)).toEqual([
      'Open',
      'Unclaimed',
      'Urgent + High open',
      'Avg open age (days)',
      'Open bugs past SLA / near the SLA deadline',
    ]);
    const values = within(stats).getAllByText(/./, { selector: '.stat-tile__value' });
    expect(values.map((value) => value.textContent)).toEqual(['3', '2', '2', '6', '1 / 1']);
  });

  it('renders by-project and by-type tables', () => {
    render(
      <MemoryRouter>
        <BugsPage />
      </MemoryRouter>,
    );

    const byProject = screen.getByLabelText('Bugs by project');
    expect(within(byProject).getByText('fakechris/Involute')).toBeInTheDocument();
    // A project without a repository keeps its own row (INV-1918).
    expect(within(byProject).getByText('Internal project')).toBeInTheDocument();
    expect(within(byProject).getByText('No project')).toBeInTheDocument();

    const byType = screen.getByLabelText('Open bugs by label');
    expect(within(byType).getByText('ui')).toBeInTheDocument();
    expect(within(byType).getByText('2')).toBeInTheDocument();
  });

  it('renders the 8-week creation trend', () => {
    render(
      <MemoryRouter>
        <BugsPage />
      </MemoryRouter>,
    );

    const trend = screen.getByLabelText('Bug creation trend');
    expect(within(trend).getAllByText(/^\d{2}-\d{2}$/)).toHaveLength(8);
    expect(within(trend).getByText('3')).toBeInTheDocument();
  });

  it('lists open bugs urgent-first with priority 0 last and hides closed bugs', () => {
    render(
      <MemoryRouter>
        <BugsPage />
      </MemoryRouter>,
    );

    const list = within(screen.getByRole('region', { name: 'Open bugs' })).getByRole('list');
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('INV-30');
    expect(items[1]).toHaveTextContent('INV-32');
    expect(items[2]).toHaveTextContent('INV-31');
    expect(screen.queryByText('Fixed last week')).not.toBeInTheDocument();
  });

  it('narrows the open bugs by project and work filters from the URL (INV-1314)', () => {
    render(
      <MemoryRouter initialEntries={['/bugs?project=fakechris/Involute&priority=2']}>
        <BugsPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Project: fakechris/Involute' })).toBeInTheDocument();
    expect(screen.getByLabelText('Filter by priority')).toHaveValue('2');
    const items = within(screen.getByRole('list', { name: 'Open bugs list' })).getAllByRole('listitem');
    expect(screen.getByText('Showing 1')).toBeVisible();
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('INV-32');
  });

  // INV-1133
  it('opens each bug on its own page and changes it in place with its revision', async () => {
    mockUpdate.mockResolvedValue({ data: { issueUpdate: { issue: null, success: true } } });
    render(<MemoryRouter><BugsPage /></MemoryRouter>);
    const list = screen.getByRole('list', { name: 'Open bugs list' });
    expect(within(list).getByRole('link', { name: /^INV-30\b/ })).toHaveAttribute('href', '/issue/INV-30');

    fireEvent.change(within(list).getByLabelText('Priority of INV-30'), { target: { value: '2' } });
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ variables: { id: 'issue-urgent', input: { expectedRevision: 4, priority: 2 } } }));

    fireEvent.change(within(list).getByLabelText('Status of INV-30'), { target: { value: 'state-progress' } });
    await waitFor(() => expect(mockUpdate).toHaveBeenLastCalledWith({ variables: { id: 'issue-urgent', input: { expectedRevision: 4, stateId: 'state-progress' } } }));

    const assign = await within(list).findAllByRole('button', { name: 'Assign to me' });
    await waitFor(() => expect(assign[0]).not.toBeDisabled());
    fireEvent.click(assign[0]!);
    await waitFor(() => expect(mockUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ variables: expect.objectContaining({ input: expect.objectContaining({ assigneeId: 'user-me' }) }) })));
  });

  it('shows why the server refused a change, e.g. a bug moved to Backlog', async () => {
    mockUpdate.mockResolvedValue({ data: { issueUpdate: { issue: null, message: 'A committed bug cannot go to Backlog.', success: false } } });
    render(<MemoryRouter><BugsPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Status of INV-30'), { target: { value: 'state-backlog' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('A committed bug cannot go to Backlog.');
  });

  it.each(['Cancel', 'Escape', 'Close', 'Close report bug drawer'])(
    'closes Report bug via %s without resetting the Bugs view (INV-2118)',
    async (dismiss) => {
      const url = '/bugs?project=fakechris%2FInvolute&priority=1';
      render(
        <MemoryRouter initialEntries={[url]}>
          <LocationState />
          <Routes>
            <Route path="/bugs" element={<BugsPage />} />
          </Routes>
        </MemoryRouter>,
      );
      const report = screen.getByRole('button', { name: 'Report bug' });
      const list = screen.getByRole('list', { name: 'Open bugs list' });
      report.focus();
      const restoreFocus = vi.spyOn(report, 'focus');
      fireEvent.click(report);
      const dialog = await screen.findByRole('dialog', { name: 'Report bug drawer' });
      expect(screen.getByTestId('location-state')).toHaveTextContent(url);
      expect(list).toBeInTheDocument();

      if (dismiss === 'Escape') {
        fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      } else {
        fireEvent.click(within(dialog).getByRole('button', { name: dismiss }));
      }
      expect(dialog).not.toBeInTheDocument();
      expect(screen.getByTestId('location-state')).toHaveTextContent(url);
      expect(screen.getByRole('list', { name: 'Open bugs list' })).toBe(list);
      expect(within(list).getByRole('link', { name: /^INV-30\b/ })).toBeInTheDocument();
      expect(within(list).queryByRole('link', { name: /^INV-32\b/ })).not.toBeInTheDocument();
      expect(restoreFocus).toHaveBeenCalledWith({ preventScroll: true });
      expect(report).toHaveFocus();
      restoreFocus.mockRestore();
    },
  );

  it('reports into the first team you can write to when no team is stored and the first is read-only (INV-2148)', async () => {
    writeStoredTeamKey(null);
    const query = vi.mocked(useQuery);
    const original = query.getMockImplementation()!;
    const readOnly = { ...bugsPageData.teams.nodes[0]!, id: 'team-0', key: 'VIEW', viewerCanWrite: false };
    const writable = { ...bugsPageData.teams.nodes[0]!, id: 'team-2', key: 'OPS', viewerCanWrite: true };
    const projectQueries: unknown[] = [];
    query.mockImplementation((document, options) => {
      const result = original(document, options);
      if (document === GRAPH_PROJECTS_QUERY) {
        projectQueries.push(options);
        return result;
      }
      return { ...result, data: { ...bugsPageData, teams: { nodes: [readOnly, writable] } } } as typeof result;
    });
    try {
      render(<MemoryRouter><BugsPage /></MemoryRouter>);
      expect(screen.getByRole('button', { name: 'Report bug' })).toBeInTheDocument();
      expect(projectQueries.at(-1)).toMatchObject({ variables: { teamFilter: { key: { eq: 'OPS' } } } });
    } finally {
      query.mockImplementation(original);
    }
  });

  it('shows Report bug disabled while the page loads, and hides it when no team can be written to (INV-2148)', () => {
    writeStoredTeamKey(null);
    const query = vi.mocked(useQuery);
    const original = query.getMockImplementation()!;
    query.mockImplementation((document, options) => {
      const result = original(document, options);
      return document === GRAPH_PROJECTS_QUERY ? result : ({ ...result, data: undefined, loading: true } as typeof result);
    });
    try {
      const view = render(<MemoryRouter><BugsPage /></MemoryRouter>);
      expect(screen.getByRole('button', { name: 'Report bug' })).toBeDisabled();
      view.unmount();
      const readOnly = { ...bugsPageData.teams.nodes[0]!, viewerCanWrite: false };
      query.mockImplementation((document, options) => {
        const result = original(document, options);
        return document === GRAPH_PROJECTS_QUERY ? result : ({ ...result, data: { ...bugsPageData, teams: { nodes: [readOnly] } } } as typeof result);
      });
      render(<MemoryRouter><BugsPage /></MemoryRouter>);
      expect(screen.queryByRole('button', { name: 'Report bug' })).toBeNull();
    } finally {
      query.mockImplementation(original);
    }
  });

  it('offers only projects in the report team when no active team is stored', async () => {
    writeStoredTeamKey(null);
    const query = vi.mocked(useQuery);
    const original = query.getMockImplementation()!;
    const reportProject = { repository: 'acme/inv', name: 'Involute project', identifier: 'INV-100' };
    const otherProject = { repository: 'acme/ops', name: 'Ops project', identifier: 'OPS-100' };
    const ops = { ...bugsPageData.teams.nodes[0]!, id: 'team-2', key: 'OPS' };
    query.mockImplementation((document, options) => {
      const result = original(document, options);
      if (document === GRAPH_PROJECTS_QUERY) {
        expect(options).toMatchObject({ variables: { teamFilter: { key: { eq: 'INV' } } } });
        return {
          ...result,
          data: {
            projectSummary: {
              projects: [reportProject],
              projectsWithoutRepository: [{ identifier: 'INV-200', name: 'Internal project' }],
            },
          },
        } as typeof result;
      }
      return {
        ...result,
        data: {
          ...bugsPageData,
          projectSummary: { projects: [reportProject, otherProject] },
          teams: { nodes: [...bugsPageData.teams.nodes, ops] },
        },
      } as typeof result;
    });
    try {
      render(<MemoryRouter><BugsPage /></MemoryRouter>);
      fireEvent.click(screen.getByRole('button', { name: 'Report bug' }));
      const dialog = await screen.findByRole('dialog', { name: 'Report bug drawer' });
      const project = within(dialog).getByRole('combobox', { name: 'Project' });
      expect(within(project).getByRole('option', { name: 'Involute project' })).toBeInTheDocument();
      expect(within(project).getByRole('option', { name: 'Internal project' })).toBeInTheDocument();
      expect(within(project).queryByRole('option', { name: 'Ops project' })).not.toBeInTheDocument();
    } finally {
      query.mockImplementation(original);
    }
  });

  // INV-1387
  it('opens bugs in the drawer from the open list, Past their SLA and Reported again', async () => {
    const url = '/bugs?project=fakechris/Involute&priority=1';
    renderWithDrawerHost(<BugsPage />, url);
    await expectRowOpensDrawer(within(screen.getByRole('list', { name: 'Open bugs list' })).getByRole('link', { name: /^INV-30\b/ }), 'INV-30', url);
    await expectRowOpensDrawer(within(screen.getByLabelText('Open bugs past their SLA')).getByRole('link', { name: /INV-30/ }), 'INV-30', url);
    await expectRowOpensDrawer(within(screen.getByLabelText('Most duplicated open bugs')).getByRole('link', { name: /INV-32/ }), 'INV-32', url);
  });
});

// INV-2161: a team Viewer sees open bugs but cannot change them in place.
describe('BugsPage for a team Viewer', () => {
  it('disables status and priority, hides Assign to me, and says why', () => {
    const query = vi.mocked(useQuery);
    const original = query.getMockImplementation()!;
    const issues = { ...bugsPageData.issues, nodes: bugsPageData.issues.nodes.map((issue) => ({ ...issue, viewerCanWrite: false })) };
    query.mockImplementation((document, options) => {
      const result = original(document, options);
      return document === GRAPH_PROJECTS_QUERY ? result : ({ ...result, data: { ...bugsPageData, issues } } as typeof result);
    });
    try {
      render(<MemoryRouter><BugsPage /></MemoryRouter>);
      const list = screen.getByRole('list', { name: 'Open bugs list' });
      expect(within(list).getByLabelText('Status of INV-30')).toBeDisabled();
      expect(within(list).getByLabelText('Priority of INV-30')).toBeDisabled();
      expect(within(list).queryByRole('button', { name: 'Assign to me' })).toBeNull();
      expect(screen.getByRole('note')).toHaveTextContent(readOnlyTeamMessage());
    } finally {
      query.mockImplementation(original);
    }
  });

  it('says edit access is missing, not "refresh and try again", when the server refuses a change', async () => {
    mockUpdate.mockRejectedValueOnce(new CombinedGraphQLErrors({ errors: [{ message: 'You do not have edit access to this team.', extensions: { code: 'FORBIDDEN' } }] }));
    render(<MemoryRouter><BugsPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Priority of INV-30'), { target: { value: '2' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(readOnlyTeamMessage());
    expect(screen.queryByText(/Refresh and try again/)).toBeNull();
  });
});
