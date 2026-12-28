import { useMutation } from '@apollo/client/react';
import { useState } from 'react';

import { Btn } from './Primitives';
import { WORK_REVIEW_MUTATION } from '../work/queries';
import type { WorkReviewMutationData, WorkReviewMutationVariables } from '../work/types';
import { recordReviewGesture } from '../undo/review-gesture';
import { InlineError } from './status';
import { useT } from '../i18n';
import { failureText, refusal, type Failure } from '../lib/failure';
import { useDraft } from '../lib/drafts';
import { changeErrorMessage } from '../lib/load-errors';

/**
 * The human gate on finished work: accept it or send it back, with an
 * optional note. Shared by the work page and the Needs you queue (INV-1092),
 * so both make the same decision the same way.
 */
export function HumanReviewSection({
  work,
  onReviewed,
}: {
  work: { id: string; revision: number };
  onReviewed: () => unknown;
}) {
  const t = useT();
  const [reviewReason, setReviewReason] = useDraft(`review:${work.id}`, '');
  const [reviewError, setReviewError] = useState<Failure | null>(null);
  const [reviewPending, setReviewPending] = useState<'ACCEPTED' | 'REJECTED' | null>(null);
  const [runReview] = useMutation<WorkReviewMutationData, WorkReviewMutationVariables>(WORK_REVIEW_MUTATION);

  async function handleReview(decision: 'ACCEPTED' | 'REJECTED') {
    setReviewError(null);
    setReviewPending(decision);
    try {
      const result = await runReview({
        variables: {
          id: work.id,
          input: {
            decision,
            expectedRevision: work.revision,
            ...(reviewReason.trim() ? { reason: reviewReason.trim() } : {}),
          },
        },
      });
      if (!result.data?.workReview.success || !result.data.workReview.issue) {
        setReviewError(refusal(result.data?.workReview.message, 'review.human.notAccepted'));
        return;
      }
      recordReviewGesture([{ review: result.data.workReview, decision, reason: reviewReason.trim() }]);
      setReviewReason('');
      await onReviewed();
    } catch (failure) {
      setReviewError({ text: changeErrorMessage(failure, t('review.human.requestFailed')) });
    } finally {
      setReviewPending(null);
    }
  }

  return (
    <section className="work-context__section" aria-label={t('review.human.title')}>
      <h2>{t('review.human.title')}</h2>
      <p>{t('review.human.note')}</p>
      <label className="observation-field">
        <span>{t('review.human.reason')}</span>
        <input
          aria-label={t('review.human.reasonLabel')}
          value={reviewReason}
          onChange={(event) => setReviewReason(event.target.value)}
          placeholder={t('review.human.reasonPlaceholder')}
        />
      </label>
      {reviewError ? <InlineError>{failureText(reviewError)}</InlineError> : null}
      <div className="observation-card__actions">
        <Btn variant="accent" disabled={reviewPending !== null} onClick={() => void handleReview('ACCEPTED')}>
          {reviewPending === 'ACCEPTED' ? t('review.action.accepting') : t('review.action.accept')}
        </Btn>
        <Btn variant="subtle" disabled={reviewPending !== null} onClick={() => void handleReview('REJECTED')}>
          {reviewPending === 'REJECTED' ? t('review.action.returning') : t('review.human.returnToReady')}
        </Btn>
      </div>
    </section>
  );
}
