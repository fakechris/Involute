import { useEffect, useRef } from 'react';

import { ISSUE_UNDO_APPLIED_EVENT } from './FieldUndoHost';

/** Asks a list again after an undo or redo changed work on the server, so the person stays where they are and sees it. */
export function useUndoRefresh(refetch: () => unknown): void {
  const latest = useRef(refetch);
  latest.current = refetch;
  useEffect(() => {
    const onApplied = () => void latest.current();
    window.addEventListener(ISSUE_UNDO_APPLIED_EVENT, onApplied);
    return () => window.removeEventListener(ISSUE_UNDO_APPLIED_EVENT, onApplied);
  }, []);
}
