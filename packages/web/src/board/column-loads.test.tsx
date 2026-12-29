import type { ApolloClient } from '@apollo/client';
import { ApolloProvider } from '@apollo/client/react';
import { act, renderHook, waitFor } from '@testing-library/react';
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

describe('rows of the filter before (INV-1385)', () => {
  const row = { id: 'low' } as IssueSummary;
  const loads = { 'state-started': 8 };
  const filtered = (query?: string) => ({ first: 200, filter: {}, ...(query ? { query } : {}) }) as BoardPageQueryVariables;

  it.each([[true, []], [false, ['low']]])('with currentOnly %s, a new filter whose answer fails shows %j', async (currentOnly, shown) => {
    const query = vi.fn()
      .mockResolvedValueOnce({ data: { issues: { nodes: [row], pageInfo: { hasNextPage: false, endCursor: null } } } })
      .mockRejectedValue(new Error('offline'));
    const wrapper = ({ children }: { children: ReactNode }) => <ApolloProvider client={{ query } as unknown as ApolloClient}>{children}</ApolloProvider>;
    const { result, rerender } = renderHook(({ board }) => useColumnIssues(loads, board, 'k', true, currentOnly), { wrapper, initialProps: { board: filtered() } });
    await waitFor(() => expect(result.current.issues).toHaveLength(1));
    rerender({ board: filtered('priority:1') });
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.loading.size).toBe(0));
    expect(result.current.issues.map((issue) => issue.id)).toEqual(shown);
  });
});

// INV-2809: dragging a card from In Review to Done left both column totals as
// they were. The cache moved the card at once; the server's count did not move
// until the next answer, so "not loaded" absorbed the change.
describe('column totals follow a card moved before the server counts again (INV-2809)', () => {
  type Card = Pick<IssueSummary, 'id' | 'state'>;
  const card = (id: string, stateId: string) => ({ id, state: { id: stateId } }) as Card;
  const total = (unloaded: Record<string, number>, issues: Card[], stateId: string) =>
    issues.filter((issue) => issue.state.id === stateId).length + (unloaded[stateId] ?? 0);
  const counts = [{ stateId: 'review', count: 30 }, { stateId: 'done', count: 400 }];

  function setup(issues: Card[]) {
    return renderHook(({ stateCounts, cards, answer }) => useUnloadedByState(stateCounts, cards, answer), {
      initialProps: { stateCounts: counts, cards: issues, answer: 1 },
    });
  }

  it('moves one from the source total to the target total, also for a card a column loaded later', () => {
    const before = [card('a', 'review'), card('b', 'review'), card('c', 'done')];
    const { result, rerender } = setup(before);
    expect(total(result.current.unloaded, before, 'review')).toBe(30);

    // An older card a column loaded after the count; then two drags to Done.
    const loaded = [...before, card('d', 'review')];
    rerender({ stateCounts: counts, cards: loaded, answer: 1 });
    expect(total(result.current.unloaded, loaded, 'review')).toBe(30);
    act(() => { result.current.recordMove('review', 'done'); result.current.recordMove('review', 'done'); });
    const moved = [card('a', 'done'), card('b', 'review'), card('c', 'done'), card('d', 'done')];
    rerender({ stateCounts: counts.map((row) => ({ ...row })), cards: moved, answer: 1 });
    expect(total(result.current.unloaded, moved, 'review')).toBe(28);
    expect(total(result.current.unloaded, moved, 'done')).toBe(402);
  });

  it('takes a move back when its save fails', () => {
    const before = [card('a', 'review')];
    const { result, rerender } = setup(before);
    let takeBack = () => undefined as void;
    act(() => { takeBack = result.current.recordMove('review', 'done'); });
    rerender({ stateCounts: counts, cards: [card('a', 'done')], answer: 1 });
    expect(total(result.current.unloaded, [card('a', 'done')], 'review')).toBe(29);
    act(() => takeBack());
    rerender({ stateCounts: counts, cards: before, answer: 1 });
    expect(total(result.current.unloaded, before, 'review')).toBe(30);
  });

  it('takes the next server answer as it is, even when its numbers equal the last ones', () => {
    const { result, rerender } = setup([card('a', 'review')]);
    act(() => { result.current.recordMove('review', 'done'); });
    // Someone else moved another card the other way: the server counts 30 / 400 again.
    const after = [card('a', 'done'), card('e', 'review')];
    rerender({ stateCounts: counts.map((row) => ({ ...row })), cards: after, answer: 2 });
    expect(total(result.current.unloaded, after, 'review')).toBe(30);
    expect(total(result.current.unloaded, after, 'done')).toBe(400);
  });

  it('leaves a column refreshed from the server to the server count', () => {
    // A column refresh shows a card someone else moved; nothing was moved here.
    const { result, rerender } = setup([card('a', 'review')]);
    const refreshed = [card('a', 'done')];
    rerender({ stateCounts: counts, cards: refreshed, answer: 1 });
    expect(total(result.current.unloaded, refreshed, 'review')).toBe(30);
    expect(total(result.current.unloaded, refreshed, 'done')).toBe(400);
  });
});
