import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PrismaClient, type DingTalkInstallation } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { consumeDingTalkReceipt, listDingTalkReceipts, receiveDingTalkMessage } from './receipts.js';
import * as issues from '../issue-service.js';
import { sealSecret } from '../secret-box.js';
import {
  buildDingTalkHelpCard,
  buildDingTalkLinkAccountCard,
  buildDingTalkReplyCard,
  buildDingTalkWorkCard,
  DINGTALK_A2UI_CATALOG_ID,
} from './bridge-cards.js';
import {
  generateDingTalkBridgeSecret,
  signDingTalkBridgeRequest,
  signDingTalkToken,
  verifyDingTalkBridgeSignature,
  verifyDingTalkToken,
} from './bridge-crypto.js';
import { handleDingTalkBridgeApiRoute } from './bridge-routes.js';
import { buildDingTalkTranscript, handleDingTalkBridgeMessage } from './bridge-service.js';

function mockHttp(body: string, headers: Record<string, string> = {}) {
  const req = Readable.from([Buffer.from(body, 'utf8')]) as unknown as IncomingMessage;
  req.method = 'POST';
  req.headers = headers;

  let statusCode = 0;
  let responseBody = '';
  const res = {
    writeHead(code: number) {
      statusCode = code;
      return this;
    },
    end(chunk?: string) {
      if (chunk) responseBody += chunk;
    },
  } as unknown as ServerResponse;

  return {
    req,
    res,
    getStatus: () => statusCode,
    getJson: () => JSON.parse(responseBody) as Record<string, unknown>,
  };
}

describe('dingtalk bridge crypto', () => {
  it('generates prefixed high-entropy bridge secrets and verifies HMAC signatures with replay guard', () => {
    const secret = generateDingTalkBridgeSecret();
    expect(secret.startsWith('inv_dt_')).toBe(true);
    expect(secret.length).toBeGreaterThan(40);

    const nowMs = 1_750_000_000_000;
    const timestamp = String(Math.floor(nowMs / 1000));
    const rawBody = JSON.stringify({ kind: 'heartbeat' });
    const signature = signDingTalkBridgeRequest({ secret, timestamp, rawBody });

    expect(
      verifyDingTalkBridgeSignature({ secret, timestamp, rawBody, signature, nowMs }),
    ).toBe(true);
    expect(
      verifyDingTalkBridgeSignature({ secret: 'wrong', timestamp, rawBody, signature, nowMs }),
    ).toBe(false);
    // Rejects stale replay (> 5 min).
    expect(
      verifyDingTalkBridgeSignature({
        secret,
        timestamp: String(Math.floor((nowMs - 10 * 60_000) / 1000)),
        rawBody,
        signature,
        nowMs,
      }),
    ).toBe(false);
  });

  it('signs and verifies short-lived personal link tokens', () => {
    const token = signDingTalkToken(
      { kind: 'dingtalk-link', corpId: 'ding-1', openDingTalkId: 'open-1', exp: Date.now() + 60_000 },
      's3cr3t',
    );
    expect(verifyDingTalkToken<{ openDingTalkId: string }>(token, 's3cr3t')?.openDingTalkId).toBe(
      'open-1',
    );
    expect(verifyDingTalkToken(token, 'wrong')).toBeNull();

    const expired = signDingTalkToken(
      { kind: 'dingtalk-link', corpId: 'ding-1', openDingTalkId: 'open-1', exp: Date.now() - 1000 },
      's3cr3t',
    );
    expect(verifyDingTalkToken(expired, 's3cr3t')).toBeNull();
  });
});

describe('dingtalk group transcript & A2UI cards', () => {
  it('orders newest-first group messages chronologically, strips current message, and appends quote/forward context', () => {
    const transcript = buildDingTalkTranscript({
      currentMessageId: 'msg-current',
      recentMessages: [
        { messageId: 'msg-current', sender: '张三', createTime: '2026-12-29 10:05:00', text: '@旺财 建个 bug' },
        { messageId: 'msg-2', sender: '李四', createTime: '2026-12-29 10:02:00', text: '复现步骤：点保存报 500' },
        { messageId: 'msg-1', sender: '王五', createTime: '2026-12-29 10:01:00', text: '生产环境登录页挂了' },
      ],
      quotedMessage: { messageId: 'msg-0', sender: '运维', text: '报错 traceId=abc123' },
      forwardMessages: [
        { messageId: 'msg-f1', sender: '客户', createTime: '2026-12-29 09:50:00', text: '手机端白屏' },
      ],
    });

    expect(transcript).toBeTruthy();
    expect(transcript).not.toContain('@旺财 建个 bug');
    const idx1 = transcript!.indexOf('生产环境登录页挂了');
    const idx2 = transcript!.indexOf('复现步骤：点保存报 500');
    expect(idx1).toBeGreaterThan(-1);
    expect(idx2).toBeGreaterThan(idx1);
    expect(transcript).toContain('Quoted message (运维):');
    expect(transcript).toContain('traceId=abc123');
    expect(transcript).toContain('Forwarded messages:');
    expect(transcript).toContain('手机端白屏');
  });

  it('builds valid V0.8 / v1.0 A2UI card bundles for link, help, work, and reply', () => {
    const linkCard = buildDingTalkLinkAccountCard({
      botName: '旺财',
      corpName: 'Test Corp',
      linkUrl: 'https://involute.test/dingtalk/link?token=abc',
    });
    expect(linkCard.a2uiMessages).toHaveLength(3);
    expect(linkCard.a2uiMessages[0]).toMatchObject({
      version: 'v1.0',
      createSurface: { catalogId: DINGTALK_A2UI_CATALOG_ID },
    });
    expect(linkCard.fallbackMarkdown).toContain('https://involute.test/dingtalk/link?token=abc');

    const helpCard = buildDingTalkHelpCard({ botName: '旺财' });
    expect(helpCard.fallbackMarkdown).toContain('@旺财');

    const workCard = buildDingTalkWorkCard({
      issue: {
        id: 'issue-1',
        identifier: 'INV-3890',
        title: '登录报错 500',
        priority: 1,
        commitmentStatus: 'COMMITTED',
      },
      statusName: 'Ready',
      isBug: true,
      parentIdentifier: 'INV-79',
      assigneeName: 'Alice',
      appOrigin: 'https://involute.test',
      uploadedAttachments: [{ filename: 'crash.png' }],
    });
    expect(workCard.summary).toContain('INV-3890');
    expect(workCard.fallbackMarkdown).toContain('https://involute.test/issues/INV-3890');
    expect(workCard.fallbackMarkdown).toContain('crash.png');

    const replyCard = buildDingTalkReplyCard({ botName: '旺财', replyText: '当前有 3 个进行中工单。' });
    expect(replyCard.fallbackMarkdown).toContain('当前有 3 个进行中工单。');
  });
});

describe('dingtalk bridge HTTP route', () => {
  const prevSecretKey = process.env.INVOLUTE_SECRET_KEY;

  beforeEach(() => {
    process.env.INVOLUTE_SECRET_KEY = '0123456789abcdef0123456789abcdef';
  });

  afterEach(() => {
    if (prevSecretKey === undefined) {
      delete process.env.INVOLUTE_SECRET_KEY;
    } else {
      process.env.INVOLUTE_SECRET_KEY = prevSecretKey;
    }
  });

  it('admits only one concurrent comment and never invites a retry after an ambiguous write', async () => {
    const db = new PrismaClient();
    const installation = { id: 'install', corpId: 'corp', botName: 'Bot', status: 'ACTIVE', allowedChatIds: [] } as unknown as DingTalkInstallation;
    const prisma = {
      dingTalkInboundEvent: db.dingTalkInboundEvent,
      dingTalkThreadLink: { findFirst: async () => ({ issue: { id: 'issue', teamId: 'team', identifier: 'TEST-1' } }) },
      dingTalkUserLink: { findUnique: async () => ({ user: { id: 'user', globalRole: 'ADMIN' }, installation }) },
      issue: { findUnique: async () => ({ teamId: 'team' }) },
      team: { findUnique: async () => ({ archivedAt: null }) },
    } as unknown as PrismaClient;
    const eventId = crypto.randomUUID();
    const deliver = () => handleDingTalkBridgeMessage(prisma, installation, {
      kind: 'message', eventId, chatId: 'chat', chatType: 'group', messageId: 'msg', senderOpenDingTalkId: 'sender', text: 'Follow up',
    });
    const write = vi.spyOn(issues, 'createComment').mockRejectedValue(new Error('unknown outcome'));
    try {
      const results = await Promise.allSettled([deliver(), deliver()]);
      expect(results).toContainEqual({ status: 'fulfilled', value: { status: 'duplicate', action: 'noop' } });
      expect(results).toContainEqual({ status: 'rejected', reason: new Error('unknown outcome') });
      expect(await deliver()).toEqual({ status: 'duplicate', action: 'noop' });
      expect(write).toHaveBeenCalledOnce();
    } finally {
      write.mockRestore();
      await db.dingTalkInboundEvent.deleteMany({ where: { eventId } });
      await db.$disconnect();
    }
  });

  it.each(['queued', 'reading', 'applying', 'awaiting', 'expired'])('recovers %s without repeating possible writes', async phase => {
    const db = new PrismaClient();
    const installation = { id: crypto.randomUUID(), corpId: 'corp', botName: 'Bot', status: 'ACTIVE', allowedChatIds: [] } as unknown as DingTalkInstallation;
    const eventId = crypto.randomUUID();
    const issueId = crypto.randomUUID();
    const payload = {
      kind: 'message' as const, eventId, chatId: 'chat', chatType: 'group' as const,
      messageId: 'message', senderOpenDingTalkId: 'sender', text: 'Private follow up',
    };
    const prisma = {
      dingTalkReceipt: db.dingTalkReceipt, dingTalkInboundEvent: db.dingTalkInboundEvent,
      dingTalkInstallation: { findUnique: async () => installation },
      dingTalkThreadLink: { findFirst: async () => ({ issue: { id: issueId, teamId: 'team', identifier: 'TEST-1' } }) },
      dingTalkUserLink: { findUnique: async () => ({ user: { id: 'user', globalRole: 'ADMIN' }, installation }) },
      issue: { findUnique: async () => ({ teamId: 'team' }) },
      team: { findUnique: async () => ({ archivedAt: null }) },
    } as unknown as PrismaClient;
    const write = vi.spyOn(issues, 'createComment').mockResolvedValue({ id: 'comment' } as Awaited<ReturnType<typeof issues.createComment>>);
    const row = await db.dingTalkReceipt.create({ data: {
      installationId: installation.id, eventId, phase: phase === 'expired' ? 'queued' : phase,
      payloadEncrypted: sealSecret(JSON.stringify(payload)), availableAt: new Date(0),
      receivedAt: phase === 'expired' ? new Date(0) : new Date(),
    } });
    const where = { id: row.id };
    try {
      expect(row.payloadEncrypted).not.toContain(payload.text);
      if (phase === 'queued') {
        expect(await receiveDingTalkMessage(prisma, installation, { ...payload, chatId: 'other' }, {})).toMatchObject({ status: 'duplicate' });
      }
      await Promise.all([consumeDingTalkReceipt(prisma), consumeDingTalkReceipt(prisma)]);
      expect(await receiveDingTalkMessage(prisma, installation, payload, {})).toMatchObject({ status: 'duplicate' });
      const safe = phase === 'queued' || phase === 'reading';
      expect(write).toHaveBeenCalledTimes(safe ? 1 : 0);
      expect(await db.dingTalkReceipt.findUnique({ where })).toMatchObject({
        phase: phase === 'expired' ? 'failed' : phase === 'applying' ? 'uncertain' : 'unconfirmed-delivery', payloadEncrypted: null,
        availableAt: null, workIds: safe ? [issueId] : [],
      });
      const context = { viewer: { actorKind: 'HUMAN', globalRole: 'USER' }, prisma: db } as unknown as Parameters<typeof listDingTalkReceipts>[0];
      expect(await listDingTalkReceipts(context)).toEqual([]);
      const admin = { ...context, viewer: { ...context.viewer!, globalRole: 'ADMIN' as const } };
      const rows = await listDingTalkReceipts(admin);
      expect(rows.find(item => item.id === row.id)).toMatchObject({ eventId, identifiers: [] });
      expect(JSON.stringify(rows)).not.toContain(payload.text);
    } finally {
      write.mockRestore();
      await db.dingTalkReceipt.deleteMany({ where });
      await db.$disconnect();
    }
  });

  it('rejects unsigned requests and handles signed heartbeat + unlinked message card', async () => {
    const secret = generateDingTalkBridgeSecret();
    const encryptedSecret = sealSecret(secret);
    const db = new PrismaClient();
    const installation = {
      id: crypto.randomUUID(),
      corpId: 'ding-test-corp',
      corpName: '测试公司',
      botName: '旺财',
      dwsProfile: 'ding-test-corp:123',
      botOpenDingTalkId: null,
      mode: 'DWS_BRIDGE',
      bridgeSecretEncrypted: encryptedSecret,
      allowedChatIds: ['cid-test-1'],
      status: 'ACTIVE',
      lastHeartbeatAt: null,
      profileExpiresAt: null,
      lastError: null,
      installedById: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const seenEvents = new Set<string>();
    const prisma = {
      dingTalkReceipt: db.dingTalkReceipt,
      dingTalkInstallation: {
        findUnique: vi.fn(async ({ where }: { where: { corpId?: string } }) =>
          where.corpId === 'ding-test-corp' ? installation : null,
        ),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          ...installation,
          ...data,
        })),
      },
      dingTalkChatRoute: {
        findMany: vi.fn(async () => [{ chatId: 'cid-test-1' }]),
      },
      dingTalkInboundEvent: {
        findUnique: vi.fn(async ({ where }: { where: { eventId: string } }) => seenEvents.has(where.eventId) ? { id: 'receipt' } : null),
        create: vi.fn(async ({ data }: { data: { eventId: string } }) => {
          if (seenEvents.has(data.eventId)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002', meta: { target: ['eventId'] } });
          seenEvents.add(data.eventId);
          return data;
        }),
      },
      dingTalkThreadLink: {
        findFirst: vi.fn(async () => null),
      },
      dingTalkUserLink: {
        findUnique: vi.fn(async () => null),
      },
    } as unknown as PrismaClient;

    // 1. Missing signature -> 401
    const unsigned = mockHttp(JSON.stringify({ kind: 'heartbeat' }));
    await handleDingTalkBridgeApiRoute(
      { prisma, appOrigin: 'https://involute.test' },
      unsigned.req,
      unsigned.res,
      '/api/integrations/dingtalk/bridge/events',
    );
    expect(unsigned.getStatus()).toBe(401);

    // 2. Signed heartbeat -> 200 with allowedChatIds
    const hbBody = JSON.stringify({
      kind: 'heartbeat',
      dwsProfile: 'ding-test-corp:123',
      profileExpiresAt: '2027-01-27T22:15:37-08:00',
    });
    const ts = String(Math.floor(Date.now() / 1000));
    const hbSig = signDingTalkBridgeRequest({ secret, timestamp: ts, rawBody: hbBody });
    const hbHttp = mockHttp(hbBody, {
      'x-involute-dingtalk-corp': 'ding-test-corp',
      'x-involute-dingtalk-timestamp': ts,
      'x-involute-dingtalk-signature': hbSig,
    });
    await handleDingTalkBridgeApiRoute(
      { prisma, appOrigin: 'https://involute.test' },
      hbHttp.req,
      hbHttp.res,
      '/api/integrations/dingtalk/bridge/events',
    );
    expect(hbHttp.getStatus()).toBe(200);
    expect(hbHttp.getJson()).toMatchObject({
      ok: true,
      corpId: 'ding-test-corp',
      botName: '旺财',
      allowedChatIds: ['cid-test-1'],
    });

    // 3. Unallowed chat -> ignored noop
    const blockedBody = JSON.stringify({
      kind: 'message',
      eventId: 'evt-blocked',
      chatId: 'cid-other',
      chatType: 'group',
      messageId: 'msg-other',
      senderOpenDingTalkId: 'open-user-1',
      text: '@旺财 帮我看一下',
    });
    const blockedSig = signDingTalkBridgeRequest({ secret, timestamp: ts, rawBody: blockedBody });
    const blockedHttp = mockHttp(blockedBody, {
      'x-involute-dingtalk-corp': 'ding-test-corp',
      'x-involute-dingtalk-timestamp': ts,
      'x-involute-dingtalk-signature': blockedSig,
    });
    await handleDingTalkBridgeApiRoute(
      { prisma, appOrigin: 'https://involute.test' },
      blockedHttp.req,
      blockedHttp.res,
      '/api/integrations/dingtalk/bridge/events',
    );
    expect(blockedHttp.getStatus()).toBe(200);
    expect(blockedHttp.getJson()).toMatchObject({ status: 'ignored-chat-not-allowed', action: 'noop' });

    // 4. Allowed chat + unlinked user -> returns A2UI link card, and duplicate eventId is deduplicated
    const msgBody = JSON.stringify({
      kind: 'message',
      eventId: 'evt-1',
      chatId: 'cid-test-1',
      chatType: 'group',
      messageId: 'msg-1',
      senderOpenDingTalkId: 'open-user-1',
      text: '@旺财 把上面问题建个单',
      recentMessages: [
        { messageId: 'msg-0', sender: '同事A', createTime: '2026-12-29 10:00:00', text: '页面白屏了' },
      ],
    });
    const msgSig = signDingTalkBridgeRequest({ secret, timestamp: ts, rawBody: msgBody });
    const lookup = mockHttp(msgBody, {
      'x-involute-dingtalk-corp': 'ding-test-corp',
      'x-involute-dingtalk-timestamp': ts,
      'x-involute-dingtalk-signature': msgSig,
    });
    vi.mocked(prisma.dingTalkInstallation.findUnique).mockRejectedValueOnce(new Error('lookup failed'));
    await handleDingTalkBridgeApiRoute({ prisma }, lookup.req, lookup.res, '/api/integrations/dingtalk/bridge/events');
    expect(lookup.getStatus()).toBe(503);
    expect(lookup.getJson()).toEqual({ status: 'retry-before-write', action: 'noop' });
    expect(prisma.dingTalkInboundEvent.create).not.toHaveBeenCalled();

    const failure = mockHttp(msgBody, {
      'x-involute-dingtalk-corp': 'ding-test-corp',
      'x-involute-dingtalk-timestamp': ts,
      'x-involute-dingtalk-signature': msgSig,
    });
    vi.mocked(prisma.dingTalkThreadLink.findFirst).mockRejectedValueOnce(new Error('thread unavailable'));
    await handleDingTalkBridgeApiRoute(
      { prisma, appOrigin: 'https://involute.test' },
      failure.req,
      failure.res,
      '/api/integrations/dingtalk/bridge/events',
    );
    expect(failure.getStatus()).toBe(503);
    expect(failure.getJson()).toMatchObject({ status: 'retry-before-write' });
    expect(prisma.dingTalkInboundEvent.create).not.toHaveBeenCalled();
    expect(prisma.dingTalkUserLink.findUnique).not.toHaveBeenCalled();

    const unavailable = mockHttp(msgBody, {
      'x-involute-dingtalk-corp': 'ding-test-corp',
      'x-involute-dingtalk-timestamp': ts,
      'x-involute-dingtalk-signature': msgSig,
    });
    vi.spyOn(db.dingTalkReceipt, 'upsert').mockRejectedValueOnce(new Error('receipt unavailable'));
    await handleDingTalkBridgeApiRoute({ prisma }, unavailable.req, unavailable.res, '/api/integrations/dingtalk/bridge/events');
    expect(unavailable.getStatus()).toBe(503);
    expect(unavailable.getJson()).toMatchObject({ status: 'retry-before-write', action: 'noop' });
    expect(seenEvents.size).toBe(0);

    const msgHttp = mockHttp(msgBody, {
      'x-involute-dingtalk-corp': 'ding-test-corp',
      'x-involute-dingtalk-timestamp': ts,
      'x-involute-dingtalk-signature': msgSig,
    });
    await handleDingTalkBridgeApiRoute(
      { prisma, appOrigin: 'https://involute.test' },
      msgHttp.req,
      msgHttp.res,
      '/api/integrations/dingtalk/bridge/events',
    );
    expect(msgHttp.getStatus()).toBe(200);
    const json = msgHttp.getJson();
    expect(json.status).toBe('unlinked-user');
    expect(json.action).toBe('reply_a2ui');
    expect(Array.isArray(json.cards)).toBe(true);
    expect(JSON.stringify(json.cards)).toContain('/dingtalk/link?token=');

    // Duplicate delivery -> deduplicated
    const dupHttp = mockHttp(msgBody, {
      'x-involute-dingtalk-corp': 'ding-test-corp',
      'x-involute-dingtalk-timestamp': ts,
      'x-involute-dingtalk-signature': msgSig,
    });
    await handleDingTalkBridgeApiRoute(
      { prisma, appOrigin: 'https://involute.test' },
      dupHttp.req,
      dupHttp.res,
      '/api/integrations/dingtalk/bridge/events',
    );
    expect(dupHttp.getJson()).toMatchObject({ status: 'duplicate', action: 'noop' });
    const where = { installationId: installation.id };
    expect(await db.dingTalkReceipt.findFirst({ where })).toMatchObject({
      id: json.receiptId, phase: 'awaiting', payloadEncrypted: null,
    });
    const delivered = JSON.stringify({ kind: 'delivered', receiptId: json.receiptId });
    const ack = mockHttp(delivered, {
      'x-involute-dingtalk-corp': installation.corpId,
      'x-involute-dingtalk-timestamp': ts,
      'x-involute-dingtalk-signature': signDingTalkBridgeRequest({ secret, timestamp: ts, rawBody: delivered }),
    });
    await handleDingTalkBridgeApiRoute({ prisma }, ack.req, ack.res, '/api/integrations/dingtalk/bridge/events');
    expect(await db.dingTalkReceipt.findFirst({ where })).toMatchObject({ phase: 'completed', availableAt: null });
    await db.dingTalkReceipt.updateMany({ where, data: { phase: 'uncertain' } });
    const late = mockHttp(delivered, ack.req.headers as Record<string, string>);
    await handleDingTalkBridgeApiRoute({ prisma }, late.req, late.res, '/api/integrations/dingtalk/bridge/events');
    expect(await db.dingTalkReceipt.findFirst({ where })).toMatchObject({ phase: 'uncertain' });
    await db.dingTalkReceipt.deleteMany({ where });
    await db.$disconnect();
  });
});
