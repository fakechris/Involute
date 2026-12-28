import { t } from '../i18n';
import type { WorkReviewMutationData } from '../work/types';
import { recordDecisionGesture, recordFinalDecision, type DecisionUndoItem } from './status-undo';

type Review = NonNullable<WorkReviewMutationData['workReview']>;

/**
 * Puts accepted or returned work on the undo stack, with the message that says
 * what happened. A delivery package takes its implementation units with it, so
 * the server names no state to go back to, and the message says it stands.
 */
export function recordReviewGesture(reviews: Array<{ review: Review; decision: 'ACCEPTED' | 'REJECTED'; reason?: string }>): void {
  const items: DecisionUndoItem[] = [];
  const standing: string[] = [];
  for (const { review, decision, reason } of reviews) {
    if (!review.issue) continue;
    if (!review.undoStateId) {
      standing.push(review.issue.identifier);
      continue;
    }
    items.push({
      issueId: review.issue.id,
      identifier: review.issue.identifier,
      decision: decision === 'ACCEPTED' ? 'ACCEPTED' : 'RETURNED',
      phase: 'decided',
      revision: review.issue.revision,
      reviewStateId: review.undoStateId,
      ...(reason ? { reason } : {}),
    });
  }
  if (standing.length) recordFinalDecision(t(reviews[0]!.decision === 'ACCEPTED' ? 'issue.undo.packageAccepted' : 'issue.undo.packageReturned', { who: standing.join(', ') }));
  recordDecisionGesture(items);
}
