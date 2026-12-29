import { useEffect, useState } from 'react';

interface Page<T> { attention: { nodes: T[]; pageInfo?: { hasNextPage: boolean; endCursor: string | null } } }

interface FirstPage<T> { data: Page<T> | undefined; error?: unknown; networkStatus?: number }

/** Apollo's status while it reads the pages after the first one, which is this hook's own request. */
const FETCH_MORE = 3;
/** From here on nothing is on its way: it is ready, or it failed. */
const READY = 7;

/**
 * How a page after the first one is asked for. Without this, a request still on
 * its way from before a refresh would answer for the time after it.
 */
export const ASK_AGAIN = { queryDeduplication: false };

/**
 * The queue comes 200 at a time, oldest first, so a decision that is not on
 * the first page may still wait (INV-1092). While `wanted`, this reads the
 * pages after it, and again after every refresh of the first one: a decision
 * made on a later page leaves the first page exactly as it was.
 */
export function useRestOfQueue<T extends { id: string }>(
  { data, error, networkStatus = READY }: FirstPage<T>,
  wanted: boolean,
  readAfter: (cursor: string) => Promise<Page<T> | undefined>,
) {
  const refreshing = networkStatus < READY && networkStatus !== FETCH_MORE;
  // Each refresh starts a new round, and what an earlier round read does not finish this one.
  const [round, setRound] = useState(0);
  const [wasRefreshing, setWasRefreshing] = useState(refreshing);
  if (wasRefreshing !== refreshing) {
    setWasRefreshing(refreshing);
    if (refreshing) setRound(round + 1);
  }

  const first = data?.attention?.pageInfo;
  const reads = Boolean(wanted && first?.hasNextPage && first.endCursor);
  const [read, setRead] = useState<{ nodes: T[]; after: Page<T> | undefined; round: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setFailed(false);
    if (!reads) {
      setRead(null);
      return;
    }
    if (refreshing || error) return;
    let current = true;
    void (async () => {
      const nodes: T[] = [];
      let cursor = first?.endCursor ?? null;
      try {
        while (cursor && current) {
          const page: Page<T> | undefined = await readAfter(cursor);
          if (!page) throw new Error('No page');
          nodes.push(...page.attention.nodes);
          cursor = page.attention.pageInfo?.hasNextPage ? page.attention.pageInfo.endCursor : null;
        }
        if (current) setRead({ nodes, after: data, round });
      } catch {
        if (current) setFailed(true);
      }
    })();
    return () => { current = false; };
  }, [data, error, reads, refreshing, round, attempt]);

  return {
    /** More waits than the first page holds. */
    long: Boolean(first?.hasNextPage),
    /** What was last read past the first page; it stays until the next read replaces it. */
    rest: reads ? read?.nodes ?? null : null,
    /** Every decision that waits has been read since the last refresh. */
    complete: Boolean(data) && !refreshing && !error && (!first?.hasNextPage || (reads && read !== null && read.after === data && read.round === round)),
    failed: reads && failed,
    retry: () => setAttempt((count) => count + 1),
  };
}
