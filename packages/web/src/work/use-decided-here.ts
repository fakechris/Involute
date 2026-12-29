import { useCallback, useEffect, useState } from 'react';

/** Apollo's status while it reads the pages after the first one, which is no refresh of the list. */
const FETCH_MORE = 3;
const READY = 7;

/**
 * What the person decided on this page and the list does not know yet
 * (INV-1092). Until a list asked for after the decision is here, the one on
 * screen still has it, and a question could be answered a second time. Such an
 * item is left out; the fresh list then has the say, also after an undo.
 */
export function useDecidedHere({ error, networkStatus = READY }: { error?: unknown; networkStatus?: number }) {
  // By item: whether the list has been asked for again since the decision.
  const [left, setLeft] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const refreshing = networkStatus < READY && networkStatus !== FETCH_MORE;

  useEffect(() => {
    if (refreshing) {
      if ([...left.values()].includes(false)) setLeft(new Map([...left].map(([id]) => [id, true])));
    } else if (!error && [...left.values()].includes(true)) {
      setLeft(new Map([...left].filter(([, asked]) => !asked)));
    }
  }, [error, left, refreshing]);

  const add = useCallback((...ids: string[]) => {
    setLeft((current) => new Map([...current, ...ids.map((id): [string, boolean] => [id, false])]));
  }, []);
  const waitsAgain = useCallback((id: string) => {
    setLeft((current) => (current.has(id) ? new Map([...current].filter(([entry]) => entry !== id)) : current));
  }, []);

  return { left, add, waitsAgain };
}
