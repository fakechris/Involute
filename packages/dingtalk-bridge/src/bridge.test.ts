import { describe, expect, it, vi } from 'vitest';

import {
  looksLikeBotTrigger,
  parseFlattenedDwsImEvent,
  processIncomingDwsMessage,
  postBridgeEvent,
  signBridgePayload,
  type BridgeConfig,
} from './bridge.js';
import { parseDwsJson, serializeA2uiEnvelope, type DwsClient } from './dws.js';

describe('dws helpers', () => {
  it('parses JSON even when macOS objc warnings precede stdout', () => {
    const raw = `objc[123]: Class Foo is implemented in both ...\n{"ok":true,"count":2}`;
    expect(parseDwsJson<{ ok: boolean; count: number }>(raw)).toEqual({ ok: true, count: 2 });
  });

  it('serializes A2UI messages as JSON array of JSON strings', () => {
    const encoded = serializeA2uiEnvelope([{ version: 'v1.0', updateDataModel: { path: '/body' } }]);
    const parsed = JSON.parse(encoded) as string[];
    expect(parsed).toHaveLength(1);
    expect(JSON.parse(parsed[0]!)).toEqual({ version: 'v1.0', updateDataModel: { path: '/body' } });
  });
});

describe('dingtalk bridge event parsing & processing', () => {
  it('detects @botName, @Involute, and /inv triggers', () => {
    expect(looksLikeBotTrigger('@旺财 把上面问题建个 bug', '旺财')).toBe(true);
    expect(looksLikeBotTrigger('@旺财(旺财) 查一下进度', '旺财')).toBe(true);
    expect(looksLikeBotTrigger('/inv 搜索登录问题', '旺财')).toBe(true);
    expect(looksLikeBotTrigger('普通群聊消息', '旺财')).toBe(false);
  });

  it('parses flattened DWS IM events with quoted and forwarded messages', () => {
    const line = JSON.stringify({
      type: 'user_im_message_receive_group',
      event_id: 'evt-100',
      conversation_id: 'cid-test',
      message_id: 'msg-100',
      sender: '宋传胜',
      sender_open_dingtalk_id: 'open-chris',
      content: '@旺财 帮我建单',
      quoted_message: {
        message_id: 'msg-99',
        sender: '同事A',
        content: '登录接口 500',
      },
      forward_messages: [
        { message_id: 'msg-98', sender: '同事B', content: '附带堆栈信息' },
      ],
    });
    const parsed = parseFlattenedDwsImEvent(line);
    expect(parsed).toMatchObject({
      eventId: 'evt-100',
      chatId: 'cid-test',
      chatType: 'group',
      messageId: 'msg-100',
      senderOpenDingTalkId: 'open-chris',
      quotedMessage: { messageId: 'msg-99', text: '登录接口 500' },
    });
    expect(parsed?.forwardMessages).toHaveLength(1);
  });

  it.each([undefined, 'event-quote'])('routes a signed message using history only when the quote ID is absent (%s)', async (quoteId) => {
    const calls: Array<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }> = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const rawBody = String(init?.body ?? '');
      const body = JSON.parse(rawBody) as Record<string, unknown>;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(url), body, headers });

      if (body.kind === 'message') {
        return new Response(
          JSON.stringify({
            status: 'agent-created',
            action: 'reply_a2ui', receiptId: 'receipt',
            cards: [
              {
                surfaceId: 'inv-3890',
                summary: 'INV-3890 登录报错',
                a2uiMessages: [{ version: 'v1.0', createSurface: { surfaceId: 'inv-3890' } }],
                finishDelta: [{ version: 'v1.0', updateDataModel: { surfaceId: 'inv-3890' } }],
                fallbackMarkdown: 'INV-3890',
                issueId: 'issue-1', expectedRevision: 3,
                rootMessageId: 'msg-2',
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true, updated: 1 }), { status: 200 });
    }) as unknown as typeof fetch;

    const dws: DwsClient = {
      getProfileInfo: vi.fn(async () => null),
      fetchGroupMessages: vi.fn(async () => [
        {
          conversationId: 'cid-test',
          quotedMessage: { conversationId: 'cid-test', messageId: 'history-quote', resourceRefs: [] },
          messageId: 'msg-2',
          sender: '宋传胜',
          senderId: 'open-chris',
          text: '@旺财 把上面的报错建个 bug',
        },
        {
          conversationId: 'cid-test',
          messageId: 'msg-1',
          sender: '同事A',
          senderId: 'open-a',
          createTime: '2026-12-29 10:00:00',
          text: '首页登录报错 500',
        },
      ]),
      downloadResource: vi.fn(async () => null),
      sendA2uiCard: vi.fn(async () => ({ bizId: 'biz-card-99', deliveredAs: 'a2ui' as const })),
      sendText: vi.fn(async () => undefined),
      spawnEventConsumer: vi.fn(),
    };

    const config: BridgeConfig = {
      apiOrigin: 'https://involute.test',
      corpId: 'ding-corp-1',
      bridgeSecret: 'inv_dt_test_secret',
      botName: '旺财',
      allowedChatIds: ['cid-test'],
      historyLimit: 15,
      heartbeatIntervalMs: 60_000,
      selfTestPoll: false,
      selfTestPollIntervalMs: 4_000,
      fetcher,
    };

    const reply = await processIncomingDwsMessage(config, dws, {
      eventId: 'evt-2',
      quotedMessage: { messageId: quoteId },
      chatId: 'cid-test',
      chatType: 'group',
      messageId: 'msg-2',
      senderOpenDingTalkId: 'open-chris',
      text: '@旺财 把上面的报错建个 bug',
    });

    expect(reply.action).toBe('reply_a2ui');
    expect(dws.fetchGroupMessages).toHaveBeenCalledWith('cid-test', 15);
    expect(dws.sendA2uiCard).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body).toEqual({ kind: 'delivered', receiptId: 'receipt' });
    expect(calls[0]!.body.kind).toBe('message');
    expect(calls[0]!.body.quotedMessage).toEqual({ messageId: quoteId ?? 'history-quote' });
    expect(Array.isArray(calls[0]!.body.recentMessages)).toBe(true);
    expect((calls[0]!.body.recentMessages as unknown[]).length).toBe(2);

    // Verify HMAC signature header matches server expectation
    const ts = calls[0]!.headers['x-involute-dingtalk-timestamp']!;
    const expectedSig = signBridgePayload('inv_dt_test_secret', ts, JSON.stringify(calls[0]!.body));
    expect(calls[0]!.headers['x-involute-dingtalk-signature']).toBe(expectedSig);

    // Verify card_bound callback was sent with bizId
    expect(calls[1]!.body).toMatchObject({
      kind: 'card_bound',
      issueId: 'issue-1', expectedRevision: 3,
      chatId: 'cid-test',
      rootMessageId: 'msg-2',
      cardBizId: 'biz-card-99',
      cardSurfaceId: 'inv-3890',
    });
  });
  it('retries only explicitly safe messages and stops after three signed attempts', async () => {
    const retry = () => new Response(JSON.stringify({ status: 'retry-before-write' }), { status: 503 });
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => retry());
    const config = {
      apiOrigin: 'https://bridge.example.test', corpId: 'corp', bridgeSecret: 'test', botName: 'test',
      historyLimit: 5, allowedChatIds: [], heartbeatIntervalMs: 60_000, selfTestPoll: false, selfTestPollIntervalMs: 4000, fetcher,
    };
    const payload = { kind: 'message', eventId: 'evt-1' };
    await expect(postBridgeEvent(config, payload)).rejects.toThrow('503');
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [, init] of fetcher.mock.calls) {
      expect(init?.body).toBe(JSON.stringify(payload));
      const headers = init!.headers as Record<string, string>;
      expect(headers['x-involute-dingtalk-signature']).toBe(
        signBridgePayload(config.bridgeSecret, headers['x-involute-dingtalk-timestamp']!, String(init?.body)),
      );
    }
    fetcher.mockClear();
    await expect(postBridgeEvent(config, { kind: 'card_action' })).rejects.toThrow('503');
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockClear().mockRejectedValueOnce(new Error('unknown outcome'));
    await expect(postBridgeEvent(config, payload)).rejects.toThrow('unknown outcome');
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockClear().mockResolvedValueOnce(retry()).mockResolvedValueOnce(new Response('{"status":"done"}'));
    expect(await postBridgeEvent(config, payload)).toEqual({ status: 'done' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

});
