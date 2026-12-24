import { describe, expect, it } from 'vitest';

import { getServerEnvironment } from './environment.js';

describe('server environment', () => {
  it('prefers ADMIN_EMAIL_ALLOWLIST over the legacy Google-specific allowlist', () => {
    const environment = getServerEnvironment({
      ADMIN_EMAIL_ALLOWLIST: 'admin@example.com, owner@example.com ',
      GOOGLE_OAUTH_ADMIN_EMAILS: 'legacy@example.com',
    });

    expect(environment.adminEmailAllowlist).toEqual([
      'admin@example.com',
      'owner@example.com',
    ]);
  });

  it('falls back to GOOGLE_OAUTH_ADMIN_EMAILS for backward compatibility', () => {
    const environment = getServerEnvironment({
      GOOGLE_OAUTH_ADMIN_EMAILS: 'legacy@example.com',
    });

    expect(environment.adminEmailAllowlist).toEqual(['legacy@example.com']);
  });

  it('normalizes email addresses to lowercase', () => {
    const environment = getServerEnvironment({
      ADMIN_EMAIL_ALLOWLIST: 'Admin@Example.COM',
    });

    expect(environment.adminEmailAllowlist).toEqual(['admin@example.com']);
  });

  it('reads the Feishu application details and accepts the feishu provider', () => {
    const environment = getServerEnvironment({
      AUTH_PROVIDERS: 'feishu',
      FEISHU_APP_ID: ' cli_app ',
      FEISHU_APP_SECRET: 'secret',
      FEISHU_DOMAIN: 'larksuite.com',
      FEISHU_REDIRECT_URI: 'https://example.com/auth/feishu/callback',
      FEISHU_SCOPES: 'contact:user.email:readonly, offline_access',
      FEISHU_TRUST_CONTACT_EMAIL: 'true',
    });

    expect(environment.authProviderIds).toEqual(['feishu']);
    expect(environment.feishuAppId).toBe('cli_app');
    expect(environment.feishuAppSecret).toBe('secret');
    expect(environment.feishuDomain).toBe('larksuite.com');
    expect(environment.feishuRedirectUri).toBe('https://example.com/auth/feishu/callback');
    expect(environment.feishuScopes).toEqual(['contact:user.email:readonly', 'offline_access']);
    expect(environment.feishuTrustContactEmail).toBe(true);
    expect(getServerEnvironment({}).feishuTrustContactEmail).toBe(false);
  });

  it('trusts the DingTalk directory email only when asked to', () => {
    expect(getServerEnvironment({ DINGTALK_TRUST_DIRECTORY_EMAIL: 'true' }).dingTalkTrustDirectoryEmail).toBe(true);
    expect(getServerEnvironment({}).dingTalkTrustDirectoryEmail).toBe(false);
  });

  it('fails fast when required Google OAuth credentials are incomplete', () => {
    expect(() => getServerEnvironment({
      GOOGLE_OAUTH_CLIENT_ID: 'client-id',
      REQUIRE_GOOGLE_OAUTH: 'true',
    })).toThrow(/REQUIRE_GOOGLE_OAUTH=true/);
  });

  it('accepts required Google OAuth credentials when all values are present', () => {
    const environment = getServerEnvironment({
      GOOGLE_OAUTH_CLIENT_ID: 'client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret',
      GOOGLE_OAUTH_REDIRECT_URI: 'https://example.com/auth/google/callback',
      REQUIRE_GOOGLE_OAUTH: 'true',
    });

    expect(environment.requireGoogleOAuth).toBe(true);
    expect(environment.googleOAuthClientId).toBe('client-id');
  });
});
