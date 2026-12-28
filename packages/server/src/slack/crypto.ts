import { createHmac, timingSafeEqual } from 'node:crypto';

export const SLACK_SIGNATURE_MAX_AGE_SECONDS = 300;
export const SLACK_SIGNATURE_VERSION = 'v0';

export interface VerifySlackSignatureInput {
  rawBody: string;
  timestampHeader: string | null | undefined;
  signatureHeader: string | null | undefined;
  signingSecret: string;
  nowMs?: number;
}

/**
 * Verify Slack's HMAC-SHA256 request signature (`X-Slack-Signature`) and
 * reject replayed requests older than 5 minutes.
 */
export function verifySlackSignature(input: VerifySlackSignatureInput): boolean {
  const { rawBody, timestampHeader, signatureHeader, signingSecret } = input;
  if (!signingSecret || !timestampHeader || !signatureHeader) return false;

  const timestampSeconds = Number(timestampHeader.trim());
  if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) return false;

  const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSeconds - timestampSeconds) > SLACK_SIGNATURE_MAX_AGE_SECONDS) {
    return false;
  }

  const baseString = `${SLACK_SIGNATURE_VERSION}:${timestampHeader.trim()}:${rawBody}`;
  const expected = `${SLACK_SIGNATURE_VERSION}=${createHmac('sha256', signingSecret).update(baseString, 'utf8').digest('hex')}`;
  const provided = signatureHeader.trim();

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Sign a short-lived opaque token (OAuth state or personal Slack link token)
 * with HMAC-SHA256. Payload must carry `exp` (epoch ms).
 */
export function signSlackToken<T extends { exp: number }>(payload: T, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const mac = createHmac('sha256', secret).update(encoded, 'utf8').digest('base64url');
  return `${encoded}.${mac}`;
}

export function verifySlackToken<T extends { exp: number }>(
  token: string | null | undefined,
  secret: string,
  nowMs = Date.now(),
): T | null {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedMac] = parts;
  if (!encoded || !providedMac) return null;

  const expectedMac = createHmac('sha256', secret).update(encoded, 'utf8').digest('base64url');
  const expectedBuf = Buffer.from(expectedMac, 'utf8');
  const providedBuf = Buffer.from(providedMac, 'utf8');
  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.exp !== 'number') return null;
    if (parsed.exp <= nowMs) return null;
    return parsed;
  } catch {
    return null;
  }
}
