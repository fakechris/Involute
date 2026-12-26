import { useLayoutEffect, useMemo, useState } from 'react';
import { useT } from '../i18n';
import { Btn } from './Primitives';
import { InlineError } from './status';

// Apollo can deliver a late page to updateQuery after the observable has
// switched teams. Invalidate that request even if the user switches back.
export function usePageScope(team: string | null | undefined) {
  const scope = useMemo(() => ({ active: false }), [team]);
  useLayoutEffect(() => {
    scope.active = true;
    return () => { scope.active = false; };
  }, [scope]);
  return () => scope.active;
}

export function mergeRows<T extends { id: string }>(existing: readonly T[], incoming: readonly T[]) {
  const rows = new Map(existing.map((row) => [row.id, row]));
  for (const row of incoming) rows.set(row.id, row);
  return [...rows.values()];
}

/** Keep this outside filtered lists. People still need it when the first page has no matches. */
export function MoreResults({ page, busy, load }: {
  page: { hasNextPage: boolean; endCursor: string | null } | undefined;
  busy: boolean;
  load: (after: string) => Promise<unknown>;
}) {
  const t = useT();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!page?.hasNextPage) return null;
  const after = page.endCursor;
  async function next() {
    if (!after || pending) return;
    setPending(true);
    setFailed(false);
    try { await load(after); }
    catch { setFailed(true); }
    finally { setPending(false); }
  }
  return (
    <div className="page-note page-note--wrap">
      {t('common.partialResults')}
      {failed || !after ? <InlineError>{t('common.moreFailed')}</InlineError> : null}
      <Btn variant="subtle" disabled={pending || busy || !after} onClick={() => void next()}>
        {t(pending ? 'common.loading' : 'board.loadMore')}
      </Btn>
    </div>
  );
}
