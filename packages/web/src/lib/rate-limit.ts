import { ServerError } from '@apollo/client/errors';
import { useEffect, useState, useSyncExternalStore } from 'react';

/**
 * The server refused this browser's requests because it sent too many in a
 * short time (HTTP 429, INV-2406). A refused save used to say only "We could
 * not save the issue changes", and nobody could tell that waiting would fix it.
 * The client keeps when the refusal ends, so every page can say so.
 */

/** Seconds the server asked us to wait, when the error is its rate limit; null otherwise. */
export function rateLimitRetryAfterSeconds(error: unknown): number | null {
  if (!ServerError.is(error) || error.statusCode !== 429) return null;
  const seconds = Number(error.response?.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 1;
}

export function isRateLimitError(error: unknown): boolean {
  return rateLimitRetryAfterSeconds(error) !== null;
}

/** What a refused save says instead of the page's general failure. */
export function rateLimitedMessage(seconds: number): string {
  const wait = seconds <= 1 ? 'a second' : `${seconds} seconds`;
  return `Not saved: this browser sent too many requests, so the server refuses them for now. Try again in ${wait}.`;
}

/** The rate-limit message for a failed save, or the page's own fallback. */
export function saveFailureMessage(error: unknown, fallback: string): string {
  const seconds = rateLimitRetryAfterSeconds(error);
  return seconds === null ? fallback : rateLimitedMessage(seconds);
}

let refusedUntil = 0;
const listeners = new Set<() => void>();

/** Called for every 429 the client receives; the notice shows until the wait ends. */
export function reportRateLimited(retryAfterSeconds: number, now = Date.now()): void {
  const until = now + retryAfterSeconds * 1_000;
  if (until <= refusedUntil) return;
  refusedUntil = until;
  for (const listener of listeners) listener();
}

/** Test helper: forget an earlier refusal. */
export function resetRateLimited(): void {
  refusedUntil = 0;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whole seconds left of the server's refusal; 0 when it is not refusing. Ticks each second while it lasts. */
export function useRateLimitSecondsLeft(): number {
  const until = useSyncExternalStore(subscribe, () => refusedUntil, () => 0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (until <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= until) window.clearInterval(timer);
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [until]);
  return Math.max(0, Math.ceil((until - now) / 1_000));
}
