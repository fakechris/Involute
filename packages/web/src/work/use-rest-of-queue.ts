import { useEffect, useState } from 'react';

interface Page<T> { attention: { nodes: T[]; pageInfo?: { hasNextPage: boolean; endCursor: string | null } } }

/**
 * The queue comes 200 at a time, oldest first, so a decision that is not on
 * the first page may still wait (INV-1092). While `wanted`, this reads the
 * pages after it, and again whenever the first one changes.
 */
export function useRestOfQueue<T extends { id: string }>(
  data: Page<T> | undefined,
  wanted: boolean,
  readAfter: (cursor: string) => Promise<Page<T> | undefined>,
) {
  const first = data?.attention?.pageInfo;
  const reads = Boolean(wanted && first?.hasNextPage && first.endCursor);
  const [rest, setRest] = useState<T[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!reads) {
      setRest(null);
      setFailed(false);
      return;
    }
    let current = true;
    setFailed(false);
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
        if (current) setRest(nodes);
      } catch {
        if (current) setFailed(true);
      }
    })();
    return () => { current = false; };
  }, [data, reads, attempt]);

  return {
    rest: reads ? rest : null,
    /** Every decision that waits has been read. */
    complete: Boolean(data) && (!first?.hasNextPage || (reads && rest !== null)),
    failed: reads && failed,
    retry: () => setAttempt((count) => count + 1),
  };
}
