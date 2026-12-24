import type { IssueSummary } from '../board/types';
import { useT, type Translate } from '../i18n';
import { IcoCommit, IcoRun } from './Icons';

type ReviewDelivery = NonNullable<IssueSummary['reviewDelivery']>;

/** Work in Review that lacks a finished run or any commit: the card says so (INV-2813). */
export function reviewDeliveryMissing(delivery: IssueSummary['reviewDelivery']): boolean {
  return Boolean(delivery && (!delivery.completedRun || !delivery.commit));
}

function commitLabel(delivery: ReviewDelivery, t: Translate): { tone: 'ok' | 'pending' | 'missing'; text: string } {
  if (delivery.merged) return { tone: 'ok', text: t('common.review.merged') };
  if (delivery.commit) return { tone: 'pending', text: t('common.review.commitNotMerged') };
  return { tone: 'missing', text: t('common.review.noCommit') };
}

/**
 * Two icons on an In Review card: the code (merged, not merged yet, or none)
 * and the agent run (finished or none). The card has little room, so the words
 * are in the tooltip and the accessible name, and the colour carries the state.
 * A reviewer used to open each item to see what it lacked (INV-2813).
 */
export function ReviewDeliveryIcons({ delivery }: { delivery: IssueSummary['reviewDelivery'] }) {
  const t = useT();
  if (!delivery) return null;
  const code = commitLabel(delivery, t);
  const run = delivery.completedRun
    ? { tone: 'ok' as const, text: t('common.review.agentRunFinished') }
    : { tone: 'missing' as const, text: t('common.review.noFinishedAgentRun') };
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
