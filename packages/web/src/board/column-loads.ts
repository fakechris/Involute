import { useApolloClient } from '@apollo/client/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { readLocalStorageValue } from '../lib/storage';
import { BOARD_COLUMN_ISSUES_QUERY } from './queries';
import type { BoardPageQueryVariables, IssueSummary } from './types';

/**
 * A column's own Load more (INV-1539).
 *
 * The board loads its 200 most recently changed items across every state. A
 * column that holds older work used to load "more" by asking for the board's
 * next 200, which might hold none of its items — the person clicked again and
 * again for each card. Now a column asks for its own state under the board's
 * filters, all that remain at once (up to the server's page of 200).
 *
 * How far each column is opened is remembered (by state id, which is unique
 * across teams), so a refetch, a return to the page or a reload shows the same
 * cards instead of falling back to the first page.
 */

/** The most items the server returns in one page. */
export const COLUMN_PAGE_SIZE = 200;

const STORAGE_KEY = 'involute:column-loads';

/** stateId → how many of that state's items the column shows (most recent first). */
export type ColumnLoads = Record<string, number>;

export function readColumnLoads(): ColumnLoads {
  try {
    const parsed = JSON.parse(readLocalStorageValue(STORAGE_KEY) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0,
      ),
    );
  } catch {
    return {};
  }
}

export function writeColumnLoads(loads: ColumnLoads): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(loads));
  } catch {
    // Storage full or blocked: the column still opens for this visit.
  }
}

/**
 * How many items the column should show after one Load more: what it shows
 * now plus everything not loaded, at most one server page more.
 */
export function nextColumnLoad(shown: number, unloaded: number): number {
  return shown + Math.min(unloaded, COLUMN_PAGE_SIZE);
}

/** The board's query narrowed to one state, `first` items from `after`. */
export function columnVariables(
  board: BoardPageQueryVariables,
  stateId: string,
  first: number,
  after?: string | null,
): BoardPageQueryVariables {
  return {
    ...board,
    first,
    ...(after ? { after } : {}),
    filter: { ...board.filter, stateIds: [stateId] },
  };
}

interface ColumnIssuesData {
  issues: { nodes: IssueSummary[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
}

/**
 * What the opened columns refresh on: the board's items and when each last
 * changed, plus how many items each state holds, so a refetch that finds an
 * item gone from (or moved into) an opened column below the board's page
 * refreshes it too. A save or a refetch that brings changes alters it; a new
 * result object with the same items and counts does not. The columns' own answers are written to
 * the same cache, and fields that count down (an SLA's `remainingMs`) differ
 * in every answer, so keying on the result object asked again on every answer:
 * hundreds of requests a minute until the rate limit refused the person's
 * saves (INV-2405).
 */
export function boardRefreshKey(
  boardIssues: readonly Pick<IssueSummary, 'id' | 'updatedAt'>[] | undefined,
  stateCounts?: readonly { stateId: string; count: number }[] | null,
): string | null {
  if (!boardIssues) return null;
  const items = boardIssues.map((issue) => `${issue.id}@${issue.updatedAt}`).join(',');
  const counts = (stateCounts ?? []).map(({ stateId, count }) => `${stateId}=${count}`).join(',');
  return `${items}|${counts}`;
}

/**
 * The items of every opened column. Asked again whenever `refreshKey` changes
 * (pass `boardRefreshKey` of the board's items), so the opened columns follow
 * the same data instead of keeping what they first saw.
 *
 * After a filter changes, the rows of the last one stay until the new ones are
 * here. `currentOnly` leaves them out: a phone fills its list from here without
 * being asked, and must not show what the filter no longer lets through.
 */
export function useColumnIssues(
  loads: ColumnLoads,
  board: BoardPageQueryVariables,
  refreshKey: string | null,
  enabled: boolean,
  currentOnly = false,
): { issues: IssueSummary[]; loading: ReadonlySet<string> } {
  const client = useApolloClient();
  const [byState, setByState] = useState<Record<string, { board: string; nodes: IssueSummary[] }>>({});
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set());
  const loadsKey = JSON.stringify(loads);
  const boardKey = JSON.stringify(board);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const entries = Object.entries(JSON.parse(loadsKey) as ColumnLoads);
    const boardVariables = JSON.parse(boardKey) as BoardPageQueryVariables;
    if (entries.length > 0) setLoading(new Set(entries.map(([stateId]) => stateId)));

    async function loadColumn(stateId: string, wanted: number): Promise<IssueSummary[]> {
      const nodes: IssueSummary[] = [];
      let after: string | null = null;
      while (nodes.length < wanted) {
        const result: { data?: ColumnIssuesData | undefined } = await client.query<ColumnIssuesData, BoardPageQueryVariables>({
          query: BOARD_COLUMN_ISSUES_QUERY,
          variables: columnVariables(boardVariables, stateId, Math.min(COLUMN_PAGE_SIZE, wanted - nodes.length), after),
          fetchPolicy: 'network-only',
        });
        const page = result.data?.issues;
        if (!page) break;
        nodes.push(...page.nodes);
        if (!page.pageInfo.hasNextPage || !page.pageInfo.endCursor) break;
        after = page.pageInfo.endCursor;
      }
      return nodes;
    }

    for (const [stateId, wanted] of entries) {
      loadColumn(stateId, wanted)
        .then((nodes) => {
          if (cancelled) return;
          setByState((current) => ({ ...current, [stateId]: { board: boardKey, nodes } }));
        })
        .catch(() => undefined)
        .finally(() => {
          if (cancelled) return;
          setLoading((current) => {
            const next = new Set(current);
            next.delete(stateId);
            return next;
          });
        });
    }
    // A column closed (team changed, storage cleared) drops its items.
    setByState((current) => {
      const kept = Object.entries(current).filter(([stateId]) => entries.some(([id]) => id === stateId));
      return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept);
    });
    return () => {
      cancelled = true;
    };
  }, [client, loadsKey, boardKey, refreshKey, enabled]);

  const issues = useMemo(
    () => Object.values(byState).filter((column) => !currentOnly || column.board === boardKey).flatMap((column) => column.nodes),
    [boardKey, byState, currentOnly],
  );
  return { issues, loading };
}

/** The board's items followed by the opened columns' items it does not hold yet. */
export function withColumnIssues(boardIssues: IssueSummary[], columnIssues: IssueSummary[]): IssueSummary[] {
  if (columnIssues.length === 0) return boardIssues;
  const seen = new Set(boardIssues.map((issue) => issue.id));
  const extra = columnIssues.filter((issue) => {
    if (seen.has(issue.id)) return false;
    seen.add(issue.id);
    return true;
  });
  return extra.length ? [...boardIssues, ...extra] : boardIssues;
}

/**
 * How many of each state's items the board has not loaded: the server's count
 * (issueStateCounts) less the items loaded now, corrected for the cards this
 * page moved since that count. A move changes the card's state in the cache at
 * once while the server's count stays until the board's next answer; without
 * the correction "not loaded" absorbed the move and both column totals stood
 * still (INV-2809).
 *
 * A move is recorded where it is sent (`recordMove`), with the state the card
 * left, so a card a column loaded later counts too; the returned function takes
 * it back when the save fails. Each new answer of the board query
 * (`answer` changes) counts every earlier move itself, so the record starts
 * over; equal numbers in a new answer still start over.
 */
export function useUnloadedByState(
  stateCounts: readonly { stateId: string; count: number }[] | null | undefined,
  issues: readonly Pick<IssueSummary, 'state'>[],
  answer: number,
): { unloaded: Record<string, number>; recordMove: (fromStateId: string, toStateId: string) => () => void } {
  const [moves, setMoves] = useState<{ answer: number; list: Array<{ key: number; from: string; to: string }> }>({ answer, list: [] });
  const nextKey = useRef(0);
  const answerRef = useRef(answer);
  answerRef.current = answer;

  const recordMove = useCallback((from: string, to: string) => {
    const key = nextKey.current++;
    const at = answerRef.current;
    setMoves((current) => ({
      answer: at,
      list: [...(current.answer === at ? current.list : []), { key, from, to }],
    }));
    return () => setMoves((current) => ({ ...current, list: current.list.filter((move) => move.key !== key) }));
  }, []);

  const live = moves.answer === answer ? moves.list : EMPTY_MOVES;
  const unloaded = useMemo(() => {
    const counts = Array.isArray(stateCounts) ? stateCounts : [];
    if (counts.length === 0) return {};
    const loaded: Record<string, number> = {};
    for (const issue of issues) loaded[issue.state.id] = (loaded[issue.state.id] ?? 0) + 1;
    // A card moved out of a state was counted there by the server, and not where it is now.
    for (const move of live) {
      loaded[move.from] = (loaded[move.from] ?? 0) + 1;
      loaded[move.to] = (loaded[move.to] ?? 0) - 1;
    }
    return Object.fromEntries(counts.map(({ stateId, count }) => [stateId, Math.max(0, count - (loaded[stateId] ?? 0))]));
  }, [stateCounts, issues, live]);
  return { unloaded, recordMove };
}

const EMPTY_MOVES: Array<{ key: number; from: string; to: string }> = [];
