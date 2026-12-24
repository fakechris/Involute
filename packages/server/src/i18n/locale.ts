/**
 * The language a request asks for (INV-3478). The web app sends the language it
 * shows in `x-involute-locale` (INV-3476); a request without that header reads
 * as English, which is what MCP, webhooks and the CLI get.
 */
export type ServerLocale = 'en' | 'zh-CN';

export const DEFAULT_SERVER_LOCALE: ServerLocale = 'en';

export const SERVER_LOCALES: readonly ServerLocale[] = ['en', 'zh-CN'];

/** The language a request asks for; anything but Chinese reads as English. */
export function resolveServerLocale(header: string | null | undefined): ServerLocale {
  const value = (header ?? '').trim().toLowerCase();
  if (!value) return DEFAULT_SERVER_LOCALE;
  if (value === 'zh' || value === 'zh-cn' || value.startsWith('zh-')) return 'zh-CN';
  return DEFAULT_SERVER_LOCALE;
}

/** The header the web app sends; the one the server reads. */
export const LOCALE_HEADER_NAME = 'x-involute-locale';
