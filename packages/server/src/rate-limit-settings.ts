import type { PrismaClient } from '@prisma/client';

import { createValidationError } from './errors.js';
import { USAGE_WINDOW_MINUTES, type RateLimitControl, type RateLimitOverride } from './rate-limit.js';

/**
 * Rate limits an administrator sets in Settings, and what the limiter has seen
 * (INV-2406). A session that sent too much used to learn only that its save
 * failed; the limits lived in two environment variables and nobody could see
 * who had used the allowance.
 */

export const RATE_LIMIT_SETTINGS_ID = 'workspace';

/** Bounds for a saved value: low enough to stop a runaway client, high enough not to lock anyone out by a typo. */
export const RATE_LIMIT_BOUNDS = {
  burst: { min: 30, max: 100_000 },
  refillPerMinute: { min: 10, max: 100_000 },
} as const;

export const RATE_LIMIT_UNAVAILABLE_MESSAGE = 'Rate limits are not available on this server.';

export async function loadRateLimitOverride(prisma: Pick<PrismaClient, 'rateLimitSettings'>): Promise<RateLimitOverride> {
  const row = await prisma.rateLimitSettings.findUnique({ where: { id: RATE_LIMIT_SETTINGS_ID } });
  return { burst: row?.burst ?? null, refillPerMinute: row?.refillPerMinute ?? null };
}

function checkedValue(name: keyof typeof RATE_LIMIT_BOUNDS, label: string, value: number | null): number | null {
  if (value === null) return null;
  const { min, max } = RATE_LIMIT_BOUNDS[name];
  if (!Number.isInteger(value) || value < min || value > max) {
    throw createValidationError(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

/**
 * Saves the override and applies it at once. `null` for a field goes back to
 * the environment's value; a field left out keeps what was saved.
 */
export async function saveRateLimitSettings(
  prisma: Pick<PrismaClient, 'rateLimitSettings'>,
  control: RateLimitControl,
  input: { burst?: number | null; refillPerMinute?: number | null },
  byActorId: string | null,
): Promise<RateLimitOverride> {
  const current = await loadRateLimitOverride(prisma);
  const next: RateLimitOverride = {
    burst: input.burst === undefined ? current.burst : checkedValue('burst', 'Burst', input.burst),
    refillPerMinute:
      input.refillPerMinute === undefined ? current.refillPerMinute : checkedValue('refillPerMinute', 'Refill per minute', input.refillPerMinute),
  };
  await prisma.rateLimitSettings.upsert({
    where: { id: RATE_LIMIT_SETTINGS_ID },
    create: { id: RATE_LIMIT_SETTINGS_ID, ...next, updatedById: byActorId },
    update: { ...next, updatedById: byActorId },
  });
  control.applyOverride(next);
  return next;
}

export interface RateLimitDiagnosticsResult {
  enabled: boolean;
  burst: number;
  refillPerMinute: number;
  defaultBurst: number;
  defaultRefillPerMinute: number;
  savedBurst: number | null;
  savedRefillPerMinute: number | null;
  windowMinutes: number;
  maxWindowMinutes: number;
  since: Date;
  timeline: Array<{ at: Date; accepted: number; refused: number }>;
  identities: Array<{
    kind: 'SESSION' | 'TOKEN' | 'ADDRESS';
    label: string | null;
    keyPrefix: string;
    accepted: number;
    refused: number;
    lastRefusedAt: Date | null;
    remaining: number;
    operations: Array<{ name: string; accepted: number; refused: number }>;
  }>;
}

const KINDS = { sess: 'SESSION', tok: 'TOKEN', ip: 'ADDRESS' } as const;

/** The limits in force and the last `minutes` of usage, busiest identities first (refused, then total). */
export function rateLimitDiagnostics(control: RateLimitControl, minutes: number, now = Date.now(), maxIdentities = 50): RateLimitDiagnosticsResult {
  const snapshot = control.usage.snapshot(minutes, now);
  const limits = control.limiter.limits;
  const saved = control.saved;
  return {
    enabled: control.enabled,
    burst: limits.burst,
    refillPerMinute: limits.refillPerMinute,
    defaultBurst: control.defaults.burst,
    defaultRefillPerMinute: control.defaults.refillPerMinute,
    savedBurst: saved.burst,
    savedRefillPerMinute: saved.refillPerMinute,
    windowMinutes: snapshot.minutes,
    maxWindowMinutes: USAGE_WINDOW_MINUTES,
    since: snapshot.since,
    timeline: snapshot.timeline,
    identities: snapshot.identities.slice(0, maxIdentities).map((identity) => {
      const [prefix, hash = ''] = identity.key.split(':', 2);
      return {
        kind: KINDS[prefix as keyof typeof KINDS] ?? 'ADDRESS',
        label: identity.label,
        keyPrefix: prefix === 'ip' ? '' : hash.slice(0, 8),
        accepted: identity.accepted,
        refused: identity.refused,
        lastRefusedAt: identity.lastRefusedAt,
        remaining: control.limiter.peek(identity.key, now),
        operations: identity.operations.slice(0, 20),
      };
    }),
  };
}
