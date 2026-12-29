import { FeishuError, feishuApiBase } from './client.js';

export type FeishuFetcher = typeof fetch;

const FEISHU_BOT_TIMEOUT_MS = 15_000;

export interface FeishuBotClientOptions {
  appId: string;
  appSecret: string;
  domain?: string | null;
  fetchImpl?: FeishuFetcher;
}

export interface FeishuBotInfo {
  appName: string;
  openId: string | null;
}

interface FeishuApiEnvelope<T = unknown> {
  code?: number;
  msg?: string;
  data?: T;
  bot?: {
    app_name?: string;
    open_id?: string;
  };
  tenant_access_token?: string;
  expire?: number;
}

/**
 * Feishu / Lark Bot IM v1 & Bot v3 API client with short-lived tenant_access_token caching.
 * Works for both Feishu (`feishu.cn`) and Lark (`larksuite.com`).
 */
export class FeishuBotClient {
  private readonly appId: string;
  private readonly appSecret: string;
  private readonly apiBase: string;
  private readonly fetchImpl: FeishuFetcher;
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor(options: FeishuBotClientOptions) {
    this.appId = options.appId;
    this.appSecret = options.appSecret;
    this.apiBase = feishuApiBase(options.domain);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }

    const res = await this.fetchImpl(
      `${this.apiBase}/open-apis/auth/v3/tenant_access_token/internal`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        signal: AbortSignal.timeout(FEISHU_BOT_TIMEOUT_MS),
        body: JSON.stringify({ app_id: this.appId, app_secret: this.appSecret }),
      },
    );
    const body = (await res.json().catch(() => ({}))) as FeishuApiEnvelope;
    if (!res.ok || (body.code !== undefined && body.code !== 0) || !body.tenant_access_token) {
      throw new FeishuError(
        `Feishu tenant_access_token failed${body.msg ? `: ${body.msg}` : ` (HTTP ${res.status})`}.`,
        body.code,
      );
    }

    const ttlMs = Math.max(60, Math.min((body.expire ?? 7200) - 120, 600)) * 1000;
    this.accessToken = body.tenant_access_token;
    this.tokenExpiresAt = Date.now() + ttlMs;
    return this.accessToken;
  }

  private async requestJson<T>(
    path: string,
    init: { method: string; body?: unknown; beforeSend?: (() => Promise<void>) | undefined },
  ): Promise<FeishuApiEnvelope<T>> {
    const token = await this.getAccessToken();
    await init.beforeSend?.();
    const res = await this.fetchImpl(`${this.apiBase}${path}`, {
      method: init.method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body !== undefined ? { 'content-type': 'application/json; charset=utf-8' } : {}),
      },
      signal: AbortSignal.timeout(FEISHU_BOT_TIMEOUT_MS),
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    const parsed = (await res.json().catch(() => ({}))) as FeishuApiEnvelope<T>;
    if (!res.ok || (parsed.code !== undefined && parsed.code !== 0)) {
      throw new FeishuError(
        `Feishu API ${path} failed${parsed.msg ? `: ${parsed.msg}` : ` (HTTP ${res.status})`}.`,
        parsed.code,
      );
    }
    return parsed;
  }

  /** Verify credentials and inspect the bot's display name and open_id. */
  async getBotInfo(): Promise<FeishuBotInfo> {
    const envelope = await this.requestJson('/open-apis/bot/v3/info', { method: 'GET' });
    const appName = envelope.bot?.app_name?.trim() || this.appId;
    const openId = envelope.bot?.open_id?.trim() || null;
    return { appName, openId };
  }

  async uploadReplyImage(image: Blob, authorize: () => Promise<void>) {
    const form = new FormData();
    form.append('image_type', 'message');
    form.append('image', image, image.type === 'image/png' ? 'image.png' : 'image.jpg');
    const token = await this.getAccessToken();
    await authorize();
    const response = await this.fetchImpl(this.apiBase + '/open-apis/im/v1/images', {
      method: 'POST', headers: { authorization: 'Bearer ' + token }, body: form,
      signal: AbortSignal.timeout(FEISHU_BOT_TIMEOUT_MS),
    });
    const result = await response.json() as FeishuApiEnvelope<{ image_key: string }>;
    if (!response.ok || result.code !== 0 || !result.data?.image_key) throw new Error('Image upload failed');
    return result.data.image_key;
  }

  /** Reply to a specific message in a chat or thread. */
  async replyMessage(input: {
    messageId: string;
    msgType: 'text' | 'interactive' | 'post';
    uuid?: string;
    beforeSend?: () => Promise<void>;
    content: Record<string, unknown>;
    replyInThread?: boolean;
  }): Promise<{ messageId: string | null }> {
    const envelope = await this.requestJson<{ message_id?: string }>(
      `/open-apis/im/v1/messages/${encodeURIComponent(input.messageId)}/reply`,
      {
        method: 'POST',
        beforeSend: input.beforeSend,
        body: {
          ...(input.uuid ? { uuid: input.uuid } : {}),
          msg_type: input.msgType,
          content: JSON.stringify(input.content),
          ...(input.replyInThread ? { reply_in_thread: true } : {}),
        },
      },
    );
    return { messageId: envelope.data?.message_id ?? null };
  }

  /** Send a message to a chat_id or open_id. */
  async sendMessage(input: {
    receiveIdType: 'chat_id' | 'open_id';
    receiveId: string;
    msgType: 'text' | 'interactive';
    content: Record<string, unknown>;
  }): Promise<{ messageId: string | null }> {
    const envelope = await this.requestJson<{ message_id?: string }>(
      `/open-apis/im/v1/messages?receive_id_type=${encodeURIComponent(input.receiveIdType)}`,
      {
        method: 'POST',
        body: {
          receive_id: input.receiveId,
          msg_type: input.msgType,
          content: JSON.stringify(input.content),
        },
      },
    );
    return { messageId: envelope.data?.message_id ?? null };
  }

  /** Update an existing interactive card message in place. */
  async patchMessage(messageId: string, card: Record<string, unknown>): Promise<void> {
    await this.requestJson(`/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`, {
      method: 'PATCH',
      body: { content: JSON.stringify(card) },
    });
  }

  /** Download an image or file resource attached to a user message. */
  async getMessageResource(input: {
    messageId: string;
    fileKey: string;
    type: 'image' | 'file';
  }): Promise<{ buffer: Buffer; mimeType: string }> {
    const token = await this.getAccessToken();
    const res = await this.fetchImpl(
      `${this.apiBase}/open-apis/im/v1/messages/${encodeURIComponent(input.messageId)}/resources/${encodeURIComponent(input.fileKey)}?type=${encodeURIComponent(input.type)}`,
      {
        method: 'GET',
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(FEISHU_BOT_TIMEOUT_MS),
      },
    );
    if (!res.ok) {
      throw new FeishuError(`Feishu resource download failed (HTTP ${res.status}).`);
    }
    const contentType = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (contentType === 'application/json') {
      const err = (await res.json().catch(() => ({}))) as FeishuApiEnvelope;
      throw new FeishuError(`Feishu resource download error: ${err.msg ?? 'unknown error'}`, err.code);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      buffer: buf,
      mimeType: contentType || (input.type === 'image' ? 'image/png' : 'application/octet-stream'),
    };
  }
}
