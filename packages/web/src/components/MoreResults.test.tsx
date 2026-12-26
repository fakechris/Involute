import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { mergeRows, MoreResults, usePageScope } from './MoreResults';

it('keeps order and updates overlapping results by id', () => {
  expect(mergeRows([{ id: 'a', n: 1 }, { id: 'b', n: 2 }], [{ id: 'a', n: 3 }, { id: 'c', n: 4 }]))
    .toEqual([{ id: 'a', n: 3 }, { id: 'b', n: 2 }, { id: 'c', n: 4 }]);
});

it('retries the same cursor and hides the notice on the last page', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(null);
  const { rerender } = render(<MoreResults page={{ hasNextPage: true, endCursor: 'next' }} busy={false} load={load} />);
  fireEvent.click(screen.getByRole('button'));
  expect(await screen.findByText(/Could not load more results/)).toBeVisible();
  fireEvent.click(screen.getByRole('button'));
  await screen.findByRole('button', { name: 'Load more' });
  expect(load.mock.calls).toEqual([['next'], ['next']]);
  rerender(<MoreResults page={{ hasNextPage: false, endCursor: null }} busy={false} load={load} />);
  expect(screen.queryByRole('button')).toBeNull();
});

it('discards earlier requests even when returning to the original team', () => {
  const { result, rerender, unmount } = renderHook((team) => usePageScope(team), { initialProps: 'A' });
  const first = result.current;
  rerender('A');
  expect(first()).toBe(true);
  rerender('B');
  expect(first()).toBe(false);
  const second = result.current;
  rerender('A');
  expect(second()).toBe(false);
  expect(first()).toBe(false);
  expect(result.current()).toBe(true);
  unmount();
  expect(result.current()).toBe(false);
});
