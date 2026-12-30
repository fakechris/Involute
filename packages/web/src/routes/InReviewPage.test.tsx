import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CombinedGraphQLErrors } from '@apollo/client/errors';

import { readOnlyTeamMessage } from '../lib/load-errors';
import { InReviewPage } from './InReviewPage';
import { onAPhone } from '../test/phone-screen';

const mockRunReview = vi.fn();
const mockRefetch = vi.fn().mockResolvedValue(undefined);
const mockFetchMore = vi.fn().mockResolvedValue(undefined);

const reviewItems = [
  {
    id: 'issue-r1',
    deliveryRootId: null as string | null,
    identifier: 'INV-101',
    title: 'Ship batch review UI',
    description: 'Multi-select accept/return',
    commitmentStatus: 'COMMITTED',
    kind: 'ISSUE',
    revision: 3,
    outcome: 'Batch review works',
    scope: 'web',
    constraints: null,
    acceptance: 'Bulk accept audited',
    verification: 'unit tests',
    repository: 'fakechris/Involute',
    createdAt: '2026-09-07T10:00:00.000Z',
    team: { id: 'team-1', key: 'INV' },
    assignee: { id: 'user-1', name: 'Admin', email: 'admin@involute.local', actorKind: 'HUMAN' },
    state: { id: 'state-review', name: 'In Review', type: 'REVIEW', position: 3 },
    reviewWait: { since: '2026-09-03T10:00:00.000Z', waitMs: 4 * 86_400_000, overdue: true },
  },
  {
    id: 'issue-r2',
    identifier: 'INV-102',
    title: 'Return ambiguous evidence',
    description: null,
    commitmentStatus: 'COMMITTED',
    kind: 'ISSUE',
    revision: 2,
    outcome: null,
    scope: null,
    constraints: null,
    acceptance: null,
    verification: null,
    repository: null,
    createdAt: '2026-09-07T11:00:00.000Z',
    team: { id: 'team-1', key: 'INV' },
    assignee: null,
    state: { id: 'state-review', name: 'In Review', type: 'REVIEW', position: 3 },
    pendingContractAmendment: { id: 'amend-1' },
  },
];

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
  reviewItems[0]!.deliveryRootId = null;
  mockRunReview.mockResolvedValue({
    data: {
      workReview: {
        success: true,
        issue: { id: 'issue-r1', identifier: 'INV-101', revision: 4 },
        decision: { id: 'decision-1', decision: 'ACCEPTED' },
      },
    },
  });
});

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn(() => ({
    data: {
      issues: {
        nodes: reviewItems,
        pageInfo: { endCursor: null, hasNextPage: false },
      },
    },
    loading: false,
    error: undefined,
    refetch: mockRefetch,
    fetchMore: mockFetchMore,
  })),
  useMutation: vi.fn(() => [mockRunReview, { loading: false }]),
}));

describe('InReviewPage', () => {
  it('routes inherited work to its package and excludes it from bulk acceptance', async () => {
    reviewItems[0]!.deliveryRootId = 'delivery-root';
    render(<MemoryRouter><InReviewPage /></MemoryRouter>);
    const child = screen.getByRole('listitem', { name: 'INV-101 in review' });
    expect(within(child).getByRole('button', { name: 'Review delivery package' })).toBeInTheDocument();
    expect(within(child).queryByRole('button', { name: /^Accept$/ })).toBeNull();
    expect(within(child).queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Select all visible' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bulk accept' }));
    await waitFor(() => expect(mockRunReview).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(mockRunReview.mock.calls)).not.toContain('issue-r1');
  });

  it('focuses the card a link names with ?focus= (INV-1535)', async () => {
    render(<MemoryRouter initialEntries={['/in-review?focus=inv-102']}><InReviewPage /></MemoryRouter>);
    await waitFor(() => expect(screen.getByRole('listitem', { name: 'INV-102 in review' })).toHaveAttribute('aria-current', 'true'));
    expect(screen.getByRole('listitem', { name: 'INV-101 in review' })).not.toHaveAttribute('aria-current');
  });

  // INV-1002
  it('shows how long each item has waited in Review and marks an overdue bug', () => {
    render(
      <MemoryRouter>
        <InReviewPage />
      </MemoryRouter>,
    );
    const first = screen.getByRole('listitem', { name: 'INV-101 in review' });
    expect(within(first).getByText('waiting 4d · overdue')).toBeInTheDocument();
    expect(within(first).getByText('waiting 4d · overdue')).toHaveClass('observation-card__meta--overdue');
  });

  it('marks work whose contract has a proposed change waiting (INV-869)', () => {
    render(
      <MemoryRouter>
        <InReviewPage />
      </MemoryRouter>,
    );
    const marked = screen.getByRole('listitem', { name: 'INV-102 in review' });
    expect(within(marked).getByRole('button', { name: 'contract change proposed' })).toBeInTheDocument();
    const unmarked = screen.getByRole('listitem', { name: 'INV-101 in review' });
    expect(within(unmarked).queryByRole('button', { name: 'contract change proposed' })).toBeNull();
  });

  it('filters In Review and supports multi-select plus bulk accept', async () => {
    render(
      <MemoryRouter>
        <InReviewPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'In Review' })).toBeInTheDocument();
    expect(screen.getByLabelText('In Review filter query')).toHaveValue('state:"In Review"');
    expect(screen.getByText('INV-101')).toBeInTheDocument();
    expect(screen.getByText('INV-102')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Select INV-101'));
    fireEvent.click(screen.getByLabelText('Select INV-102'));

    expect(screen.getByText('2 selected')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Bulk review reason'), {
      target: { value: 'Looks good' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Bulk accept' }));

    await waitFor(() => expect(mockRunReview).toHaveBeenCalledTimes(2));
    expect(mockRunReview).toHaveBeenCalledWith({
      variables: {
        id: 'issue-r1',
        input: { decision: 'ACCEPTED', expectedRevision: 3, reason: 'Looks good' },
      },
    });
    expect(mockRunReview).toHaveBeenCalledWith({
      variables: {
        id: 'issue-r2',
        input: { decision: 'ACCEPTED', expectedRevision: 2, reason: 'Looks good' },
      },
    });
  });

  it('bulk rejects / returns selected In Review items via workReview', async () => {
    render(
      <MemoryRouter>
        <InReviewPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByLabelText('Select INV-101'));
    fireEvent.click(screen.getByRole('button', { name: 'Return selected' }));

    await waitFor(() => expect(mockRunReview).toHaveBeenCalledTimes(1));
    expect(mockRunReview).toHaveBeenCalledWith({
      variables: {
        id: 'issue-r1',
        input: { decision: 'REJECTED', expectedRevision: 3 },
      },
    });
  });

  it('accepts or returns a single item and shows why a review was refused (INV-790)', async () => {
    render(
      <MemoryRouter>
        <InReviewPage />
      </MemoryRouter>,
    );
    const first = screen.getByRole('listitem', { name: 'INV-101 in review' });
    fireEvent.click(within(first).getByRole('button', { name: 'Accept' }));
    await waitFor(() =>
      expect(mockRunReview).toHaveBeenCalledWith({ variables: { id: 'issue-r1', input: { decision: 'ACCEPTED', expectedRevision: 3 } } }),
    );
    await waitFor(() => expect(mockRefetch).toHaveBeenCalled());

    mockRunReview.mockResolvedValueOnce({ data: { workReview: { success: false, message: 'Work revision changed.', issue: null, decision: null } } });
    const second = screen.getByRole('listitem', { name: 'INV-102 in review' });
    fireEvent.click(within(second).getByRole('button', { name: 'Return' }));
    expect(await within(second).findByRole('alert')).toHaveTextContent('Work revision changed.');
    expect(mockRunReview).toHaveBeenLastCalledWith({ variables: { id: 'issue-r2', input: { decision: 'REJECTED', expectedRevision: 2 } } });
  });

  it('keeps the IQL query with the filters and "Select all visible" outside the list (INV-1311)', () => {
    const { container } = render(
      <MemoryRouter>
        <InReviewPage />
      </MemoryRouter>,
    );

    // The IQL group flows with the filters, so it wraps left-aligned instead of
    // leaving an empty block in a right-aligned view slot.
    const iql = screen.getByRole('group', { name: 'In Review filter' });
    expect(iql.closest('.page-toolbar__filters')).not.toBeNull();
    expect(container.querySelector('.page-toolbar__view')).toBeNull();

    // A list holds only list items: the select-all row sits just above it.
    const list = screen.getByRole('list', { name: 'In Review items' });
    const selectAll = screen.getByRole('button', { name: 'Select all visible' });
    expect(list.contains(selectAll)).toBe(false);
    expect(selectAll.closest('.in-review-queue')).toBe(list.parentElement);
  });

  it('applies a custom IQL filter from the view bar', () => {
    render(
      <MemoryRouter>
        <InReviewPage />
      </MemoryRouter>,
    );

    const input = screen.getByLabelText('In Review filter query');
    fireEvent.change(input, { target: { value: 'state:"In Review" team:INV' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filter' }));
    expect(screen.getByText('Active: state:"In Review" team:INV')).toBeInTheDocument();
  });

  it('switches project with the pills and sends the repository filter (INV-1076)', async () => {
    const { useQuery } = await import('@apollo/client/react');
    render(
      <MemoryRouter initialEntries={['/in-review']}>
        <InReviewPage />
      </MemoryRouter>,
    );
    // The shared project combobox (INV-1314): All Projects until a quick pill is picked.
    expect(screen.getByRole('button', { name: 'Filter by project' })).toHaveTextContent('All Projects');
    const pills = screen.getByRole('group', { name: 'Quick project filters' });
    fireEvent.click(within(pills).getByRole('button', { name: /fakechris\/Involute/ }));
    expect(within(pills).getByRole('button', { name: /fakechris\/Involute/ })).toHaveAttribute('aria-pressed', 'true');
    const calls = (useQuery as unknown as { mock: { calls: Array<[unknown, { variables: { filter: Record<string, unknown> } }]> } }).mock.calls;
    expect(calls.some(([, options]) => (options.variables.filter as { repository?: { eq: string } }).repository?.eq === 'fakechris/Involute')).toBe(true);
  });

  it('narrows the queue with the shared filter bar on top of the IQL view (INV-1077)', async () => {
    const { useQuery } = await import('@apollo/client/react');
    render(
      <MemoryRouter initialEntries={['/in-review?project=fakechris/Involute']}>
        <InReviewPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Filter by type'), { target: { value: 'bug' } });
    fireEvent.change(screen.getByLabelText('Filter by priority'), { target: { value: '1' } });
    const calls = (useQuery as unknown as { mock: { calls: Array<[unknown, { variables: { query?: string | null; filter: { repository?: { eq: string } } } }]> } }).mock.calls;
    const last = calls.filter(([, options]) => options.variables.filter.repository?.eq === 'fakechris/Involute').at(-1)!;
    expect(last[1].variables.query).toMatch(/^state:"In Review".* label:bug priority:1$/);
  });

  it('says why the Auto-Accept Gate left a bug for a person (INV-1075)', () => {
    (reviewItems[0] as Record<string, unknown>).autoAccept = { outcome: 'SKIPPED', accepted: false, createdAt: '2026-10-09T10:00:00.000Z', reasons: ['the fix commit has no CI checks (NO_CHECKS)'] };
    render(
      <MemoryRouter>
        <InReviewPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Not accepted automatically: the fix commit has no CI checks/)).toBeInTheDocument();
    delete (reviewItems[0] as Record<string, unknown>).autoAccept;
  });

  it('moves with J/K and selects with X and ⇧A like the board (INV-1087)', () => {
    render(
      <MemoryRouter>
        <InReviewPage />
      </MemoryRouter>,
    );
    fireEvent.keyDown(window, { key: 'j' });
    expect(screen.getByRole('listitem', { name: 'INV-101 in review' })).toHaveAttribute('aria-current', 'true');
    fireEvent.keyDown(window, { key: 'j' });
    expect(screen.getByRole('listitem', { name: 'INV-102 in review' })).toHaveAttribute('aria-current', 'true');
    fireEvent.keyDown(window, { key: 'x' });
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'A', shiftKey: true });
    expect(screen.getByText('2 selected')).toBeInTheDocument();
  });

  it('renders a three-section description as headings and lists, clamped, and the acceptance as markdown (INV-1315)', () => {
    const original = reviewItems[0]!.description;
    reviewItems[0]!.description = '### 1. 目标与架构定位\n让验收可读。\n\n### 2. 核心功能与交付范围\n- 渲染标题\n- 渲染列表';
    try {
      render(<MemoryRouter><InReviewPage /></MemoryRouter>);
      const card = screen.getByRole('listitem', { name: 'INV-101 in review' });
      expect(within(card).getByRole('heading', { name: '1. 目标与架构定位' })).toBeInTheDocument();
      expect(within(card).getByRole('heading', { name: '2. 核心功能与交付范围' })).toBeInTheDocument();
      expect(within(card).getByText('渲染标题').closest('ul')).not.toBeNull();
      expect(card.textContent).not.toContain('###');
      expect(card.querySelector('.observation-card__body .markdown-content__body--clamped')).not.toBeNull();
      expect(within(card).getByText('Bulk accept audited').closest('.markdown-content')).not.toBeNull();
    } finally {
      reviewItems[0]!.description = original;
    }
  });
});

// INV-2158: a team Viewer reads the queue but cannot Accept or Return.
describe('InReviewPage for a team Viewer', () => {
  const first = reviewItems[0]! as { viewerCanWrite?: boolean };
  afterEach(() => {
    delete first.viewerCanWrite;
  });

  it('shows no Accept, Return or selection on work the viewer may only read, and says why', () => {
    first.viewerCanWrite = false;
    render(<MemoryRouter><InReviewPage /></MemoryRouter>);
    const readOnly = screen.getByRole('listitem', { name: 'INV-101 in review' });
    expect(within(readOnly).queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(within(readOnly).queryByRole('button', { name: 'Return' })).toBeNull();
    expect(within(readOnly).queryByRole('checkbox')).toBeNull();
    expect(within(readOnly).getByRole('note')).toHaveTextContent(readOnlyTeamMessage());
    fireEvent.click(screen.getByRole('button', { name: 'Select all visible' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('says edit access is missing, not "refresh and retry", when the server refuses a Return', async () => {
    mockRunReview.mockRejectedValueOnce(new CombinedGraphQLErrors({ errors: [{ message: 'You do not have edit access to this team.', extensions: { code: 'FORBIDDEN' } }] }));
    render(<MemoryRouter><InReviewPage /></MemoryRouter>);
    const card = screen.getByRole('listitem', { name: 'INV-101 in review' });
    fireEvent.click(within(card).getByRole('button', { name: 'Return' }));
    expect(await within(card).findByRole('alert')).toHaveTextContent(readOnlyTeamMessage());
    expect(screen.queryByText(/Refresh and retry failed rows/)).toBeNull();
  });

  it('says the same when a bulk Return is refused for edit access', async () => {
    mockRunReview.mockRejectedValue(new CombinedGraphQLErrors({ errors: [{ message: 'You do not have edit access to this team.', extensions: { code: 'FORBIDDEN' } }] }));
    render(<MemoryRouter><InReviewPage /></MemoryRouter>);
    fireEvent.click(screen.getByLabelText('Select INV-101'));
    fireEvent.click(screen.getByRole('button', { name: 'Return selected' }));
    expect((await screen.findAllByText(readOnlyTeamMessage())).length).toBeGreaterThan(0);
  });
});

describe('In Review on a phone (INV-1385)', () => {
  onAPhone();

  it('lists rows without boxes to tick; one opens, and accepting it returns to the list', async () => {
    render(<MemoryRouter><InReviewPage /></MemoryRouter>);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: reviewItems[0]!.title }));
    const page = screen.getByRole('dialog', { name: 'INV-101 in review' });
    expect(within(page).getByText('Bulk accept audited')).toBeInTheDocument();
    fireEvent.click(within(page).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(mockRunReview).toHaveBeenCalledWith({ variables: { id: 'issue-r1', input: { decision: 'ACCEPTED', expectedRevision: 3 } } }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens the work a link names with ?focus=', () => {
    render(<MemoryRouter initialEntries={['/in-review?focus=inv-102']}><InReviewPage /></MemoryRouter>);
    expect(screen.getByRole('dialog', { name: 'INV-102 in review' })).toBeInTheDocument();
  });

  it('shows a query typed on a computer, and takes it off', () => {
    window.localStorage.setItem('involute.inReview.iqlQuery', 'assignee:me');
    render(<MemoryRouter><InReviewPage /></MemoryRouter>);
    expect(screen.queryByLabelText('In Review filter query')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter: assignee:me' }));
    expect(screen.queryByRole('button', { name: /^Remove filter/ })).toBeNull();
    window.localStorage.removeItem('involute.inReview.iqlQuery');
  });

  it('keeps what was opened after the link that named another item', () => {
    render(<MemoryRouter initialEntries={['/in-review?focus=INV-101&open=issue-r2']}><InReviewPage /></MemoryRouter>);
    expect(screen.getByRole('dialog', { name: 'INV-102 in review' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'INV-101 in review' })).toBeNull();
  });

  it('ticks nothing from a keyboard either', () => {
    render(<MemoryRouter><InReviewPage /></MemoryRouter>);
    fireEvent.keyDown(document.body, { key: 'A', shiftKey: true });
    expect(screen.queryByRole('button', { name: /Accept selected/ })).toBeNull();
  });
});
