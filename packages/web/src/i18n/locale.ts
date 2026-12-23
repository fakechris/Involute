/**
 * The language the app shows (INV-3475). A module-level store, not a context:
 * components subscribe with `useLocale()`, everything else reads `getLocale()`
 * when it runs, so no provider has to wrap the app and tests need no setup.
 *
 * The first language follows the browser unless the person chose one; a choice
 * is kept in localStorage next to the theme and density.
 */
import { LOCALE_HEADER } from '@turnkeyai/involute-shared/messages';

export const LOCALES = ['en', 'zh-CN'] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';

/** Next to `involute.theme` and `involute.density`. */
export const LOCALE_STORAGE_KEY = 'involute.locale';

/** What each language is called in itself, so a person finds theirs whatever the app shows. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  'zh-CN': '简体中文',
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** The first of the browser's languages the app speaks; Chinese of any region reads as Simplified. */
export function localeFromBrowser(languages: ReadonlyArray<string | null | undefined>): Locale {
  for (const tag of languages) {
    if (!tag) continue;
    const language = tag.toLowerCase().split(/[-_]/, 1)[0];
    if (language === 'zh') return 'zh-CN';
    if (language === 'en') return 'en';
  }
  return DEFAULT_LOCALE;
}

function readStoredLocale(): Locale | null {
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(stored) ? stored : null;
  } catch {
    return null;
  }
}

function browserLocale(): Locale {
  if (typeof navigator === 'undefined') return DEFAULT_LOCALE;
  return localeFromBrowser([navigator.language, ...(navigator.languages ?? [])]);
}

// Resolved once, then only changed through setLocale: useSyncExternalStore needs the same value until it changes.
let current: Locale | null = null;
const listeners = new Set<() => void>();

export function getLocale(): Locale {
  if (current === null) current = readStoredLocale() ?? browserLocale();
  return current;
}

/** Shows `next` from now on, remembers the choice and tells every subscriber when it is a change. */
export function setLocale(next: Locale): void {
  const changed = current !== next;
  current = next;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
  } catch {
    // Storage can be full or blocked: the language still holds for this session.
  }
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  if (changed) for (const listener of listeners) listener();
}

export function subscribeToLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The header that tells the server which language to answer in: it renders the
 * text it composes — timelines, reasons, refusals — in this language. Sent by
 * the app only; agents and webhooks never send it and keep reading English.
 */
export function localeHeaders(): Record<string, string> {
  return { [LOCALE_HEADER]: getLocale() };
}

/** Forgets the resolved language, for the next test; a stored choice is kept and read again. */
export function resetLocaleForTests(): void {
  current = null;
}
