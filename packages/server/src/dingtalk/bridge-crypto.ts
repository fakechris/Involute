import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const DEFAULT_REPLAY_WINDOW_MS = 5 * 60_000;

/**
 * Generate a high-entropy shared HMAC secret for a DingTalk DWS bridge installation.
 */
export function generateDingTalkBridgeSecret(): string {
  return `inv_dt_${randomBytes(32).toString('base64url')}`;
}

/**
 * Compute HMAC-SHA256 hex signature over `v1:${timestamp}:${rawBody}`.
 */
export function signDingTalkBridgeRequest(input: {
  secret: string;
  timestamp: string;
  rawBody: string;
}): string {
  return createHmac('sha256', input.secret)
    .update(`v1:${input.timestamp}:${input.rawBody}`, 'utf8')
    .digest('hex');
}

/**
 * Constant-time verification of a DingTalk bridge HTTP request signature
 * with a ±5 minute replay window.
 */
export function verifyDingTalkBridgeSignature(input: {
  secret: string;
  timestamp: string | null | undefined;
  rawBody: string;
  signature: string | null | undefined;
  nowMs?: number;
  replayWindowMs?: number;
}): boolean {
  const { secret, timestamp, rawBody, signature } = input;
  if (!secret || !timestamp || !signature) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || tsNum <= 0) return false;

  const nowMs = input.nowMs ?? Date.now();
  const windowMs = input.replayWindowMs ?? DEFAULT_REPLAY_WINDOW_MS;
  // Accept either Unix seconds or milliseconds for ergonomics.
  const tsMs = tsNum > 1e12 ? tsNum : tsNum * 1000;
  if (Math.abs(nowMs - tsMs) > windowMs) return false;

  const expected = signDingTalkBridgeRequest({ secret, timestamp, rawBody });
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Sign a short-lived HMAC-SHA256 token for explicit personal DingTalk linking.
 */
export function signDingTalkToken(payload: Record<string, unknown>, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

/**
 * Verify and decode a token produced by `signDingTalkToken`.
 */
export function verifyDingTalkToken<T extends Record<string, unknown>>(
  token: string,
  secret: string,
): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expected = createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
    if (typeof parsed.exp === 'number' && Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
