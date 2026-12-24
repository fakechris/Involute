import type { PrismaClient, Team, User, WorkflowState } from '@prisma/client';

import { PrismaClient as PrismaClientConstructor } from '@prisma/client';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, seedDatabase } from '../../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../../prisma/env.ts';
import { startServer, type StartedServer } from '../index.ts';
import { localizeRefusal, publicMessage, resolveServerLocale, serverTranslate } from './index.js';
import { en } from './messages/en.js';
import { zhCN } from './messages/zh-CN.js';

loadProjectEnvironment();

const prisma = new PrismaClientConstructor();
const TEST_AUTH_TOKEN = 'test-auth-token';
let server: StartedServer;
let uploadsDir: string;

describe('the language a request asks for (INV-3478)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    uploadsDir = await mkdtemp(join(tmpdir(), 'involute-locale-test-'));
    server = await startServer({ allowAdminFallback: true, prisma, authToken: TEST_AUTH_TOKEN, port: 0, uploadsDir });
  });

  afterAll(async () => {
    await server.stop();
    await rm(uploadsDir, { force: true, recursive: true });
    await prisma.$disconnect();
  });

  it('reads the header, and reads English without one', () => {
    expect(resolveServerLocale('zh-CN')).toBe('zh-CN');
    expect(resolveServerLocale('zh')).toBe('zh-CN');
    expect(resolveServerLocale('zh-Hans')).toBe('zh-CN');
    expect(resolveServerLocale('en-US')).toBe('en');
    expect(resolveServerLocale('')).toBe('en');
    expect(resolveServerLocale(null)).toBe('en');
    expect(resolveServerLocale(undefined)).toBe('en');
  });

  it('keeps every English message and gives every one a Chinese reading', () => {
    const keys = Object.keys(en);
    expect(keys.length).toBeGreaterThan(100);
    for (const key of keys) {
      const english = en[key as keyof typeof en];
      const chinese = zhCN[key as keyof typeof zhCN];
      expect(typeof chinese, `${key} has no Chinese`).not.toBe('undefined');
      if (typeof english === 'string') {
        // A refusal that reads the same in both languages would hide a missing translation.
        if (key.startsWith('error.') || key.startsWith('next.')) expect(chinese, `${key} is not translated`).not.toBe(english);
      }
    }
  });

  it('finds the Chinese of a refusal by the English it carries', () => {
    expect(localizeRefusal('zh-CN', 'Team not found.')).toBe('未找到团队。');
    expect(localizeRefusal('zh-CN', 'Go to In Review')).toBe('前往评审中');
    // A message the catalog does not know stays as it is written.
    expect(localizeRefusal('zh-CN', 'Something the server said in its own words')).toBe('Something the server said in its own words');
    expect(localizeRefusal('en', 'Team not found.')).toBe('Team not found.');
  });

  it('writes a refusal in English and in Chinese from one key', () => {
    expect(publicMessage('error.teamNotFound')).toBe('Team not found.');
    expect(serverTranslate('zh-CN', 'error.teamNotFound')).toBe('未找到团队。');
    expect(serverTranslate('zh-CN', 'attention.review')).toBe('完成的工作等待你评审');
  });

  it('answers a refusal in English without the header and in Chinese with it', async () => {
    const query = '{ issueTimeline(issueId: "00000000-0000-0000-0000-000000000000") { workId } }';

    const english = await postGraphQL({ query });
    expect(english.body.errors?.[0]?.message).toBe('Issue not found.');

    const chinese = await postGraphQL({ query, locale: 'zh-CN' });
    expect(chinese.body.errors?.[0]?.message).toBe('未找到工单。');
  });

  it('writes the timeline in the language of the request', async () => {
    const { issueId } = await seededIssue();

    const english = await postGraphQL({ query: timelineQuery(issueId) });
    const chinese = await postGraphQL({ query: timelineQuery(issueId), locale: 'zh-CN' });

    const englishEntry = english.body.data?.issueTimeline?.entries?.[0];
    const chineseEntry = chinese.body.data?.issueTimeline?.entries?.[0];
    expect(englishEntry?.summary).toBe('Created in Ready');
    expect(chineseEntry?.summary).toBe('在 就绪 创建');
    // The field label travels with it.
    expect(english.body.data?.issueTimeline?.entries?.some((entry: { changes: { field: string }[] }) => entry.changes[0]?.field === 'state')).toBe(false);
    expect(chinese.body.data?.issueTimeline?.entries?.some((entry: { changes: { field: string }[] }) => entry.changes[0]?.field === '状态')).toBe(false);
  });
});

async function postGraphQL({ query, locale }: { query: string; locale?: string }): Promise<{ status: number; body: any }> {
  const response = await fetch(`${server.url}/graphql`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${TEST_AUTH_TOKEN}`,
      ...(locale ? { 'x-involute-locale': locale } : {}),
    },
    body: JSON.stringify({ query }),
  });
  return { status: response.status, body: await response.json() };
}

/**
 * The sign-in buttons the browser shows (INV-3554). The web app renders the
 * label the server sends, so the server has to send it in the language the
 * request asks for.
 */
describe('the sign-in button in the language the request asks for (INV-3554)', () => {
  let signInServer: StartedServer;

  beforeAll(async () => {
    signInServer = await startServer({
      appOrigin: 'http://localhost:4201',
      authProviderIds: ['google', 'dingtalk', 'feishu'],
      authToken: TEST_AUTH_TOKEN,
      dingTalk: {
        appKey: 'ding-app-key',
        appSecret: 'ding-app-secret',
        redirectUri: 'http://localhost:4201/auth/dingtalk/callback',
        scopes: ['corpid'],
      },
      googleOAuth: { clientId: 'client-id', clientSecret: 'client-secret', redirectUri: 'http://localhost:4201/auth/google/callback' },
      port: 0,
      prisma,
    });
  });

  afterAll(async () => {
    await signInServer.stop();
  });

  async function getJson(path: string, locale?: string): Promise<any> {
    const response = await fetch(`${signInServer.url}${path}`, { headers: locale ? { 'x-involute-locale': locale } : {} });
    return response.json();
  }

  it('names the button in the language the request asks for', async () => {
    const english = await getJson('/auth/session', 'en');
    expect(english.authProviders.map((provider: { id: string; label: string }) => [provider.id, provider.label])).toEqual([
      ['google', 'Sign in with Google'],
      ['dingtalk', 'Sign in with DingTalk'],
    ]);

    const chinese = await getJson('/auth/session', 'zh-CN');
    expect(chinese.authProviders.map((provider: { id: string; label: string }) => [provider.id, provider.label])).toEqual([
      ['google', '用 Google 登录'],
      ['dingtalk', '用钉钉登录'],
    ]);
  });

  it('names the account system in that language too', async () => {
    const english = await getJson('/auth/session', 'en');
    const chinese = await getJson('/auth/session', 'zh-CN');
    expect(english.authProviders.map((provider: { name: string }) => provider.name)).toEqual(['Google', 'DingTalk']);
    expect(chinese.authProviders.map((provider: { name: string }) => provider.name)).toEqual(['Google', '钉钉']);
  });

  it('names the button on the first-run guide too', async () => {
    const english = await getJson('/auth/onboarding', 'en');
    const chinese = await getJson('/auth/onboarding', 'zh-CN');
    const labelOf = (state: any, id: string) => state.providers.find((provider: { id: string }) => provider.id === id)?.label;
    expect(labelOf(english, 'dingtalk')).toBe('Sign in with DingTalk');
    expect(labelOf(chinese, 'dingtalk')).toBe('用钉钉登录');
  });

  it('says a sign-in line without credentials in that language', async () => {
    const english = await getJson('/auth/feishu/start', 'en');
    const chinese = await getJson('/auth/feishu/start', 'zh-CN');
    expect(english.error).toBe('Feishu is not configured.');
    expect(chinese.error).toBe('飞书还没有配置。');
  });
});

function timelineQuery(issueId: string): string {
  return `{ issueTimeline(issueId: "${issueId}") { entries { kind summary changes { field from to } } } }`;
}

/** One issue with the audit rows a timeline is projected from. */
async function seededIssue(): Promise<{ issueId: string }> {
  await prisma.comment.deleteMany();
  await prisma.issue.deleteMany();
  await prisma.workAudit.deleteMany();
  await prisma.workflowState.deleteMany();
  await prisma.team.deleteMany();
  await prisma.issueLabel.deleteMany();
  await prisma.actorAudit.deleteMany();
  await prisma.user.deleteMany();
  await seedDatabase(prisma);

  const team = (await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } })) as Team;
  const admin = (await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } })) as User;
  const states = (await prisma.workflowState.findMany({ where: { teamId: team.id } })) as WorkflowState[];
  const ready = states.find((state) => state.type === 'UNSTARTED')!;

  const issue = await prisma.issue.create({
    data: {
      teamId: team.id,
      identifier: 'INV-9001',
      title: 'A localized issue',
      stateId: ready.id,
      commitmentStatus: 'COMMITTED',
      kind: 'ISSUE',
    },
  });

  await prisma.workAudit.create({
    data: {
      workId: issue.id,
      revision: 1,
      actorKind: 'HUMAN',
      actorId: admin.id,
      before: null,
      after: { stateId: ready.id, commitmentStatus: 'COMMITTED' },
    },
  });

  return { issueId: issue.id };
}
