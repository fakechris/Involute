import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apolloMocks, boardQueryResult, renderApp } from './test/app-test-helpers';
import { getStatusUndoSnapshot, resetStatusUndo } from './undo/status-undo';

// A card dropped on a person's column kept its owner and took the state of the
// card it landed on: every column was read as a state.
const sourceOf = (document: unknown) => (document as { loc?: { source?: { body?: string } } }).loc?.source?.body ?? '';

function installUpdate() {
  const update = vi.fn(async ({ variables }: { variables: { id: string; input: Record<string, unknown> } }) => {
    const source = boardQueryResult.issues.nodes.find((issue) => issue.id === variables.id)!;
    return { data: { issueUpdate: { success: true, message: null, issue: { ...source, revision: source.revision + 1 } } } };
  });
  apolloMocks.useMutation.mockImplementation((document: unknown) => (sourceOf(document).includes('mutation IssueUpdate') ? [update] : [vi.fn()]));
  return update;
}

function groupedBy(groupBy: string) {
  window.localStorage.setItem('involute.board.viewState.INV', JSON.stringify({ groupBy, viewMode: 'board' }));
}

/** Drags a card with the browser's own drag and drop onto a column. */
function drag(card: HTMLElement, column: HTMLElement) {
  const data = new Map<string, string>();
  const dataTransfer = {
    effectAllowed: '', dropEffect: '',
    get types() { return [...data.keys()]; },
    getData: (type: string) => data.get(type) ?? '',
    setData: (type: string, value: string) => void data.set(type, value),
  };
  fireEvent.dragStart(card, { dataTransfer });
  fireEvent.drop(column.querySelector('.kanban-column-body')!, { dataTransfer });
  fireEvent.dragEnd(card, { dataTransfer });
}

describe('a drop changes the field the board is grouped by', () => {
  beforeEach(() => resetStatusUndo());

  it('gives the card to the person whose column it lands in, and leaves its state alone', async () => {
    const update = installUpdate();
    groupedBy('assignee');
    renderApp({ data: boardQueryResult, loading: false }, ['/']);
    const card = await screen.findByTestId('issue-card-issue-1');
    const target = screen.getAllByRole('region', { name: / column$/ }).find((column) => !within(column).queryByTestId('issue-card-issue-1'))!;
    drag(card, target);

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const { input } = update.mock.calls[0]![0].variables;
    expect(input).toHaveProperty('assigneeId');
    expect(input).not.toHaveProperty('stateId');
    expect(getStatusUndoSnapshot().undo).toHaveLength(1);
  });

  it('swaps the label it was dragged from for the one it is dropped on', async () => {
    const update = installUpdate();
    groupedBy('label');
    renderApp({ data: boardQueryResult, loading: false }, ['/']);
    const source = boardQueryResult.issues.nodes.find((issue) => issue.labels.nodes.length === 1)!;
    const card = (await screen.findAllByTestId(`issue-card-${source.id}`))[0]!;
    const own = source.labels.nodes[0]!;
    const target = screen.getAllByRole('region', { name: / column$/ }).find((column) => !within(column).queryByTestId(`issue-card-${source.id}`) && !/No label/.test(column.getAttribute('aria-label') ?? ''))!;
    const targetName = target.getAttribute('aria-label')!.replace(/ column$/, '');
    const targetLabel = boardQueryResult.issueLabels.nodes.find((label) => label.name === targetName)!;
    drag(card, target);

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const { labelIds } = update.mock.calls[0]![0].variables.input as { labelIds: string[] };
    expect(labelIds).toContain(targetLabel.id);
    expect(labelIds).not.toContain(own.id);
  });

  it('moves a card and what is under it once, and leaves work that is already there in its milestone', async () => {
    const update = installUpdate();
    groupedBy('project');
    const [first, second] = boardQueryResult.issues.nodes;
    const parent = { ...first!, id: 'epic', identifier: 'INV-70', title: 'An epic', kind: 'EPIC' as const, repository: 'acme/old', parent: null };
    const child = { ...second!, id: 'child', identifier: 'INV-71', title: 'Under the epic', repository: 'acme/old', parent: { id: 'epic', identifier: 'INV-70', title: 'An epic' } };
    const settled = { ...second!, id: 'settled', identifier: 'INV-72', title: 'Already there', repository: 'acme/new', parent: { id: 'm-1', identifier: 'INV-60', title: 'A milestone', kind: 'MILESTONE' as const } };
    const refetch = vi.fn().mockResolvedValue(undefined);
    renderApp({
      data: {
        ...boardQueryResult,
        issues: { ...boardQueryResult.issues, nodes: [parent, child, settled] },
        projectSummary: { totalCount: 3, noRepositoryCount: 0, projects: [
          { repository: 'acme/old', name: 'Old', identifier: 'INV-1', totalCount: 2 },
          { repository: 'acme/new', name: 'New', identifier: 'INV-50', totalCount: 1 },
        ], projectsWithoutRepository: [] },
      } as never,
      loading: false,
    }, ['/']);
    const base = apolloMocks.useQuery.getMockImplementation() as (document: unknown, options: unknown) => object;
    apolloMocks.useQuery.mockImplementation((document: unknown, options: unknown) => ({ ...base(document, options), refetch }));
    const card = await screen.findByTestId('issue-card-epic');
    for (const id of ['INV-70', 'INV-71', 'INV-72']) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(id) }));
    drag(card, screen.getByTestId('issue-card-settled').closest<HTMLElement>('.kanban-column')!);

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls.map(([call]) => call.variables)).toEqual([
      { id: 'epic', input: { parentId: 'INV-50', repository: 'acme/new', cascadeRepository: true, expectedRevision: parent.revision } },
    ]);
    // The server moved the child as well: the board reads it again.
    await waitFor(() => expect(refetch).toHaveBeenCalled());
  });

  it('does nothing when the card is dropped where it was', async () => {
    const update = installUpdate();
    groupedBy('assignee');
    renderApp({ data: boardQueryResult, loading: false }, ['/']);
    const card = await screen.findByTestId('issue-card-issue-1');
    drag(card, card.closest<HTMLElement>('.kanban-column')!);
    await Promise.resolve();
    expect(update).not.toHaveBeenCalled();
  });
});
