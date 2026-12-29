import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PrismaClient } from '@prisma/client';
import { openSecret, sealSecret } from '../secret-box.js';
import { FeishuBotClient } from './bot-client.js';
import {
  buildFeishuHelpCard,
  buildFeishuLinkAccountCard,
  buildFeishuWorkCard,
} from './cards.js';
import {
  decryptFeishuPayload,
  signFeishuToken,
  verifyFeishuSignature,
  verifyFeishuToken,
  verifyFeishuVerificationToken,
} from './crypto.js';
import { formatFeishuCardResponse, handleFeishuApiRoute } from './routes.js';
import { consumeFeishuMessage, parseFeishuMessageContent, stripFeishuMentionPlaceholders } from './service.js';

afterEach(() => { vi.unstubAllEnvs(); });

function encryptForFeishu(plaintext: string, encryptKey: string): string {
  const key = createHash('sha256').update(encryptKey, 'utf8').digest();
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, encrypted]).toString('base64');
}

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

describe('feishu crypto', () => {
  it('decrypts AES-256-CBC payloads encrypted with SHA-256(encryptKey)', () => {
    const key = 'test-feishu-encrypt-key';
    const plaintext = JSON.stringify({ type: 'url_verification', challenge: 'abc-123' });
    const ciphertext = encryptForFeishu(plaintext, key);
    expect(decryptFeishuPayload(ciphertext, key)).toBe(plaintext);
  });

  it('verifies X-Lark-Signature and verification tokens in constant time', () => {
    const rawBody = '{"encrypt":"xyz"}';
    const sig = createHash('sha256')
      .update('1700000000nonce-1secret-key' + rawBody, 'utf8')
      .digest('hex');

    expect(
      verifyFeishuSignature({
        timestamp: '1700000000',
        nonce: 'nonce-1',
        encryptKey: 'secret-key',
        rawBody,
        signature: sig,
      }),
    ).toBe(true);
    expect(
      verifyFeishuSignature({
        timestamp: '1700000000',
        nonce: 'nonce-1',
        encryptKey: 'wrong-key',
        rawBody,
        signature: sig,
      }),
    ).toBe(false);
    expect(verifyFeishuVerificationToken('tok-abc', 'tok-abc')).toBe(true);
    expect(verifyFeishuVerificationToken('tok-abc', 'tok-xyz')).toBe(false);
  });

  it('signs and verifies short-lived personal link tokens', () => {
    const now = 1_700_000_000_000;
    const token = signFeishuToken({ kind: 'feishu-link', openId: 'ou_1', exp: now + 60_000 }, 's3cr3t');
    expect(verifyFeishuToken<{ openId: string; exp: number }>(token, 's3cr3t', now + 1000)?.openId).toBe('ou_1');
    expect(verifyFeishuToken(token, 's3cr3t', now + 120_000)).toBeNull();
    expect(verifyFeishuToken(token, 'wrong', now + 1000)).toBeNull();
  });
});

describe('feishu message parser & cards', () => {
  it('strips @_user_N mention placeholders and parses text, image, file, and post messages', () => {
    expect(stripFeishuMentionPlaceholders('@_user_1  帮我建一个 bug  @_user_2')).toBe('帮我建一个 bug');

    expect(
      parseFeishuMessageContent('text', JSON.stringify({ text: '@_user_1 修复登录按钮' })),
    ).toEqual({ text: '修复登录按钮', resources: [] });

    expect(
      parseFeishuMessageContent('image', JSON.stringify({ image_key: 'img_v3_12345678' })),
    ).toEqual({
      text: '',
      resources: [{ type: 'image', fileKey: 'img_v3_12345678', filename: 'feishu-image-12345678.png' }],
    });

    expect(
      parseFeishuMessageContent('file', JSON.stringify({ file_key: 'file_v3_abcd', file_name: 'report.pdf' })),
    ).toEqual({
      text: '',
      resources: [{ type: 'file', fileKey: 'file_v3_abcd', filename: 'report.pdf' }],
    });

    const post = parseFeishuMessageContent(
      'post',
      JSON.stringify({
        zh_cn: {
          title: '报错截图',
          content: [
            [{ tag: 'text', text: '@_user_1 见下图' }],
            [{ tag: 'img', image_key: 'img_v3_87654321' }],
          ],
        },
      }),
    );
    expect(post.text).toBe('报错截图\n见下图');
    expect(post.resources).toHaveLength(1);
    expect(post.resources[0]?.fileKey).toBe('img_v3_87654321');
  });

  it('builds Feishu interactive cards for link onboarding, help, and created work', () => {
    const linkCard = buildFeishuLinkAccountCard({ appName: 'Involute', linkUrl: 'https://inv.test/feishu/link?token=t' });
    expect(JSON.stringify(linkCard)).toContain('https://inv.test/feishu/link?token=t');

    const helpCard = buildFeishuHelpCard({ appName: 'Involute' });
    expect(JSON.stringify(helpCard)).toContain('@Involute');

    const workCard = buildFeishuWorkCard({
      issue: {
        id: 'issue-1', revision: 7,
        identifier: 'INV-999',
        title: '修复飞书回调',
        priority: 2,
        commitmentStatus: 'CANDIDATE',
      },
      statusName: 'Triage',
      isBug: false,
      parentIdentifier: 'INV-79',
      assigneeName: null,
      appOrigin: 'https://inv.test',
      installationId: 'inst-1',
    });
    const serialized = JSON.stringify(workCard);
    expect(serialized).toContain('INV-999');
    expect(serialized).toContain('feishu_set_priority');
    expect(serialized).toContain('feishu_cancel_linked_work');
    expect(serialized.match(/"expectedRevision":7/g)).toHaveLength(3);
    expect(serialized).toContain('拒绝候选');
  });
});

describe('FeishuBotClient & routes', () => {
  it('fetches tenant_access_token once and calls getBotInfo and replyMessage', async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      const s = String(url);
      if (s.includes('tenant_access_token')) {
        return new Response(JSON.stringify({ code: 0, tenant_access_token: 't-token', expire: 7200 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (s.includes('/bot/v3/info')) {
        return new Response(JSON.stringify({ code: 0, bot: { app_name: 'Involute Bot', open_id: 'ou_bot_1' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (s.includes('/reply')) {
        return new Response(JSON.stringify({ code: 0, data: { message_id: 'om_reply_1' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const client = new FeishuBotClient({
      appId: 'cli_123',
      appSecret: 'sec_456',
      domain: 'larksuite.com',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const info = await client.getBotInfo();
    expect(info).toEqual({ appName: 'Involute Bot', openId: 'ou_bot_1' });

    const reply = await client.replyMessage({
      messageId: 'om_orig',
      msgType: 'text',
      content: { text: 'hello' },
    });
    expect(reply).toEqual({ messageId: 'om_reply_1' });
    // Token cached across both calls: 1 token call + 2 API calls = 3 fetches total.
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('wraps replacement card data only for v2 callbacks and preserves toast-only errors', () => {
    const card = { elements: [{ value: { expectedRevision: 8 } }] };
    const toast = { type: 'success' as const, content: 'updated' };
    expect(formatFeishuCardResponse({ schema: '2.0', event: {} }, { toast, card })).toEqual({
      toast, card: { type: 'raw', data: card },
    });
    expect(formatFeishuCardResponse({ open_id: 'reporter' }, { toast, card })).toEqual(card);
    const error = { toast: { type: 'error' as const, content: 'stale' } };
    expect(formatFeishuCardResponse({ schema: '2.0' }, error)).toEqual(error);
  });

  it('requires card verification for the same application before resolving the operator', async () => {
    vi.stubEnv('INVOLUTE_SECRET_KEY', 'test-key');
    const app = {
      id: 'installation', appId: 'app-1', status: 'ACTIVE',
      appSecretEncrypted: sealSecret('secret'), verificationTokenEncrypted: sealSecret('verify'),
    };
    const findUnique = vi.fn(async () => null);
    const prisma = {
      feishuInstallation: { findUnique: async () => app },
      feishuUserLink: { findUnique },
    } as unknown as PrismaClient;
    const deliver = async (header: object, installationId: string) => {
      const http = mockHttp(JSON.stringify({
        header, event: { operator: { open_id: 'reporter' }, action: { value: {
          action: 'feishu_set_priority', priority: 2, issueId: randomUUID(), installationId, expectedRevision: 5,
        } } },
      }));
      await handleFeishuApiRoute({ prisma }, http.req, http.res, '/api/integrations/feishu/cards');
      return http;
    };
    expect((await deliver({}, app.id)).getStatus()).toBe(401);
    expect((await deliver({ app_id: app.appId }, app.id)).getStatus()).toBe(401);
    const verified = { app_id: app.appId, token: 'verify' };
    expect((await deliver(verified, 'other')).getJson()).toMatchObject({ toast: { type: 'error' } });
    expect(findUnique).not.toHaveBeenCalled();
    expect((await deliver(verified, app.id)).getStatus()).toBe(200);
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('requires a valid signature on encrypted card actions', async () => {
    vi.stubEnv('INVOLUTE_SECRET_KEY', 'test-key');
    const app = {
      id: 'installation', appId: 'app-1', status: 'ACTIVE',
      appSecretEncrypted: sealSecret('secret'), encryptKeyEncrypted: sealSecret('key'),
    };
    const prisma = { feishuInstallation: { findMany: async () => [app] } } as unknown as PrismaClient;
    const body = JSON.stringify({ encrypt: encryptForFeishu(JSON.stringify({ header: { app_id: app.appId } }), 'key') });
    const signature = createHash('sha256').update('1700000000noncekey' + body, 'utf8').digest('hex');
    for (const sig of ['', 'invalid', signature]) {
      const http = mockHttp(body, {
        'x-lark-request-timestamp': '1700000000', 'x-lark-request-nonce': 'nonce', 'x-lark-signature': sig,
      });
      await handleFeishuApiRoute({ prisma }, http.req, http.res, '/api/integrations/feishu/cards');
      expect(http.getStatus()).toBe(sig === signature ? 200 : 401);
    }
  });

  it('waits for a receipt before acknowledging even when processing runs in the background', async () => {
    const create = vi.fn()
      .mockRejectedValueOnce(new Error('receipt unavailable'))
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(Object.assign(new Error('duplicate'), { code: 'P2002', meta: { target: ['eventId'] } }));
    vi.stubEnv('INVOLUTE_SECRET_KEY', 'test-key');
    const findUnique = vi.fn(async () => ({
      id: 'installation', status: 'ACTIVE',
      appSecretEncrypted: sealSecret('secret'), verificationTokenEncrypted: sealSecret('verify'),
    }));
    const prisma = {
      feishuInstallation: { findUnique },
      feishuInboundEvent: { create },
    } as unknown as Parameters<typeof handleFeishuApiRoute>[0]['prisma'];
    async function deliver() {
      const http = mockHttp(JSON.stringify({
        header: { app_id: 'app-1', event_id: 'event-1', event_type: 'im.message.receive_v1', token: 'verify' },
        event: { message: { message_id: 'm', chat_id: 'c' }, sender: { sender_id: { open_id: 'u' } } },
      }));
      await handleFeishuApiRoute({ prisma, env: { INVOLUTE_SECRET_KEY: 'test-key' } }, http.req, http.res, '/api/integrations/feishu/events');
      return http.getStatus();
    }
    await expect(deliver()).rejects.toThrow('receipt unavailable');
    expect(findUnique).toHaveBeenCalledTimes(1); // Verification only.
    expect(await deliver()).toBe(200);
    expect(await deliver()).toBe(200);
    expect(findUnique).toHaveBeenCalledTimes(3); // HTTP requests only verify the installation.
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('refuses unverified plaintext, a mismatched encrypted app and missing identifiers before queuing', async () => {
    vi.stubEnv('INVOLUTE_SECRET_KEY', 'test-key');
    const create = vi.fn();
    const app = {
      id: 'installation', appId: 'app-1', status: 'ACTIVE',
      appSecretEncrypted: sealSecret('secret'), encryptKeyEncrypted: sealSecret('key'),
    };
    const prisma = {
      feishuInstallation: { findUnique: async () => app, findMany: async () => [app] },
      feishuInboundEvent: { create },
    } as unknown as PrismaClient;
    const deliver = async (appId: string, eventId: string, encrypted: boolean) => {
      const body = JSON.stringify({ header: { app_id: appId, event_id: eventId, event_type: 'im.message.receive_v1' } });
      const http = mockHttp(encrypted ? JSON.stringify({ encrypt: encryptForFeishu(body, 'key') }) : body);
      await handleFeishuApiRoute({ prisma }, http.req, http.res, '/api/integrations/feishu/events');
      return http.getStatus();
    };
    expect(await deliver('app-1', 'event', false)).toBe(401);
    expect(await deliver('app-2', 'event', true)).toBe(401);
    expect(await deliver('app-1', ' ', true)).toBe(400);
    expect(create).not.toHaveBeenCalled();
    expect(await deliver('app-1', 'event', true)).toBe(200);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('retries a transient permission read before entering the thread write phase', async () => {
    vi.stubEnv('INVOLUTE_SECRET_KEY', 'test-key');
    const updateMany = vi.fn(async (_args: { data: { phase: string } }) => ({ count: 1 }));
    const event = {
      message: { message_id: 'm', chat_id: 'c', root_id: 'root', message_type: 'text', content: '{"text":"hello"}' },
      sender: { sender_id: { open_id: 'u' } },
    };
    const findUnique = vi.fn().mockRejectedValueOnce(new Error('temporary read failure'));
    const installation = { id: 'install', status: 'ACTIVE', appId: 'app', appSecretEncrypted: sealSecret('secret') };
    const prisma = {
      feishuInboundEvent: {
        findFirst: async () => ({
          id: 'row', attempt: 0, phase: 'queued', feishuAppId: 'app', eventId: 'event',
          payloadEncrypted: sealSecret(JSON.stringify({ eventId: 'event', appId: 'app', installationId: 'install', event })),
        }),
        updateMany,
      },
      feishuInstallation: { findUnique: async () => installation },
      feishuThreadLink: { findFirst: async () => ({ issue: { id: 'work' } }) },
      feishuUserLink: { findUnique: async () => ({ user: { globalRole: 'ADMIN' }, installation }) },
      issue: { findUnique },
    } as unknown as PrismaClient;
    const fetcher = vi.fn();
    await consumeFeishuMessage(prisma, { fetcher });
    expect(findUnique).toHaveBeenCalledOnce();
    expect(fetcher).not.toHaveBeenCalled();
    expect(updateMany.mock.calls.map(([args]) => args.data.phase)).toEqual(['reading', 'queued']);
  });

  it('recovers an encrypted event after restart and never repeats an uncertain reply', async () => {
    const prisma = new PrismaClient();
    const appId = 'test_queue_app';
    const eventId = 'test_queue_event';
    vi.stubEnv('INVOLUTE_SECRET_KEY', 'local-test-secret');
    const fetcher = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('tenant_access_token')) {
        return new Response(JSON.stringify({ code: 0, tenant_access_token: 'tenant' }));
      }
      throw new Error('reply response lost');
    });
    try {
      await prisma.feishuInstallation.create({
        data: { appId, appName: 'Test', appSecretEncrypted: sealSecret('secret'), verificationTokenEncrypted: sealSecret('verify') },
      });
      const deliver = async () => {
        const http = mockHttp(JSON.stringify({
          header: { app_id: appId, event_id: eventId, event_type: 'im.message.receive_v1', token: 'verify' },
          event: { message: { message_id: 'm', chat_id: 'c', chat_type: 'p2p' }, sender: { sender_id: { open_id: 'u' } } },
        }));
        await handleFeishuApiRoute({ prisma }, http.req, http.res, '/api/integrations/feishu/events');
        expect(http.getStatus()).toBe(200);
      };
      await deliver();
      await deliver();
      const receipt = () => prisma.feishuInboundEvent.findUniqueOrThrow({ where: { eventId } });
      const saved = await receipt();
      expect(saved.phase).toBe('queued');
      expect(openSecret(saved.payloadEncrypted!)).not.toContain('verify');
      const read = vi.spyOn(prisma.feishuThreadLink, 'findFirst').mockRejectedValueOnce(new Error('read failure'));
      try {
        await consumeFeishuMessage(prisma, { fetcher });
      } finally {
        read.mockRestore();
      }
      expect(await receipt()).toMatchObject({ phase: 'queued', attempt: 1 });
      expect(fetcher).not.toHaveBeenCalled();
      await prisma.feishuInboundEvent.update({ where: { eventId }, data: { phase: 'reading', availableAt: new Date(0) } });
      await Promise.all([consumeFeishuMessage(prisma, { fetcher }), consumeFeishuMessage(prisma, { fetcher })]);
      expect(await receipt()).toMatchObject({ phase: 'uncertain', attempt: 2, payloadEncrypted: null, availableAt: null });
      expect(fetcher).toHaveBeenCalledTimes(2);
      await deliver();
      expect(await consumeFeishuMessage(prisma, { fetcher })).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      await prisma.feishuInboundEvent.deleteMany({ where: { eventId } });
      await prisma.feishuInstallation.deleteMany({ where: { appId } });
      await prisma.$disconnect();
    }
  });

  it('answers url_verification handshake on /api/integrations/feishu/events', async () => {
    const mockPrisma = {
      feishuInstallation: {
        findMany: vi.fn(async () => []),
      },
    } as unknown as Parameters<typeof handleFeishuApiRoute>[0]['prisma'];

    const http = mockHttp(JSON.stringify({ type: 'url_verification', challenge: 'chal-777', token: 'v-tok' }));
    const handled = await handleFeishuApiRoute(
      { prisma: mockPrisma },
      http.req,
      http.res,
      '/api/integrations/feishu/events',
    );
    expect(handled).toBe(true);
    expect(http.getStatus()).toBe(200);
    expect(http.getJson()).toEqual({ challenge: 'chal-777' });
  });
});
