import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { zhCN } from './locales/zh-CN';
import {
  formatCompactRelativeTime,
  formatDate,
  formatDateTime,
  formatDuration,
  formatList,
  formatRelativeTime,
  getLocale,
  LOCALE_STORAGE_KEY,
  localeFromBrowser,
  Message,
  resetLocaleForTests,
  setLocale,
  stateLabel,
  subscribeToLocale,
  t,
  templateFor,
  translate,
  useLocale,
  useT,
} from './index';

function setBrowserLanguages(language: string, languages: string[]) {
  Object.defineProperty(navigator, 'language', { configurable: true, value: language });
  Object.defineProperty(navigator, 'languages', { configurable: true, value: languages });
}

/** A sentence with an element in it, and a plain message, both read through the hook a component uses. */
function ThemeSentence() {
  const text = useT();
  return (
    <p>
      <Message id="shell.theme.switchTo" values={{ mode: <strong>{text('shell.theme.dark')}</strong> }} /> · {text('common.language')}
    </p>
  );
}

describe('the language the app shows', () => {
  beforeEach(() => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    resetLocaleForTests();
    setBrowserLanguages('en-US', ['en-US', 'en']);
  });

  afterEach(() => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    resetLocaleForTests();
    document.documentElement.lang = 'en';
    vi.restoreAllMocks();
  });

  it('follows the first browser language the app speaks, reading Chinese of any region as Simplified', () => {
    expect(localeFromBrowser(['zh-CN', 'zh', 'en-US', 'en'])).toBe('zh-CN');
    expect(localeFromBrowser(['zh-TW', 'en'])).toBe('zh-CN');
    expect(localeFromBrowser(['en-GB', 'en'])).toBe('en');
    expect(localeFromBrowser(['fr-FR', 'zh-Hans-CN'])).toBe('zh-CN');
    expect(localeFromBrowser(['fr-FR', 'de-DE'])).toBe('en');
    expect(localeFromBrowser([undefined, null, ''])).toBe('en');
  });

  it('reads English until the browser or the person says otherwise', () => {
    expect(getLocale()).toBe('en');
    resetLocaleForTests();
    setBrowserLanguages('zh-CN', ['zh-CN', 'zh', 'en-US']);
    expect(getLocale()).toBe('zh-CN');
  });

  it('prefers what the person chose over the browser, and remembers it', () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
    setBrowserLanguages('zh-CN', ['zh-CN']);
    expect(getLocale()).toBe('en');

    act(() => setLocale('zh-CN'));
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');

    // Another page load: the choice is read again, and wins over the browser.
    resetLocaleForTests();
    setBrowserLanguages('en-US', ['en-US']);
    expect(getLocale()).toBe('zh-CN');

    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    resetLocaleForTests();
    expect(getLocale()).toBe('en');
  });

  it('ignores a stored value that is not a language', () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'klingon');
    expect(getLocale()).toBe('en');
  });

  it('tells subscribers when the language changes, and only then', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToLocale(listener);
    act(() => setLocale('zh-CN'));
    act(() => setLocale('zh-CN'));
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    act(() => setLocale('en'));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('messages', () => {
  beforeEach(() => {
    resetLocaleForTests();
  });

  afterEach(() => {
    resetLocaleForTests();
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  });

  it('read in the current language, falling back to English for a message a language lacks', () => {
    expect(t('common.language')).toBe('Language');
    setLocale('zh-CN');
    expect(t('common.language')).toBe('语言');
    expect(translate('en', 'state.inProgress')).toBe('In Progress');

    const removed = zhCN['state.done'];
    delete (zhCN as Partial<typeof zhCN>)['state.done'];
    try {
      expect(templateFor('zh-CN', 'state.done')).toBe('Done');
      expect(t('state.done')).toBe('Done');
    } finally {
      zhCN['state.done'] = removed;
    }
  });

  it('fill values in, format numbers, and keep a missing value visible', () => {
    expect(t('shell.theme.switchTo', { mode: t('shell.theme.light') })).toBe('Switch to light mode');
    expect(t('shell.theme.switchTo', {} as never)).toBe('Switch to {{mode}} mode');
    expect(t('shell.tweaks.pixels', { width: 1234 })).toBe('1,234px');

    setLocale('zh-CN');
    expect(t('shell.theme.switchTo', { mode: t('shell.theme.dark') })).toBe('切换到深色模式');
    expect(t('shell.tweaks.pixels', { width: 1234 })).toBe('1,234px');
  });

  it('pick the plural form for the count, in each language', () => {
    // The sidebar's number of decisions waiting on the person.
    expect(t.plural('shell.nav.needsYou.waiting', 1)).toBe('1 waiting on your decision');
    expect(t.plural('shell.nav.needsYou.waiting', 1234)).toBe('1,234 waiting on your decision');
    setLocale('zh-CN');
    expect(t.plural('shell.nav.needsYou.waiting', 1)).toBe('1 项等你决定');
    expect(t.plural('shell.nav.needsYou.waiting', 1234)).toBe('1,234 项等你决定');
  });

  it('a component reads the language through useT and renders again when it changes', () => {
    const { container } = render(<ThemeSentence />);
    expect(container.querySelector('p')?.textContent).toBe('Switch to dark mode · Language');
    expect(screen.getByRole('strong')).toHaveTextContent('dark');

    act(() => setLocale('zh-CN'));
    expect(container.querySelector('p')?.textContent).toBe('切换到深色模式 · 语言');
    expect(screen.getByRole('strong')).toHaveTextContent('深色');
  });

  it('gives a component the language itself through useLocale', () => {
    const seen: string[] = [];
    function Probe() {
      seen.push(useLocale());
      return null;
    }
    render(<Probe />);
    act(() => setLocale('zh-CN'));
    expect(seen).toEqual(['en', 'zh-CN']);
  });
});

describe('stateLabel', () => {
  afterEach(() => {
    resetLocaleForTests();
  });

  it('reads a default state name in the app language and a renamed one as the team wrote it', () => {
    setLocale('zh-CN');
    expect(stateLabel({ name: 'In Progress', type: 'STARTED' })).toBe('进行中');
    expect(stateLabel({ name: 'Doing', type: 'STARTED' })).toBe('Doing');
    expect(stateLabel({ name: 'In Progress', type: 'STARTED' }, 'en')).toBe('In Progress');
  });
});

describe('formatting', () => {
  // Local time, so the wall-clock reading is the same on every runner.
  const t0 = new Date(2026, 11, 22, 15, 4).getTime();

  it('formats dates and lists for the language, not the browser', () => {
    expect(formatDate(t0, 'en')).toBe('Dec 22, 2026');
    expect(formatDate(t0, 'zh-CN')).toBe('2026年12月22日');
    expect(formatDateTime(t0, 'zh-CN')).toMatch(/^2026年12月22日\s*15:04$/);
    expect(formatDateTime(t0, 'en')).toMatch(/^Dec 22, 2026, 3:04 PM$/);
    expect(formatList(['Ada', 'Grace', 'Alan'], 'en')).toMatch(/^Ada, Grace,? and Alan$/);
    expect(formatList(['Ada', 'Grace', 'Alan'], 'zh-CN')).toMatch(/^Ada、Grace\s*和\s*Alan$/);
    expect(formatList(['Ada', 'Grace'], 'zh-CN', 'unit')).toBe('Ada、Grace');
    expect(formatList(['Ada'], 'en')).toBe('Ada');
    expect(formatList([], 'en')).toBe('');
    expect(formatDate('not a date')).toBe('');
  });

  it('reads durations and relative times in the language', () => {
    expect(formatDuration(5 * 3_600_000, 'en')).toBe('5h');
    expect(formatDuration(5 * 3_600_000, 'zh-CN')).toBe('5 小时');
    expect(formatDuration(40 * 60_000, 'en')).toBe('40m');
    expect(formatDuration(51 * 3_600_000, 'en')).toBe('2d 3h');
    expect(formatDuration(51 * 3_600_000, 'zh-CN')).toBe('2 天 3 小时');

    expect(formatRelativeTime(t0 - 3 * 86_400_000, t0, 'en')).toBe('3 days ago');
    expect(formatRelativeTime(t0 - 3 * 86_400_000, t0, 'zh-CN')).toMatch(/^3\s*天前$/);
    expect(formatRelativeTime(t0 - 86_400_000, t0, 'en')).toBe('yesterday');
    expect(formatRelativeTime(t0 - 86_400_000, t0, 'zh-CN')).toBe('昨天');
    expect(formatRelativeTime(t0 + 2 * 3_600_000, t0, 'zh-CN')).toMatch(/^2\s*小时后$/);

    expect(formatCompactRelativeTime(t0 - 3 * 86_400_000, t0, 'en')).toBe('3d');
    expect(formatCompactRelativeTime(t0 - 45 * 60_000, t0, 'zh-CN')).toBe('45 分钟');
    expect(formatCompactRelativeTime(t0 - 20 * 86_400_000, t0, 'en')).toBe('3w');
  });
});
