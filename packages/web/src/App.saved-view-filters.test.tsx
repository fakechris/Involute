import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { boardQueryResult, renderApp } from './test/app-test-helpers';

// A saved view dropped type, kind, priority, owner and text: they live in the
// address, and only the rest of the filters were stored.
afterEach(() => vi.restoreAllMocks());

const filter = (name: string) => screen.getByLabelText(name) as HTMLSelectElement;

async function openFilters() {
  const toggle = screen.queryByRole('button', { name: 'Filter' });
  if (toggle) fireEvent.click(toggle);
  await screen.findByLabelText('Filter by priority');
}

describe('saved views keep every filter', () => {
  it.each([
    ['the board', '/', 'All issues', 'Load saved board view'],
    ['the backlog', '/backlog', 'Backlog', 'Load saved backlog view'],
  ])('on %s', async (_page, path, heading, loadLabel) => {
    vi.spyOn(window, 'prompt').mockReturnValue('Urgent and mine');
    renderApp({ data: boardQueryResult, loading: false }, [path]);
    await screen.findByRole('heading', { name: heading });
    await openFilters();

    fireEvent.change(filter('Filter by priority'), { target: { value: '1' } });
    fireEvent.change(filter('Filter by owner'), { target: { value: 'me' } });
    fireEvent.change(filter('Filter by type'), { target: { value: 'bug' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }));

    // Choosing something else is no longer that view.
    fireEvent.change(filter('Filter by priority'), { target: { value: '' } });
    fireEvent.change(filter('Filter by owner'), { target: { value: '' } });
    fireEvent.change(filter('Filter by type'), { target: { value: 'feature' } });
    expect(filter(loadLabel).value).toBe('');

    const view = screen.getByRole('option', { name: 'Urgent and mine' }) as HTMLOptionElement;
    fireEvent.change(filter(loadLabel), { target: { value: view.value } });
    await waitFor(() => expect(filter('Filter by priority').value).toBe('1'));
    expect(filter('Filter by owner').value).toBe('me');
    expect(filter('Filter by type').value).toBe('bug');
  });
});
