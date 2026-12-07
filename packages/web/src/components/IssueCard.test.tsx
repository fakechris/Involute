import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IssueSummary } from '../board/types';

const useSortableSpy = vi.hoisted(() => vi.fn());

vi.mock('@dnd-kit/sortable', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/sortable')>('@dnd-kit/sortable');

  return {
    ...actual,
    useSortable: useSortableSpy.mockImplementation(() => ({
      attributes: {},
      listeners: {},
      setNodeRef: vi.fn(),
      transform: null,
      transition: null,
      isDragging: false,
    })),
  };
});

import { IssueCard } from './IssueCard';

beforeEach(() => {
  useSortableSpy.mockClear();
});

afterEach(() => {
  cleanup();
});

const makeIssue = (overrides: Partial<IssueSummary> = {}): IssueSummary => ({
  id: 'issue-1',
  identifier: 'INV-1',
  revision: 1,
  title: 'Test issue',
  description: 'Test description',
  priority: 0,
  createdAt: '2026-04-02T10:00:00.000Z',
  updatedAt: '2026-04-02T10:00:00.000Z',
  state: { id: 'state-backlog', name: 'Backlog', type: 'BACKLOG', position: 0 },
  team: { id: 'team-1', key: 'INV' },
  labels: { nodes: [{ id: 'label-task', name: 'task' }] },
  assignee: { id: 'user-1', name: 'Admin', email: 'admin@involute.local' },
  children: { nodes: [] },
  parent: null,
  comments: { nodes: [] },
  ...overrides,
});

describe('IssueCard', () => {
  it('marks a card blocked while committed blockers are still open and lists them on hover (INV-679)', () => {
    const issue = makeIssue({
      openBlockers: [
        { id: 'issue-636', identifier: 'INV-636', title: 'Observation contract' },
        { id: 'issue-637', identifier: 'INV-637', title: 'Result contract' },
      ],
    });

    render(<IssueCard issue={issue} />);

    const badge = screen.getByTestId('issue-blocked-issue-1');
    expect(badge).toHaveTextContent('Blocked · 2');
    expect(badge).toHaveAttribute('title', 'Blocked by INV-636 Observation contract, INV-637 Result contract');
  });

  it('shows no blocked marker once no open blocker remains', () => {
    render(<IssueCard issue={makeIssue({ openBlockers: [] })} />);

    expect(screen.queryByTestId('issue-blocked-issue-1')).not.toBeInTheDocument();
  });

  it('passes stateId from issue.state.id to useSortable data', () => {
    const issue = makeIssue({ state: { id: 'state-progress', name: 'In Progress', type: 'STARTED', position: 2 } });

    render(<IssueCard issue={issue} />);

    expect(useSortableSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'issue-1',
        data: expect.objectContaining({
          stateId: 'state-progress',
          type: 'issue-card',
        }),
      }),
    );
  });

  it('includes the issue object in useSortable data alongside stateId', () => {
    const issue = makeIssue();

    render(<IssueCard issue={issue} />);

    const lastCall = useSortableSpy.mock.calls[useSortableSpy.mock.calls.length - 1]?.[0];
    expect(lastCall).toBeDefined();
    expect(lastCall.data).toHaveProperty('issue', issue);
    expect(lastCall.data).toHaveProperty('stateId', 'state-backlog');
    expect(lastCall.data).toHaveProperty('type', 'issue-card');
  });

  it('updates useSortable stateId when issue state changes across renders', () => {
    const issue = makeIssue({ state: { id: 'state-backlog', name: 'Backlog', type: 'BACKLOG', position: 0 } });
    const { rerender } = render(<IssueCard issue={issue} />);

    expect(useSortableSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ stateId: 'state-backlog' }),
      }),
    );

    const updatedIssue = makeIssue({ state: { id: 'state-done', name: 'Done', type: 'COMPLETED', position: 4 } });
    rerender(<IssueCard issue={updatedIssue} />);

    expect(useSortableSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ stateId: 'state-done' }),
      }),
    );
  });

  it('renders the issue card with correct content', () => {
    const issue = makeIssue();

    render(<IssueCard issue={issue} />);

    expect(screen.getAllByText('INV-1').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Test issue').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('task').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Admin').length).toBeGreaterThanOrEqual(1);
  });

  it('renders a stable drag surface selector on the whole card based on the issue identifier', () => {
    const issue = makeIssue({ identifier: 'INV-42' });

    render(<IssueCard issue={issue} />);

    expect(screen.getByTestId('issue-drag-surface-INV-42')).toBeInTheDocument();
    expect(screen.getByTestId('issue-card-issue-1')).toHaveAttribute('data-issue-identifier', 'INV-42');
    expect(screen.getByTestId('issue-card-issue-1')).toHaveAttribute('draggable', 'true');
  });

  it('disables sortable registration and omits the drag affordance for preview cards', () => {
    const issue = makeIssue({ identifier: 'INV-99' });

    render(<IssueCard issue={issue} sortable={false} />);

    expect(useSortableSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          issue,
          stateId: 'state-backlog',
          type: 'issue-card',
        }),
        disabled: true,
        id: 'issue-1',
      }),
    );
    expect(screen.queryByTestId('issue-drag-surface-INV-99')).not.toBeInTheDocument();
    expect(screen.getByTestId('issue-card-issue-1')).toHaveAttribute('data-sortable', 'false');
    expect(screen.getByTestId('issue-card-issue-1')).toHaveAttribute('draggable', 'false');
  });

  it('wires the sortable node ref to the card root', () => {
    const setNodeRef = vi.fn();
    useSortableSpy.mockImplementationOnce(() => ({
      attributes: {},
      listeners: {},
      setNodeRef,
      transform: null,
      transition: null,
      isDragging: false,
    }));

    render(<IssueCard issue={makeIssue()} />);

    expect(setNodeRef).toHaveBeenCalledTimes(1);
    expect(setNodeRef.mock.calls[0]?.[0]).toBeInstanceOf(HTMLElement);
    expect(setNodeRef.mock.calls[0]?.[0]).toHaveAttribute('data-testid', 'issue-card-issue-1');
  });

  it('renders kind badge when kind is PROJECT', () => {
    const issue = makeIssue({ kind: 'PROJECT' });
    render(<IssueCard issue={issue} />);
    expect(screen.getByText('PROJECT')).toBeInTheDocument();
  });

  it('renders claim indicator when agent claim is active', () => {
    const issue = makeIssue({
      claim: {
        id: 'claim-1',
        leaseUntil: '2026-09-07T12:00:00Z',
        actor: {
          id: 'agent-1',
          name: 'Droid',
          actorKind: 'AGENT',
        },
      },
    });
    render(<IssueCard issue={issue} />);
    expect(screen.getByText('🤖 Droid')).toBeInTheDocument();
  });

  it('renders repository badge when repository is present', () => {
    const issue = makeIssue({ repository: 'fakechris/QuantHarvest' });
    render(<IssueCard issue={issue} />);
    const badge = screen.getByTestId('issue-repo-issue-1');
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent('QuantHarvest');
    expect(badge).toHaveAttribute('title', 'Project: fakechris/QuantHarvest');
  });

  it('keeps a long repository name inside the card and exposes the full name (INV-1300)', () => {
    const issue = makeIssue({ repository: 'baoli/meituan_analyse' });
    render(<IssueCard issue={issue} />);
    const badge = screen.getByTestId('issue-repo-issue-1');
    expect(badge).toHaveTextContent('meituan_analyse');
    expect(badge).toHaveAttribute('title', 'Project: baoli/meituan_analyse');
    expect(badge).toHaveClass('issue-card__repo-badge');
  });

  it('does not render repository badge when repository is not present', () => {
    const issue = makeIssue({ repository: null });
    render(<IssueCard issue={issue} />);
    expect(screen.queryByTestId('issue-repo-issue-1')).not.toBeInTheDocument();
  });

  // INV-2813: an In Review card did not say whether the work had a finished run,
  // a commit or a merge; a reviewer opened each one to find out. Room is short, so icons.
  it('shows code and run as icons on an In Review card, and marks the card when either is missing', () => {
    const review = { id: 'state-review', name: 'In Review', type: 'STARTED' as const, position: 3 };
    const card = () => screen.getByTestId('issue-card-issue-1');

    const { rerender } = render(<IssueCard issue={makeIssue({ state: review, reviewDelivery: { completedRun: true, commit: true, merged: true } })} />);
    expect(screen.getByRole('img', { name: 'Merged' })).toHaveAttribute('title', 'Merged');
    expect(screen.getByRole('img', { name: 'Agent run finished' })).toBeInTheDocument();
    expect(card()).not.toHaveClass('issue-card--review-missing');

    rerender(<IssueCard issue={makeIssue({ state: review, reviewDelivery: { completedRun: false, commit: true, merged: false } })} />);
    expect(screen.getByRole('img', { name: 'Commit or pull request, not merged yet' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'No finished agent run' })).toBeInTheDocument();
    expect(card()).toHaveClass('issue-card--review-missing');

    rerender(<IssueCard issue={makeIssue({ state: review, reviewDelivery: { completedRun: true, commit: false, merged: false } })} />);
    expect(screen.getByRole('img', { name: 'No commit or pull request' })).toBeInTheDocument();
    expect(card()).toHaveClass('issue-card--review-missing');

    // Outside In Review the server sends nothing, and the card shows nothing.
    rerender(<IssueCard issue={makeIssue({ reviewDelivery: null })} />);
    expect(screen.queryByRole('img', { name: /agent run/ })).not.toBeInTheDocument();
    expect(card()).not.toHaveClass('issue-card--review-missing');
  });
});
