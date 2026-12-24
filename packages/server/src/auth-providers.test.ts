import { PrismaClient as PrismaClientConstructor } from '@prisma/client';
import type { PrismaClient, User } from '@prisma/client';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProjectEnvironment } from '../prisma/env.ts';
import { resetAndSeed } from '../prisma/seed-helpers.ts';
import { createDingTalkAuthProvider } from './auth-providers/dingtalk.ts';
import { SignInRefusedError } from './workspace-access.ts';
import { upsertProviderUser } from './auth-providers/identity.ts';
import { describeAuthProviders, parseAuthProviderIds, resolveAuthProviders } from './auth-providers/registry.ts';

loadProjectEnvironment();

const prisma = new PrismaClientConstructor();

const googleConfiguration = {
  appOrigin: 'http://localhost:4201',
  clientId: 'client-id',
  clientSecret: 'client-secret',
  redirectUri: 'http://localhost:4201/auth/google/callback',
  scopes: ['openid', 'email', 'profile'],
};

const dingTalkConfiguration = {
  appKey: 'ding-app-key',
  appSecret: 'ding-app-secret',
  redirectUri: 'http://localhost:4201/auth/dingtalk/callback',
  scopes: ['corpid'],
};

const feishuConfiguration = {
  appId: 'cli_feishu_app',
  appSecret: 'feishu-app-secret',
  redirectUri: 'http://localhost:4201/auth/feishu/callback',
  scopes: [],
};

describe('auth provider registry (INV-1288)', () => {
  it('defaults to Google alone, so an unchanged deployment behaves as before', () => {
    expect(parseAuthProviderIds(undefined)).toEqual(['google']);
    expect(parseAuthProviderIds('')).toEqual(['google']);
  });

  it('reads an explicit provider list and refuses an unknown one', () => {
    expect(parseAuthProviderIds('dingtalk')).toEqual(['dingtalk']);
    expect(parseAuthProviderIds('dingtalk, google')).toEqual(['dingtalk', 'google']);
    expect(parseAuthProviderIds('feishu')).toEqual(['feishu']);
    expect(() => parseAuthProviderIds('wechat')).toThrow(/Unknown auth provider/);
  });

  it('offers only the providers that are configured', () => {
    const providers = resolveAuthProviders({
      appOrigin: 'http://localhost:4201',
      dingTalk: { ...dingTalkConfiguration, appKey: null },
      enabledProviderIds: ['google', 'dingtalk'],
      feishu: feishuConfiguration,
      googleOAuth: googleConfiguration,
    });

    expect(describeAuthProviders(providers)).toEqual([
      { id: 'google', name: 'Google', label: 'Sign in with Google', startUrl: '/auth/google/start' },
    ]);
  });

  it('gives the private deployment its own sign-in line', () => {
    const providers = resolveAuthProviders({
      appOrigin: 'http://localhost:4201',
      dingTalk: dingTalkConfiguration,
      enabledProviderIds: ['dingtalk'],
      feishu: feishuConfiguration,
      googleOAuth: { ...googleConfiguration, clientId: null },
    });

    expect(describeAuthProviders(providers)).toEqual([
      { id: 'dingtalk', name: 'DingTalk', label: 'Sign in with DingTalk', startUrl: '/auth/dingtalk/start' },
    ]);
  });

  it('names the sign-in button in the language the request asks for (INV-3478)', () => {
    const providers = resolveAuthProviders({
      appOrigin: 'http://localhost:4201',
      dingTalk: dingTalkConfiguration,
      enabledProviderIds: ['dingtalk'],
      feishu: feishuConfiguration,
      googleOAuth: { ...googleConfiguration, clientId: null },
    });

    expect(describeAuthProviders(providers, 'zh-CN')).toEqual([
      { id: 'dingtalk', name: '钉钉', label: '用钉钉登录', startUrl: '/auth/dingtalk/start' },
    ]);
    // Without a language the button keeps its English name.
    expect(describeAuthProviders(providers).map((provider) => provider.label)).toEqual(['Sign in with DingTalk']);
    // The account system is known by its English name too.
    expect(describeAuthProviders(providers).map((provider) => provider.name)).toEqual(['DingTalk']);
  });
});

describe('the Feishu line in the registry', () => {
  it('offers Feishu when it has credentials', () => {
    const providers = resolveAuthProviders({
      appOrigin: 'http://localhost:4201',
      dingTalk: { ...dingTalkConfiguration, appKey: null },
      enabledProviderIds: ['feishu'],
      feishu: feishuConfiguration,
      googleOAuth: { ...googleConfiguration, clientId: null },
    });

    expect(describeAuthProviders(providers)).toEqual([
      { id: 'feishu', name: 'Feishu', label: 'Sign in with Feishu', startUrl: '/auth/feishu/start' },
    ]);
  });

  it('hides Feishu until it has credentials', () => {
    const providers = resolveAuthProviders({
      appOrigin: 'http://localhost:4201',
      dingTalk: dingTalkConfiguration,
      enabledProviderIds: ['dingtalk', 'feishu'],
      feishu: { ...feishuConfiguration, appId: null },
      googleOAuth: googleConfiguration,
    });

    expect(describeAuthProviders(providers).map((provider) => provider.id)).toEqual(['dingtalk']);
  });
});

describe('the DingTalk sign-in line (INV-1288)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the person to DingTalk with the state it was given', () => {
    const provider = createDingTalkAuthProvider(dingTalkConfiguration);
    const url = new URL(provider.buildAuthorizationUrl('state-123'));

    expect(url.origin + url.pathname).toBe('https://login.dingtalk.com/oauth2/auth');
    expect(url.searchParams.get('client_id')).toBe('ding-app-key');
    expect(url.searchParams.get('redirect_uri')).toBe(dingTalkConfiguration.redirectUri);
    expect(url.searchParams.get('state')).toBe('state-123');
    expect(url.searchParams.get('response_type')).toBe('code');
  });

  function stubDingTalk(options: {
    me: Record<string, unknown>;
    appToken?: Record<string, unknown>;
    userId?: Record<string, unknown>;
    detail?: Record<string, unknown>;
  }) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.includes('userAccessToken')) {
        return new Response(JSON.stringify({ accessToken: 'access-token' }), { status: 200 });
      }

      if (url === 'https://api.dingtalk.com/v1.0/contact/users/me') {
        return new Response(JSON.stringify(options.me), { status: 200 });
      }

      if (url === 'https://api.dingtalk.com/v1.0/oauth2/accessToken') {
        return new Response(JSON.stringify(options.appToken ?? { accessToken: 'app-token' }), { status: 200 });
      }

      if (url.startsWith('https://oapi.dingtalk.com/topapi/user/getbyunionid')) {
        return new Response(
          JSON.stringify(options.userId ?? { errcode: 0, result: { userid: 'user-1' } }),
          { status: 200 },
        );
      }

      if (url.startsWith('https://oapi.dingtalk.com/topapi/v2/user/get')) {
        return new Response(
          JSON.stringify(options.detail ?? { errcode: 0, result: { org_email: 'Enterprise@Example.com' } }),
          { status: 200 },
        );
      }

      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('exchanges the code for the person, preferring the enterprise email (INV-3411)', async () => {
    stubDingTalk({
      me: {
        avatarUrl: 'https://dingtalk.example/avatar.png',
        code: '0',
        email: 'someone@example.com',
        nick: '某人',
        unionId: 'union-1',
      },
      detail: { errcode: 0, result: { org_email: 'Enterprise@Example.com' } },
    });

    const provider = createDingTalkAuthProvider(dingTalkConfiguration);
    const profile = await provider.completeSignIn('the-code');

    expect(profile).toEqual({
      email: 'enterprise@example.com',
      emailVerified: true,
      name: '某人',
      picture: 'https://dingtalk.example/avatar.png',
      subject: 'union-1',
    });
  });

  it('uses the directory address the organisation configured when org_email is absent (INV-3411)', async () => {
    stubDingTalk({
      me: {
        code: '0',
        email: 'someone@example.com',
        nick: '某人',
        unionId: 'union-1b',
      },
      detail: { errcode: 0, result: { email: 'Directory@Example.com' } },
    });

    const provider = createDingTalkAuthProvider(dingTalkConfiguration);
    const profile = await provider.completeSignIn('the-code');

    expect(profile).toMatchObject({ email: 'directory@example.com', emailVerified: false });

    const trusting = createDingTalkAuthProvider({ ...dingTalkConfiguration, trustDirectoryEmail: true });
    expect(await trusting.completeSignIn('the-code')).toMatchObject({
      email: 'directory@example.com',
      emailVerified: true,
    });
  });

  it('falls back to the personal email when the directory has no enterprise email', async () => {
    stubDingTalk({
      me: {
        code: '0',
        email: 'Someone@Example.com',
        nick: '某人',
        unionId: 'union-2',
      },
      detail: { errcode: 0, result: { org_email: '' } },
    });

    const provider = createDingTalkAuthProvider(dingTalkConfiguration);
    const profile = await provider.completeSignIn('the-code');

    expect(profile).toMatchObject({ email: 'someone@example.com', emailVerified: false });
  });

  it('falls back to the personal email when the directory lookup is refused', async () => {
    stubDingTalk({
      me: {
        code: '0',
        email: 'Someone@Example.com',
        nick: '某人',
        unionId: 'union-3',
      },
      detail: { errcode: 88, errmsg: 'permission missing' },
    });

    const provider = createDingTalkAuthProvider(dingTalkConfiguration);
    const profile = await provider.completeSignIn('the-code');

    expect(profile).toMatchObject({ email: 'someone@example.com', emailVerified: false });
  });

  it('never vouches for the personal email, whatever the deployment trusts', async () => {
    stubDingTalk({
      me: { code: '0', email: 'Someone@Example.com', nick: '某人', unionId: 'union-5' },
      detail: { errcode: 0, result: {} },
    });

    const provider = createDingTalkAuthProvider({ ...dingTalkConfiguration, trustDirectoryEmail: true });

    expect(await provider.completeSignIn('the-code')).toMatchObject({ emailVerified: false });
  });

  it('refuses an account with no email, with a reason the guide can show', async () => {
    stubDingTalk({
      me: { code: '0', nick: '某人', unionId: 'union-4' },
      detail: { errcode: 0, result: { org_email: '' } },
    });

    const provider = createDingTalkAuthProvider(dingTalkConfiguration);

    const rejection = await provider.completeSignIn('the-code').catch((error: unknown) => error);
    expect(rejection).toBeInstanceOf(SignInRefusedError);
    expect((rejection as SignInRefusedError).reason).toBe('email_required');
  });
});

describe('admitting a person from any provider (INV-1288)', () => {
  let admin: User;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await resetAndSeed(prisma);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetAndSeed(prisma);
    admin = await prisma.user.findFirstOrThrow({ where: { actorKind: 'HUMAN', globalRole: 'ADMIN' } });
    await prisma.workspaceSettings.upsert({
      where: { id: 'workspace' },
      create: { id: 'workspace', approvedDomains: ['example.com'], defaultTeamIds: [], membersCanCreateTeams: false, membersCanInvite: false },
      update: { approvedDomains: ['example.com'], authProvider: null, onboardedAt: null },
    });
  });

  it('gives a DingTalk sign-in its own identity, and leaves the Google column alone', async () => {
    const user = await upsertProviderUser(
      prisma,
      { email: 'ding@example.com', name: '钉钉用户', picture: null, subject: 'union-9' },
      { id: 'dingtalk', subject: 'union-9' },
      [],
    );

    expect(user.email).toBe('ding@example.com');
    const identity = await prisma.userIdentity.findUnique({
      where: { provider_subject: { provider: 'dingtalk', subject: 'union-9' } },
    });
    expect(identity?.userId).toBe(user.id);
    // The Google column belongs to the Google line; another line must not
    // write into it.
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).googleSubject).toBeNull();
  });

  it('keeps the Google link on the column it has always used', async () => {
    const user = await upsertProviderUser(
      prisma,
      { email: 'g@example.com', name: 'Google User', picture: null, subject: 'google-sub-1' },
      { id: 'google', subject: 'google-sub-1' },
      [],
    );

    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).googleSubject).toBe('google-sub-1');
    const identity = await prisma.userIdentity.findUnique({
      where: { provider_subject: { provider: 'google', subject: 'google-sub-1' } },
    });
    expect(identity?.userId).toBe(user.id);
  });

  it('claims an invited row on the first sign-in', async () => {
    const invited = await prisma.user.create({
      data: { email: 'invited@example.com', globalRole: 'USER', name: 'invited', invitedAt: new Date() },
    });

    const user = await upsertProviderUser(
      prisma,
      { email: 'invited@example.com', name: 'Invited Person', picture: null, subject: 'union-3' },
      { id: 'dingtalk', subject: 'union-3' },
      [],
    );

    expect(user.id).toBe(invited.id);
    expect(user.name).toBe('Invited Person');
  });

  describe('an address the provider does not vouch for', () => {
    const unverified = (email: string, subject: string) => ({
      email,
      emailVerified: false,
      name: 'Somebody',
      picture: null,
      subject,
    });
    const signIn = (email: string, subject: string, adminEmails: string[] = [], options = {}) =>
      upsertProviderUser(
        prisma,
        unverified(email, subject),
        { id: 'dingtalk', subject },
        adminEmails,
        options,
      );

    it('opens no existing account, invited or administrator', async () => {
      await prisma.user.create({
        data: { email: 'invited@example.com', globalRole: 'USER', name: 'invited', invitedAt: new Date() },
      });

      for (const email of ['invited@example.com', admin.email]) {
        await expect(signIn(email, 'union-new')).rejects.toMatchObject({ reason: 'email_unverified' });
      }
      expect(await prisma.userIdentity.count({ where: { subject: 'union-new' } })).toBe(0);
    });

    it('creates no account through an approved domain or the allowlist', async () => {
      await expect(signIn('new@example.com', 'union-new')).rejects.toMatchObject({ reason: 'email_unverified' });
      await expect(signIn('boss@elsewhere.com', 'union-new', ['boss@elsewhere.com'])).rejects.toMatchObject({
        reason: 'email_unverified',
      });
      expect(await prisma.user.count({ where: { email: { in: ['new@example.com', 'boss@elsewhere.com'] } } })).toBe(0);
    });

    it('still signs in a linked person, who keeps the address of their account', async () => {
      const linked = await upsertProviderUser(
        prisma,
        { email: 'linked@example.com', name: 'Linked', picture: null, subject: 'union-linked' },
        { id: 'dingtalk', subject: 'union-linked' },
        [],
      );

      // Even when the address is now somebody else's.
      const again = await signIn(admin.email, 'union-linked');

      expect(again).toMatchObject({ email: 'linked@example.com', id: linked.id });
    });

    it('lets the setup code of a new workspace admit the first administrator', async () => {
      await prisma.user.deleteMany({ where: { globalRole: 'ADMIN' } });
      await prisma.workspaceSettings.update({
        where: { id: 'workspace' },
        data: { authProvider: null, onboardedAt: null },
      });

      await expect(signIn('first@elsewhere.com', 'union-first')).rejects.toMatchObject({ reason: 'setup_required' });

      // When the identity cannot be written, nothing is: the setup stays open.
      const failing = prisma.$extends({
        query: {
          userIdentity: {
            upsert: async () => {
              throw new Error('the database went away');
            },
          },
        },
      }) as unknown as PrismaClient;
      await expect(
        upsertProviderUser(
          failing,
          unverified('first@elsewhere.com', 'union-first'),
          { id: 'dingtalk', subject: 'union-first' },
          [],
          { firstAdminAuthorized: true },
        ),
      ).rejects.toThrow('the database went away');
      expect(await prisma.user.count({ where: { email: 'first@elsewhere.com' } })).toBe(0);

      const first = await signIn('first@elsewhere.com', 'union-first', [], { firstAdminAuthorized: true });

      expect((await prisma.user.findUniqueOrThrow({ where: { id: first.id } })).globalRole).toBe('ADMIN');
    });
  });

  it('refuses a person outside the approved domains', async () => {
    await expect(
      upsertProviderUser(
        prisma,
        { email: 'stranger@elsewhere.com', name: 'Stranger', picture: null, subject: 'union-4' },
        { id: 'dingtalk', subject: 'union-4' },
        [],
      ),
    ).rejects.toThrow(/invite-only/);
  });

  it('refuses the same address under two identities at one provider', async () => {
    await upsertProviderUser(
      prisma,
      { email: 'twice@example.com', name: 'Twice', picture: null, subject: 'union-a' },
      { id: 'dingtalk', subject: 'union-a' },
      [],
    );

    await expect(
      upsertProviderUser(
        prisma,
        { email: 'twice@example.com', name: 'Twice', picture: null, subject: 'union-b' },
        { id: 'dingtalk', subject: 'union-b' },
        [],
      ),
    ).rejects.toThrow(/conflicts/);
  });
});

describe('one policy, every sign-in line (INV-1288)', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await resetAndSeed(prisma);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetAndSeed(prisma);
    await prisma.userIdentity.deleteMany();
    await prisma.workspaceSettings.upsert({
      where: { id: 'workspace' },
      create: { id: 'workspace', approvedDomains: ['example.com'], defaultTeamIds: [], membersCanCreateTeams: false, membersCanInvite: false },
      update: { approvedDomains: ['example.com'], authProvider: null, onboardedAt: null },
    });
  });

  const LINES = [
    { id: 'google', subject: 'sub-google-1' },
    { id: 'dingtalk', subject: 'union-dingtalk-1' },
  ] as const;

  it('admits the same person the same way, whichever line vouched for them', async () => {
    const results = [];

    for (const line of LINES) {
      const user = await upsertProviderUser(
        prisma,
        { email: 'ann@example.com', name: 'Ann Li', picture: null, subject: line.subject },
        { id: line.id, subject: line.subject },
        [],
      );

      const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      results.push({ globalRole: row.globalRole, id: row.id, name: row.name });
    }

    // Same role, same name, and — because they are the same person — the
    // same account. The only thing that differs is where the identity lives.
    expect(results[0]).toEqual(results[1]);
    expect(results[0]?.globalRole).toBe('USER');

    const identities = await prisma.userIdentity.findMany({ orderBy: { provider: 'asc' } });
    expect(identities.map((identity) => identity.provider)).toEqual(['dingtalk', 'google']);
  });

  it('refuses the same stranger the same way, whichever line vouched for them', async () => {
    for (const line of LINES) {
      await expect(
        upsertProviderUser(
          prisma,
          { email: 'stranger@elsewhere.com', name: 'Stranger', picture: null, subject: line.subject },
          { id: line.id, subject: line.subject },
          [],
        ),
      ).rejects.toThrow(/invite-only/);
    }

    expect(await prisma.user.count({ where: { email: 'stranger@elsewhere.com' } })).toBe(0);
  });

  it('gives the same role and the same default teams to every line', async () => {
    const team = await prisma.team.findUniqueOrThrow({ where: { key: 'INV' } });
    await prisma.workspaceSettings.update({
      where: { id: 'workspace' },
      data: { defaultTeamIds: [team.id] },
    });

    for (const line of LINES) {
      const user = await upsertProviderUser(
        prisma,
        { email: `${line.id}@example.com`, name: 'Person', picture: null, subject: line.subject },
        { id: line.id, subject: line.subject },
        [],
      );

      const row = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        include: { memberships: true },
      });

      expect(row.globalRole).toBe('USER');
      expect(row.memberships).toEqual([expect.objectContaining({ role: 'EDITOR', teamId: team.id })]);
    }
  });
});
