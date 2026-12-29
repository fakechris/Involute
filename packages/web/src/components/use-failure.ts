import { useEffect, useRef, useState } from 'react';

import type { Failure } from '../lib/failure';

/** A refusal of a decision whose item has left the screen; the page words it, in the language of the moment. */
export interface LateRefusal { identifier: string; failure: Failure }

/**
 * Why a decision was refused. It shows beside the buttons; when the person has
 * moved on to another item by then, the page says it, so a refusal is never
 * taken for a decision.
 */
export function useFailure(identifier: string, onRefused?: ((refusal: LateRefusal) => void) | undefined) {
  const [error, setShown] = useState<Failure | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  function setError(failure: Failure | null) {
    if (here.current) setShown(failure);
    else if (failure) onRefused?.({ identifier, failure });
  }
  return [error, setError] as const;
}
