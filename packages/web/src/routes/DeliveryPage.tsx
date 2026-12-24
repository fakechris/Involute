import { gql } from '@apollo/client';
import { useApolloClient, useQuery } from '@apollo/client/react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { loadErrorMessage } from '../lib/load-errors';
import { SHELL_TEAMS_QUERY } from '../board/queries';
import type { TeamSummary } from '../board/types';
import { readStoredTeamKey, writeStoredTeamKey } from '../board/utils';
import { Select } from '../components/controls';
import { DataTable } from '../components/DataTable';
import { IssueRow } from '../components/list';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { Btn } from '../components/Primitives';
import { ProjectFilterCombobox } from '../components/ProjectFilterCombobox';
import { Badge, EmptyState, LoadingState, SegmentedControl, StatRow, StatTile } from '../components/status';
import { formatDay, parseFactWindow, windowForPreset, windowRange } from '../work/timeline-model';
import { MilestoneBurndown } from './MilestoneBurndown';
import { NO_REPOSITORY_OPTIONS, useProjectParam } from './work-filter-match';
import { useT } from '../i18n';
import type { PlainMessageKey } from '../i18n';

export const DELIVERY_QUERY = gql`
  query DeliveryLatency(
    $teamKey: String!
    $from: String!
    $to: String!
    $timeZone: String!
    $repository: String
    $sample: DeliveryLatencySample
    $after: String
  ) {
    deliveryLatency(
      teamKey: $teamKey
      from: $from
      to: $to
      timeZone: $timeZone
      repository: $repository
      sample: $sample
      first: 100
      after: $after
    ) {
      definitionVersion
      repository
      window {
        start
        end
      }
      coverage {
        workCount
        noHistoryCount
        openEpisodeCount
        closedWithoutAcceptanceCount
        unknownEpisodeCount
      }
      leadTime {
        sampleCount
        p50Ms
        p90Ms
        emptyReason
        coverage {
          acceptedCount
          missingCount
        }
      }
      cycleTime {
        sampleCount
        p50Ms
        p90Ms
        emptyReason
        coverage {
          acceptedCount
          missingCount
        }
      }
      reviewWait {
        sampleCount
        p50Ms
        p90Ms
        emptyReason
        coverage {
          acceptedCount
          missingCount
        }
      }
      nodes {
        id
        identifier
        title
        repository
        state {
          name
          type
        }
        sampleEpisodeCount
        episodes {
          outcome
          ageMs
        }
        runs {
          wallClockSumMs
          wallClockUnionMs
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export const DELIVERY_PROJECTS_QUERY = gql`
  query DeliveryProjects($teamKey: String!) {
    projectSummary(teamFilter: { key: { eq: $teamKey } }) {
      totalCount
      noRepositoryCount
      projects {
        repository
        name
        identifier
        totalCount
      }
    }
  }
`;

type Sample = 'LEAD_TIME' | 'CYCLE_TIME' | 'REVIEW_WAIT' | 'OPEN';
interface ProjectSummary {
  totalCount: number;
  noRepositoryCount: number;
  projects: {
    repository: string;
    name: string;
    identifier: string | null;
    totalCount: number;
  }[];
}

interface Metric {
  sampleCount: number;
  p50Ms: number | null;
  p90Ms: number | null;
  emptyReason: string | null;
  coverage: { missingCount: number };
}

interface Work {
  id: string;
  identifier: string;
  title: string;
  repository: string | null;
  state: { name: string; type: string };
  sampleEpisodeCount: number;
  episodes: { outcome: string; ageMs: number | null }[];
  runs: { wallClockSumMs: number | null; wallClockUnionMs: number | null };
}
export interface DeliveryResult {
  definitionVersion: string;
  repository: string | null;
  window: { start: string; end: string };
  leadTime: Metric;
  cycleTime: Metric;
  reviewWait: Metric;
  coverage: {
    workCount: number;
    noHistoryCount: number;
    openEpisodeCount: number;
    closedWithoutAcceptanceCount: number;
    unknownEpisodeCount: number;
  };
  nodes: Work[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

const METRICS = [
  { key: 'leadTime', sample: 'LEAD_TIME', labelKey: 'delivery.metric.leadTime' },
  { key: 'cycleTime', sample: 'CYCLE_TIME', labelKey: 'delivery.metric.cycleTime' },
  { key: 'reviewWait', sample: 'REVIEW_WAIT', labelKey: 'delivery.metric.reviewWait' },
] as const satisfies ReadonlyArray<{ key: 'leadTime' | 'cycleTime' | 'reviewWait'; sample: string; labelKey: PlainMessageKey }>;

function age(work: Work): number | null {
  const known = work.episodes
    .filter((episode) => episode.outcome === 'OPEN' && episode.ageMs !== null)
    .map((episode) => episode.ageMs!);
  return known.length ? Math.max(...known) : null;
}
export function DeliveryPage() {
  const t = useT();
  const client = useApolloClient();
  const duration = (ms: number | null): string => {
    if (ms === null) return t('delivery.duration.unknown');
    if (ms < 60_000) return t('delivery.duration.lessMinute');
    if (ms < 3_600_000) return t('delivery.duration.minutes', { count: Math.round(ms / 60_000) });
    if (ms < 86_400_000) return t('delivery.duration.hours', { count: (ms / 3_600_000).toFixed(1) });
    return t('delivery.duration.days', { count: (ms / 86_400_000).toFixed(1) });
  };
  const emptyReason = (metric: Metric) =>
    metric.emptyReason === 'INSUFFICIENT_HISTORY' ? t('delivery.empty.insufficientHistory') : t('delivery.empty.noAccepted');
  const [params, setParams] = useSearchParams();
  const { data: teamData, error: teamError, refetch: refetchTeams } = useQuery<{ teams: { nodes: TeamSummary[] } }>(SHELL_TEAMS_QUERY, {
    fetchPolicy: 'cache-and-network',
  });
  const teams = teamData?.teams.nodes ?? [];
  const requestedTeamKey = params.get('team');
  const storedTeamKey = readStoredTeamKey();
  const team = teams.find(({ key }) => key === requestedTeamKey)
    ?? teams.find(({ key }) => key === storedTeamKey)
    ?? (teams.length === 1 ? teams[0] : undefined);
  const teamKey = team?.key ?? '';
  const [project, setProject] = useProjectParam();
  const [now] = useState(() => new Date());
  const factWindow = parseFactWindow(params.get('from'), params.get('to'), now) ?? windowForPreset('30d', now)!;
  const from = formatDay(factWindow.from);
  const to = formatDay(factWindow.to);
  const range = windowRange(factWindow);
  const start = range.start.toISOString();
  const end = range.end.toISOString();
  const hasTimelineProject = Boolean(project && project !== '__none__');
  const timelineParams = new URLSearchParams({ view: 'timeline', from, to });
  if (hasTimelineProject) timelineParams.set('project', project);
  const rawSample = params.get('sample');
  const sample = ['LEAD_TIME', 'CYCLE_TIME', 'REVIEW_WAIT', 'OPEN'].includes(rawSample ?? '') ? (rawSample as Sample) : null;
  const variables = useMemo(
    () => ({ teamKey, from, to, timeZone: 'UTC', repository: project || null, sample }),
    [teamKey, from, to, project, sample],
  );
  const requestKey = JSON.stringify(variables);
  const [result, setResult] = useState<{ key: string; data?: DeliveryResult; error?: string } | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const { data: projectData } = useQuery<{ projectSummary: ProjectSummary }>(DELIVERY_PROJECTS_QUERY, {
    variables: { teamKey },
    skip: !teamKey,
  });
  const projects = (projectData?.projectSummary.projects ?? []).map((project) => ({
    id: project.identifier ?? project.repository,
    identifier: project.identifier ?? project.repository,
    name: project.repository,
    title: project.name || project.repository,
    key: project.repository,
    issueCount: project.totalCount,
  }));
  const noRepositoryOptions = NO_REPOSITORY_OPTIONS.map((option) => ({
    ...option,
    count: projectData?.projectSummary.noRepositoryCount ?? 0,
  }));
  useEffect(() => {
    if (!teamKey) return;
    let active = true;
    async function load() {
      try {
        let after: string | null = null;
        let combined: DeliveryResult | undefined;
        do {
          const response = await client.query<{ deliveryLatency: DeliveryResult }>({
            query: DELIVERY_QUERY,
            variables: { ...variables, after },
            fetchPolicy: 'no-cache',
          });
          if (!active) return;
          if (!response.data) throw new Error(t('common.mutation.noDeliveryLatencyResponse'));
          const page: DeliveryResult = response.data.deliveryLatency;
          combined = { ...page, nodes: [...(combined?.nodes ?? []), ...page.nodes] };
          after = sample && page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
        } while (after);
        if (active && combined) setResult({ key: requestKey, data: combined });
      } catch (error) {
        if (active) {
          setResult({ key: requestKey, error: loadErrorMessage(error) ?? t('delivery.error.loadFailed') });
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [client, requestKey, variables, sample, teamKey, retryAttempt]);
  const current = result?.key === requestKey ? result : null;
  const data = current?.data;
  function href(next: Sample) {
    const updated = new URLSearchParams(params);
    updated.set('from', from);
    updated.set('to', to);
    updated.set('sample', next);
    return `?${updated}`;
  }

  const select = (next: Sample) => setParams(new URLSearchParams(href(next).slice(1)));
  function retry() {
    setResult(null);
    setRetryAttempt((attempt) => attempt + 1);
  }

  function changeWindow(value: string) {
    const updated = new URLSearchParams(params);
    const today = windowForPreset('30d', now)!.to;
    updated.set('to', formatDay(today));
    updated.set('from', formatDay(new Date(today.getTime() - (Number(value) - 1) * 86_400_000)));
    setParams(updated);
  }

  function changeTeam(key: string) {
    const updated = new URLSearchParams(params);
    updated.set('team', key);
    updated.delete('project');
    writeStoredTeamKey(key);
    setParams(updated);
  }

  const days = (new Date(end).getTime() - new Date(start).getTime()) / 86_400_000;
  const presets = [7, 30, 90].map((day) => ({ value: String(day), label: t('delivery.window.presetDays', { count: day }) }));
  const rows = data ? METRICS.map((metric) => ({ ...metric, label: t(metric.labelKey), metric: data[metric.key] })) : [];
  const max = Math.max(1, ...rows.map((row) => row.metric.p90Ms ?? 0));
  const works = [...(data?.nodes ?? [])].sort((a, b) =>
    sample === 'OPEN' ? (age(b) ?? -1) - (age(a) ?? -1) : a.identifier.localeCompare(b.identifier),
  );
  const totalSamples = data
    ? sample === 'OPEN'
      ? data.coverage.openEpisodeCount
      : rows.find((row) => row.sample === sample)?.metric.sampleCount ?? 0
    : 0;
  const lowCoverage = data && (
    rows.some((row) => row.metric.coverage.missingCount > 0 || row.metric.sampleCount < 5) ||
    data.coverage.noHistoryCount > 0 ||
    data.coverage.unknownEpisodeCount > 0
  );

  return (
    <div className="observation-page">
      <PageHeader title={t('shell.nav.delivery')} hint={teams.length === 1 ? team?.name : undefined} />
      {teams.length > 1 || teamKey ? (
        <PageToolbar
          projects={
            <>
              {teams.length > 1 ? (
                <Select size="sm" aria-label={t('delivery.team.aria')} value={teamKey} onChange={(event) => changeTeam(event.target.value)}>
                  <option value="" disabled>{t('delivery.team.choose')}</option>
                  {teams.map(({ id, key, name }) => <option key={id} value={key}>{name} ({key})</option>)}
                </Select>
              ) : null}
              {teamKey ? (
                <ProjectFilterCombobox
                  projects={projects}
                  selectedProjectKey={project || null}
                  totalCount={projectData?.projectSummary.totalCount ?? 0}
                  onSelectProject={setProject}
                  extraOptions={noRepositoryOptions}
                  teamKey={teamKey}
                  showQuickPills
                />
              ) : null}
            </>
          }
          view={
            teamKey ? (
              <SegmentedControl
                aria-label={t('delivery.window.aria')}
                options={presets}
                value={String(days)}
                onChange={changeWindow}
              />
            ) : null
          }
        />
      ) : null}
      <PageBody width="wide">
        {!teamData && teamError ? (
          <div role="alert">
            <EmptyState
              title={t('delivery.error.teamsTitle')}
              body={loadErrorMessage(teamError)}
              action={<Btn variant="subtle" onClick={() => { refetchTeams().catch(() => undefined); }}>{t('common.retry')}</Btn>}
            />
          </div>
        ) : !teamData ? (
          <LoadingState>{t('delivery.loading.teams')}</LoadingState>
        ) : teams.length === 0 ? (
          <EmptyState title={t('delivery.empty.noTeams')} body={t('delivery.empty.noTeamsBody')} />
        ) : !teamKey ? (
          <EmptyState title={t('delivery.empty.selectTeam')} body={t('delivery.empty.selectTeamBody')} />
        ) : !current ? (
          <LoadingState>{t('delivery.loading.latency')}</LoadingState>
        ) : current.error ? (
          <div role="alert">
            <EmptyState
              title={t('delivery.error.latencyTitle')}
              body={current.error}
              action={
                <Btn variant="subtle" onClick={retry}>
                  {t('common.retry')}
                </Btn>
              }
            />
          </div>
        ) : data ? (
          <div className="bugs-content">
            <p>
              {t('delivery.definition', { version: data.definitionVersion, from, to })}
            </p>
            {hasTimelineProject ? <Link className="ui-action ui-action--subtle" to={`/graph?${timelineParams}`}>{t('delivery.action.openTimeline')}</Link> : null}
            <StatRow aria-label={t('delivery.samples.aria')}>
              {rows.map(({ key, label, sample: next, metric }) => (
                <StatTile
                  key={key}
                  label={label}
                  to={href(next)}
                  value={metric.sampleCount === 0 ? t('delivery.samples.none') : t('delivery.samples.percentiles', { p50: duration(metric.p50Ms), p90: duration(metric.p90Ms) })}
                  detail={
                    <>
                      {t('delivery.samples.count', { count: metric.sampleCount })} {metric.sampleCount === 0 ? emptyReason(metric) : null}
                    </>
                  }
                />
              ))}
            </StatRow>
            {lowCoverage ? (
              <p>
                <Badge tone="warn">{t('delivery.coverage.low')}</Badge> {t('delivery.coverage.lowHint')} {rows.map((row) => t('delivery.coverage.missing', { label: row.label, count: row.metric.coverage.missingCount })).join(' · ')}
              </p>
            ) : null}
            <p>
              {t('delivery.coverage.items', { count: data.coverage.workCount })} · {t('delivery.coverage.noHistory', { count: data.coverage.noHistoryCount })} · {t('delivery.coverage.open', { count: data.coverage.openEpisodeCount })}
              {' · '}{t('delivery.coverage.closedWithoutAcceptance', { count: data.coverage.closedWithoutAcceptanceCount })} · {t('delivery.coverage.unknown', { count: data.coverage.unknownEpisodeCount })}
            </p>
            <section aria-label={t('delivery.chart.aria')}>
              <h2>{t('delivery.chart.title')}</h2>
              {rows.flatMap(({ key, label, sample: next, metric }) =>
                (['p50Ms', 'p90Ms'] as const).map((percentile) => (
                  <button
                    key={`${key}-${percentile}`}
                    className="delivery-percentile"
                    type="button"
                    aria-label={t('delivery.chart.sampleAria', {
                      label,
                      percentile: percentile === 'p50Ms' ? 'P50' : 'P90',
                      value: metric.sampleCount ? duration(metric[percentile]) : t('delivery.samples.none'),
                      count: metric.sampleCount,
                    })}
                    onClick={() => select(next)}
                  >
                    <span>
                      {label} {percentile === 'p50Ms' ? 'P50' : 'P90'} · {metric.sampleCount ? duration(metric[percentile]) : t('delivery.samples.none')}
                    </span>
                    <svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
                      <rect width={(metric[percentile] ?? 0) / max * 100} height="6" />
                    </svg>
                  </button>
                )),
              )}
              <DataTable
                label={t('delivery.table.label')}
                rows={rows}
                rowKey={(row) => row.key}
                columns={[
                  { key: 'metric', header: t('delivery.table.metric'), render: (row) => row.label },
                  { key: 'p50', header: 'P50', render: (row) => row.metric.sampleCount ? duration(row.metric.p50Ms) : t('delivery.samples.none') },
                  { key: 'p90', header: 'P90', render: (row) => row.metric.sampleCount ? duration(row.metric.p90Ms) : t('delivery.samples.none') },
                  { key: 'count', header: t('delivery.table.samples'), render: (row) => row.metric.sampleCount },
                ]}
              />
            </section>
            <Btn variant="subtle" onClick={() => select('OPEN')}>
              {t('delivery.action.showOpenItems')}
            </Btn>
            {sample ? (
              <section aria-label={t('delivery.drilldown.aria')}>
                <h2>{sample === 'OPEN' ? t('delivery.drilldown.openTitle') : t('delivery.drilldown.samplesTitle', { label: rows.find((row) => row.sample === sample)?.label ?? '' })}</h2>
                <p>
                  {t('delivery.drilldown.summary', { items: works.length, samples: works.reduce((sum, work) => sum + work.sampleEpisodeCount, 0), total: totalSamples })}
                </p>
                {works.length === 0 ? (
                  <EmptyState size="inline" title={t('delivery.empty.noMatching')} />
                ) : (
                  <ul>
                    {works.map((work) => (
                      <IssueRow
                        key={work.id}
                        issue={work}
                        open="drawer"
                        showState
                        age={sample === 'OPEN' ? t('delivery.row.age', { duration: duration(age(work)) }) : undefined}
                        detail={
                          <>
                            {t('delivery.row.runWallClock', { sum: duration(work.runs.wallClockSumMs), union: duration(work.runs.wallClockUnionMs) })}
                          </>
                        }
                      />
                    ))}
                  </ul>
                )}
              </section>
            ) : null}
          </div>
        ) : null}
        {teamKey ? (
          <MilestoneBurndown key={`${teamKey}:${project}`} teamKey={teamKey} repository={project} start={start} end={end} />
        ) : null}
      </PageBody>
    </div>
  );
}
