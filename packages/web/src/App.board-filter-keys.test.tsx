import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apolloMocks, boardQueryResult, renderApp } from './test/app-test-helpers';
import { App } from './App';
import { getDefaultBoardViewState, writeStoredBoardViewState } from './board/views';
import { SHORTCUT_SECTIONS } from './app/KeyboardShortcutsDialog';

// INV-1086: saved filters never act unseen, and the keyboard reaches them.
describe('board filter keys', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('/ works with a Chinese input method, where the key types 、', async () => {
    renderApp(App, { data: boardQueryResult, loading: false }, ['/?team=INV']);
    await screen.findByRole('heading', { name: 'All issues' });
    fireEvent.keyDown(window, { code: 'Slash', key: '、' });
    const search = await screen.findByLabelText('Search board issues');
    await waitFor(() => expect(search).toHaveFocus());
  });

  it('opens the bar when a saved filter is in effect, and ⇧F clears everything', async () => {
    writeStoredBoardViewState('INV', { ...getDefaultBoardViewState(), labelIds: ['label-task'], query: 'backlog' });
    renderApp(App, { data: boardQueryResult, loading: false }, ['/?team=INV']);
    expect(await screen.findByLabelText('Search board issues')).toHaveValue('backlog');
    expect(screen.getByRole('button', { name: 'Remove Label: task' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'F', shiftKey: true });
    await waitFor(() => expect(screen.getByLabelText('Search board issues')).toHaveValue(''));
    expect(screen.queryByRole('button', { name: 'Remove Label: task' })).not.toBeInTheDocument();
  });

  it('shows a filter count with Clear while the bar is hidden, F toggles it, and / opens and focuses search', async () => {
    writeStoredBoardViewState('INV', { ...getDefaultBoardViewState(), labelIds: ['label-task'] });
    renderApp(App, { data: boardQueryResult, loading: false }, ['/?team=INV']);
    await screen.findByLabelText('Search board issues');

    fireEvent.keyDown(window, { key: 'f' });
    await waitFor(() => expect(screen.queryByLabelText('Search board issues')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '1 filter' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: '/' });
    const search = await screen.findByLabelText('Search board issues');
    await waitFor(() => expect(search).toHaveFocus());

    // Esc with text clears it; Esc again leaves the box.
    fireEvent.change(search, { target: { value: 'abc' } });
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).not.toHaveFocus();

    fireEvent.keyDown(window, { key: 'f' });
    fireEvent.click(await screen.findByRole('button', { name: 'Clear all filters' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '1 filter' })).not.toBeInTheDocument());
  });

  it('lists the new keys in the shortcut sheet', () => {
    const labels = SHORTCUT_SECTIONS.flatMap((section) => section.items.map((item) => item.label));
    expect(labels).toEqual(expect.arrayContaining(['Show / hide filters', 'Clear all filters']));
  });
});

// INV-2488: each key typed asked the server at once — typing 235 first fetched
// "2", a full page of 200 items, and the answer for 235 waited behind it.
describe('board search asks once typing pauses', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('sends the typed text once, and a cleared box at once', async () => {
    renderApp(App, { data: boardQueryResult, loading: false }, ['/?team=INV']);
    await screen.findByRole('heading', { name: 'All issues' });
    fireEvent.keyDown(window, { key: '2' });
    const search = await screen.findByLabelText('Search board issues');
    fireEvent.change(search, { target: { value: '23' } });
    fireEvent.change(search, { target: { value: '235' } });
    expect(search).toHaveValue('235');

    const askedTexts = () => vi.mocked(apolloMocks.useQuery).mock.calls
      .map(([, options]) => (options as { variables?: { filter?: { text?: string } } } | undefined)?.variables?.filter?.text)
      .filter((text): text is string => typeof text === 'string');
    await waitFor(() => expect(askedTexts()).toContain('235'));
    expect(askedTexts()).not.toContain('2');
    expect(askedTexts()).not.toContain('23');

    // Cleared, the board asks at once: no wait for the pause.
    const before = vi.mocked(apolloMocks.useQuery).mock.calls.length;
    fireEvent.change(search, { target: { value: '' } });
    const boardCalls = vi.mocked(apolloMocks.useQuery).mock.calls.slice(before)
      .filter(([document]) => (document as { loc?: { source?: { body?: string } } }).loc?.source?.body?.includes('query BoardPage'));
    expect(boardCalls.length).toBeGreaterThan(0);
    const cleared = (boardCalls.at(-1)![1] as { variables?: { filter?: { text?: string } } }).variables?.filter;
    expect(cleared).toBeDefined();
    expect(cleared?.text).toBeUndefined();

    // After the typed text has settled, a change that is not typing (a filter) applies at once,
    // and clearing the box with that filter on applies at once too.
    const boardQueries = (from: number) => vi.mocked(apolloMocks.useQuery).mock.calls.slice(from)
      .filter(([document]) => (document as { loc?: { source?: { body?: string } } }).loc?.source?.body?.includes('query BoardPage'))
      .map(([, options]) => (options as { variables?: { query?: string; filter?: { text?: string } } }).variables);
    let from = vi.mocked(apolloMocks.useQuery).mock.calls.length;
    fireEvent.change(search, { target: { value: '235' } });
    // Settled: the board asked for 235 again after this change.
    await waitFor(() => expect(boardQueries(from).at(-1)?.filter?.text).toBe('235'));
    from = vi.mocked(apolloMocks.useQuery).mock.calls.length;
    fireEvent.change(screen.getByLabelText('Filter by priority'), { target: { value: '1' } });
    expect(boardQueries(from).at(-1)?.query).toBe('235 priority:1');
    from = vi.mocked(apolloMocks.useQuery).mock.calls.length;
    fireEvent.change(search, { target: { value: '' } });
    expect(boardQueries(from).at(-1)?.query).toBe('priority:1');
  });
});
