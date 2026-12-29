import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProjectEnvironment } from '../../prisma/env.js';
import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../../prisma/seed-helpers.js';
import { createComment } from '../issue-service.js';
import { sealSecret } from '../secret-box.js';
import { testParentId } from '../test-placement.js';
import { createFeishuDelegatedContext } from './context.js';
import { sendThreadReply, threadOptions } from './thread-reply.js';

loadProjectEnvironment();
const prisma = new PrismaClient();
beforeEach(async () => {
  vi.stubEnv('INVOLUTE_SECRET_KEY', 'local-test-secret');
  await resetAndSeed(prisma);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await prisma.feishuReplyReceipt.deleteMany();
  await resetAndSeed(prisma);
  await prisma.$disconnect();
});

async function fixture() {
  const user = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
  const team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
  const issueId = await testParentId(prisma, team.id);
  const appId = randomUUID();
  const installation = await prisma.feishuInstallation.create({ data: {
    appId, appName: 'Test', appSecretEncrypted: sealSecret('secret'),
  } });
  const link = await prisma.feishuUserLink.create({ data: {
    installationId: installation.id, userId: user.id, feishuAppId: appId, feishuOpenId: 'sender',
  } });
  const threads = await Promise.all(['one', 'two', 'direct'].map(chatId => prisma.feishuThreadLink.create({ data: {
    installationId: installation.id, issueId, chatId, rootMessageId: 'thread-' + chatId, groupThread: chatId !== 'direct',
  } })));
  const ctx = { ...await createFeishuDelegatedContext(prisma, user), authMode: 'session' as const };
  const thread = threads[1]!;
  const input = { issueId, threadId: thread.id, version: thread.updatedAt.toISOString(), text: 'Group reply', requestId: randomUUID() };
  return { ctx, input, link, threads };
}

it('keeps comments internal and sends a single confirmed post to the chosen group', async () => {
  const { ctx, input, threads, link } = await fixture();
  const posts: string[] = [];
  const fetcher: typeof fetch = async (url, options) => {
    if (String(url).includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'tenant' });
    if (String(url).endsWith('/images')) return Response.json({ code: 0, data: { image_key: 'pic' } });
    posts.push(String(url) + ' ' + options?.body);
    return Response.json({ code: 0, data: { message_id: 'receipt' } });
  };
  vi.stubGlobal('fetch', fetcher);
  try {
    await createComment(prisma, { issueId: input.issueId, body: 'Internal notes' }, ctx.viewer!.id);
    expect(posts).toHaveLength(0);
    expect((await threadOptions(ctx, input.issueId)).threads).toHaveLength(2);
    const send = () => sendThreadReply(ctx, { ...input, image: 'data:image/png;base64,iVBORw0KGgo=' }, fetcher);
    await Promise.all([send(), send()]);
    expect(await send()).toMatchObject({ status: 'sent', messageId: 'receipt' });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain('/thread-two/reply');
    expect(posts[0]).toContain('pic');
    expect(posts[0]).toContain('Group reply');
    expect(posts[0]).not.toContain('Internal notes');
    await expect(sendThreadReply(ctx, { ...input, threadId: threads[2]!.id }, fetcher)).rejects.toThrow();
    await expect(sendThreadReply({ ...ctx, authMode: 'agent-token' }, input, fetcher)).rejects.toThrow();
    await prisma.feishuUserLink.delete({ where: { id: link.id } });
    await expect(send()).rejects.toThrow();
    expect(posts).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('retries only a confirmed pre-send failure and keeps ambiguous delivery for inspection', async () => {
  const { ctx, input } = await fixture();
  let calls = 0;
  let posts = 0;
  const fetcher: typeof fetch = async url => {
    if (++calls === 1) throw new Error('offline');
    if (String(url).includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'tenant' });
    posts++;
    throw new Error('lost response');
  };
  const send = () => sendThreadReply(ctx, input, fetcher);
  expect((await send()).status).toBe('failed');
  expect((await send()).status).toBe('unknown');
  expect((await send()).status).toBe('unknown');
  expect(posts).toBe(1);
  await expect(sendThreadReply(ctx, { ...input, text: 'changed' }, fetcher)).rejects.toThrow();
  expect((await threadOptions(ctx, input.issueId)).receipts[0]?.status).toBe('unknown');
});

it('rechecks account binding after fetching credentials before sharing data', async () => {
  const { ctx, input, link } = await fixture();
  const calls: string[] = [];
  const receipt = await sendThreadReply(ctx, input, async url => {
    calls.push(String(url));
    await prisma.feishuUserLink.delete({ where: { id: link.id } });
    return Response.json({ code: 0, tenant_access_token: 'tenant' });
  });
  expect(receipt.status).toBe('failed');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain('tenant_access_token');
});

it('allows the same confirmed request after an explicit bot membership refusal', async () => {
  const { ctx, input } = await fixture();
  let posts = 0;
  const fetcher: typeof fetch = async url => {
    if (String(url).includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'tenant' });
    if (++posts === 1) return Response.json({ code: 230002 }, { status: 400 });
    return Response.json({ code: 0, data: { message_id: 'ok' } });
  };
  const send = () => sendThreadReply(ctx, input, fetcher);
  expect((await send()).status).toBe('failed');
  expect((await send()).status).toBe('sent');
  expect((await send()).status).toBe('sent');
  expect(posts).toBe(2);
});
