import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PrismaClient } from '@prisma/client';

import {
  decryptFeishuPayload,
  verifyFeishuSignature,
  verifyFeishuVerificationToken,
} from './crypto.js';
import {
  handleFeishuCardAction,
  receiveFeishuMessage,
  openFeishuInstallationSecrets,
  type FeishuCardActionPayload,
  type FeishuMessageReceiveEvent,
} from './service.js';

const MAX_FEISHU_BODY_BYTES = 1024 * 1024;

export interface FeishuRouteDeps {
  prisma: PrismaClient;
  appOrigin?: string;
  env?: NodeJS.ProcessEnv;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    total += buf.byteLength;
    if (total > MAX_FEISHU_BODY_BYTES) {
      throw new Error('Request body too large.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function decodeFeishuBody(
  prisma: PrismaClient,
  rawBody: string,
  headers: IncomingMessage['headers'],
): Promise<{ parsed: Record<string, unknown>; installationId?: string; cardVerified?: boolean }> {
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    throw new Error('Invalid JSON payload.');
  }

  // If payload is encrypted (`{ encrypt: "..." }`), try active installations with encryptKey.
  if (typeof body.encrypt === 'string' && body.encrypt.trim()) {
    const installations = await prisma.feishuInstallation.findMany({
      where: { status: 'ACTIVE', encryptKeyEncrypted: { not: null } },
    });
    const ts = typeof headers['x-lark-request-timestamp'] === 'string' ? headers['x-lark-request-timestamp'] : null;
    const nonce = typeof headers['x-lark-request-nonce'] === 'string' ? headers['x-lark-request-nonce'] : null;
    const sig = typeof headers['x-lark-signature'] === 'string' ? headers['x-lark-signature'] : null;

    for (const inst of installations) {
      try {
        const { encryptKey } = openFeishuInstallationSecrets(inst);
        if (!encryptKey) continue;
        if (sig && !verifyFeishuSignature({ timestamp: ts, nonce, encryptKey, rawBody, signature: sig })) {
          continue;
        }
        const decryptedText = decryptFeishuPayload(body.encrypt, encryptKey);
        const decrypted = JSON.parse(decryptedText) as Record<string, unknown>;
        const header = decrypted.header as { app_id?: string } | undefined;
        if (header?.app_id && header.app_id !== inst.appId) continue;
        return { parsed: decrypted, installationId: inst.id, cardVerified: Boolean(sig) };
      } catch {
        // Try next installation key.
      }
    }
    throw new Error('Unable to decrypt Feishu payload with any configured Encrypt Key.');
  }

  // Plaintext payload: if the targeted app configured a verificationToken, verify it.
  const headerObj = (body.header as Record<string, unknown> | undefined) ?? undefined;
  const appId = typeof headerObj?.app_id === 'string' ? headerObj.app_id : null;
  const token =
    (typeof headerObj?.token === 'string' ? headerObj.token : null) ??
    (typeof body.token === 'string' ? body.token : null);

  if (appId) {
    const inst = await prisma.feishuInstallation.findUnique({ where: { appId } });
    if (inst?.verificationTokenEncrypted) {
      const { verificationToken } = openFeishuInstallationSecrets(inst);
      if (!verifyFeishuVerificationToken(token, verificationToken)) {
        throw new Error('Invalid Feishu verification token.');
      }
      if (inst.status === 'ACTIVE') return { parsed: body, installationId: inst.id, cardVerified: true };
    }
  } else if (body.type === 'url_verification' && token) {
    const installations = await prisma.feishuInstallation.findMany({
      where: { status: 'ACTIVE', verificationTokenEncrypted: { not: null } },
    });
    if (installations.length > 0) {
      const matched = installations.some((inst) => {
        try {
          const { verificationToken } = openFeishuInstallationSecrets(inst);
          return verifyFeishuVerificationToken(token, verificationToken);
        } catch {
          return false;
        }
      });
      if (!matched) {
        throw new Error('Invalid Feishu verification token for URL challenge.');
      }
    }
  }

  return { parsed: body };
}

/**
 * Handle Feishu Event Subscription & Interactive Card callbacks:
 * - POST /api/integrations/feishu/events
 * - POST /api/integrations/feishu/cards
 */
export async function handleFeishuApiRoute(
  deps: FeishuRouteDeps,
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<boolean> {
  if (
    pathname !== '/api/integrations/feishu/events' &&
    pathname !== '/api/integrations/feishu/cards'
  ) {
    return false;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return true;
  }

  let rawBody: string;
  try {
    rawBody = await readRawBody(req);
  } catch (error) {
    sendJson(res, 413, { error: error instanceof Error ? error.message : 'Payload too large.' });
    return true;
  }

  let decoded: Record<string, unknown>;
  let installationId: string | undefined;
  let cardVerified = false;
  try {
    const result = await decodeFeishuBody(deps.prisma, rawBody, req.headers);
    decoded = result.parsed;
    installationId = result.installationId;
    cardVerified = result.cardVerified === true;
  } catch (error) {
    sendJson(res, 401, { error: error instanceof Error ? error.message : 'Unauthorized.' });
    return true;
  }

  // Handle Feishu URL verification handshake for both /events and /cards.
  if (decoded.type === 'url_verification' && typeof decoded.challenge === 'string') {
    sendJson(res, 200, { challenge: decoded.challenge });
    return true;
  }

  if (pathname === '/api/integrations/feishu/events') {
    const eventPayload = decoded as FeishuMessageReceiveEvent;
    const eventType = eventPayload.header?.event_type;
    if (eventType === 'im.message.receive_v1') {
      if (!installationId) {
        sendJson(res, 401, { error: 'Message requires a verified installation.' });
        return true;
      }
      const { event_id, app_id } = eventPayload.header ?? {};
      if (typeof event_id !== 'string' || !event_id.trim() || typeof app_id !== 'string' || !app_id.trim()) {
        sendJson(res, 400, { error: 'Missing event or app ID.' });
        return true;
      }
      await receiveFeishuMessage(deps.prisma, eventPayload, installationId, deps.env);
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  // /api/integrations/feishu/cards
  if (!installationId || !cardVerified) {
    sendJson(res, 401, { error: 'Card requires a verified installation.' });
    return true;
  }
  const cardOpts: { appOrigin?: string; env?: NodeJS.ProcessEnv } = {};
  if (deps.appOrigin !== undefined) cardOpts.appOrigin = deps.appOrigin;
  if (deps.env !== undefined) cardOpts.env = deps.env;
  const cardResult = await handleFeishuCardAction(
    deps.prisma,
    decoded as FeishuCardActionPayload,
    installationId,
    cardOpts,
  );
  sendJson(res, 200, formatFeishuCardResponse(decoded as FeishuCardActionPayload, cardResult));
  return true;
}

// Only the v2 callback wraps a replacement card. Message creation still uses the raw card.
export function formatFeishuCardResponse(
  payload: FeishuCardActionPayload,
  result: Awaited<ReturnType<typeof handleFeishuCardAction>>,
) {
  if (!result.card) return result;
  if (payload.schema === '2.0' || payload.event) {
    return { ...result, card: { type: 'raw', data: result.card } };
  }
  return result.card;
}
