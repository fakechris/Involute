import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CombinedGraphQLErrors } from '@apollo/client/errors';

import { readOnlyTeamMessage } from '../lib/load-errors';
import { CandidatesPage } from './CandidatesPage';
import { CommitUndoHost } from '../undo/CommitUndoHost';
import { StatusUndoToast } from '../undo/StatusUndoToast';
import { handleSessionUndoKey, resetStatusUndo } from '../undo/status-undo';
import { onAPhone } from '../test/phone-screen';

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location-probe">{location.pathname + location.search}</output>;
}

const mockRunCommit = vi.fn();
const mockRunUncommit = vi.fn();
const mockRunReject = vi.fn();
const mockRunSnooze = vi.fn();
const mockRunLink = vi.fn();
const mockRefetch = vi.fn().mockResolvedValue(undefined);
const mockFetchMore = vi.fn().mockResolvedValue(undefined);

const candidateItems = [
  {
    id: 'cand-1',
    identifier: 'INV-40',
    title: 'Deploy VPS onto immutable image SHA',
    description: 'Docker immutable build',
    commitmentStatus: 'CANDIDATE',
    kind: 'ISSUE',
    revision: 1,
    outcome: 'Immutable deploy',
    scope: 'ops',
    constraints: null,
    acceptance: 'Deploy verified',
    verification: 'pnpm smoke:prod',
    repository: 'fakechris/Involute',
    createdAt: '2026-09-09T09:38:00.000Z',
    snoozedUntil: null,
    parent: { id: 'm-1', identifier: 'INV-716', title: 'Norm v1', kind: 'MILESTONE' },
    team: { id: 'team-1', key: 'INV' },
    assignee: null,
  },
  {
    id: 'cand-2',
    identifier: 'INV-21',
    title: 'Search across every agent and thread',
    description: 'Transcripts search',
    commitmentStatus: 'CANDIDATE',
    kind: 'ISSUE',
    revision: 1,
    outcome: 'Fast thread search',
    scope: 'search',
    constraints: null,
    acceptance: 'Typing finds messages',
    verification: null,
    repository: 'fakechris/lumenbox',
    createdAt: '2026-09-09T09:19:00.000Z',
    snoozedUntil: null,
    team: { id: 'team-1', key: 'INV' },
    assignee: null,
  },
];

const mockTeams = [
  {
    id: 'team-1',
    key: 'INV',
    memberships: {
      nodes: [
        {
          id: 'mem-1',
          user: {
            id: 'user-admin',
            name: 'Admin User',
            email: 'admin@involute.local',
            actorKind: 'HUMAN',
          },
        },
      ],
    },
  },
];

// Mutable holder so individual tests can swap the query result; the page
// re-renders (and re-calls useQuery) after its assignee-init effect, so
// mockReturnValueOnce is not reliable here.
const { queryDataHolder } = vi.hoisted(() => ({
  queryDataHolder: { current: null as null | { issues: unknown; teams: unknown } },
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  resetStatusUndo();
  vi.clearAllMocks();
  mockRunUncommit.mockImplementation(async (options: { variables: { id: string; expectedRevision: number } }) => ({
    data: {
      workUncommit: {
        success: true,
        issue: { id: options.variables.id, identifier: options.variables.id, revision: options.variables.expectedRevision + 1, commitmentStatus: 'CANDIDATE' },
      },
    },
  }));
  mockRunCommit.mockResolvedValue({
    data: {
      workCommit: {
        success: true,
        issue: { id: 'cand-1', identifier: 'INV-40', revision: 2 },
      },
    },
  });
  mockRunReject.mockResolvedValue({
    data: {
      workReject: {
        success: true,
        issue: { id: 'cand-2', identifier: 'INV-21', revision: 2 },
      },
    },
  });
});

const placementOptions = {
  projects: { nodes: [{ id: 'p-lum', identifier: 'INV-96', title: 'fakechris/lumenbox', kind: 'PROJECT' }] },
  milestones: { nodes: [{ id: 'm-lum', identifier: 'INV-141', title: 'Browser and computer use', kind: 'MILESTONE' }] },
  epics: { nodes: [] },
};

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn((document: { loc?: { source?: { body?: string } } }) => document.loc?.source?.body?.includes('query GraphProjects') ? {
    data: { projectSummary: { totalCount: 1, projects: [{ repository: 'fakechris/lumenbox', name: 'Lumenbox', identifier: 'INV-96', totalCount: 1 }] } },
    loading: false,
  } : document.loc?.source?.body?.includes('query PlacementOptions') ? {
    data: placementOptions,
    loading: false,
  } : ({
    data: queryDataHolder.current ?? {
      issues: {
        nodes: candidateItems,
        pageInfo: { endCursor: null, hasNextPage: false },
      },
      teams: {
        nodes: mockTeams,
      },
    },
    loading: false,
    error: undefined,
    refetch: mockRefetch,
    fetchMore: mockFetchMore,
  })),
  useMutation: vi.fn((mutation: { loc?: { source?: { body?: string } } }) => {
    const body = mutation.loc?.source?.body ?? '';
    if (body.includes('workUncommit')) return [mockRunUncommit, { loading: false }];
    if (body.includes('workReject(')) return [mockRunReject, { loading: false }];
    return [mockRunCommit, { loading: false }];
  }),
}));

describe('CandidatesPage', () => {
  it.each(['/candidates', '/candidates?type=bug'])('keeps triage feedback advisory and explicit duplicate linking unchanged on %s', async path => {
    const { useQuery, useMutation } = await import('@apollo/client/react');
    const originalQuery = vi.mocked(useQuery).getMockImplementation()!;
    const originalMutation = vi.mocked(useMutation).getMockImplementation()!;
    const acknowledge = vi.fn().mockResolvedValue({ data: { triageSuggestionExposure: { success: true } } });
    const feedback = vi.fn().mockResolvedValue({ data: { triageSuggestionFeedback: { success: true } } });
    mockRunLink.mockResolvedValue({ data: { workLink: { success: true } } });
    queryDataHolder.current = {
      issues: { nodes: candidateItems.map(item => ({ ...item, labels: { nodes: [{ id: 'bug', name: 'Bug' }] } })), pageInfo: { endCursor: null, hasNextPage: false } },
      teams: { nodes: mockTeams },
    };
    vi.mocked(useQuery).mockImplementation(((document: { loc?: { source?: { body?: string } } }, options: unknown) =>
      document.loc?.source?.body?.includes('query WorkTriageSuggestions')
        ? { data: { workTriageSuggestions: { status: 'advice', degraded: false, observationId: 'obs', suggestions: [{ checkId: 'similar_other', kind: 'similar', value: 'same_issue', quote: 'Original report', candidate: { id: 'cand-2', identifier: 'INV-21', title: 'Similar report', repository: 'fakechris/Involute', crossProject: false } }] } } }
        : originalQuery(document as never, options as never)) as never);
    vi.mocked(useMutation).mockImplementation(((document: { loc?: { source?: { body?: string } } }) => {
      const body = document.loc?.source?.body ?? '';
      if (body.includes('mutation TriageSuggestionExposure')) return [acknowledge];
      if (body.includes('mutation TriageSuggestionFeedback')) return [feedback];
      if (body.includes('workLink(')) return [mockRunLink, { loading: false }];
      return originalMutation(document as never);
    }) as never);
    try {
      render(<MemoryRouter initialEntries={[path]}><CandidatesPage /></MemoryRouter>);
      const card = within(screen.getAllByRole('article')[0]!);
      await waitFor(() => expect(card.getByRole('button', { name: 'Right' })).toBeEnabled());
      fireEvent.click(card.getByRole('button', { name: 'Right' }));
      await waitFor(() => expect(card.getByRole('status')).toHaveTextContent('Saved: Right — Same issue'));
      expect(mockRunLink).not.toHaveBeenCalled();
      expect(mockRunCommit).not.toHaveBeenCalled();
      expect(mockRunReject).not.toHaveBeenCalled();
      expect(card.getByRole('button', { name: 'Commit' })).toBeInTheDocument();
      expect(card.getByRole('button', { name: 'Link duplicate' })).toBeDisabled();
      fireEvent.change(card.getByLabelText('Mark INV-40 as duplicate of'), { target: { value: 'cand-2' } });
      fireEvent.click(card.getByRole('button', { name: 'Link duplicate' }));
      await waitFor(() => expect(mockRunLink).toHaveBeenCalledWith({ variables: { fromId: 'cand-1', toId: 'cand-2', expectedRevision: 1 } }));
    } finally {
      queryDataHolder.current = null;
      vi.mocked(useQuery).mockImplementation(originalQuery);
      vi.mocked(useMutation).mockImplementation(originalMutation);
    }
  });

  // INV-2482 / INV-2489: a research candidate's acceptance says to open its report in Files.
  // The files sat under "Show more" as plain text, and reading one meant downloading it.
  it('shows the files above the description as buttons, and reads a Markdown file in a drawer', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('# Proofable\n\nA **portable** receipt.', { status: 200 }));
    queryDataHolder.current = {
      issues: {
        nodes: [
          { ...candidateItems[0]!, attachments: [
            { id: 'f-1', filename: 'notion.md', mimeType: 'text/markdown', size: 17953, url: '/uploads/f-1/notion.md' },
            { id: 'f-2', filename: 'shot.png', mimeType: 'image/png', size: 2048, url: '/uploads/f-2/shot.png' },
          ] },
          candidateItems[1]!,
        ],
        pageInfo: { endCursor: null, hasNextPage: false },
      },
      teams: { nodes: mockTeams },
    };
    try {
      render(<MemoryRouter initialEntries={['/candidates']}><CandidatesPage /></MemoryRouter>);
      const card = screen.getAllByRole('article')[0]!;
      const files = within(screen.getByRole('list', { name: 'Files on INV-40' }));
      // Before the description, so a collapsed card still shows them.
      expect(screen.getByRole('list', { name: 'Files on INV-40' }).compareDocumentPosition(within(card).getByText('Docker immutable build')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(files.getByRole('link', { name: /shot\.png/ })).toHaveAttribute('target', '_blank');
      expect(screen.queryByRole('list', { name: 'Files on INV-21' })).not.toBeInTheDocument();

      fireEvent.click(files.getByRole('button', { name: /notion\.md/ }));
      const drawer = await screen.findByRole('dialog', { name: 'notion.md' });
      expect(await within(drawer).findByRole('heading', { name: 'Proofable' })).toBeInTheDocument();
      expect(within(drawer).getByText('portable').tagName).toBe('STRONG');
      expect(fetchMock).toHaveBeenCalledWith('/uploads/f-1/notion.md', expect.objectContaining({ credentials: 'same-origin' }));
      expect(within(drawer).getByRole('link', { name: /Open original file/ })).toHaveAttribute('href', '/uploads/f-1/notion.md');
    } finally {
      queryDataHolder.current = null;
      fetchMock.mockRestore();
    }
  });

  it('renders project switcher tabs and filters by project', async () => {
    render(
      <MemoryRouter>
        <CandidatesPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Candidates' })).toBeInTheDocument();
    // The shared project combobox with quick pills (INV-1314).
    expect(screen.getByRole('button', { name: 'Filter by project' })).toHaveTextContent('All Projects');
    const pills = screen.getByRole('group', { name: 'Quick project filters' });
    expect(within(pills).getByRole('button', { name: /fakechris\/Involute/ })).toBeInTheDocument();
    expect(within(pills).getByRole('button', { name: /fakechris\/lumenbox/ })).toBeInTheDocument();

    expect(screen.getByText('INV-40')).toBeInTheDocument();
    expect(screen.getByText('INV-21')).toBeInTheDocument();

    // Click project tab "fakechris/Involute"
    fireEvent.click(within(pills).getByRole('button', { name: /fakechris\/Involute/ }));
    expect(screen.getByText('INV-40')).toBeInTheDocument();
    expect(screen.queryByText('INV-21')).not.toBeInTheDocument();
  });

  it('moves with J/K, selects with X and ⇧A, and commits the focused card with ⌘↵ (INV-1087)', async () => {
    render(
      <MemoryRouter>
        <CandidatesPage />
      </MemoryRouter>,
    );
    fireEvent.keyDown(window, { key: 'j' });
    const first = screen.getAllByRole('article')[0]!;
    expect(first).toHaveAttribute('aria-current', 'true');
    fireEvent.keyDown(window, { key: 'x' });
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toHaveTextContent('1 selected');
    fireEvent.keyDown(window, { key: 'X', shiftKey: true });
    fireEvent.keyDown(window, { key: 'A', shiftKey: true });
    expect(screen.getByRole('button', { name: /Batch Commit \(2\)/ })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(mockRunCommit).toHaveBeenCalledTimes(1));
  });

  it('batch-rejects only once a resolution is chosen, and sends it with each item (INV-1118)', async () => {
    render(
      <MemoryRouter>
        <CandidatesPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByLabelText(/Select all visible/));
    const batchReject = screen.getByRole('button', { name: /Batch Decline \(2\)/ });
    expect(batchReject).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Resolution for batch reject'), { target: { value: 'OBSOLETE' } });
    expect(batchReject).toBeEnabled();
    fireEvent.click(batchReject);
    await waitFor(() => expect(mockRunReject).toHaveBeenCalledTimes(2));
    expect(mockRunReject).toHaveBeenCalledWith({
      variables: { id: 'cand-1', input: expect.objectContaining({ resolution: 'OBSOLETE', expectedRevision: 1 }) },
    });
  });

  it('supports multi-select checkboxes and batch commit', async () => {
    render(
      <MemoryRouter>
        <CandidatesPage />
      </MemoryRouter>,
    );

    // Select all visible
    const selectAllCheckbox = screen.getByLabelText(/Select all visible/);
    fireEvent.click(selectAllCheckbox);

    // Both candidates selected
    expect(screen.getByText(/selected/)).toBeInTheDocument();
    const batchCommitBtn = screen.getByRole('button', { name: /Batch Commit \(2\)/ });
    expect(batchCommitBtn).toBeInTheDocument();

    // Trigger batch commit
    fireEvent.click(batchCommitBtn);

    await waitFor(() => expect(mockRunCommit).toHaveBeenCalledTimes(2));
    expect(mockRunCommit).toHaveBeenCalledWith({
      variables: {
        id: 'cand-1',
        input: {
          expectedRevision: 1,
          acceptance: 'Deploy verified',
          assigneeId: 'user-admin',
        },
      },
    });
    expect(mockRunCommit).toHaveBeenCalledWith({
      variables: {
        id: 'cand-2',
        input: {
          expectedRevision: 1,
          acceptance: 'Typing finds messages',
          assigneeId: 'user-admin',
        },
      },
    });
  });

  it('refuses to batch-commit a candidate without acceptance instead of inventing one (INV-998)', async () => {
    const blank = { ...candidateItems[0], id: 'cand-blank', identifier: 'INV-77', title: 'No criteria yet', acceptance: null };
    queryDataHolder.current = {
      issues: { nodes: [...candidateItems, blank], pageInfo: { endCursor: null, hasNextPage: false } },
      teams: { nodes: mockTeams },
    };
    render(
      <MemoryRouter>
        <CandidatesPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByLabelText(/Select all visible/));
    fireEvent.click(screen.getByRole('button', { name: /Batch Commit \(3\)/ }));

    expect(await screen.findByText(/Committed 2, left 1: INV-77 needs acceptance criteria/)).toBeInTheDocument();
    expect(mockRunCommit).toHaveBeenCalledTimes(2);
    // The refusal points at the box to fill, and the card said so before (INV-1047).
    const card = screen.getByRole('article', { name: 'INV-77 candidate' });
    expect(within(card).getByText('Needs acceptance')).toBeInTheDocument();
    const box = screen.getByLabelText('Acceptance for INV-77');
    fireEvent.click(screen.getByRole('button', { name: 'Fill acceptance for INV-77' }));
    expect(box).toHaveFocus();
    expect(card.className).toContain('observation-card--attention');
    queryDataHolder.current = null;
  });

  it('commits valid candidates and leaves one without a parent selected with its reason (INV-2193)', async () => {
    const unplaced = {
      ...candidateItems[1],
      id: 'cand-unplaced',
      identifier: 'INV-2190',
      title: 'Research with nowhere to go',
      parent: null,
      commitBlockers: [
        {
          code: 'MISSING_PARENT',
          message: 'Committed work requires a parent: place it under a PROJECT, MILESTONE, EPIC or parent ISSUE (CONTAINS) before committing, or pass parentId with the commit.',
        },
      ],
    };
    queryDataHolder.current = {
      issues: { nodes: [candidateItems[0], unplaced], pageInfo: { endCursor: null, hasNextPage: false } },
      teams: { nodes: mockTeams },
    };
    render(
      <MemoryRouter>
        <CandidatesPage />
      </MemoryRouter>,
    );
    // The card says so before anyone commits.
    const card = screen.getByRole('article', { name: 'INV-2190 candidate' });
    expect(within(card).getByText('Needs a parent')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Select all visible/));
    fireEvent.click(screen.getByRole('button', { name: /Batch Commit \(2\)/ }));

    expect(await screen.findByText(/Committed 1, left 1: INV-2190: Choose a project, milestone, epic or parent issue/)).toBeInTheDocument();
    expect(mockRunCommit).toHaveBeenCalledTimes(1);
    expect(mockRunCommit).toHaveBeenCalledWith(expect.objectContaining({ variables: expect.objectContaining({ id: 'cand-1' }) }));
    expect(screen.getByRole('button', { name: /Batch Commit \(1\)/ })).toBeInTheDocument();
    queryDataHolder.current = null;
  });

  it('commits valid candidates and leaves a stored placeholder acceptance selected (INV-2193)', async () => {
    const placeholder = {
      ...candidateItems[0],
      id: 'cand-placeholder',
      identifier: 'INV-91',
      acceptance: 'Accepted and committed for execution: old batch',
      commitBlockers: [{ code: 'MISSING_ACCEPTANCE', message: 'Committed work requires acceptance criteria.' }],
    };
    queryDataHolder.current = {
      issues: { nodes: [candidateItems[0], placeholder], pageInfo: { endCursor: null, hasNextPage: false } },
      teams: { nodes: mockTeams },
    };
    render(
      <MemoryRouter>
        <CandidatesPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByLabelText(/Select all visible/));
    fireEvent.click(screen.getByRole('button', { name: /Batch Commit \(2\)/ }));
    expect(await screen.findByText(/Committed 1, left 1: INV-91: Committed work requires acceptance criteria/)).toBeInTheDocument();
    expect(mockRunCommit).toHaveBeenCalledTimes(1);
    queryDataHolder.current = null;
  });

  it('shows a blocker the card cannot clear and keeps Commit off (INV-2193)', async () => {
    const superseded = {
      ...candidateItems[0],
      id: 'cand-superseded',
      identifier: 'INV-88',
      commitBlockers: [{ code: 'SUPERSEDED', message: 'Commit the replacement work instead of this superseded item.' }],
    };
    queryDataHolder.current = {
      issues: { nodes: [superseded], pageInfo: { endCursor: null, hasNextPage: false } },
      teams: { nodes: mockTeams },
    };
    render(
      <MemoryRouter>
        <CandidatesPage />
      </MemoryRouter>,
    );
    const card = screen.getByRole('article', { name: 'INV-88 candidate' });
    expect(within(card).getByText('Commit the replacement work instead of this superseded item.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Commit' })).toBeDisabled();
    queryDataHolder.current = null;
  });

  it('undoes one batch commit as a single gesture and redoes it', async () => {
    const third = {
      ...candidateItems[0],
      id: 'cand-3',
      identifier: 'INV-41',
      title: 'Third candidate',
      acceptance: 'Third accepted',
    };
    queryDataHolder.current = {
      issues: { nodes: [...candidateItems, third], pageInfo: { endCursor: null, hasNextPage: false } },
      teams: { nodes: mockTeams },
    };
    mockRunUncommit.mockImplementation(async (options: { variables: { id: string; expectedRevision: number } }) => {
      if (options.variables.id === 'cand-2') {
        return { data: { workUncommit: { success: false, message: 'edited', issue: null } } };
      }
      return {
        data: {
          workUncommit: {
            success: true,
            issue: { id: options.variables.id, identifier: options.variables.id, revision: 3, commitmentStatus: 'CANDIDATE' },
          },
        },
      };
    });

    render(
      <MemoryRouter>
        <CandidatesPage />
        <StatusUndoToast />
        <CommitUndoHost />
      </MemoryRouter>,
    );
    window.addEventListener('keydown', handleSessionUndoKey);

    fireEvent.click(screen.getByLabelText(/Select all visible/));
    fireEvent.click(screen.getByRole('button', { name: /Batch Commit \(3\)/ }));
    const toast = await screen.findByTestId('status-undo-toast');
    expect(toast).toHaveTextContent('INV-40, INV-21, INV-41 committed');

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: 'z', metaKey: true });
    expect(mockRunUncommit).not.toHaveBeenCalled();
    input.remove();

    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(() => expect(mockRunUncommit).toHaveBeenCalledTimes(3));
    expect(await screen.findByTestId('status-undo-toast')).toHaveTextContent('Could not change INV-21');
    expect(screen.getByTitle('Select INV-40')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'z', metaKey: true, shiftKey: true });
    await waitFor(() => expect(mockRunCommit.mock.calls.length).toBeGreaterThan(3));
    window.removeEventListener('keydown', handleSessionUndoKey);
    queryDataHolder.current = null;
  });

  it('shows commit-target badges for backlog candidates, distinguishing parked from default', () => {
    const backlogCandidates = [
      {
        ...candidateItems[0],
        id: 'cand-b1',
        identifier: 'INV-50',
        title: 'Explicitly parked candidate',
        repository: 'fakechris/Involute',
        source: 'initial_state=BACKLOG',
        state: { id: 'st-backlog', name: 'Backlog', type: 'BACKLOG', position: 0 },
      },
      {
        ...candidateItems[1],
        id: 'cand-b2',
        identifier: 'INV-51',
        title: 'Default-landed backlog candidate',
        repository: 'fakechris/Involute',
        source: null,
        state: { id: 'st-backlog', name: 'Backlog', type: 'BACKLOG', position: 0 },
      },
    ];
    queryDataHolder.current = {
      issues: { nodes: backlogCandidates, pageInfo: { endCursor: null, hasNextPage: false } },
      teams: { nodes: mockTeams },
    };
    try {
      render(
        <MemoryRouter>
          <CandidatesPage />
        </MemoryRouter>,
      );

      expect(screen.getByText('Target: Backlog')).toBeInTheDocument();
      expect(screen.getByTitle(/stays parked in Backlog/)).toBeInTheDocument();
      expect(screen.getByText('Target: Ready')).toBeInTheDocument();
      expect(screen.getByTitle(/moved out of Backlog/)).toBeInTheDocument();
    } finally {
      queryDataHolder.current = null;
    }
  });

  it('shows a post-commit glance dialog grouped by project and navigates to the board', async () => {
    render(
      <MemoryRouter>
        <CandidatesPage />
        <LocationProbe />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByLabelText(/Select all visible/));
    fireEvent.click(screen.getByRole('button', { name: /Batch Commit \(2\)/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Batch commit summary' });
    expect(dialog).toHaveTextContent('Committed 2 work items');

    const involuteRow = screen.getByRole('link', { name: /Involute× 1/ });
    const lumenboxRow = screen.getByRole('link', { name: /lumenbox× 1/ });
    expect(involuteRow).toBeInTheDocument();
    expect(lumenboxRow).toBeInTheDocument();

    fireEvent.click(lumenboxRow);

    await waitFor(() =>
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/?team=INV&project=fakechris%2Flumenbox',
      ),
    );
    expect(screen.queryByRole('dialog', { name: 'Batch commit summary' })).not.toBeInTheDocument();
  });

  describe('who answers for the work is chosen, never assumed', () => {
    const second = { id: 'mem-2', user: { id: 'user-ben', name: 'Ben', email: 'ben@involute.local', actorKind: 'HUMAN' } };
    const crowd = [{ ...mockTeams[0]!, memberships: { nodes: [...mockTeams[0]!.memberships.nodes, second] } }];
    const withNodes = (nodes: unknown[]) => {
      queryDataHolder.current = { issues: { nodes, pageInfo: { endCursor: null, hasNextPage: false } }, teams: { nodes: crowd } };
      render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
    };
    afterEach(() => { queryDataHolder.current = null; });

    it('starts empty with several people, says so, and commits to the one chosen', async () => {
      withNodes([candidateItems[0]]);
      const card = within(screen.getByRole('article', { name: 'INV-40 candidate' }));
      const commit = card.getByRole('button', { name: 'Commit' });
      expect(card.getByLabelText('Owner for INV-40')).toHaveValue('');
      expect(card.getByText('Needs an owner')).toBeInTheDocument();
      expect(commit).toBeDisabled();
      expect(commit).toHaveAttribute('title', 'Choose an owner first: a person answers for committed work.');

      fireEvent.change(card.getByLabelText('Owner for INV-40'), { target: { value: 'user-ben' } });
      expect(card.queryByText('Needs an owner')).not.toBeInTheDocument();
      fireEvent.click(commit);
      await waitFor(() => expect(mockRunCommit).toHaveBeenCalledWith({
        variables: { id: 'cand-1', input: expect.objectContaining({ assigneeId: 'user-ben' }) },
      }));
    });

    it('commits owned proposals in a batch and leaves ownerless ones selected, naming only those', async () => {
      withNodes([candidateItems[0], { ...candidateItems[1], assignee: { id: 'user-ben', name: 'Ben', email: null, actorKind: 'HUMAN' } }]);
      fireEvent.click(screen.getByLabelText(/Select all visible/));
      fireEvent.click(screen.getByRole('button', { name: /Batch Commit \(2\)/ }));
      const refusal = await screen.findByText(/Committed 1, left 1: INV-40 needs an owner/);
      expect(refusal).not.toHaveTextContent('INV-21');
      expect(mockRunCommit).toHaveBeenCalledTimes(1);
      expect(mockRunCommit).toHaveBeenCalledWith(expect.objectContaining({ variables: expect.objectContaining({ id: 'cand-2' }) }));

      fireEvent.change(screen.getByLabelText('Batch commit owner'), { target: { value: 'user-admin' } });
      fireEvent.click(screen.getByRole('button', { name: /Batch Commit \(1\)/ }));
      await waitFor(() => expect(mockRunCommit).toHaveBeenCalledTimes(2));
    });

    it('shows the proposing agent and prefills its human owner when unassigned', async () => {
      withNodes([{
        ...candidateItems[0],
        assignee: null,
        proposedByActor: {
          id: 'agent-mia',
          name: 'Mia',
          email: null,
          handle: 'mia',
          actorKind: 'AGENT',
          owner: { id: 'user-ben', name: 'Ben', email: null, actorKind: 'HUMAN' },
        },
      }]);
      const card = within(screen.getByRole('article', { name: 'INV-40 candidate' }));
      expect(card.getByText('Proposed by @mia (owner: Ben)')).toBeInTheDocument();
      expect(card.getByLabelText('Owner for INV-40')).toHaveValue('user-ben');
      expect(card.queryByText('Needs an owner')).not.toBeInTheDocument();
      expect(card.getByRole('button', { name: 'Commit' })).toBeEnabled();
    });
  });

  it('says when a proposal was revised while the person’s text about it was waiting', () => {
    const show = (acceptance: string) => {
      queryDataHolder.current = { issues: { nodes: [{ ...candidateItems[0], acceptance }], pageInfo: { endCursor: null, hasNextPage: false } }, teams: { nodes: mockTeams } };
      return render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
    };
    const first = show('Deploy verified');
    fireEvent.change(screen.getByLabelText('Acceptance for INV-40'), { target: { value: 'Deploy verified twice' } });
    first.unmount();

    show('Deploy verified by the smoke test');
    expect(screen.getByLabelText('Acceptance for INV-40')).toHaveValue('Deploy verified twice');
    expect(screen.getByText(/Someone changed this after you started writing: Acceptance/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show their text' }));
    expect(screen.getByLabelText('Acceptance for INV-40')).toHaveValue('Deploy verified by the smoke test');
    queryDataHolder.current = null;
  });

  describe('placement before commit (INV-719)', () => {
    it('shows where a placed candidate lives and asks for a parent when it has none', () => {
      render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
      const placed = screen.getByRole('article', { name: 'INV-40 candidate' });
      expect(placed).toHaveTextContent('INV-716');
      expect(placed).toHaveTextContent('Norm v1');

      const unplaced = screen.getByRole('article', { name: 'INV-21 candidate' });
      const picker = within(unplaced).getByLabelText('Parent for INV-21');
      const labels = within(picker).getAllByRole('option').map((option) => option.textContent);
      expect(labels).toEqual(['Choose where this belongs', 'INV-141 — Browser and computer use', 'No milestone (INV-96)']);
      expect(within(unplaced).getByRole('button', { name: /Commit/ })).toBeDisabled();
    });

    it('sends the chosen parent with the commit', async () => {
      render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
      const unplaced = screen.getByRole('article', { name: 'INV-21 candidate' });
      fireEvent.change(within(unplaced).getByLabelText('Parent for INV-21'), { target: { value: 'm-lum' } });
      fireEvent.change(within(unplaced).getByLabelText('Owner for INV-21'), { target: { value: 'user-admin' } });
      fireEvent.click(within(unplaced).getByRole('button', { name: /Commit/ }));
      await waitFor(() =>
        expect(mockRunCommit).toHaveBeenCalledWith({
          variables: { id: 'cand-2', input: expect.objectContaining({ parentId: 'm-lum', expectedRevision: 1 }) },
        }),
      );
    });

    it('places a triaged bug that has no repository by choosing its project first (INV-749)', async () => {
      queryDataHolder.current = {
        issues: {
          nodes: [{ ...candidateItems[1], id: 'cand-bug', identifier: 'INV-50', title: 'Crash somewhere', repository: null, source: 'bug-report' }],
          pageInfo: { endCursor: null, hasNextPage: false },
        },
        teams: { nodes: mockTeams },
      };
      try {
        render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
        const card = screen.getByRole('article', { name: 'INV-50 candidate' });
        const field = within(card).getByLabelText('Parent for INV-50');
        expect(within(card).getByRole('button', { name: /Commit/ })).toBeDisabled();
        fireEvent.change(within(field).getByLabelText('Project'), { target: { value: 'fakechris/lumenbox' } });
        expect(within(field).getByLabelText('Location')).toHaveValue('INV-96');
        fireEvent.change(within(card).getByLabelText('Owner for INV-50'), { target: { value: 'user-admin' } });
        fireEvent.click(within(card).getByRole('button', { name: /Commit/ }));
        await waitFor(() =>
          expect(mockRunCommit).toHaveBeenCalledWith({
            variables: { id: 'cand-bug', input: expect.objectContaining({ parentId: 'INV-96' }) },
          }),
        );
      } finally {
        queryDataHolder.current = null;
      }
    });

    it('shows the server\'s reason when a commit is refused', async () => {
      mockRunCommit.mockResolvedValueOnce({
        data: { workCommit: { success: false, issue: null, message: 'Committed work requires a human owner.' } },
      });
      render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
      const placed = screen.getByRole('article', { name: 'INV-40 candidate' });
      fireEvent.click(within(placed).getByRole('button', { name: /Commit/ }));
      expect(await within(placed).findByRole('alert')).toHaveTextContent('Committed work requires a human owner.');
    });

    it('counts refused batch commits as failures and names why', async () => {
      mockRunCommit
        .mockResolvedValueOnce({ data: { workCommit: { success: true, message: null, issue: { id: 'cand-1', identifier: 'INV-40', commitmentStatus: 'COMMITTED' } } } })
        .mockResolvedValueOnce({ data: { workCommit: { success: false, issue: null, message: 'Committed work requires a parent: place it first.' } } });
      render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
      fireEvent.click(screen.getByLabelText(/Select all visible/));
      fireEvent.click(screen.getByRole('button', { name: /Batch Commit \(2\)/ }));
      expect(await screen.findByText(/Committed 1, failed 1\. Committed work requires a parent.*\(INV-21\)/)).toBeInTheDocument();
    });
  });

  describe('zero-bug triage (INV-750)', () => {
    const bugData = () => ({
      issues: {
        nodes: [{ ...candidateItems[0], id: 'cand-bug', identifier: 'INV-60', title: 'Crash', priority: 0, labels: { nodes: [{ id: 'l-bug', name: 'Bug' }] } }],
        pageInfo: { endCursor: null, hasNextPage: false },
      },
      teams: { nodes: mockTeams },
    });

    it('does not batch-commit bugs that have no priority', async () => {
      queryDataHolder.current = bugData();
      try {
        render(
          <MemoryRouter>
            <CandidatesPage />
          </MemoryRouter>,
        );
        fireEvent.click(screen.getByLabelText(/Select all visible/));
        const batch = screen.getByRole('button', { name: /Batch Commit \(1\)/ });
        expect(batch).toBeDisabled();
        expect(batch).toHaveAttribute('title', 'Choose a priority on each bug card first: it sets the SLA.');
        expect(mockRunCommit).not.toHaveBeenCalled();
      } finally {
        queryDataHolder.current = null;
      }
    });

    it('batch-commits a bug after a priority is chosen on its card', async () => {
      queryDataHolder.current = bugData();
      try {
        render(
          <MemoryRouter>
            <CandidatesPage />
          </MemoryRouter>,
        );
        fireEvent.click(screen.getByLabelText(/Select all visible/));
        const card = screen.getByRole('article', { name: 'INV-60 candidate' });
        fireEvent.change(within(card).getByLabelText('Priority for INV-60'), { target: { value: '2' } });
        const batch = screen.getByRole('button', { name: /Batch Commit \(1\)/ });
        expect(batch).toBeEnabled();
        fireEvent.click(batch);
        await waitFor(() =>
          expect(mockRunCommit).toHaveBeenCalledWith({
            variables: { id: 'cand-bug', input: expect.objectContaining({ priority: 2 }) },
          }),
        );
      } finally {
        queryDataHolder.current = null;
      }
    });

    it('commits a bug only with a priority and declines it only with a reason', async () => {
      queryDataHolder.current = bugData();
      try {
        render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
        const card = screen.getByRole('article', { name: 'INV-60 candidate' });
        const commit = within(card).getByRole('button', { name: /Commit/ });
        const reject = within(card).getByRole('button', { name: /Decline/ });
        expect(commit).toBeDisabled();
        expect(reject).toBeDisabled();
        fireEvent.change(within(card).getByLabelText('Decline reason for INV-60'), { target: { value: 'Works as designed' } });
        // A reason alone is not enough: the resolution comes first (INV-1118).
        expect(reject).toBeDisabled();
        expect(reject).toHaveAttribute('title', 'Choose a resolution first: why is it closed?');
        fireEvent.change(within(card).getByLabelText('Resolution for INV-60'), { target: { value: 'INVALID' } });
        expect(reject).toBeEnabled();
        fireEvent.click(reject);
        await waitFor(() =>
          expect(mockRunReject).toHaveBeenCalledWith({
            variables: { id: 'cand-bug', input: expect.objectContaining({ resolution: 'INVALID', reason: 'Works as designed' }) },
          }),
        );
        fireEvent.change(within(card).getByLabelText('Priority for INV-60'), { target: { value: '2' } });
        fireEvent.change(within(card).getByLabelText('Owner for INV-60'), { target: { value: 'user-admin' } });
        fireEvent.click(commit);
        await waitFor(() =>
          expect(mockRunCommit).toHaveBeenCalledWith({
            variables: { id: 'cand-bug', input: expect.objectContaining({ priority: 2 }) },
          }),
        );
      } finally {
        queryDataHolder.current = null;
      }
    });

    it('filters by type, kind, priority, owner and text from the shared bar; ?type=bug still works (INV-1077)', async () => {
      const { useQuery } = await import('@apollo/client/react');
      render(<MemoryRouter initialEntries={['/candidates?type=bug']}><CandidatesPage /></MemoryRouter>);
      const lastQuery = () => {
        // The list's own query, not the phone's read of one item.
        const calls = vi.mocked(useQuery).mock.calls.filter(([document, options]) => (document as { loc?: { source?: { body?: string } } }).loc?.source?.body?.includes('query CandidatesPage') && !(options as { skip?: boolean } | undefined)?.skip);
        return (calls.at(-1)?.[1] as { variables?: { query?: string | null } })?.variables?.query;
      };
      expect(screen.getByLabelText('Filter by type')).toHaveValue('bug');
      expect(lastQuery()).toBe('label:bug');
      // The fixture has no bug candidates, so nothing is listed.
      expect(screen.queryByRole('article', { name: 'INV-40 candidate' })).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Filter by type'), { target: { value: 'untyped' } });
      fireEvent.change(screen.getByLabelText('Filter by kind'), { target: { value: 'EPIC' } });
      fireEvent.change(screen.getByLabelText('Filter by priority'), { target: { value: '2' } });
      fireEvent.change(screen.getByLabelText('Filter by owner'), { target: { value: 'me' } });
      const text = screen.getByLabelText('Filter by text');
      fireEvent.change(text, { target: { value: 'checkout' } });
      fireEvent.keyDown(text, { key: 'Enter' });
      expect(lastQuery()).toBe('-label:bug,feature,improvement,research kind:EPIC priority:2 assignee:me "checkout"');
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(lastQuery()).toBeNull();
    });
  });

  describe('settling the whole contract at commit, and undoing a rejection (INV-792)', () => {
    it('commits with edited contract fields and a chosen starting state', async () => {
      queryDataHolder.current = {
        issues: { nodes: [candidateItems[0]], pageInfo: { endCursor: null, hasNextPage: false } },
        teams: {
          nodes: [
            {
              ...mockTeams[0],
              states: { nodes: [{ id: 'state-ready', name: 'Ready', type: 'UNSTARTED' }, { id: 'state-progress', name: 'In Progress', type: 'STARTED' }, { id: 'state-done', name: 'Done', type: 'COMPLETED' }] },
            },
          ],
        },
      };
      try {
        render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
        const card = screen.getByRole('article', { name: 'INV-40 candidate' });
        fireEvent.change(within(card).getByLabelText('Scope for INV-40'), { target: { value: 'ops and docs' } });
        const start = within(card).getByLabelText('Starting state for INV-40');
        expect(within(start).getAllByRole('option').map((option) => option.textContent)).toEqual([
          'Default (as proposed, or Ready)',
          'Ready',
          'In Progress',
        ]);
        fireEvent.change(start, { target: { value: 'state-progress' } });
        fireEvent.change(within(card).getByLabelText('Owner for INV-40'), { target: { value: 'user-admin' } });
        fireEvent.click(within(card).getByRole('button', { name: /Commit/ }));
        await waitFor(() => expect(mockRunCommit).toHaveBeenCalledTimes(1));
        const input = mockRunCommit.mock.calls[0]![0].variables.input;
        expect(input).toMatchObject({ scope: 'ops and docs', stateId: 'state-progress' });
        // Unchanged fields are not re-sent.
        expect(input).not.toHaveProperty('outcome');
      } finally {
        queryDataHolder.current = null;
      }
    });

    it.each([true, false])('refreshes declined work after a restore attempt (success %s)', async (success) => {
      const { useQuery, useMutation } = await import('@apollo/client/react');
      const restore = vi.fn().mockResolvedValue({ data: { workRestore: { success, message: success ? null : 'Review the new decision.' } } });
      const originalQuery = vi.mocked(useQuery).getMockImplementation()!;
      const originalMutation = vi.mocked(useMutation).getMockImplementation()!;
      vi.mocked(useQuery).mockImplementation(((document: { loc?: { source?: { body?: string } } }, options: unknown) =>
        document.loc?.source?.body?.includes('query RejectedWork')
          ? { data: { issues: { nodes: [{ id: 'rej-1', revision: 7, identifier: 'INV-77', title: 'Old idea', kind: 'ISSUE', repository: 'acme/app', updatedAt: '2026-09-20T00:00:00.000Z', rejectionReason: 'Not now' }] } }, loading: false, refetch: mockRefetch }
          : originalQuery(document as never, options as never)) as never);
      vi.mocked(useMutation).mockImplementation(((document: { loc?: { source?: { body?: string } } }) =>
        document.loc?.source?.body?.includes('mutation WorkRestore') ? [restore, { loading: false }] : [mockRunCommit, { loading: false }]) as never);
      try {
        render(<MemoryRouter initialEntries={['/candidates?view=rejected']}><CandidatesPage /></MemoryRouter>);
        expect(screen.getByRole('button', { name: 'Declined' })).toHaveAttribute('aria-pressed', 'true');
        const row = screen.getByRole('listitem', { name: 'INV-77 rejected' });
        expect(row).toHaveTextContent('Why: Not now');
        const button = within(row).getByRole('button', { name: 'Restore to candidate' });
        expect(button).toBeDisabled();
        fireEvent.change(within(row).getByLabelText('Reason to restore INV-77'), { target: { value: 'Rejected by mistake' } });
        let finish!: () => void;
        mockRefetch.mockClear().mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
        fireEvent.click(button);
        await waitFor(() => expect(restore).toHaveBeenCalledWith({ variables: { id: 'rej-1', expectedRevision: 7, reason: 'Rejected by mistake' } }));
        await waitFor(() => expect(mockRefetch).toHaveBeenCalled());
        expect(button).toBeDisabled();
        fireEvent.click(button);
        expect(restore).toHaveBeenCalledTimes(1);
        await act(async () => { finish(); });
        if (!success) expect(row).toHaveTextContent('Review the new decision.');
      } finally {
        vi.mocked(useQuery).mockImplementation(originalQuery);
        vi.mocked(useMutation).mockImplementation(originalMutation);
      }
    });
  });

  it('offers to record a dependency the text names but no BLOCKS link records (INV-720)', async () => {
    mockRunCommit.mockClear();
    queryDataHolder.current = {
      issues: {
        nodes: [{ ...candidateItems[0], dependencyHints: ['INV-420'] }],
        pageInfo: { endCursor: null, hasNextPage: false },
      },
      teams: { nodes: mockTeams },
    };
    render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
    const hint = screen.getByLabelText('Dependency hints for INV-40');
    fireEvent.click(within(hint).getByRole('button', { name: 'INV-420 blocks this' }));
    await waitFor(() =>
      expect(mockRunCommit).toHaveBeenCalledWith({ variables: { fromId: 'INV-420', toId: 'cand-1', type: 'BLOCKS' } }),
    );
    queryDataHolder.current = null;
  });

  describe('selection count synchronization (INV-1240)', () => {
    it('prunes selectedIds when a single selected card is committed or when the candidate list shrinks', async () => {
      const thirdCandidate = {
        ...candidateItems[0]!,
        id: 'cand-3',
        identifier: 'INV-42',
        title: 'Third candidate',
      };
      queryDataHolder.current = {
        issues: { nodes: [...candidateItems, thirdCandidate], pageInfo: { endCursor: null, hasNextPage: false } },
        teams: { nodes: mockTeams },
      };
      try {
        const { rerender } = render(<MemoryRouter><CandidatesPage /></MemoryRouter>);

        fireEvent.click(screen.getByText(/Select all visible \(3\)/));
        expect(screen.getByText('Clear selection (3)')).toBeInTheDocument();
        expect(screen.getByText('Batch Commit (3)')).toBeInTheDocument();

        const firstCard = screen.getByRole('article', { name: 'INV-40 candidate' });
        fireEvent.change(within(firstCard).getByLabelText('Owner for INV-40'), { target: { value: 'user-admin' } });
        fireEvent.click(within(firstCard).getByRole('button', { name: /Commit/ }));

        await waitFor(() => {
          expect(screen.getByText('Clear selection (2)')).toBeInTheDocument();
          expect(screen.getByText('Batch Commit (2)')).toBeInTheDocument();
        });

        // Simulate refetch returning only the remaining 1 candidate (cand-3) after cand-2 was also removed externally.
        queryDataHolder.current = {
          issues: { nodes: [thirdCandidate], pageInfo: { endCursor: null, hasNextPage: false } },
          teams: { nodes: mockTeams },
        };
        rerender(<MemoryRouter><CandidatesPage /></MemoryRouter>);

        await waitFor(() => {
          expect(screen.getByText(/Select all visible \(1\)/)).toBeInTheDocument();
          expect(screen.getByText('Clear selection (1)')).toBeInTheDocument();
          expect(screen.getByText('Batch Commit (1)')).toBeInTheDocument();
        });
      } finally {
        queryDataHolder.current = null;
      }
    });
  });

  it('shows the fields that apply on a candidate and commits only once required ones are set (INV-1505)', async () => {
    queryDataHolder.current = {
      issues: {
        nodes: [{
          ...candidateItems[0]!,
          attributes: { risk: 'low' },
          fieldDefinitions: [
            { key: 'customer', label: 'Customer', description: null, type: 'TEXT', required: true, searchable: false, options: [] },
            { key: 'risk', label: 'Risk', description: null, type: 'ENUM', required: false, searchable: true, options: [{ value: 'low', label: 'Low', archived: null }, { value: 'high', label: 'High', archived: null }] },
          ],
        }],
        pageInfo: { endCursor: null, hasNextPage: false },
      },
      teams: { nodes: mockTeams },
    };
    render(
      <MemoryRouter>
        <CandidatesPage />
      </MemoryRouter>,
    );
    const card = screen.getAllByRole('article')[0]!;
    const commit = within(card).getByRole('button', { name: 'Commit' });
    expect(commit).toBeDisabled();
    expect(commit).toHaveAttribute('title', 'Fill the required fields first: Customer.');
    expect(within(card).getByRole('note')).toHaveTextContent('Required before it is committed: Customer');
    const customer = within(card).getByRole('textbox', { name: 'Customer' });
    fireEvent.change(customer, { target: { value: 'Acme' } });
    fireEvent.blur(customer);
    expect(commit).toBeEnabled();
    fireEvent.click(commit);
    await waitFor(() => expect(mockRunCommit).toHaveBeenCalledTimes(1));
    expect(mockRunCommit.mock.calls[0]![0].variables.input.attributes).toEqual({ customer: 'Acme' });
    queryDataHolder.current = null;
  });
});

// INV-2159: a team Viewer reads a candidate card but cannot commit, decline or snooze it.
describe('CandidatesPage for a team Viewer', () => {
  const first = candidateItems[0]! as { viewerCanWrite?: boolean };
  afterEach(() => {
    delete first.viewerCanWrite;
  });

  it('makes the card read-only and says edit access is needed', () => {
    first.viewerCanWrite = false;
    render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
    const card = screen.getByRole('article', { name: 'INV-40 candidate' });
    expect(within(card).getByRole('note')).toHaveTextContent(readOnlyTeamMessage());
    expect(within(card).getByRole('button', { name: 'Commit' })).toBeDisabled();
    expect(within(card).getByRole('button', { name: 'Decline' })).toBeDisabled();
    expect(within(card).getByRole('button', { name: 'Snooze 7d' })).toBeDisabled();
    expect(within(card).getByLabelText('Acceptance for INV-40')).toBeDisabled();
    expect(within(card).queryByTitle('Select INV-40')).toBeNull();
    const other = screen.getByRole('article', { name: 'INV-21 candidate' });
    expect(within(other).queryByRole('note')).toBeNull();
  });

  it('offers only work the viewer may change as a duplicate target', () => {
    first.viewerCanWrite = false;
    render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
    const other = screen.getByRole('article', { name: 'INV-21 candidate' });
    const picker = within(other).queryByLabelText('Mark INV-21 as duplicate of');
    const targets = picker ? within(picker).queryAllByRole('option').map((option) => option.textContent) : [];
    expect(targets.some((text) => text?.startsWith('INV-40'))).toBe(false);
  });

  it('says edit access is missing, not "check acceptance, owner and revision", when a commit is refused', async () => {
    mockRunCommit.mockRejectedValueOnce(new CombinedGraphQLErrors({ errors: [{ message: 'You do not have edit access to this team.', extensions: { code: 'FORBIDDEN' } }] }));
    render(<MemoryRouter><CandidatesPage /></MemoryRouter>);
    const card = screen.getByRole('article', { name: 'INV-40 candidate' });
    fireEvent.click(within(card).getByRole('button', { name: 'Commit' }));
    expect(await within(card).findByRole('alert')).toHaveTextContent(readOnlyTeamMessage());
    expect(screen.queryByText(/Check acceptance, owner, and revision/)).toBeNull();
  });
});

describe('Candidates on a phone (INV-1385)', () => {
  onAPhone();
  const open = (path = '/candidates') => render(<MemoryRouter initialEntries={[path]}><CandidatesPage /></MemoryRouter>);

  it('lists rows, and opens one as a page whose commit returns to the list', async () => {
    open();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Deploy VPS onto immutable image SHA' }));
    const page = screen.getByRole('dialog', { name: 'INV-40 candidate' });
    fireEvent.click(within(page).getByRole('button', { name: 'Commit' }));
    await waitFor(() => expect(mockRunCommit).toHaveBeenCalledTimes(1));
    expect(mockRunCommit.mock.calls[0]![0].variables).toMatchObject({ id: 'cand-1', input: { expectedRevision: 1 } });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'INV-40 candidate' })).toBeNull());
  });

  it('stays on the page, and says why, when the commit is refused', async () => {
    mockRunCommit.mockResolvedValueOnce({ data: { workCommit: { success: false, message: 'Someone changed it.', issue: null } } });
    open('/candidates?open=cand-1');
    const page = screen.getByRole('dialog', { name: 'INV-40 candidate' });
    fireEvent.click(within(page).getByRole('button', { name: 'Commit' }));
    expect(await within(page).findByText('Someone changed it.')).toBeInTheDocument();
  });

  it('says so when what the address names is not in the list any more', () => {
    open('/candidates?open=cand-9');
    const page = screen.getByRole('dialog', { name: 'No longer here' });
    expect(within(page).getByRole('link', { name: 'Open the issue' })).toHaveAttribute('href', '/issue/cand-9');
  });

  it('asks for the item an address names when it is on a later page of the list', async () => {
    const { useQuery } = await import('@apollo/client/react');
    const original = vi.mocked(useQuery).getMockImplementation()!;
    vi.mocked(useQuery).mockImplementation(((document: never, options: { skip?: boolean; variables?: { filter?: { under?: string } } }) => {
      if (options?.variables?.filter?.under !== 'cand-3' || options.skip) return (original as (...all: unknown[]) => unknown)(document, options);
      return { data: { teams: { nodes: mockTeams }, issues: { nodes: [{ ...candidateItems[0], id: 'cand-3', identifier: 'INV-3', title: 'From page three' }] } }, loading: false, error: undefined, refetch: mockRefetch };
    }) as never);
    try {
      open('/candidates?open=cand-3');
      expect(screen.getByRole('dialog', { name: 'INV-3 candidate' })).toBeInTheDocument();
    } finally {
      vi.mocked(useQuery).mockImplementation(original);
    }
  });

  it('narrows the list from a sheet, one tap at a time', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const sheet = screen.getByRole('dialog', { name: 'Filter' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'High' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Feature' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Research' }));
    expect(within(sheet).getByRole('button', { name: 'Feature' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Show results' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Filter, 2 chosen' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Filter' })).getByRole('button', { name: 'Clear' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Filter' })).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
  });
});
