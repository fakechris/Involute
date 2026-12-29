import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DingTalkInstallation, PrismaClient } from '@prisma/client';

import { receiveDingTalkMessage } from './receipts.js';
import { verifyDingTalkBridgeSignature } from './bridge-crypto.js';
import {
  handleDingTalkBridgeCardAction,
  handleDingTalkBridgeHeartbeat,

  openDingTalkBridgeSecret,
  recordDingTalkThreadCard,
  type DingTalkBridgeCardActionPayload,
  type DingTalkBridgeCardBoundPayload,
  type DingTalkBridgeHeartbeatPayload,
  type DingTalkBridgeMessagePayload,
} from './bridge-service.js';

const MAX_DINGTALK_BRIDGE_BODY_BYTES = 16 * 1024 * 1024;

export interface DingTalkBridgeRouteDeps {
  prisma: PrismaClient;
  appOrigin?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  fetcher?: typeof fetch | undefined;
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
    if (total > MAX_DINGTALK_BRIDGE_BODY_BYTES) {
      throw new Error('Request body too large.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Handle signed DingTalk DWS bridge HTTP requests (INV-3890):
 * - POST /api/integrations/dingtalk/bridge/events
 */
export async function handleDingTalkBridgeApiRoute(
  deps: DingTalkBridgeRouteDeps,
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<boolean> {
  if (req.method !== 'POST' || pathname !== '/api/integrations/dingtalk/bridge/events') {
    return false;
  }

  let rawBody: string;
  try {
    rawBody = await readRawBody(req);
  } catch (err) {
    sendJson(res, 413, { error: err instanceof Error ? err.message : 'Request body too large.' });
    return true;
  }

  const corpIdHeader = req.headers['x-involute-dingtalk-corp'];
  const timestampHeader = req.headers['x-involute-dingtalk-timestamp'];
  const signatureHeader = req.headers['x-involute-dingtalk-signature'];
  const corpId = typeof corpIdHeader === 'string' ? corpIdHeader.trim() : '';
  const timestamp = typeof timestampHeader === 'string' ? timestampHeader.trim() : '';
  const signature = typeof signatureHeader === 'string' ? signatureHeader.trim() : '';

  if (!corpId || !timestamp || !signature) {
    sendJson(res, 401, { error: 'Missing DingTalk bridge authentication headers.' });
    return true;
  }

  let installation: DingTalkInstallation | null;
  try {
    installation = await deps.prisma.dingTalkInstallation.findUnique({ where: { corpId } });
  } catch {
    // No callback has been dispatched. The bridge retries only message envelopes.
    sendJson(res, 503, { status: 'retry-before-write', action: 'noop' });
    return true;
  }
  if (!installation || installation.status !== 'ACTIVE' || !installation.bridgeSecretEncrypted) {
    sendJson(res, 401, { error: 'DingTalk bridge installation is inactive or unknown.' });
    return true;
  }

  let secret: string;
  try {
    secret = openDingTalkBridgeSecret(installation);
  } catch {
    sendJson(res, 500, { error: 'Unable to open DingTalk bridge secret.' });
    return true;
  }

  if (
    !verifyDingTalkBridgeSignature({
      secret,
      timestamp,
      rawBody,
      signature,
    })
  ) {
    sendJson(res, 401, { error: 'Invalid or expired DingTalk bridge signature.' });
    return true;
  }

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    sendJson(res, 400, { error: 'Invalid JSON payload.' });
    return true;
  }

  const kind = typeof body.kind === 'string' ? body.kind : '';
  if (kind === 'delivered') {
    if (typeof body.receiptId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(body.receiptId)) {
      sendJson(res, 400, { error: 'Invalid delivery receipt.' });
      return true;
    }
    const result = await deps.prisma.dingTalkReceipt.updateMany({
      where: { installationId: installation.id, id: body.receiptId, phase: { in: ['awaiting', 'unconfirmed-delivery'] } },
      data: { phase: 'completed', availableAt: null },
    });
    sendJson(res, 200, { updated: result.count });
    return true;
  }
  if (kind === 'heartbeat') {
    const result = await handleDingTalkBridgeHeartbeat(
      deps.prisma,
      installation,
      body as unknown as DingTalkBridgeHeartbeatPayload,
    );
    sendJson(res, 200, result);
    return true;
  }

  if (kind === 'card_bound') {
    const result = await recordDingTalkThreadCard(
      deps.prisma,
      installation,
      body as unknown as DingTalkBridgeCardBoundPayload,
    );
    sendJson(res, 200, result);
    return true;
  }

  if (kind === 'message') {
    const result = await receiveDingTalkMessage(
      deps.prisma,
      installation,
      body as unknown as DingTalkBridgeMessagePayload,
      {
        appOrigin: deps.appOrigin,
        env: deps.env,
        fetcher: deps.fetcher,
      },
    );
    sendJson(res, result.status === 'retry-before-write' ? 503 : 200, result);
    return true;
  }

  if (kind === 'card_action') {
    const result = await handleDingTalkBridgeCardAction(
      deps.prisma,
      installation,
      body as unknown as DingTalkBridgeCardActionPayload,
      {
        appOrigin: deps.appOrigin,
        env: deps.env,
      },
    );
    sendJson(res, 200, result);
    return true;
  }

  sendJson(res, 400, { error: `Unsupported DingTalk bridge event kind: ${kind || '(empty)'}` });
  return true;
}
