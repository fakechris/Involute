import type { PrismaClient } from '@prisma/client';
import { PrismaClient as PrismaClientConstructor } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { loadProjectEnvironment } from '../prisma/env.ts';
import { startServer, type StartedServer } from './index.ts';
import { RateLimitControl, RateLimitUsage } from './rate-limit.ts';
import { RATE_LIMIT_SETTINGS_ID, loadRateLimitOverride, rateLimitDiagnostics } from './rate-limit-settings.ts';

loadProjectEnvironment();
const prisma = new PrismaClientConstructor() as PrismaClient;

// INV-2406: a session the limiter refused learned only that its save failed;
// the limits lived in two environment variables and nobody could see who had
// used the allowance.
describe('rate limits an administrator can see and change (INV-2406)', () => {
  let server: StartedServer | undefined;

  beforeAll(async () => {
    await prisma.$connect();
  });
  afterEach(async () => {
    await server?.stop();
    server = undefined;
    await prisma.rateLimitSettings.deleteMany({ where: { id: RATE_LIMIT_SETTINGS_ID } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function graphql(token: string, query: string, operation?: string) {
    const response = await fetch(`${server!.url}/graphql`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...(operation ? { 'x-involute-operation': operation } : {}),
      },
      body: JSON.stringify({ query }),
    });
    return { status: response.status, body: response.status === 200 ? ((await response.json()) as { data?: any; errors?: Array<{ message: string }> }) : null };
  }

  it('counts accepted and refused requests per identity and operation, over the asked minutes', () => {
    const usage = new RateLimitUsage();
    const t0 = 10 * 60_000;
    usage.record('sess:aaaa', 'BoardColumnIssues', true, t0);
    usage.record('sess:aaaa', 'BoardColumnIssues', false, t0 + 1_000);
    usage.record('sess:aaaa', 'IssueUpdate', false, t0 + 61_000);
    usage.record('tok:bbbb', 'MCP', true, t0 + 62_000);
    usage.record('sess:aaaa', 'Old', true, t0 - 30 * 60_000);
    usage.nameIdentity('sess:aaaa', 'Chris <chris@example.com>');

    const snapshot = usage.snapshot(2, t0 + 62_000);
    expect(snapshot.timeline).toEqual([
      { at: new Date(t0), accepted: 1, refused: 1 },
      { at: new Date(t0 + 60_000), accepted: 1, refused: 1 },
    ]);
    expect(snapshot.identities[0]).toMatchObject({
      key: 'sess:aaaa',
      label: 'Chris <chris@example.com>',
      accepted: 1,
      refused: 2,
      lastRefusedAt: new Date(t0 + 61_000),
      operations: [{ name: 'BoardColumnIssues', accepted: 1, refused: 1 }, { name: 'IssueUpdate', accepted: 0, refused: 1 }],
    });
    expect(snapshot.identities[1]).toMatchObject({ key: 'tok:bbbb', label: null, accepted: 1, refused: 0 });
  });

  it('applies a saved override at once, field by field over the environment', () => {
    const control = new RateLimitControl({ enabled: true, burst: 3, refillPerMinute: 0 });
    control.applyOverride({ burst: 5, refillPerMinute: null });
    const allowed = Array.from({ length: 6 }, () => control.take('tok:x', 'Q', 0).allowed);
    expect(allowed).toEqual([true, true, true, true, true, false]);
    const diagnostics = rateLimitDiagnostics(control, 15, 0);
    expect(diagnostics).toMatchObject({ burst: 5, refillPerMinute: 0, defaultBurst: 3, savedBurst: 5, savedRefillPerMinute: null });
    expect(diagnostics.identities[0]).toMatchObject({ kind: 'TOKEN', keyPrefix: 'x', accepted: 5, refused: 1, remaining: 0 });
  });

  it('lets an administrator save the limits, which take effect on the next request and survive a restart', async () => {
    server = await startServer({ allowAdminFallback: true, authToken: 'rls-token', port: 0, prisma, rateLimit: { enabled: true, burst: 300, refillPerMinute: 0 } });

    const saved = await graphql('rls-token', 'mutation { rateLimitSettingsUpdate(input: { burst: 30 }) { success message diagnostics { burst savedBurst defaultBurst } } }', 'RateLimitSettingsUpdate');
    expect(saved.body?.data?.rateLimitSettingsUpdate).toEqual({ success: true, message: null, diagnostics: { burst: 30, savedBurst: 30, defaultBurst: 300 } });
    expect(await loadRateLimitOverride(prisma)).toEqual({ burst: 30, refillPerMinute: null });

    // The save was spent from the old bucket, which was then cut to the new burst: 30 more pass, the next is refused.
    const statuses: number[] = [];
    for (let index = 0; index < 31; index += 1) statuses.push((await graphql('rls-token', '{ __typename }', 'Ping')).status);
    expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
    expect(statuses[30]).toBe(429);

    await server.stop();
    server = await startServer({ allowAdminFallback: true, authToken: 'rls-token', port: 0, prisma, rateLimit: { enabled: true, burst: 300, refillPerMinute: 0 }, loadSavedRateLimits: true });
    const after = await graphql('rls-token', '{ rateLimitDiagnostics(minutes: 5) { burst windowMinutes identities { kind accepted refused operations { name accepted } } } }', 'RateLimitDiagnostics');
    expect(after.body?.data?.rateLimitDiagnostics).toMatchObject({ burst: 30, windowMinutes: 5, identities: [{ kind: 'TOKEN', accepted: 1, refused: 0, operations: [{ name: 'RateLimitDiagnostics', accepted: 1 }] }] });
  });

  it('refuses values outside the bounds, and null goes back to the environment', async () => {
    server = await startServer({ allowAdminFallback: true, authToken: 'rls-token', port: 0, prisma, rateLimit: { enabled: true, burst: 300, refillPerMinute: 120 } });
    const refused = await graphql('rls-token', 'mutation { rateLimitSettingsUpdate(input: { burst: 5 }) { success message } }');
    expect(refused.body?.data?.rateLimitSettingsUpdate).toEqual({ success: false, message: 'Burst must be a whole number from 30 to 100000.' });

    await graphql('rls-token', 'mutation { rateLimitSettingsUpdate(input: { burst: 600, refillPerMinute: 240 }) { success } }');
    const reset = await graphql('rls-token', 'mutation { rateLimitSettingsUpdate(input: { burst: null }) { diagnostics { burst refillPerMinute savedBurst savedRefillPerMinute } } }');
    expect(reset.body?.data?.rateLimitSettingsUpdate.diagnostics).toEqual({ burst: 300, refillPerMinute: 240, savedBurst: null, savedRefillPerMinute: 240 });
  });

  it('is not readable without signing in', async () => {
    server = await startServer({ authToken: 'rls-token', port: 0, prisma, rateLimit: { enabled: true, burst: 300, refillPerMinute: 0 } });
    const response = await fetch(`${server.url}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{ rateLimitDiagnostics { burst } }' }),
    });
    const body = (await response.json()) as { data?: unknown; errors?: unknown[] };
    expect(body.errors?.length).toBeGreaterThan(0);
    expect((body.data as { rateLimitDiagnostics?: unknown } | null)?.rateLimitDiagnostics ?? null).toBeNull();
  });
});
