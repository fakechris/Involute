import { useCallback, useEffect, useRef, useState } from 'react';

import { isGotoChordPending } from '../app/goto-chord';

/**
 * Board-style keys for review queues (INV-1087): J/K or ↑/↓ move focus, X
 * toggles the focused row, ⇧A selects every visible row, ⇧X clears, Enter
 * opens, ⌘↵ runs the page's primary action on the focused row. Ignored while
 * typing and during the `g` navigation chord. When the focused row leaves the
 * list (it was decided), focus moves to the row that took its place in the
 * direction J/K last moved, so a queue is cleared without reaching for the
 * mouse (INV-1092). When somebody else took it away, the keys meant for that
 * row must not act on the one in its place: until the person moves or chooses,
 * only the arrows, J/K and Enter work, and only the arrows after typing in a
 * field, where the rest of a sentence may still be coming. Enter on a button or link outside the rows presses that. `onKey` gives a page its own single-letter keys.
 */
export function useListKeys<T extends { id: string }>(
  items: T[],
  handlers: {
    onToggle: (item: T) => void;
    onSelectAll: () => void;
    onClear: () => void;
    onOpen: (item: T) => void;
    onPrimary?: (item: T) => void;
    /** A page's own plain key on the focused row; return true when handled. */
    onKey?: (key: string, item: T) => boolean;
    /** Whether a row that left went without the person: then its place is taken with the keys off. */
    onOthersTook?: (item: T) => boolean;
  },
  enabled = true,
) {
  const [focusedId, moveTo] = useState<string | null>(null);
  /** The row that was taken away, while the one in its place still waits to be chosen. */
  const [taken, setTaken] = useState<T | null>(null);
  const ref = useRef({ items, handlers, focusedId, taken });
  ref.current = { items, handlers, focusedId, taken };
  const setFocusedId = useCallback((id: string | null) => {
    // Letting go of every row chooses none, so the keys stay back.
    if (id !== null && id !== ref.current.focusedId) setTaken(null);
    moveTo(id);
  }, []);
  /** The person works on this row now, so the keys act on it. With an id, only when that row was the one taken. */
  const choose = useCallback((id?: string) => setTaken((current) => (id && current?.id !== id ? current : null)), []);
  /** The last key went into a field. */
  const typing = useRef(false);
  // Where the focused row sat, and which way J/K last went.
  const place = useRef<{ index: number; up: boolean; item: T | null }>({ index: 0, up: false, item: null });

  useEffect(() => {
    const index = focusedId ? items.findIndex((item) => item.id === focusedId) : -1;
    if (index >= 0) {
      place.current.index = index;
      place.current.item = items[index]!;
      return;
    }
    if (!focusedId) return;
    const { index: was, up, item: left } = place.current;
    const next = up ? Math.max(0, was - 1) : Math.min(items.length - 1, was);
    if (left?.id === focusedId && items[next] && ref.current.handlers.onOthersTook?.(left)) setTaken(left);
    moveTo(items[next]?.id ?? null);
  }, [items, focusedId]);

  useEffect(() => {
    if (focusedId) document.querySelector(`[data-list-key-id="${CSS.escape(focusedId)}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [focusedId]);

  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) {
        typing.current = true;
        return;
      }
      if (isGotoChordPending() || event.defaultPrevented || event.altKey) return;
      const { items: list, handlers: on, focusedId: current } = ref.current;
      if (list.length === 0) return;
      if (ref.current.taken) {
        const arrow = event.key === 'ArrowDown' || event.key === 'ArrowUp';
        const chooses = arrow || (!typing.current && !event.metaKey && !event.ctrlKey && ['j', 'k', 'Enter'].includes(event.key));
        if (!chooses) return;
        setTaken(null);
      }
      typing.current = false;
      const index = Math.max(0, list.findIndex((item) => item.id === current));
      const focused = list.find((item) => item.id === current) ?? null;
      // A key held down moves on through the list, and does nothing else twice:
      // a decision that asks for a second press must get one.
      const moves = ['j', 'k', 'ArrowDown', 'ArrowUp'].includes(event.key);
      if (event.repeat && !moves) return;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        if (focused && on.onPrimary) { event.preventDefault(); on.onPrimary(focused); }
        return;
      }
      if (event.metaKey || event.ctrlKey) return;
      if (event.key === 'j' || event.key === 'ArrowDown') { event.preventDefault(); place.current.up = false; setFocusedId(list[current ? Math.min(list.length - 1, index + 1) : 0]!.id); return; }
      if (event.key === 'k' || event.key === 'ArrowUp') { event.preventDefault(); place.current.up = true; setFocusedId(list[Math.max(0, index - 1)]!.id); return; }
      if (event.key === 'x' && focused) { event.preventDefault(); on.onToggle(focused); return; }
      if (event.key === 'X' && event.shiftKey) { event.preventDefault(); on.onClear(); return; }
      if (event.key === 'A' && event.shiftKey) { event.preventDefault(); on.onSelectAll(); return; }
      if (event.key === 'Enter' && target instanceof Element && target.closest('button, a[href], summary') && !target.closest('[data-list-key-id]')) return;
      if ((event.key === 'Enter' || event.key === 'o') && focused) { event.preventDefault(); on.onOpen(focused); return; }
      if (focused && on.onKey?.(event.key, focused)) event.preventDefault();
    }
    const onPointerDown = () => { typing.current = false; };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [enabled]);

  return { focusedId, setFocusedId, taken, choose };
}
