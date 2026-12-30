import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import { useT } from '../i18n';
import { keepTabInside } from '../lib/keep-tab-inside';
import { PageBody, PageHeader } from './layout';
import { PhoneBarContext } from './layout/phone-bar';
import { EmptyState, LoadingState, QueryErrorState } from './status';

/** The address param that names what a list on a phone has opened. */
export const OPEN_PARAM = 'open';

/**
 * What a list on a phone has opened (INV-1385). It is in the address, so Back
 * returns to the list where it was left, and a reload stays on the item.
 * `closeIf(id)` is for a save that answers late: it leaves whatever was opened since alone.
 * `onClosed` runs on the way back to the list, which may have changed meanwhile.
 */
export function useOpenRecord(onClosed?: () => void): { openId: string | null; open: (id: string) => void; close: () => void; closeIf: (id: string) => void } {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const fromList = Boolean((location.state as { fromList?: boolean } | null)?.fromList);
  const openId = params.get(OPEN_PARAM);
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;
  const wasOpen = useRef(openId);
  useEffect(() => {
    if (wasOpen.current && !openId) closedRef.current?.();
    wasOpen.current = openId;
  }, [openId]);

  function close() {
    if (fromList) {
      void navigate(-1);
      return;
    }
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete(OPEN_PARAM);
      return next;
    }, { replace: true });
  }

  // What is open now, for a caller that has waited: null once the list is gone.
  const now = useRef<{ openId: string | null; close: () => void } | null>(null);
  useEffect(() => {
    now.current = { openId, close };
    return () => { now.current = null; };
  });

  return {
    openId,
    open: (id) => setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set(OPEN_PARAM, id);
      return next;
    }, { state: { fromList: true } }),
    close,
    closeIf: (id) => { if (now.current?.openId === id) now.current.close(); },
  };
}

/** A page over the one it was opened from: it has the whole screen, and what is under it stays as it was. */
export function PhoneFrame({ label, onBack, returnFocusFallback, children }: { label: string; onBack: () => void; returnFocusFallback?: RefObject<HTMLElement | null> | undefined; children: ReactNode }) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [opener] = useState<Element | null>(() => document.activeElement);

  useEffect(() => {
    frameRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
      else returnFocusFallback?.current?.focus({ preventScroll: true });
    };
  }, [opener, returnFocusFallback]);

  function onKeyDown(event: KeyboardEvent) {
    // A sheet or a form over this page keeps Tab to itself.
    if (frameRef.current && event.target instanceof HTMLElement && !event.target.closest('.dialog-shell')) keepTabInside(event, frameRef.current);
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select')) return;
    event.preventDefault();
    onBack();
  }

  return (
    <div ref={frameRef} className="phone-issue-drawer" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

/** One item of a list, as a page of its own: `children` is a page with a PageHeader, whose Back returns to the list. */
export function PhoneRecord({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const bar = useMemo(() => ({ goBack: () => closeRef.current(), openSearch: null }), []);
  return (
    <PhoneFrame label={label} onBack={onClose}>
      <PhoneBarContext value={bar}>{children}</PhoneBarContext>
    </PhoneFrame>
  );
}

/** What a list's own query says about one item it has not loaded. */
export interface RecordLookup {
  data?: unknown;
  error?: unknown;
  refetch: () => Promise<unknown>;
}

/**
 * The address names an item that is not among the loaded ones: it may be on a
 * later page, so it is asked for by itself, and only then said to be gone.
 */
export function PhoneRecordMissing({ id, lookup, onClose }: { id: string; lookup: RecordLookup; onClose: () => void }) {
  const t = useT();
  if (lookup.data && !lookup.error) return <PhoneRecordGone id={id} onClose={onClose} />;
  return (
    <PhoneRecord label={t('common.loading')} onClose={onClose}>
      <div className="observation-page">
        <PageHeader title="" />
        <PageBody>
          {lookup.error ? <QueryErrorState title={t('common.record.loadFailed')} onRetry={lookup.refetch} /> : <LoadingState />}
        </PageBody>
      </div>
    </PhoneRecord>
  );
}

/** What the address names is not in the list any more: decided here, taken by someone else, or filtered out. */
export function PhoneRecordGone({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT();
  return (
    <PhoneRecord label={t('common.record.gone')} onClose={onClose}>
      <div className="observation-page">
        <PageHeader title={t('common.record.gone')} />
        <PageBody>
          <EmptyState
            title={t('common.record.goneTitle')}
            body={t('common.record.goneBody')}
            action={<Link className="ui-action ui-action--subtle ui-action--md" to={`/issue/${encodeURIComponent(id)}`}>{t('common.record.openIssue')}</Link>}
          />
        </PageBody>
      </div>
    </PhoneRecord>
  );
}
