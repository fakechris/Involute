import { createDecipheriv, createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Decrypt a Feishu / Lark encrypted event or card callback payload.
 *
 * Feishu encrypts payloads with AES-256-CBC:
 *   key = SHA-256(encryptKey)
 *   raw = base64_decode(encrypt)
 *   iv = raw[0..16), ciphertext = raw[16..)
 */
export function decryptFeishuPayload(encryptBase64: string, encryptKey: string): string {
  if (!encryptBase64 || !encryptKey) {
    throw new Error('Encrypted payload and encrypt key are required.');
  }
  const key = createHash('sha256').update(encryptKey, 'utf8').digest();
  const raw = Buffer.from(encryptBase64, 'base64');
  if (raw.length <= 16) {
    throw new Error('Encrypted Feishu payload is too short.');
  }
  const iv = raw.subarray(0, 16);
  const ciphertext = raw.subarray(16);
  const decipher = createDecipheriv('aes-256-cbc', key, iv);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Verify Feishu's `X-Lark-Signature` header when an Encrypt Key is configured:
 *   expected = SHA-256(timestamp + nonce + encryptKey + rawBody).hex()
 */
export function verifyFeishuSignature(input: {
  timestamp: string | null | undefined;
  nonce: string | null | undefined;
  encryptKey: string;
  rawBody: string;
  signature: string | null | undefined;
}): boolean {
  const { timestamp, nonce, encryptKey, rawBody, signature } = input;
  if (!timestamp || !nonce || !encryptKey || !signature) return false;
  const expected = createHash('sha256')
    .update(`${timestamp}${nonce}${encryptKey}${rawBody}`, 'utf8')
    .digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(signature.trim().toLowerCase(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

/** Constant-time verification of Feishu's verification token. */
export function verifyFeishuVerificationToken(
  provided: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(expected.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function signFeishuToken<T extends { exp: number }>(payload: T, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const mac = createHmac('sha256', secret).update(encoded, 'utf8').digest('base64url');
  return `${encoded}.${mac}`;
}

export function verifyFeishuToken<T extends { exp: number }>(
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
