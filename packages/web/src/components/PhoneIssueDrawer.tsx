import { Suspense, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';

import type { IssueSummary } from '../board/types';
import { useT } from '../i18n';
import { lazyRoute, RouteErrorBoundary } from '../lib/lazy-route';
import type { IssuePageProps } from '../routes/IssuePage';
import { PhoneFrame } from './PhoneRecord';
import { LoadingState } from './status';

const loadIssuePage = async () => (await import('../routes/IssuePage')).IssuePage;
const IssuePage = lazyRoute<IssuePageProps>(loadIssuePage);

/**
 * Fetches the page's code while a list is being read, so that the first issue
 * opens at once, also when the phone has lost its connection by then.
 */
export function preloadPhoneIssue() {
  loadIssuePage().catch(() => undefined);
}

/**
 * The phone's issue page over the list it was opened from (`?issue=`, INV-1385):
 * the list stays as it was underneath, and Back returns to it.
 */
export function PhoneIssueDrawer({ issueRef, onClose, onChanged, onDeleted, returnFocusFallback }: {
  issueRef: string;
  /** Takes `?issue=` out of the address: used when there is no page to go back to, and after a delete. */
  onClose: () => void;
  onChanged?: (issue: IssueSummary, before: IssueSummary) => void;
  onDeleted?: (issue: IssueSummary) => void;
  returnFocusFallback?: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const navigate = useNavigate();

  // Another issue opened from this one is a step of its own, so the arrow at the top does what Back does.
  function goBack() {
    if ((window.history.state as { idx?: number } | null)?.idx) navigate(-1);
    else onClose();
  }

  return (
    <PhoneFrame label={t('issue.detail.drawerLabel')} onBack={goBack} returnFocusFallback={returnFocusFallback}>
      <RouteErrorBoundary resetKey={issueRef}>
        <Suspense fallback={<LoadingState>{t('issue.detail.loading')}</LoadingState>}>
          <IssuePage issueRef={issueRef} onBack={goBack} onClose={onClose} onChanged={onChanged} onDeleted={onDeleted} />
        </Suspense>
      </RouteErrorBoundary>
    </PhoneFrame>
  );
}
