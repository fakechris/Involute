/**
 * Which sign-in lines a deployment offers.
 *
 * `AUTH_PROVIDERS` decides, and nothing else does: the public deployment
 * keeps `google`, a private one sets `dingtalk` or `feishu`, and both run the same code.
 * With `AUTH_PROVIDERS` unset the server behaves exactly as it did before
 * INV-1288 — Google only.
 */

import type { GoogleOAuthConfiguration } from '../google-oauth.js';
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

/** The sign-in buttons the web app shows, in order. */
export function describeAuthProviders(
  providers: readonly AuthProvider[],
): AuthProviderDescriptor[] {
  return providers
    .filter((provider) => provider.isConfigured())
    .map((provider) => ({
      id: provider.id,
      name: provider.name,
      label: provider.label,
      startUrl: `/auth/${provider.id}/start`,
    }));
}

export function isDingTalkAvailable(configuration: DingTalkConfiguration): boolean {
  return isDingTalkConfigured(configuration);
}

export function isFeishuAvailable(configuration: FeishuConfiguration): boolean {
  return isFeishuConfigured(configuration);
}
