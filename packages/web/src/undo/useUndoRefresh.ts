import { useEffect, useRef } from 'react';

import { ISSUE_UNDO_APPLIED_EVENT, type IssueUndoAppliedDetail } from './FieldUndoHost';

/** Tells a page which work an undo or redo has just changed on the server. */
export function useUndoApplied(onApplied: (issueIds: string[]) => unknown): void {
  const latest = useRef(onApplied);
  latest.current = onApplied;
  useEffect(() => {
    const listener = (event: Event) => void latest.current((event as CustomEvent<IssueUndoAppliedDetail | undefined>).detail?.issueIds ?? []);
    window.addEventListener(ISSUE_UNDO_APPLIED_EVENT, listener);
    return () => window.removeEventListener(ISSUE_UNDO_APPLIED_EVENT, listener);
  }, []);
}

/** Asks a list again after an undo or redo changed work on the server, so the person stays where they are and sees it. */
export function useUndoRefresh(refetch: () => unknown): void {
  useUndoApplied(() => refetch());
}
