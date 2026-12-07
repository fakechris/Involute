import type { IssueSummary } from '../board/types';
import { IcoCommit, IcoRun } from './Icons';

type ReviewDelivery = NonNullable<IssueSummary['reviewDelivery']>;

/** Work in Review that lacks a finished run or any commit: the card says so (INV-2813). */
export function reviewDeliveryMissing(delivery: IssueSummary['reviewDelivery']): boolean {
  return Boolean(delivery && (!delivery.completedRun || !delivery.commit));
}

function commitLabel(delivery: ReviewDelivery): { tone: 'ok' | 'pending' | 'missing'; text: string } {
  if (delivery.merged) return { tone: 'ok', text: 'Merged' };
  if (delivery.commit) return { tone: 'pending', text: 'Commit or pull request, not merged yet' };
  return { tone: 'missing', text: 'No commit or pull request' };
}

/**
 * Two icons on an In Review card: the code (merged, not merged yet, or none)
 * and the agent run (finished or none). The card has little room, so the words
 * are in the tooltip and the accessible name, and the colour carries the state.
 * A reviewer used to open each item to see what it lacked (INV-2813).
 */
export function ReviewDeliveryIcons({ delivery }: { delivery: IssueSummary['reviewDelivery'] }) {
  if (!delivery) return null;
  const code = commitLabel(delivery);
  const run = delivery.completedRun
    ? { tone: 'ok' as const, text: 'Agent run finished' }
    : { tone: 'missing' as const, text: 'No finished agent run' };
  return (
    <span className="review-delivery">
      <span className={`review-delivery__icon review-delivery__icon--${code.tone}`} role="img" aria-label={code.text} title={code.text}>
        <IcoCommit size={13} />
      </span>
      <span className={`review-delivery__icon review-delivery__icon--${run.tone}`} role="img" aria-label={run.text} title={run.text}>
        <IcoRun size={12} />
      </span>
    </span>
  );
}
