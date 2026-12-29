import { useCallback, useEffect, useState } from 'react';

/** How far the list is behind a decision: not asked again yet, asked, or being read. */
type Behind = 'decided' | 'asked' | 'reading';

/**
 * What the person decided on this page and the list does not know yet
 * (INV-1092). Until a list asked for after the decision is here, with every
 * page of it that is shown, the one on screen still has it, and a question
 * could be answered a second time. Such an item is left out; the fresh list
 * then has the say, also after an undo. Ids are of items, and of work where
 * the decision is known only by the work it is about.
 */
export function useDecidedHere({ refreshing, complete }: {
  /** The first page of the list is on its way. */
  refreshing: boolean;
  /** All that is shown of the list was read since it was last asked for. */
  complete: boolean;
}) {
  const [left, setLeft] = useState<ReadonlyMap<string, Behind>>(() => new Map());

  useEffect(() => {
    const has = (step: Behind) => [...left.values()].includes(step);
    if (refreshing) {
      if (has('asked')) setLeft(new Map([...left].map(([id, step]) => [id, step === 'asked' ? 'reading' : step])));
    } else if (complete && has('reading')) {
      setLeft(new Map([...left].filter(([, step]) => step !== 'reading')));
    }
  }, [complete, left, refreshing]);

  const add = useCallback((...ids: Array<string | undefined>) => {
    setLeft((current) => new Map([...current, ...ids.flatMap((id): Array<[string, Behind]> => (id ? [[id, 'decided']] : []))]));
  }, []);
  /** The list is asked for now, so its answer knows of everything decided until here. */
  const asked = useCallback(() => {
    setLeft((current) => (current.size ? new Map([...current].map(([id]) => [id, 'asked'])) : current));
  }, []);
  const waitsAgain = useCallback((id: string) => {
    setLeft((current) => (current.has(id) ? new Map([...current].filter(([entry]) => entry !== id)) : current));
  }, []);

  return { left, add, asked, waitsAgain };
}
