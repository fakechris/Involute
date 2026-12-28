import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { signSlackToken, verifySlackSignature, verifySlackToken } from './crypto.ts';

describe('Slack HMAC signing & short-lived tokens (unit)', () => {
  it('verifies valid X-Slack-Signature and rejects invalid or stale requests', () => {
    const nowMs = 1_700_000_000_000;
    const ts = String(Math.floor(nowMs / 1000));
    const rawBody = JSON.stringify({ type: 'url_verification', challenge: 'xyz' });
    const sig = `v0=${createHmac('sha256', 'unit-secret').update(`v0:${ts}:${rawBody}`).digest('hex')}`;

    expect(
      verifySlackSignature({ rawBody, timestampHeader: ts, signatureHeader: sig, signingSecret: 'unit-secret', nowMs }),
    ).toBe(true);
    expect(
      verifySlackSignature({ rawBody, timestampHeader: ts, signatureHeader: 'v0=bad', signingSecret: 'unit-secret', nowMs }),
    ).toBe(false);
    expect(
      verifySlackSignature({
        rawBody,
        timestampHeader: String(Math.floor(nowMs / 1000) - 301),
        signatureHeader: sig,
        signingSecret: 'unit-secret',
        nowMs,
      }),
    ).toBe(false);
  });

  it('signs and verifies short-lived tokens and rejects tampering or expiry', () => {
    const nowMs = 1_700_000_000_000;
    const token = signSlackToken({ kind: 'install', userId: 'u1', exp: nowMs + 10_000 }, 'sec');
    expect(verifySlackToken<{ kind: string; userId: string; exp: number }>(token, 'sec', nowMs)).toMatchObject({
      kind: 'install',
      userId: 'u1',
    });
    expect(verifySlackToken(token, 'other', nowMs)).toBeNull();
    expect(verifySlackToken(token, 'sec', nowMs + 10_000)).toBeNull();
    expect(verifySlackToken(`${token}tamper`, 'sec', nowMs)).toBeNull();
  });
});
