import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export interface RateLimitOptions {
  enabled: boolean;
  /** Bucket size: requests an identity can make with no refill. */
  burst: number;
  /** Tokens refilled per minute, per identity. */
  refillPerMinute: number;
}

export function getRateLimitOptions(env: NodeJS.ProcessEnv = process.env): RateLimitOptions {
  const enabled = env.RATE_LIMIT_ENABLED !== 'false';
  const burst = Number(env.RATE_LIMIT_BURST ?? 300);
  const refillPerMinute = Number(env.RATE_LIMIT_REFILL_PER_MINUTE ?? 120);
  return {
    enabled,
    burst: Number.isFinite(burst) && burst > 0 ? Math.trunc(burst) : 300,
    refillPerMinute:
      Number.isFinite(refillPerMinute) && refillPerMinute >= 0 ? Math.trunc(refillPerMinute) : 120,
  };
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * In-memory token bucket, one bucket per caller identity. Identity is keyed
 * on the bearer token or session cookie (hashed), falling back to the remote
 * address so unauthenticated probes are still bounded. Deliberately
 * process-local: a single-container deployment needs no shared state, and
 * multi-replica deployments each enforcing N rps still bound the aggregate.
 */
export class TokenBucketRateLimiter {
  private readonly buckets = new Map<string, { tokens: number; updatedAt: number }>();

  private options: RateLimitOptions;

  constructor(options: RateLimitOptions) {
    this.options = { ...options };
  }

  /** New limits take effect on the next request; a fuller bucket than the new burst is cut down to it (INV-2406). */
  setLimits(limits: { burst: number; refillPerMinute: number }): void {
    this.options = { ...this.options, ...limits };
    for (const bucket of this.buckets.values()) bucket.tokens = Math.min(bucket.tokens, limits.burst);
  }

  get limits(): { burst: number; refillPerMinute: number } {
    return { burst: this.options.burst, refillPerMinute: this.options.refillPerMinute };
  }

  /** Requests the identity could make now, without spending one; a full bucket when it has not been seen. */
  peek(key: string, now = Date.now()): number {
    const { burst, refillPerMinute } = this.options;
    const bucket = this.buckets.get(key);
    if (!bucket) return burst;
    const elapsedMinutes = Math.max(0, now - bucket.updatedAt) / 60_000;
    return Math.floor(Math.min(burst, bucket.tokens + elapsedMinutes * refillPerMinute));
  }

  take(key: string, cost = 1, now = Date.now()): RateLimitDecision {
    const { burst, refillPerMinute } = this.options;
    let bucket = this.buckets.get(key);

    if (!bucket) {
      bucket = { tokens: burst, updatedAt: now };
      this.buckets.set(key, bucket);
    }

    const elapsedMinutes = Math.max(0, now - bucket.updatedAt) / 60_000;
    bucket.tokens = Math.min(burst, bucket.tokens + elapsedMinutes * refillPerMinute);
    bucket.updatedAt = now;

    if (bucket.tokens < cost) {
      const deficit = cost - bucket.tokens;
      const retryAfterSeconds =
        refillPerMinute > 0 ? Math.ceil((deficit / refillPerMinute) * 60) : 60;
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    bucket.tokens -= cost;
    this.evictStale(now);
    return { allowed: true, remaining: Math.floor(bucket.tokens), retryAfterSeconds: 0 };
  }

  // Bounded memory: identities that stayed idle past two full refills cannot
  // matter to any future decision.
  private evictStale(now: number): void {
    if (this.buckets.size < 10_000) {
      return;
    }
    const staleCutoff = now - 2 * 60_000;
    for (const [key, bucket] of this.buckets) {
      if (bucket.updatedAt < staleCutoff) {
        this.buckets.delete(key);
      }
    }
  }
}

/**
 * Hashed identity key for rate limiting: bearer token or session cookie when
 * present, remote address otherwise. Hashing keeps raw credentials out of
 * memory dumps.
 */
export function requestIdentityKey(request: IncomingMessage): string {
  return identityKeyFromHeaders(request.headers.authorization, request.headers.cookie, request.socket.remoteAddress);
}

/** The same key from plain header values, for a Fetch `Request` (the GraphQL context names identities, INV-2406). */
export function identityKeyFromHeaders(
  authorization: string | null | undefined,
  cookie: string | null | undefined,
  remoteAddress?: string | null,
): string {
  if (authorization) {
    return `tok:${createHash('sha256').update(authorization).digest('hex').slice(0, 32)}`;
  }
  if (cookie && /(?:^|;\s*)involute_session=/.test(cookie)) {
    return `sess:${createHash('sha256').update(cookie).digest('hex').slice(0, 32)}`;
  }
  return `ip:${remoteAddress ?? 'unknown'}`;
}

/**
 * The header the web client names each GraphQL operation in (INV-2406), so a
 * refused request is counted by operation without reading its body.
 */
export const OPERATION_NAME_HEADER = 'x-involute-operation';

/** A client-claimed operation name, kept only when it looks like one. */
export function operationNameFromHeader(value: string | string[] | null | undefined): string | null {
  const name = Array.isArray(value) ? value[0] : value;
  return name && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) ? name : null;
}

/**
 * A short, non-secret label for a rate-limit identity in logs: its kind and the
 * first 8 hex of its hash (INV-2312), enough to tell one session's burst from
 * another's without writing a credential or the full key.
 */
export function identityLogLabel(key: string): string {
  const [kind, rest = ''] = key.split(':', 2);
  return kind === 'ip' ? 'ip' : `${kind}:${rest.slice(0, 8)}`;
}

/** Logs at most one line per identity per minute when its bucket runs dry. */
export class RateLimitLogger {
  private readonly lastLogged = new Map<string, number>();

  constructor(private readonly log: (line: string) => void = (line) => console.warn(line)) {}

  exceeded(key: string, path: string, retryAfterSeconds: number, now = Date.now()): void {
    const last = this.lastLogged.get(key);
    if (last !== undefined && now - last < 60_000) return;
    if (this.lastLogged.size >= 1_000) this.lastLogged.clear();
    this.lastLogged.set(key, now);
    this.log(`[rate-limit] ${identityLogLabel(key)} ran out of requests on ${path}; retry after ${retryAfterSeconds}s`);
  }
}

// --- Usage over the last hour (INV-2406) -----------------------------------

interface UsageCount {
  accepted: number;
  refused: number;
}

interface IdentityMinute extends UsageCount {
  operations: Map<string, UsageCount>;
  lastRefusedAt: number | null;
}

/** Minutes kept; the diagnosis page reads up to this many. */
export const USAGE_WINDOW_MINUTES = 60;
const MAX_IDENTITIES_PER_MINUTE = 500;
const MAX_OPERATIONS_PER_IDENTITY = 100;
const OTHER_OPERATIONS = '(other)';

export interface UsageSnapshot {
  minutes: number;
  since: Date;
  timeline: Array<{ at: Date; accepted: number; refused: number }>;
  identities: Array<{
    key: string;
    label: string | null;
    accepted: number;
    refused: number;
    lastRefusedAt: Date | null;
    operations: Array<{ name: string; accepted: number; refused: number }>;
  }>;
}

/**
 * Counts every limited request per minute, identity and operation, in memory
 * for the last hour, so an administrator can see who used the allowance and
 * on what. Process-local like the limiter itself; a restart starts it empty.
 */
export class RateLimitUsage {
  private readonly minutes = new Map<number, Map<string, IdentityMinute>>();
  private readonly labels = new Map<string, string>();

  record(key: string, operation: string, allowed: boolean, now = Date.now()): void {
    const minute = Math.floor(now / 60_000);
    let identities = this.minutes.get(minute);
    if (!identities) {
      identities = new Map();
      this.minutes.set(minute, identities);
      for (const old of this.minutes.keys()) if (old <= minute - USAGE_WINDOW_MINUTES) this.minutes.delete(old);
    }
    let entry = identities.get(key);
    if (!entry) {
      if (identities.size >= MAX_IDENTITIES_PER_MINUTE) return;
      entry = { accepted: 0, refused: 0, operations: new Map(), lastRefusedAt: null };
      identities.set(key, entry);
    }
    const name = entry.operations.has(operation) || entry.operations.size < MAX_OPERATIONS_PER_IDENTITY ? operation : OTHER_OPERATIONS;
    const counts = entry.operations.get(name) ?? { accepted: 0, refused: 0 };
    entry.operations.set(name, counts);
    if (allowed) {
      entry.accepted += 1;
      counts.accepted += 1;
    } else {
      entry.refused += 1;
      counts.refused += 1;
      entry.lastRefusedAt = now;
    }
  }

  /** Who an identity is, learned when one of its requests is authenticated. */
  nameIdentity(key: string, label: string): void {
    if (this.labels.get(key) === label) return;
    if (this.labels.size >= 5_000) this.labels.clear();
    this.labels.set(key, label);
  }

  snapshot(minutes: number, now = Date.now()): UsageSnapshot {
    const span = Math.max(1, Math.min(USAGE_WINDOW_MINUTES, Math.trunc(minutes)));
    const last = Math.floor(now / 60_000);
    const first = last - span + 1;
    const timeline: UsageSnapshot['timeline'] = [];
    const totals = new Map<string, { accepted: number; refused: number; lastRefusedAt: number | null; operations: Map<string, UsageCount> }>();
    for (let minute = first; minute <= last; minute += 1) {
      const identities = this.minutes.get(minute);
      let accepted = 0;
      let refused = 0;
      for (const [key, entry] of identities ?? []) {
        accepted += entry.accepted;
        refused += entry.refused;
        const total = totals.get(key) ?? { accepted: 0, refused: 0, lastRefusedAt: null, operations: new Map<string, UsageCount>() };
        total.accepted += entry.accepted;
        total.refused += entry.refused;
        if (entry.lastRefusedAt !== null) total.lastRefusedAt = Math.max(total.lastRefusedAt ?? 0, entry.lastRefusedAt);
        for (const [name, counts] of entry.operations) {
          const sum = total.operations.get(name) ?? { accepted: 0, refused: 0 };
          sum.accepted += counts.accepted;
          sum.refused += counts.refused;
          total.operations.set(name, sum);
        }
        totals.set(key, total);
      }
      timeline.push({ at: new Date(minute * 60_000), accepted, refused });
    }
    const identities = [...totals.entries()]
      .map(([key, total]) => ({
        key,
        label: this.labels.get(key) ?? null,
        accepted: total.accepted,
        refused: total.refused,
        lastRefusedAt: total.lastRefusedAt === null ? null : new Date(total.lastRefusedAt),
        operations: [...total.operations.entries()]
          .map(([name, counts]) => ({ name, ...counts }))
          .sort((a, b) => b.accepted + b.refused - (a.accepted + a.refused)),
      }))
      .sort((a, b) => b.refused - a.refused || b.accepted + b.refused - (a.accepted + a.refused));
    return { minutes: span, since: new Date(first * 60_000), timeline, identities };
  }
}

/** Where the limits in force come from: the environment, or an administrator's saved override (INV-2406). */
export interface RateLimitOverride {
  burst: number | null;
  refillPerMinute: number | null;
}

/**
 * The server's limiter, its usage counts and the limits in force: the
 * environment's, replaced field by field by what an administrator saved in
 * Settings. One per server process, handed to GraphQL through the context.
 */
export class RateLimitControl {
  readonly limiter: TokenBucketRateLimiter;
  readonly usage = new RateLimitUsage();
  private override: RateLimitOverride = { burst: null, refillPerMinute: null };

  constructor(readonly defaults: RateLimitOptions) {
    this.limiter = new TokenBucketRateLimiter(defaults);
  }

  get enabled(): boolean {
    return this.defaults.enabled;
  }

  get saved(): RateLimitOverride {
    return { ...this.override };
  }

  applyOverride(override: RateLimitOverride): void {
    this.override = { ...override };
    this.limiter.setLimits({
      burst: override.burst ?? this.defaults.burst,
      refillPerMinute: override.refillPerMinute ?? this.defaults.refillPerMinute,
    });
  }

  /** Spends one request for the identity and counts it under the operation. */
  take(key: string, operation: string, now = Date.now()): RateLimitDecision {
    const decision = this.limiter.take(key, 1, now);
    this.usage.record(key, operation, decision.allowed, now);
    return decision;
  }
}
