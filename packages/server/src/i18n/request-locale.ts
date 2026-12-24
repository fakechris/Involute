import { AsyncLocalStorage } from 'node:async_hooks';

import { DEFAULT_SERVER_LOCALE, type ServerLocale } from './locale.js';

/**
 * The language of the request being served (INV-3478). The error-masking hook
 * runs outside the GraphQL context, so the language travels with the request
 * instead of with the resolver: `runWithServerLocale` wraps the request, and
 * `currentServerLocale` reads it back. A request that never entered the
 * wrapper (MCP, webhooks, the CLI, background jobs) reads as English.
 */
const storage = new AsyncLocalStorage<ServerLocale>();

export function runWithServerLocale<T>(locale: ServerLocale, run: () => T): T {
  return storage.run(locale, run);
}

export function currentServerLocale(): ServerLocale {
  return storage.getStore() ?? DEFAULT_SERVER_LOCALE;
}
