import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { mergeRows, MoreResults } from './MoreResults';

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
