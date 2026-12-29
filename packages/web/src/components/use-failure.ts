import { useEffect, useRef, useState } from 'react';

import { failureText, type Failure } from '../lib/failure';

/**
 * Why a decision was refused. It shows beside the buttons; when the person has
 * moved on to another item by then, the page says it, so a refusal is never
 * taken for a decision.
 */
export function useFailure(identifier: string, onRefused?: ((message: string) => void) | undefined) {
  const [error, setShown] = useState<Failure | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  function setError(failure: Failure | null) {
    if (here.current) setShown(failure);
    else if (failure) onRefused?.(`${identifier}: ${failureText(failure) ?? ''}`);
  }
  return [error, setError] as const;
}
