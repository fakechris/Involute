import { t } from '../i18n';
import type { WorkReviewMutationData } from '../work/types';
import { recordDecisionGesture, recordFinalDecision, type DecisionUndoItem } from './status-undo';

type Review = NonNullable<WorkReviewMutationData['workReview']>;

/**
 * Puts accepted or returned work on the undo stack, with the message that says
 * what happened. A delivery package takes its implementation units with it, so
 * the server names no state to go back to, and the message says it stands.
 * `quiet`: the page shows the result itself. Returns the undo entry's id, or
 * null when there is nothing to undo.
 */
export function recordReviewGesture(
  reviews: Array<{ review: Review; decision: 'ACCEPTED' | 'REJECTED'; reason?: string; maxComments?: number }>,
  options: { quiet?: boolean } = {},
): string | null {
  const items: DecisionUndoItem[] = [];
  const standing: string[] = [];
  for (const { review, decision, reason, maxComments } of reviews) {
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
      ...(maxComments != null ? { maxComments } : {}),
      ...(reason ? { reason } : {}),
    });
  }
  if (standing.length) recordFinalDecision(t(reviews[0]!.decision === 'ACCEPTED' ? 'issue.undo.packageAccepted' : 'issue.undo.packageReturned', { who: standing.join(', ') }), options);
  return recordDecisionGesture(items, options);
}
