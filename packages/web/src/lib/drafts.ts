import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Text a person has written and not saved yet. It belongs to one form about
 * one thing (`comment:<issue>`, `contract:<issue>`, `create:<team>`), so moving
 * to another issue shows that issue's own draft, never this one's, and closing
 * a dialog, a refused save or a lost connection does not lose it. Drafts stay in
 * this tab only and are dropped at sign-out.
 */
const PREFIX = 'involute.draft.';

function read(key: string): string | null {
  try {
    return window.sessionStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) window.sessionStorage.removeItem(PREFIX + key);
    else window.sessionStorage.setItem(PREFIX + key, value);
  } catch {
    // Storage can be unavailable or full: the draft then lives as long as the form does.
  }
}

function parse<T>(raw: string | null, empty: T): T {
  if (raw === null) return empty;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return empty;
  }
}

export function readDraft<T>(key: string, empty: T): T {
  return parse(read(key), empty);
}

/** Saving the empty value is the same as dropping the draft. */
export function writeDraft<T>(key: string, value: T, empty: T): void {
  const raw = JSON.stringify(value);
  write(key, raw === JSON.stringify(empty) ? null : raw);
}

export function clearAllDrafts(): void {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(PREFIX)) window.sessionStorage.removeItem(key);
    }
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

const OWNER_KEY = 'involute.draftOwner';

/** Another person signed in on this tab, without a sign-out here first: they do not find the last one's text. */
export function keepDraftsOf(viewerId: string): void {
  try {
    const owner = window.sessionStorage.getItem(OWNER_KEY);
    if (owner !== null && owner !== viewerId) clearAllDrafts();
    window.sessionStorage.setItem(OWNER_KEY, viewerId);
  } catch {
    // No storage, so no draft to keep apart.
  }
}

/** Drops what was sent, and nothing written since: `setDraft(dropSent(sent, empty))`. */
export function dropSent<T>(sent: T, empty: T): (current: T) => T {
  const raw = JSON.stringify(sent);
  return (current) => (JSON.stringify(current) === raw ? empty : current);
}

/**
 * Like useState, for a form's unsaved text. `key` names the thing the form is
 * about; when it changes the state is that thing's draft in the same render,
 * so nothing typed for one item is ever shown, or saved, on another. A null key
 * (nothing open yet) keeps the text in the form alone.
 */
export function useDraft<T>(key: string | null, empty: T): [T, (next: T | ((current: T) => T)) => void] {
  const [state, setState] = useState(() => ({ key, value: key === null ? empty : readDraft(key, empty) }));
  let current = state;
  if (state.key !== key) {
    current = { key, value: key === null ? empty : readDraft(key, empty) };
    setState(current);
  }
  // What the form shows now, so several changes before the next render add up.
  const latest = useRef(current);
  latest.current = current;
  const emptyRef = useRef(empty);
  // A form that has left the screen no longer knows what its draft says: another may have written to it since.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const set = useCallback(
    (next: T | ((value: T) => T)) => {
      // An answer that arrives after the form moved on still belongs to its own draft.
      const shown = here.current && latest.current.key === key;
      const base = shown || key === null ? latest.current.value : readDraft(key, emptyRef.current);
      const value = typeof next === 'function' ? (next as (value: T) => T)(base) : next;
      if (key !== null) writeDraft(key, value, emptyRef.current);
      if (!shown) return;
      latest.current = { key, value };
      setState({ key, value });
    },
    [key],
  );
  return [current.value, set];
}
