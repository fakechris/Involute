import { afterEach, describe, expect, it } from 'vitest';

import { LOCALE_STORAGE_KEY, resetLocaleForTests } from './i18n';
import { deriveViewLabel, pushRecentView, readRecentViews, type RecentViewEntry } from './recent-views';

// INV-3475: a view's title is read in the language the app shows. Which
// entries are the same view does not depend on that language.
afterEach(() => {
  window.localStorage.clear();
  resetLocaleForTests();
});

function show(language: 'en' | 'zh-CN'): void {
  if (language === 'en') {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  } else {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, language);
  }
  resetLocaleForTests();
}

/** What the app stores after a visit: where it led, its title then, and when. */
const visited = (path: string, at: number, search = ''): RecentViewEntry => {
  const pathname = search ? `${path}?${search}` : path;
  return { path: pathname, label: deriveViewLabel(path, search)!, at };
};

describe('recent views in two languages', () => {
  it('names a view in each language', () => {
    show('en');
    expect(deriveViewLabel('/', '?team=INV')).toBe('Board · INV');
    expect(deriveViewLabel('/issue/INV-12', '')).toBe('Work');
    show('zh-CN');
    expect(deriveViewLabel('/', '?team=INV')).toBe('看板 · INV');
    expect(deriveViewLabel('/issue/INV-12', '')).toBe('工作');
  });

  it('replaces the earlier visit of a view when the second one is in another language', () => {
    show('en');
    const list = pushRecentView([visited('/issue/INV-2', 2), visited('/backlog', 1)], visited('/', 3));
    show('zh-CN');
    const next = pushRecentView(list, visited('/issue/INV-3', 4));

    expect(list.map((item) => item.label)).toEqual(['Board', 'Work', 'Backlog']);
    // One entry for the two issues, the later visit; the others stay.
    expect(next.map((item) => [item.path, item.label])).toEqual([
      ['/issue/INV-3', '工作'],
      ['/', 'Board'],
      ['/backlog', 'Backlog'],
    ]);
  });

  it('keeps views apart whose titles differ only in what they name', () => {
    show('en');
    const next = pushRecentView([visited('/', 1)], visited('/', 2, 'team=INV'));
    expect(next.map((item) => [item.path, item.label])).toEqual([
      ['/?team=INV', 'Board · INV'],
      ['/', 'Board'],
    ]);
  });

  it('keeps one of two visits stored in two languages by an earlier build', () => {
    const stored: RecentViewEntry[] = [
      { path: '/issue/INV-3', label: '工作', at: 3 },
      { path: '/backlog', label: 'Backlog', at: 2 },
      { path: '/issue/INV-2', label: 'Work', at: 1 },
    ];
    const storage = { getItem: () => JSON.stringify(stored), setItem: () => undefined };

    expect(readRecentViews(storage).map((item) => item.path)).toEqual(['/issue/INV-3', '/backlog']);
  });
});
