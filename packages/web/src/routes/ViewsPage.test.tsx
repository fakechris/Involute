import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setSavedViewsAccount } from '../lib/saved-views-account';
import { SAVED_VIEW_DELETE_MUTATION, SAVED_VIEW_UPSERT_MUTATION } from '../work/queries';
import { ViewsPage } from './ViewsPage';

// INV-1005: sharing and deleting a saved view go to the server.
const mutations = new Map<unknown, ReturnType<typeof vi.fn>>();
const mutationFor = (doc: unknown) => {
  if (!mutations.has(doc)) mutations.set(doc, vi.fn());
  return mutations.get(doc)!;
};
vi.mock('@apollo/client/react', () => ({
  useMutation: (doc: unknown) => [mutationFor(doc)],
  useQuery: () => ({ data: undefined }),
}));

describe('ViewsPage saved views (INV-1005)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    // Saved views are kept per signed-in account (INV-1194).
    setSavedViewsAccount('user-1');
    window.localStorage.setItem('involute.activeTeamKey', 'INV');
    window.localStorage.setItem('involute.board.savedViews.user-1.INV', JSON.stringify([
      { id: '11111111-1111-4111-8111-111111111111', name: 'Mine to review', state: { groupBy: 'status', sortField: 'updatedAt', sortDirection: 'desc', query: 'state:review', assigneeIds: [], labelIds: [], stateIds: [], viewMode: 'list' }, visibility: 'PRIVATE' },
    ]));
    mutationFor(SAVED_VIEW_UPSERT_MUTATION).mockResolvedValue({ data: { savedViewUpsert: { success: true } } });
    mutationFor(SAVED_VIEW_DELETE_MUTATION).mockResolvedValue({ data: { savedViewDelete: { success: true, id: '11111111-1111-4111-8111-111111111111' } } });
  });
  afterEach(() => { cleanup(); setSavedViewsAccount(null); mutations.forEach((fn) => fn.mockClear()); });

  function Address() {
    const location = useLocation();
    return <output aria-label="Address">{location.pathname + location.search}</output>;
  }
  const renderPage = () => render(<MemoryRouter><ViewsPage /><Address /></MemoryRouter>);

  it('shares a private view with the team through savedViewUpsert', async () => {
    renderPage();
    const card = screen.getByLabelText('View Mine to review');
    fireEvent.click(within(card).getByRole('button', { name: 'Share with team' }));
    await waitFor(() => expect(mutationFor(SAVED_VIEW_UPSERT_MUTATION)).toHaveBeenCalledWith({
      variables: { input: { id: '11111111-1111-4111-8111-111111111111', teamKey: 'INV', name: 'Mine to review', kind: 'board', visibility: 'TEAM', stateJson: expect.stringContaining('"query":"state:review"') } },
    }));
    expect(await within(card).findByText('shared with team')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Make private' })).toBeInTheDocument();
  });

  it('deletes a view through savedViewDelete and drops it from the list', async () => {
    renderPage();
    const card = screen.getByLabelText('View Mine to review');
    fireEvent.click(within(card).getByRole('button', { name: 'Delete view' }));
    await waitFor(() => expect(mutationFor(SAVED_VIEW_DELETE_MUTATION)).toHaveBeenCalledWith({ variables: { id: '11111111-1111-4111-8111-111111111111' } }));
    await waitFor(() => expect(screen.queryByLabelText('View Mine to review')).toBeNull());
    expect(JSON.parse(window.localStorage.getItem('involute.board.savedViews.user-1.INV') ?? '[]')).toEqual([]);
  });

  it('shows the server\'s reason when sharing is refused', async () => {
    mutationFor(SAVED_VIEW_UPSERT_MUTATION).mockResolvedValue({ data: { savedViewUpsert: { success: false, message: 'Team write access is required to share a view.' } } });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Share with team' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Team write access is required');
  });

  it('opens a Backlog view of all projects without the project the board was left on', () => {
    window.localStorage.setItem('involute.board.viewState.INV', JSON.stringify({ groupBy: 'priority', viewMode: 'board', projectKey: 'acme/shop' }));
    window.localStorage.setItem('involute.backlog.savedViews.user-1.INV', JSON.stringify([
      { id: '22222222-2222-4222-8222-222222222222', name: 'Everything', state: { sortField: 'updatedAt', sortDirection: 'desc', query: '', projectKey: null }, visibility: 'PRIVATE' },
    ]));
    renderPage();
    fireEvent.click(within(screen.getByLabelText('View Everything')).getByRole('button', { name: /Everything/ }));
    expect(screen.getByLabelText('Address')).toHaveTextContent('/backlog');
    expect(JSON.parse(window.localStorage.getItem('involute.board.viewState.INV')!)).toMatchObject({ groupBy: 'priority', projectKey: null });
  });

  it('carries a Backlog view\'s filters into the Backlog it opens (INV-1941)', () => {
    const state = { assigneeIds: [], labelIds: [], query: 'state:ready', sortDirection: 'desc', sortField: 'updatedAt', stateIds: [], workFilters: { type: 'bug', kind: '', priority: '1', owner: '', q: '' }, projectKey: 'OPS-3' };
    window.localStorage.setItem('involute.backlog.savedViews.user-1.INV', JSON.stringify([
      { id: '22222222-2222-4222-8222-222222222222', name: 'Ready backlog', state, visibility: 'PRIVATE' },
    ]));
    renderPage();
    const card = screen.getByLabelText('View Ready backlog');
    fireEvent.click(within(card).getByRole('button', { name: /Ready backlog/ }));
    // The Backlog is not mounted yet, so an apply event would be lost: it reads storage on entry.
    expect(JSON.parse(window.localStorage.getItem('involute.backlog.viewState.INV') ?? 'null')).toEqual(state);
    // Type, kind, priority, owner, text and the project live in the address.
    expect(screen.getByLabelText('Address')).toHaveTextContent('/backlog?project=OPS-3&type=bug&priority=1');
  });
});

