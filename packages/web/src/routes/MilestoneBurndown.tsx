import { gql } from '@apollo/client';
import { useApolloClient } from '@apollo/client/react';
import { useEffect, useMemo, useState } from 'react';

import { loadErrorMessage } from '../lib/load-errors';
import { Message, useT } from '../i18n';
import { Field, Select } from '../components/controls';
import { DataTable } from '../components/DataTable';
import { Btn } from '../components/Primitives';
import { Badge, EmptyState, LoadingState } from '../components/status';
import { WorkReference } from '../components/WorkReference';

export const BURNDOWN_MILESTONES_QUERY = gql`
  query BurndownMilestones($filter: IssueFilter!, $after: String) {
    issues(first: 100, after: $after, filter: $filter) {
      nodes { id identifier title }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const MILESTONE_BURNDOWN_QUERY = gql`
  query DeliveryMilestoneBurndown($milestoneId: String!, $from: String!, $to: String!, $timeZone: String!) {
    milestoneBurndown(milestoneId: $milestoneId, from: $from, to: $to, timeZone: $timeZone) {
      definitionVersion
      milestone { id identifier }
      window { from to timeZone start end }
      coverage {
        status baseline memberCount unknownWorkCount backfilledEventCount
        gaps { start end workId reason }
      }
      emptyReason
      points { date at scope remaining }
    }
  }
`;

type Milestone = { id: string; identifier: string; title: string };
type Point = { date: string; at: string; scope: number | null; remaining: number | null };
export type BurndownResult = {
  definitionVersion: string;
  milestone: { id: string; identifier: string };
  window: { from: string; to: string; timeZone: string; start: string; end: string };
  coverage: {
    status: 'FULL' | 'PARTIAL' | 'NONE'; baseline: string | null; memberCount: number;
    unknownWorkCount: number; backfilledEventCount: number;
    gaps: { start: string | null; end: string | null; workId: string; reason: string }[];
  };
  emptyReason: string | null;
  points: Point[];
};
type Connection = { nodes: Milestone[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };

export function burndownWindow(start: string, end: string) {
  const first = new Date(start).getTime();
  const last = new Date(end).getTime();
  if (!Number.isFinite(first) || !Number.isFinite(last) || first >= last) return null;
  return { from: new Date(first).toISOString().slice(0, 10), to: new Date(last - 1).toISOString().slice(0, 10), timeZone: 'UTC' };
}

function Chart({ points }: { points: Point[] }) {
  const t = useT();
  const max = Math.max(1, ...points.flatMap(point => [point.scope ?? 0, point.remaining ?? 0]));
  const x = (index: number) => points.length === 1 ? 398 : 48 + index * 700 / Math.max(1, points.length - 1);
  const y = (value: number) => 230 - value / max * 200;
  function segments(key: 'scope' | 'remaining') {
    const result: string[] = [];
    let segment: string[] = [];
    points.forEach((point, index) => {
      if (point[key] === null) {
        if (segment.length) result.push(segment.join(' '));
        segment = [];
      } else segment.push(`${x(index)},${y(point[key])}`);
    });
    if (segment.length) result.push(segment.join(' '));
    return result;
  }
  return (
    <svg className="burndown-chart" viewBox="0 0 800 275" role="img" aria-label={t('projects.burndown.chartAria')}>
      {points.map((point, index) => point.scope === null || point.remaining === null ? (
        <rect key={point.date} className="burndown-chart__gap" x={index === 0 ? 48 : (x(index - 1) + x(index)) / 2} y="30" width={(index === points.length - 1 ? 748 : (x(index) + x(index + 1)) / 2) - (index === 0 ? 48 : (x(index - 1) + x(index)) / 2)} height="200" />
      ) : null)}
      <path className="burndown-chart__axis" d="M48 30V230H748" />
      <text x="38" y="34" textAnchor="end">{max}</text>
      <text x="38" y="234" textAnchor="end">0</text>
      <text x="48" y="260">{points[0]?.date}</text>
      {points.length > 1 ? <text x="748" y="260" textAnchor="end">{points.at(-1)?.date}</text> : null}
      {(['scope', 'remaining'] as const).map(key => (
        <g key={key} className={`burndown-chart__${key}`}>
          {segments(key).map((segment, index) => <polyline key={index} points={segment} />)}
          {points.map((point, index) => point[key] !== null ? <circle key={point.date} cx={x(index)} cy={y(point[key])} r="3" /> : null)}
        </g>
      ))}
    </svg>
  );
}

function BurndownValues({ data }: { data: BurndownResult }) {
  const t = useT();
  const unknownDays = data.points.filter(point => point.scope === null || point.remaining === null).length;
  const coverageStatus = data.coverage.status === 'FULL'
    ? t('projects.burndown.coverageStatusFull')
    : data.coverage.status === 'PARTIAL'
      ? t('projects.burndown.coverageStatusPartial')
      : t('projects.burndown.coverageStatusNone');
  return (
    <>
      <p>
        <Message
          id="projects.burndown.summary"
          values={{
            reference: <WorkReference reference={data.milestone.identifier} />,
            version: data.definitionVersion,
            from: data.window.from,
            to: data.window.to,
            timeZone: data.window.timeZone,
          }}
        />
      </p>
      <p>{t('projects.burndown.method')}</p>
      <p><Badge tone={data.coverage.status === 'FULL' ? 'success' : 'warn'}>{t('projects.burndown.coverage', { status: coverageStatus })}</Badge>{' '}
        {t('projects.burndown.coverageMembers', {
          members: data.coverage.memberCount,
          unknown: data.coverage.unknownWorkCount,
          backfilled: data.coverage.backfilledEventCount,
        })}
      </p>
      {data.coverage.status !== 'FULL' || unknownDays > 0 ? (
        <p>{t('projects.burndown.unknownDays', { count: unknownDays })}</p>
      ) : null}
      {data.coverage.gaps.length ? (
        <details><summary>{t('projects.burndown.historyGaps', { count: data.coverage.gaps.length })}</summary>
          <ul>{data.coverage.gaps.map((gap, index) => <li key={index}>{gap.start ?? t('projects.burndown.unboundedStart')} – {gap.end ?? t('projects.burndown.unboundedEnd')}: {gap.reason}</li>)}</ul>
        </details>
      ) : null}
      {data.emptyReason === 'NO_MEMBERS' ? <EmptyState size="inline" title={t('projects.burndown.noMembers')} /> : (
        <>
          {data.emptyReason === 'NO_HISTORY' ? <EmptyState size="inline" title={t('projects.burndown.noHistory')} body={t('projects.burndown.noHistoryBody')} /> : null}
          <p className="burndown-legend"><span className="burndown-legend__scope">{t('projects.burndown.legendScope')}</span> · <span className="burndown-legend__remaining">{t('projects.burndown.legendRemaining')}</span> · {t('projects.burndown.legendShading')}</p>
          <Chart points={data.points} />
          <details><summary>{t('projects.burndown.dailyValues')}</summary>
            <DataTable label={t('projects.burndown.tableLabel')} rows={data.points} rowKey={point => point.date} columns={[
              { key: 'date', header: t('projects.burndown.columnDate'), render: point => point.date },
              { key: 'scope', header: t('projects.burndown.columnScope'), render: point => point.scope ?? t('projects.burndown.unknown') },
              { key: 'remaining', header: t('projects.burndown.columnRemaining'), render: point => point.remaining ?? t('projects.burndown.unknown') },
            ]} />
          </details>
        </>
      )}
    </>
  );
}

export function MilestoneBurndown({ teamKey, repository, start, end }: { teamKey: string; repository: string; start: string; end: string }) {
  const client = useApolloClient();
  const t = useT();
  const [milestones, setMilestones] = useState<Milestone[] | null>(null);
  const [listError, setListError] = useState('');
  const [selected, setSelected] = useState('');
  const [listAttempt, setListAttempt] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: BurndownResult; error?: string } | null>(null);
  const window = useMemo(() => burndownWindow(start, end), [start, end]);
  const variables = useMemo(() => window ? { milestoneId: selected, ...window } : null, [selected, window]);
  const requestKey = JSON.stringify(variables);
  useEffect(() => {
    let active = true;
    setMilestones(null);
    setListError('');
    async function load() {
      try {
        let after: string | null = null;
        const nodes: Milestone[] = [];
        do {
          const response = await client.query<{ issues: Connection }>({
            query: BURNDOWN_MILESTONES_QUERY,
            variables: { after, filter: { kind: 'MILESTONE', commitmentStatus: 'COMMITTED', team: { key: { eq: teamKey } },
              ...(repository ? { repository: repository === '__none__' ? { isNull: true } : { eq: repository } } : {}) } },
            fetchPolicy: 'no-cache',
          });
          if (!active) return;
          if (!response.data) throw new Error(t('common.mutation.noMilestoneResponse'));
          const page: Connection = response.data.issues;
          nodes.push(...page.nodes);
          after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
        } while (after);
        if (active) {
          setMilestones(nodes);
          setSelected(previous => nodes.some(node => node.id === previous) ? previous : nodes[0]?.id ?? '');
        }
      } catch (error) { if (active) setListError(loadErrorMessage(error) ?? t('projects.burndown.milestonesLoadFailed')); }
    }
    void load();
    return () => { active = false; };
  }, [client, teamKey, repository, listAttempt, window]);
  useEffect(() => {
    if (!selected || !variables) return;
    let active = true;
    void client.query<{ milestoneBurndown: BurndownResult }>({ query: MILESTONE_BURNDOWN_QUERY, variables, fetchPolicy: 'no-cache' })
      .then(response => {
        if (!response.data) throw new Error(t('common.mutation.noBurndownResponse'));
        if (active) setResult({ key: requestKey, data: response.data.milestoneBurndown });
      }).catch((error: unknown) => { if (active) setResult({ key: requestKey, error: loadErrorMessage(error) ?? t('projects.burndown.loadFailedShort') }); });
    return () => { active = false; };
  }, [client, selected, variables, requestKey, attempt]);
  const current = result?.key === requestKey ? result : null;
  function retry() {
    setResult(null);
    setListAttempt(value => value + 1);
    setAttempt(value => value + 1);
  }
  return (
    <section aria-label={t('projects.burndown.aria')}>
      <h2>{t('projects.burndown.title')}</h2>
      <p>{t('projects.burndown.intro')}</p>
      {!window ? <EmptyState size="inline" title={t('projects.burndown.windowInvalid')} /> : listError ? (
        <div role="alert"><EmptyState size="inline" title={t('projects.burndown.loadFailed')} body={listError} action={<Btn variant="subtle" onClick={retry}>{t('projects.burndown.retry')}</Btn>} /></div>
      ) : !milestones ? <LoadingState>{t('projects.cycles.loadingMilestones')}</LoadingState> : milestones.length === 0 ? (
        <EmptyState size="inline" title={t('projects.burndown.emptyTitle')} body={t('projects.burndown.emptyBody')} />
      ) : (
        <>
          <Field label={t('projects.burndown.milestoneLabel')}><Select value={selected} onChange={event => setSelected(event.target.value)}>
            {milestones.map(milestone => <option key={milestone.id} value={milestone.id}>{milestone.identifier} · {milestone.title}</option>)}
          </Select></Field>
          {current?.error ? (
            <div role="alert"><EmptyState size="inline" title={t('projects.burndown.loadFailed')} body={current.error} action={<Btn variant="subtle" onClick={retry}>{t('projects.burndown.retry')}</Btn>} /></div>
          ) : current?.data ? <BurndownValues data={current.data} /> : <LoadingState>{t('projects.burndown.loading')}</LoadingState>}
        </>
      )}
    </section>
  );
}
