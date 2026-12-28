import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apolloMocks, boardQueryResult, renderApp } from './test/app-test-helpers';
import { App } from './App';
import { getStatusUndoSnapshot, recordDecisionGesture, recordStatusGesture, resetStatusUndo } from './undo/status-undo';

// Undoing a decline on Candidates opened the board: every entry that was not a
// commit was taken for a state change, which only the board can take back.
const pressUndo = () => act(() => { fireEvent.keyDown(window, { key: 'z', ctrlKey: true }); });
const current = () => document.querySelector('.app-shell__sidebar a[aria-current="page"]')?.getAttribute('href') ?? '';

describe('undo keeps the person on their page', () => {
  beforeEach(() => resetStatusUndo());

  it('stays on In Review for a decision, and opens the board only for a state change', async () => {
    apolloMocks.useMutation.mockImplementation(() => [vi.fn().mockResolvedValue({ data: undefined })]);
    renderApp(App, { data: boardQueryResult, loading: false }, ['/in-review']);
    const base = apolloMocks.useQuery.getMockImplementation() as (document: unknown, options: unknown) => object;
    apolloMocks.useQuery.mockImplementation((document: unknown, options: unknown) => ({ refetch: vi.fn().mockResolvedValue(undefined), ...base(document, options) }));
    await waitFor(() => expect(current()).toContain('/in-review'));
    act(() => recordStatusGesture([{ issueId: 'issue-1', identifier: 'INV-1', previousStateId: 'state-ready', previousStateName: 'Ready', stateId: 'state-done', stateName: 'Done', revision: 2 }]));
    act(() => recordDecisionGesture([{ issueId: 'issue-2', identifier: 'INV-2', decision: 'DECLINED', phase: 'decided', revision: 4, resolution: 'WONT_DO' }]));
    pressUndo();
    await waitFor(() => expect(getStatusUndoSnapshot().undo).toHaveLength(1));
    expect(current()).toContain('/in-review');

    pressUndo();
    await waitFor(() => expect(current()).not.toContain('/in-review'));
    expect(screen.getByRole('main')).toBeInTheDocument();
  });
});
