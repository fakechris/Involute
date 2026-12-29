import { setTimeout as delay } from 'node:timers/promises';
import { createHmac } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';

import type {
  DwsChatMessage,
  DwsClient,
  DwsDownloadedAttachment,
  DwsResourceRef,
} from './dws.js';

export interface BridgeConfig {
  apiOrigin: string;
  corpId: string;
  bridgeSecret: string;
  botName: string;
  dwsProfile?: string | undefined;
  allowedChatIds: string[];
  historyLimit: number;
  heartbeatIntervalMs: number;
  selfTestPoll: boolean;
  selfTestPollIntervalMs: number;
  fetcher?: typeof fetch;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
}

export interface IncomingDwsEvent {
  eventId: string;
  chatId: string;
  chatType: 'group' | 'direct';
  messageId: string;
  senderOpenDingTalkId: string;
  senderName?: string | undefined;
  text: string;
  forceTrigger?: boolean | undefined;
  quotedMessage?: {
    messageId?: string | undefined;
    sender?: string | undefined;
    senderId?: string | undefined;
    createTime?: string | undefined;
    text?: string | undefined;
  } | undefined;
  forwardMessages?: Array<{
    messageId?: string | undefined;
    sender?: string | undefined;
    senderId?: string | undefined;
    createTime?: string | undefined;
    text?: string | undefined;
  }> | undefined;
  resourceRefs?: DwsResourceRef[] | undefined;
}

export interface ServerBridgeReply {
  receiptId?: string;
  status: string;
  action: 'noop' | 'reply_text' | 'reply_a2ui' | 'update_a2ui';
  text?: string;
  cards?: Array<{
    surfaceId: string;
    summary: string;
    a2uiMessages: Array<Record<string, unknown>>;
    finishDelta?: Array<Record<string, unknown>>;
    fallbackMarkdown?: string;
    issueId?: string;
    expectedRevision?: number;
    rootMessageId?: string;
  }>;
  createdIdentifiers?: string[];
}

export function signBridgePayload(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret)
    .update(`v1:${timestamp}:${rawBody}`, 'utf8')
    .digest('hex');
}

export async function postBridgeEvent<T = Record<string, unknown>>(
  config: BridgeConfig,
  payload: Record<string, unknown>,
): Promise<T> {
  const rawBody = JSON.stringify(payload);
  for (let attempt = 0; ; attempt++) {
    const response = await sendSignedRequest(config, rawBody);
    const text = await response.text();
    if (response.ok) return JSON.parse(text) as T;
    // Only the service can tell us that no business write started. Never replay an ambiguous response.
    if (payload.kind === 'message' && response.status === 503 && attempt < 2) {
      const failure = JSON.parse(text) as { status?: string };
      if (failure?.status === 'retry-before-write') {
        await delay(250 * 2 ** attempt);
        continue;
      }
    }
    throw new Error(`Involute bridge endpoint HTTP ${response.status}: ${text.slice(0, 300)}`);
  }
}

function sendSignedRequest(config: BridgeConfig, rawBody: string): Promise<Response> {
  const fetcher = config.fetcher ?? fetch;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signBridgePayload(config.bridgeSecret, timestamp, rawBody);
  const url = `${config.apiOrigin.replace(/\/$/, '')}/api/integrations/dingtalk/bridge/events`;

  return fetcher(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-involute-dingtalk-corp': config.corpId,
      'x-involute-dingtalk-timestamp': timestamp,
      'x-involute-dingtalk-signature': signature,
    },
    body: rawBody,
  });
}

export function looksLikeBotTrigger(text: string, botName: string): boolean {
  const escaped = botName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (
    new RegExp(`@${escaped}(?:\\b|\\(|\\s|$)`, 'i').test(text) ||
    /@involute(?:\b|\(|\s|$)/i.test(text) ||
    /^\/(?:inv|involute)\b/i.test(text.trim())
  );
}

export function parseFlattenedDwsImEvent(line: string): IncomingDwsEvent | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('{')) return null;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }
  const type = typeof obj.type === 'string' ? obj.type : '';
  if (!type.startsWith('user_im_message_receive_')) return null;

  const eventId = typeof obj.event_id === 'string' ? obj.event_id : '';
  const chatId = typeof obj.conversation_id === 'string' ? obj.conversation_id : '';
  const messageId = typeof obj.message_id === 'string' ? obj.message_id : '';
  const senderOpenDingTalkId =
    typeof obj.sender_open_dingtalk_id === 'string' ? obj.sender_open_dingtalk_id : '';
  if (!eventId || !chatId || !messageId || !senderOpenDingTalkId) return null;

  const chatType: 'group' | 'direct' = type.includes('_o2o') ? 'direct' : 'group';
  const quotedRaw = obj.quoted_message as Record<string, unknown> | undefined;
  const forwardRaw = Array.isArray(obj.forward_messages)
    ? (obj.forward_messages as Array<Record<string, unknown>>)
    : [];

  return {
    eventId,
    chatId,
    chatType,
    messageId,
    senderOpenDingTalkId,
    senderName: typeof obj.sender === 'string' ? obj.sender : undefined,
    text: typeof obj.content === 'string' ? obj.content : '',
    quotedMessage: quotedRaw
      ? {
          messageId: typeof quotedRaw.message_id === 'string' ? quotedRaw.message_id : undefined,
          sender: typeof quotedRaw.sender === 'string' ? quotedRaw.sender : undefined,
          senderId:
            typeof quotedRaw.sender_open_dingtalk_id === 'string'
              ? quotedRaw.sender_open_dingtalk_id
              : undefined,
          createTime: typeof quotedRaw.create_time === 'string' ? quotedRaw.create_time : undefined,
          text: typeof quotedRaw.content === 'string' ? quotedRaw.content : undefined,
        }
      : undefined,
    forwardMessages: forwardRaw.map((m) => ({
      messageId: typeof m.message_id === 'string' ? m.message_id : undefined,
      sender: typeof m.sender === 'string' ? m.sender : undefined,
      senderId:
        typeof m.sender_open_dingtalk_id === 'string' ? m.sender_open_dingtalk_id : undefined,
      createTime: typeof m.create_time === 'string' ? m.create_time : undefined,
      text: typeof m.content === 'string' ? m.content : undefined,
    })),
  };
}

export async function processIncomingDwsMessage(
  config: BridgeConfig,
  dws: DwsClient,
  event: IncomingDwsEvent,
): Promise<ServerBridgeReply> {
  const logger = config.logger ?? console;

  if (config.allowedChatIds.length > 0 && !config.allowedChatIds.includes(event.chatId)) {
    return { status: 'ignored-local-allowlist', action: 'noop' };
  }

  const triggered =
    Boolean(event.forceTrigger) ||
    event.chatType === 'direct' ||
    looksLikeBotTrigger(event.text, config.botName);

  // Pull recent group chat history whenever triggered in a group so the Agent Loop
  // gets full Linear Asks-style conversation context.
  let recentMessages: DwsChatMessage[] = [];
  if (triggered && event.chatType === 'group') {
    try {
      recentMessages = await dws.fetchGroupMessages(event.chatId, config.historyLimit);
    } catch (err) {
      logger.warn('[dingtalk-bridge] Failed to fetch recent group messages:', err);
    }
  }

  // Collect media refs from the triggering message (or matching entry in recentMessages)
  // and quoted message so screenshots sync cleanly into Involute uploads.
  const mediaRefs: Array<{ ref: DwsResourceRef; messageId: string }> = [];
  const pushRefs = (refs: DwsResourceRef[] | undefined, msgId: string) => {
    for (const ref of refs ?? []) {
      if (mediaRefs.length >= 4) break;
      mediaRefs.push({ ref, messageId: msgId });
    }
  };
  pushRefs(event.resourceRefs, event.messageId);
  const matchingRecent = recentMessages.find((m) => m.messageId === event.messageId);
  if (matchingRecent) {
    pushRefs(matchingRecent.resourceRefs, matchingRecent.messageId);
    if (matchingRecent.quotedMessage) {
      pushRefs(
        matchingRecent.quotedMessage.resourceRefs,
        matchingRecent.quotedMessage.messageId,
      );
    }
  }

  // Some delivery events lack the quote ID even though the history entry
  // has it. Only forward the fields used by the bridge, never nested media.
  const quoteId = event.quotedMessage?.messageId?.trim() || matchingRecent?.quotedMessage?.messageId?.trim();
  const attachments: DwsDownloadedAttachment[] = [];
  for (const item of mediaRefs) {
    try {
      const downloaded = await dws.downloadResource(item.ref, item.messageId, event.chatId);
      if (downloaded) attachments.push(downloaded);
    } catch (err) {
      logger.warn('[dingtalk-bridge] Failed to download attachment:', err);
    }
  }

  const reply = await postBridgeEvent<ServerBridgeReply>(config, {
    kind: 'message',
    eventId: event.eventId,
    chatId: event.chatId,
    chatType: event.chatType,
    messageId: event.messageId,
    senderOpenDingTalkId: event.senderOpenDingTalkId,
    senderName: event.senderName,
    text: event.text,
    mentionsBot: triggered,
    forceTrigger: event.forceTrigger,
    quotedMessage: quoteId ? { ...event.quotedMessage, messageId: quoteId } : event.quotedMessage,
    forwardMessages: event.forwardMessages,
    recentMessages: recentMessages.map((m) => ({
      messageId: m.messageId,
      sender: m.sender,
      senderId: m.senderId,
      createTime: m.createTime,
      messageType: m.messageType,
      text: m.text,
    })),
    attachments,
  });

  const target =
    event.chatType === 'group'
      ? { chatId: event.chatId }
      : { openDingTalkId: event.senderOpenDingTalkId };

  if (reply.action === 'reply_a2ui' && reply.cards && reply.cards.length > 0) {
    for (const card of reply.cards) {
      const sent = await dws.sendA2uiCard({
        ...target,
        summary: card.summary,
        a2uiMessages: card.a2uiMessages,
        finishDelta: card.finishDelta,
        fallbackMarkdown: card.fallbackMarkdown,
      });
      if (sent.bizId && card.rootMessageId && card.issueId && card.expectedRevision != null) {
        await postBridgeEvent(config, {
          kind: 'card_bound',
          issueId: card.issueId,
          expectedRevision: card.expectedRevision,
          chatId: event.chatId,
          rootMessageId: card.rootMessageId,
          cardBizId: sent.bizId,
          cardSurfaceId: card.surfaceId,
        }).catch(() => undefined);
      }
    }
  } else if (reply.action === 'reply_text' && reply.text) {
    await dws.sendText({ ...target, text: reply.text });
  }

  if (reply.receiptId && (reply.action === 'reply_text' || reply.action === 'reply_a2ui')) {
    await postBridgeEvent(config, { kind: 'delivered', receiptId: reply.receiptId })
      .catch(() => logger.warn('[dingtalk-bridge] Delivery confirmation pending'));
  }
  return reply;
}

export async function sendBridgeHeartbeat(
  config: BridgeConfig,
  dws: DwsClient,
): Promise<{
  ok: boolean;
  botName?: string;
  allowedChatIds?: string[];
  profileExpiresAt?: string | null;
}> {
  const profileInfo = await dws.getProfileInfo(config.dwsProfile).catch(() => null);
  const res = await postBridgeEvent<{
    ok: boolean;
    botName?: string;
    allowedChatIds?: string[];
  }>(config, {
    kind: 'heartbeat',
    dwsProfile: profileInfo?.profile ?? config.dwsProfile ?? null,
    profileExpiresAt: profileInfo?.refreshExpAt ?? profileInfo?.expiresAt ?? null,
  });
  return {
    ...res,
    profileExpiresAt: profileInfo?.refreshExpAt ?? profileInfo?.expiresAt ?? null,
  };
}

/**
 * Long-running bridge runner supporting both:
 * 1) Real-time `dws event consume` (production mode for Digital Employee / dedicated account)
 * 2) Opt-in `--self-test-poll` mode (for 1-person test group under your own personal DWS profile,
 *    bypassing DWS personal event stream self-loop filtering).
 */
export class DingTalkBridgeRunner {
  private readonly config: BridgeConfig;
  private readonly dws: DwsClient;
  private consumer: ChildProcess | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private readonly seenPollMessageIds = new Set<string>();

  constructor(config: BridgeConfig, dws: DwsClient) {
    this.config = config;
    this.dws = dws;
  }

  async start(): Promise<void> {
    const logger = this.config.logger ?? console;
    this.stopped = false;

    const hb = await sendBridgeHeartbeat(this.config, this.dws);
    if (hb.botName) this.config.botName = hb.botName;
    if (this.config.allowedChatIds.length === 0 && hb.allowedChatIds && hb.allowedChatIds.length > 0) {
      this.config.allowedChatIds = hb.allowedChatIds;
    }
    logger.info(
      `[dingtalk-bridge] Heartbeat OK (bot=${this.config.botName}, allowlist=${
        this.config.allowedChatIds.length > 0 ? this.config.allowedChatIds.join(',') : 'ALL'
      }, tokenExpiry=${hb.profileExpiresAt ?? 'unknown'})`,
    );

    this.heartbeatTimer = setInterval(() => {
      void sendBridgeHeartbeat(this.config, this.dws).catch((err) => {
        logger.warn('[dingtalk-bridge] Heartbeat failed:', err);
      });
    }, this.config.heartbeatIntervalMs);

    if (this.config.selfTestPoll) {
      await this.startSelfTestPoll();
      return;
    }

    this.startEventStream();
  }

  private async startSelfTestPoll(): Promise<void> {
    const logger = this.config.logger ?? console;
    if (this.config.allowedChatIds.length === 0) {
      throw new Error('selfTestPoll mode requires at least one chat ID in DINGTALK_ALLOWED_CHATS.');
    }

    // Seed watermark with existing messages so we never replay old history on startup.
    for (const chatId of this.config.allowedChatIds) {
      const existing = await this.dws.fetchGroupMessages(chatId, 20).catch(() => []);
      for (const m of existing) {
        if (m.messageId) this.seenPollMessageIds.add(m.messageId);
      }
    }
    logger.info(
      `[dingtalk-bridge] Self-test poll active on ${this.config.allowedChatIds.join(', ')} (seeded ${this.seenPollMessageIds.size} existing messages). Send "@${this.config.botName} ..." or "/inv ..." in DingTalk.`,
    );

    const tick = async () => {
      if (this.stopped) return;
      for (const chatId of this.config.allowedChatIds) {
        try {
          const messages = await this.dws.fetchGroupMessages(chatId, 10);
          // Process oldest unseen messages first.
          const unseen = messages
            .filter((m) => m.messageId && !this.seenPollMessageIds.has(m.messageId))
            .reverse();
          for (const m of unseen) {
            this.seenPollMessageIds.add(m.messageId);
            if (!m.text || !looksLikeBotTrigger(m.text, this.config.botName)) continue;
            if (!m.senderId) continue;
            logger.info(`[dingtalk-bridge] Self-test trigger from ${m.sender ?? m.senderId}: ${m.text}`);
            const reply = await processIncomingDwsMessage(this.config, this.dws, {
              eventId: `poll:${m.messageId}`,
              chatId,
              chatType: 'group',
              messageId: m.messageId,
              senderOpenDingTalkId: m.senderId,
              senderName: m.sender,
              text: m.text,
              forceTrigger: true,
              quotedMessage: m.quotedMessage,
              resourceRefs: m.resourceRefs,
            });
            logger.info(`[dingtalk-bridge] Reply status=${reply.status} action=${reply.action}`);
          }
        } catch (err) {
          logger.warn('[dingtalk-bridge] Self-test poll tick failed:', err);
        }
      }
    };

    this.pollTimer = setInterval(() => {
      void tick();
    }, this.config.selfTestPollIntervalMs);
  }

  private startEventStream(): void {
    const logger = this.config.logger ?? console;
    const args =
      this.config.allowedChatIds.length === 1
        ? [
            'event',
            'consume',
            'user_im_message_receive_group',
            '--group',
            this.config.allowedChatIds[0]!,
            '--flatten',
            '--format',
            'ndjson',
          ]
        : [
            'event',
            'consume',
            'user_im_message_receive_group_all',
            'user_im_message_receive_o2o_all',
            'user_card_action_triggered',
            '--flatten',
            '--format',
            'ndjson',
          ];

    const child = this.dws.spawnEventConsumer(args);
    this.consumer = child;

    let buffer = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const parsed = parseFlattenedDwsImEvent(line);
        if (!parsed) continue;
        void processIncomingDwsMessage(this.config, this.dws, parsed).catch((err) => {
          logger.error('[dingtalk-bridge] Failed to handle inbound event:', err);
        });
      }
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) {
        if (line.trim()) logger.info(`[dws] ${line.trim()}`);
      }
    });

    child.on('exit', (code, signal) => {
      logger.warn(`[dingtalk-bridge] dws event consumer exited (code=${code}, signal=${signal})`);
      this.consumer = null;
      if (!this.stopped) {
        setTimeout(() => {
          if (!this.stopped) this.startEventStream();
        }, 5_000);
      }
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.consumer) {
      // Graceful SIGTERM so dws unsubscribes cleanly without leaking server subscriptions.
      this.consumer.kill('SIGTERM');
      this.consumer = null;
    }
  }
}
