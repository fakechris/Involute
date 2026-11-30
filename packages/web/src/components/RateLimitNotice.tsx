import { useRateLimitSecondsLeft } from '../lib/rate-limit';

/**
 * Shown on every page while the server refuses this browser's requests for
 * sending too many (HTTP 429, INV-2406), with the seconds left, so a failed
 * save reads as "wait", not as a broken page.
 */
export function RateLimitNotice() {
  const secondsLeft = useRateLimitSecondsLeft();
  if (secondsLeft <= 0) return null;
  return (
    <div className="page-notice page-notice--floating page-notice--rate-limited" role="status">
      <p className="page-notice__text">
        This browser sent too many requests. The server refuses them for {secondsLeft} more {secondsLeft === 1 ? 'second' : 'seconds'}. Changes you make now are not saved.
      </p>
    </div>
  );
}
