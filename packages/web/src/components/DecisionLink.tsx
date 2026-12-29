import { useQuery } from '@apollo/client/react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';

import { useT } from '../i18n';
import { decisionPath, findDecision } from '../work/decision-address';
import { WAITING_DECISIONS_QUERY } from '../work/queries';
import type { WaitingDecisionsQueryData } from '../work/types';

/**
 * On a page about one work item: the way to the decision that waits on the
 * viewer there, in Needs you. Nothing when none does. `version` changes when
 * the work does, so a decision made elsewhere takes the link away.
 */
export function DecisionLink({ workId, version }: { workId: string; version?: string | number | null }) {
  const t = useT();
  const { data, refetch } = useQuery<WaitingDecisionsQueryData>(WAITING_DECISIONS_QUERY, { fetchPolicy: 'cache-and-network' });
  const asked = useRef(version);
  useEffect(() => {
    if (asked.current === version) return;
    asked.current = version;
    void refetch?.()?.catch(() => undefined);
  }, [refetch, version]);
  const waiting = findDecision(data?.attention?.nodes ?? [], workId);
  if (!waiting?.work) return null;
  return (
    <Link className="ui-action ui-action--accent" to={decisionPath(waiting.work.identifier)}>
      {t('attention.link.waitsForYou')}
    </Link>
  );
}
