import type { ApolloClient } from '@apollo/client';
import { ApolloProvider } from '@apollo/client/react';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { boardRefreshKey, useColumnIssues, useUnloadedByState } from './column-loads';
import type { BoardPageQueryVariables, IssueSummary } from './types';

// INV-2405: the opened columns refreshed on every new board result object. The
// columns' answers land in the same cache with a countdown (an SLA's
// remainingMs) that differs each time, so each answer rebuilt the board result
// and asked again — hundreds of requests a minute until the rate limit refused
// the person's saves.
describe('opened columns refresh on changed items, not on a new result object (INV-2405)', () => {
  const board: BoardPageQueryVariables = { first: 200, filter: { commitmentStatus: 'COMMITTED' } } as BoardPageQueryVariables;
  const loads = { 'state-started': 8 };

  function setup() {
    const query = vi.fn(async () => ({ data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } }));
    const client = { query } as unknown as ApolloClient;
    const wrapper = ({ children }: { children: ReactNode }) => <ApolloProvider client={client}>{children}</ApolloProvider>;
    return { wrapper, requests: () => query.mock.calls.length };
  }

  it('gives the same key for the same items in a new result, and a new key when one changes', () => {
    const items = [{ id: 'a', updatedAt: '2026-11-29T10:00:00.000Z' }, { id: 'b', updatedAt: '2026-11-29T11:00:00.000Z' }];
    expect(boardRefreshKey(items.map((item) => ({ ...item })))).toBe(boardRefreshKey(items));
    expect(boardRefreshKey([items[0]!, { ...items[1]!, updatedAt: '2026-11-29T12:00:00.000Z' }])).not.toBe(boardRefreshKey(items));
    // Another person deleted an older item only an opened column showed: the page is the same, its column's count is not.
    expect(boardRefreshKey(items, [{ stateId: 's', count: 9 }])).toBe(boardRefreshKey(items, [{ stateId: 's', count: 9 }]));
    expect(boardRefreshKey(items, [{ stateId: 's', count: 8 }])).not.toBe(boardRefreshKey(items, [{ stateId: 's', count: 9 }]));
    expect(boardRefreshKey(undefined)).toBeNull();
  });

  it('asks once for a rebuilt board result with the same items, and again after a save changes one', async () => {
    const { wrapper, requests } = setup();
    const items = [{ id: 'a', updatedAt: '2026-11-29T10:00:00.000Z' }];
    const { rerender } = renderHook(({ key }) => useColumnIssues(loads, board, key, true), {
      wrapper,
      initialProps: { key: boardRefreshKey(items) },
    });
    await waitFor(() => expect(requests()).toBe(1));

    // A cache write rebuilt the board result: new objects, same items.
    for (let round = 0; round < 3; round += 1) rerender({ key: boardRefreshKey(items.map((item) => ({ ...item }))) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requests()).toBe(1);

    // A save moved an item: its updatedAt changed, so the columns follow.
    rerender({ key: boardRefreshKey([{ id: 'a', updatedAt: '2026-11-29T10:05:00.000Z' }]) });
    await waitFor(() => expect(requests()).toBe(2));
  });
});

// INV-2809: dragging a card from In Review to Done left both column totals as
// they were. The cache moved the card at once; the server's count did not move
// until the next answer, so "not loaded" absorbed the change.
describe('column totals follow a card moved before the server counts again (INV-2809)', () => {
  const card = (id: string, stateId: string) => ({ id, state: { id: stateId } }) as Pick<IssueSummary, 'id' | 'state'>;
  const total = (unloaded: Record<string, number>, issues: Pick<IssueSummary, 'id' | 'state'>[], stateId: string) =>
    issues.filter((issue) => issue.state.id === stateId).length + (unloaded[stateId] ?? 0);

  it('moves one from the source total to the target total, then takes the next server count as it is', () => {
    const counts = [{ stateId: 'review', count: 30 }, { stateId: 'done', count: 400 }];
    const before = [card('a', 'review'), card('b', 'review'), card('c', 'done')];
    const { result, rerender } = renderHook(({ stateCounts, issues }) => useUnloadedByState(stateCounts, issues), {
      initialProps: { stateCounts: counts, issues: before },
    });
    expect(total(result.current, before, 'review')).toBe(30);
    expect(total(result.current, before, 'done')).toBe(400);

    // Dragged to Done: the cache moves the card; the counts are the same answer as before.
    const moved = [card('a', 'done'), card('b', 'review'), card('c', 'done')];
    rerender({ stateCounts: counts.map((row) => ({ ...row })), issues: moved });
    expect(total(result.current, moved, 'review')).toBe(29);
    expect(total(result.current, moved, 'done')).toBe(401);

    // A column loads older items it already counted: the totals do not change.
    const withOlder = [...moved, card('d', 'review')];
    rerender({ stateCounts: counts, issues: withOlder });
    expect(total(result.current, withOlder, 'review')).toBe(29);

    // The server answers again, counting someone else's change too: its numbers stand.
    const fresh = [{ stateId: 'review', count: 31 }, { stateId: 'done', count: 401 }];
    rerender({ stateCounts: fresh, issues: withOlder });
    expect(total(result.current, withOlder, 'review')).toBe(31);
    expect(total(result.current, withOlder, 'done')).toBe(401);
  });
});
