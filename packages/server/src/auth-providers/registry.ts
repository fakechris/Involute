/**
 * Which sign-in lines a deployment offers.
 *
 * `AUTH_PROVIDERS` decides, and nothing else does: the public deployment
 * keeps `google`, a private one sets `dingtalk` or `feishu`, and both run the same code.
 * With `AUTH_PROVIDERS` unset the server behaves exactly as it did before
 * INV-1288 — Google only.
 */

import type { GoogleOAuthConfiguration } from '../google-oauth.js';
import { serverTranslate, type ServerLocale, type ServerMessageKey } from '../i18n/index.js';
import { createDingTalkAuthProvider, isDingTalkConfigured, type DingTalkConfiguration } from './dingtalk.js';
import { createFeishuAuthProvider, isFeishuConfigured, type FeishuConfiguration } from './feishu.js';
import { createGoogleAuthProvider } from './google.js';
import { isAuthProviderId, type AuthProvider, type AuthProviderDescriptor } from './types.js';

export const DEFAULT_AUTH_PROVIDER_IDS = ['google'] as const;

export interface AuthProviderRegistryOptions {
  appOrigin: string;
  dingTalk: DingTalkConfiguration;
  feishu: FeishuConfiguration;
  googleOAuth: GoogleOAuthConfiguration;
  /** Provider ids to offer, in the order the buttons should appear. */
  enabledProviderIds: readonly string[];
}

export function parseAuthProviderIds(value: string | null | undefined): string[] {
  if (value === null || value === undefined || value.trim() === '') {
    return [...DEFAULT_AUTH_PROVIDER_IDS];
  }

  const ids = value
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  const unknown = ids.filter((id) => !isAuthProviderId(id));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown auth provider(s): ${unknown.join(', ')}. Supported: google, dingtalk, feishu.`,
    );
  }

  return [...new Set(ids)];
}

export function resolveAuthProviders(options: AuthProviderRegistryOptions): AuthProvider[] {
  const providers: AuthProvider[] = [];

  for (const id of options.enabledProviderIds) {
    const provider = resolveAllAuthProviders(options).find((candidate) => candidate.id === id);
    if (!provider) {
      throw new Error(`Unknown auth provider: ${id}.`);
    }
    providers.push(provider);
  }

  return providers;
}

/**
 * Every supported sign-in line, whether or not this deployment offers it.
 *
 * The onboarding guide (INV-3348) shows the whole catalogue, so an operator
 * can see which account systems are ready and which still need credentials —
 * including the ones this deployment does not offer yet.
 */
export function resolveAllAuthProviders(options: AuthProviderRegistryOptions): AuthProvider[] {
  return [
    createGoogleAuthProvider(options.googleOAuth),
    createDingTalkAuthProvider(options.dingTalk),
    createFeishuAuthProvider(options.feishu),
  ];
}

/** The label each sign-in button shows, by the provider it belongs to. */
const PROVIDER_LABEL_KEYS: Readonly<Record<string, ServerMessageKey>> = {
  google: 'auth.provider.google',
  dingtalk: 'auth.provider.dingtalk',
  feishu: 'auth.provider.feishu',
};

/** The short name each account system is known by, by the provider it belongs to. */
const PROVIDER_NAME_KEYS: Readonly<Record<string, ServerMessageKey>> = {
  google: 'auth.name.google',
  dingtalk: 'auth.name.dingtalk',
  feishu: 'auth.name.feishu',
};

/**
 * The label the sign-in button shows, in the language the request asks for
 * (INV-3478). A provider the catalog does not know keeps its own label.
 */
export function providerLabel(provider: AuthProvider, locale: ServerLocale): string {
  const key = PROVIDER_LABEL_KEYS[provider.id];
  return key ? serverTranslate(locale, key) : provider.label;
}

/**
 * The short name of the account system, in the language the request asks for:
 * an English reader knows DingTalk and Feishu by those names.
 */
export function providerName(provider: AuthProvider, locale: ServerLocale): string {
  const key = PROVIDER_NAME_KEYS[provider.id];
  return key ? serverTranslate(locale, key) : provider.name;
}

/** The sign-in buttons the web app shows, in order. */
export function describeAuthProviders(
  providers: readonly AuthProvider[],
  locale: ServerLocale = 'en',
): AuthProviderDescriptor[] {
  return providers
    .filter((provider) => provider.isConfigured())
    .map((provider) => ({
      id: provider.id,
      name: providerName(provider, locale),
      label: providerLabel(provider, locale),
      startUrl: `/auth/${provider.id}/start`,
    }));
}

export function isDingTalkAvailable(configuration: DingTalkConfiguration): boolean {
  return isDingTalkConfigured(configuration);
}

export function isFeishuAvailable(configuration: FeishuConfiguration): boolean {
  return isFeishuConfigured(configuration);
}
