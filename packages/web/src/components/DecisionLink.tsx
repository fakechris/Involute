import { useQuery } from '@apollo/client/react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';

import { useT } from '../i18n';
import { ASK_AGAIN } from '../lib/newest-answer';
import { decisionPath, findDecision } from '../work/decision-address';
import { WAITING_DECISIONS_QUERY } from '../work/queries';
import type { WaitingDecisionsQueryData } from '../work/types';
import { useRestOfQueue } from '../work/use-rest-of-queue';

/**
 * On a page about one work item: the way to the decision that waits on the
 * viewer there, in Needs you. Nothing when none does. `version` changes when
 * the work does, so a decision made elsewhere takes the link away.
 */
export function DecisionLink({ workId, version, banner = false }: { workId: string; version?: string | number | null; /** As a box across the page, for a phone. */ banner?: boolean }) {
  const t = useT();
  const { data, error, networkStatus, refetch, fetchMore } = useQuery<WaitingDecisionsQueryData, { after?: string }>(WAITING_DECISIONS_QUERY, { fetchPolicy: 'cache-and-network' });
  const asked = useRef(version);
  useEffect(() => {
    if (asked.current === version) return;
    asked.current = version;
    void refetch?.()?.catch(() => undefined);
  }, [refetch, version]);
  const first = findDecision(data?.attention?.nodes ?? [], workId);
  const { rest, failed } = useRestOfQueue({ data, error, networkStatus }, !first, async (after) => (await fetchMore({ variables: { after }, context: ASK_AGAIN, updateQuery: (shown) => shown as WaitingDecisionsQueryData })).data);
  const waiting = first ?? findDecision(failed ? [] : rest ?? [], workId);
  if (!waiting?.work) return null;
  if (banner) {
    return (
      <div className="phone-issue__waits">
        <strong>{t('attention.link.waitsHere')}</strong>
        <Link className="ui-action ui-action--accent" to={decisionPath(waiting.work.identifier)}>{t('attention.link.open')}</Link>
      </div>
    );
  }
  return (
    <Link className="ui-action ui-action--accent" to={decisionPath(waiting.work.identifier)}>
      {t('attention.link.waitsForYou')}
    </Link>
  );
}
