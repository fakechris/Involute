import { formatMessage, type MessageTemplate, type MessageValues } from '@lumenopen/involute-shared/messages';

import { en } from './messages/en.js';
import { zhCN } from './messages/zh-CN.js';
import { DEFAULT_SERVER_LOCALE, type ServerLocale } from './locale.js';

export { DEFAULT_SERVER_LOCALE, LOCALE_HEADER_NAME, resolveServerLocale, SERVER_LOCALES, type ServerLocale } from './locale.js';
export { currentServerLocale, runWithServerLocale } from './request-locale.js';

/** Every server message, named by its key in the English catalog. */
export type ServerMessageKey = keyof typeof en;

const catalogs: Record<ServerLocale, Record<ServerMessageKey, MessageTemplate>> = { en, 'zh-CN': zhCN };

/** The message in one language; a language that lacks one reads as English. */
export function serverTemplate(locale: ServerLocale, key: ServerMessageKey): MessageTemplate {
  return catalogs[locale][key] ?? en[key];
}

/** A message in one language, filled with its values. */
export function serverTranslate(locale: ServerLocale, key: ServerMessageKey, values?: MessageValues): string {
  return formatMessage(serverTemplate(locale, key), values ?? {}, locale);
}

/**
 * The English text of a message: what a request without a language header
 * reads. The refusal constants in `errors.ts` are written this way, so the
 * English they carry stays word for word what it was.
 */
export function publicMessage(key: ServerMessageKey, values?: MessageValues): string {
  return serverTranslate(DEFAULT_SERVER_LOCALE, key, values);
}

/**
 * The refusal texts, by their English wording: a refusal is written as a
 * constant and matched by that wording (the error exposure registry), so the
 * Chinese is found the same way — by the English the refusal carries.
 */
const REFUSAL_KEYS = Object.keys(en).filter((key) => key.startsWith('error.') || key.startsWith('next.')) as ServerMessageKey[];

const refusalKeysByEnglishText = new Map<string, ServerMessageKey>();
for (const key of REFUSAL_KEYS) {
  const text = en[key];
  if (typeof text === 'string') refusalKeysByEnglishText.set(text, key);
}

/**
 * The Chinese of a refusal, by the English it carries; English when the
 * refusal is not one the catalog knows (an agent's own words, a message from
 * another module).
 */
export function localizeRefusal(locale: ServerLocale, englishText: string): string {
  if (locale === DEFAULT_SERVER_LOCALE) return englishText;
  const key = refusalKeysByEnglishText.get(englishText);
  return key ? serverTranslate(locale, key) : englishText;
}

/** The key a refusal's English wording names, if the catalog knows it. */
export function refusalKeyFor(englishText: string): ServerMessageKey | null {
  return refusalKeysByEnglishText.get(englishText) ?? null;
}
