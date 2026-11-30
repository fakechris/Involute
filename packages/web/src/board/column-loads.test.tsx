import type { ApolloClient } from '@apollo/client';
import { ApolloProvider } from '@apollo/client/react';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { boardRefreshKey, useColumnIssues } from './column-loads';
import type { BoardPageQueryVariables } from './types';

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
