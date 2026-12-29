import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { clearAllDrafts, dropSent, readDraft, useDraft, keepDraftsOf, writeDraft } from './drafts';

describe('useDraft', () => {
  it('keeps what was typed after the form is gone', () => {
    const first = renderHook(() => useDraft('comment:a', ''));
    act(() => first.result.current[1]('Half a thought'));
    first.unmount();

    const again = renderHook(() => useDraft('comment:a', ''));
    expect(again.result.current[0]).toBe('Half a thought');
  });

  it('never shows one item’s text on another, and brings each back', () => {
    const { result, rerender } = renderHook(({ id }) => useDraft(`comment:${id}`, ''), { initialProps: { id: 'a' } });
    act(() => result.current[1]('For A'));
    rerender({ id: 'b' });
    expect(result.current[0]).toBe('');
    act(() => result.current[1]('For B'));
    rerender({ id: 'a' });
    expect(result.current[0]).toBe('For A');
  });

  it('an answer that arrives after moving on clears its own item only', () => {
    const { result, rerender } = renderHook(({ id }) => useDraft(`comment:${id}`, ''), { initialProps: { id: 'a' } });
    act(() => result.current[1]('Sent from A'));
    const clearA = result.current[1];
    rerender({ id: 'b' });
    act(() => result.current[1]('Still writing on B'));
    act(() => clearA(''));
    expect(result.current[0]).toBe('Still writing on B');
    expect(readDraft('comment:a', '')).toBe('');
  });

  it('adds up several changes made before the next render', () => {
    const { result } = renderHook(() => useDraft<Record<string, string>>('contract:a', {}));
    act(() => {
      result.current[1]((current) => ({ ...current, scope: 'one' }));
      result.current[1]((current) => ({ ...current, outcome: 'two' }));
    });
    expect(result.current[0]).toEqual({ scope: 'one', outcome: 'two' });
  });

  it('drops what was sent, but not what was written since on the same item', () => {
    const first = renderHook(() => useDraft('comment:a', ''));
    act(() => first.result.current[1]('Sent'));
    const set = first.result.current[1];
    first.unmount();
    const again = renderHook(() => useDraft('comment:a', ''));
    act(() => again.result.current[1]('Written since'));
    act(() => set(dropSent('Sent', '')));
    expect(readDraft('comment:a', '')).toBe('Written since');
    act(() => set(dropSent('Written since', '')));
    expect(readDraft('comment:a', '')).toBe('');
  });

  it('leaves nothing behind at sign-out', () => {
    const { result } = renderHook(() => useDraft('comment:a', ''));
    act(() => result.current[1]('Private'));
    window.sessionStorage.setItem('other', 'kept');
    clearAllDrafts();
    expect(readDraft('comment:a', '')).toBe('');
    expect(window.sessionStorage.getItem('other')).toBe('kept');
  });

  it('does not hand one person’s text to the next one who signs in on this tab', () => {
    keepDraftsOf('ana');
    writeDraft('comment:1', 'Mine', '');
    keepDraftsOf('ana');
    expect(readDraft('comment:1', '')).toBe('Mine');
    keepDraftsOf('ben');
    expect(readDraft('comment:1', '')).toBe('');
  });
});
