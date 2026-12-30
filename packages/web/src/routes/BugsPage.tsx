import { mergeRows, MoreResults, usePageScope } from '../components/MoreResults';
import { resolutionOptions } from '../work/resolution';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@apollo/client/react';
import { useNavigate } from 'react-router-dom';

import { BUGS_PAGE_QUERY, ISSUE_UPDATE_MUTATION } from '../board/queries';
import { severityLabel } from '../board/severity';
import type {
  BugMetricsData,
  BugsPageQueryData,
  BugsPageQueryVariables,
  IssueSummary,
  IssueUpdateMutationData,
  IssueUpdateMutationVariables,
  WorkflowStateSummary,
} from '../board/types';
import { useListKeys } from '../components/useListKeys';
import { fetchSessionState } from '../lib/session';
import { readStoredTeamKey } from '../board/utils';
import { IcoBug } from '../components/Icons';
import { FixedBetweenDeploys } from '../components/FixedBetweenDeploys';
import { IssueRow, ListRow, useIssueHref } from '../components/list';
import { Btn, PriorityIcon } from '../components/Primitives';
import { Select } from '../components/controls';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { ProjectFilterCombobox } from '../components/ProjectFilterCombobox';
import { ProjectBadge } from '../components/ProjectBadge';
import { ReportBugDialog } from '../components/ReportBugDialog';
import { Badge, EmptyState, InlineError, LoadingState, StatRow, StatTile } from '../components/status';
import { usePhoneScreen } from '../lib/phone-screen';
import { changeErrorMessage, readOnlyTeamMessage } from '../lib/load-errors';
import { useWorkFilters, WorkFilterBar } from '../components/WorkFilterBar';
import { placementProjects } from '../work/placement';
import { GRAPH_PROJECTS_QUERY } from '../work/queries';
import type { GraphProjectsQueryData } from '../work/types';
import { matchesProject, matchesWorkFilters, projectsFromCounts, useProjectParam, NO_REPOSITORY_OPTIONS } from './work-filter-match';
import { stateLabel, useT } from '../i18n';
import type { PlainMessageKey } from '../i18n';

const CLOSED_STATE_TYPES = new Set(['COMPLETED', 'CANCELED']);
const BUG_LABEL_NAMES = ['bug', 'Bug', 'BUG'];

function formatAge(days: number | null): string {
  if (days === null) {
    return '—';
  }
  return days < 1 ? '<1' : String(Math.round(days));
}

function formatWeekLabel(weekStart: string): string {
  return weekStart.slice(5);
}

export function BugsPage() {
  const t = useT();
  const navigate = useNavigate();
  const issueHref = useIssueHref();
  const teamKey = readStoredTeamKey();
  const pageIsCurrent = usePageScope(teamKey);
  const [isReportBugOpen, setIsReportBugOpen] = useState(false);

  const queryVariables: BugsPageQueryVariables = {
    ...(teamKey ? { teamFilter: { key: { eq: teamKey } } } : {}),
    issueFilter: {
      commitmentStatus: 'COMMITTED',
      labels: { some: { name: { in: BUG_LABEL_NAMES } } },
      ...(teamKey ? { team: { key: { eq: teamKey } } } : {}),
    },
  };

  const { data, error, loading, refetch, fetchMore } = useQuery<BugsPageQueryData, BugsPageQueryVariables>(
    BUGS_PAGE_QUERY,
    {
      variables: queryVariables,
      fetchPolicy: 'cache-and-network',
    },
  );

  const page = data?.issues.pageInfo;
  const summary = data?.bugSummary ?? null;
  // The chosen team, else the first one this person can write to (INV-2148): a
  // read-only first team must not hide Report bug when another team allows it.
  const reportTeam = data?.teams?.nodes.find((team) => team.key === teamKey)
    ?? data?.teams?.nodes.find((team) => team.viewerCanWrite)
    ?? data?.teams?.nodes[0];
  const { data: reportProjectData, loading: reportProjectsLoading } = useQuery<GraphProjectsQueryData>(GRAPH_PROJECTS_QUERY, {
    variables: { teamFilter: { key: { eq: reportTeam?.key } } },
    skip: !reportTeam?.viewerCanWrite,
  });
  const reportProjects = useMemo(() => placementProjects(reportProjectData?.projectSummary), [reportProjectData?.projectSummary]);

  const openBugs = useMemo(() => {
    const nodes = data?.issues.nodes ?? [];
    return nodes
      .filter((issue) => !CLOSED_STATE_TYPES.has(issue.state.type))
      .sort((a, b) => {
        const priorityA = a.priority === 0 ? Number.MAX_SAFE_INTEGER : a.priority;
        const priorityB = b.priority === 0 ? Number.MAX_SAFE_INTEGER : b.priority;
        if (priorityA !== priorityB) {
          return priorityA - priorityB;
        }
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [data?.issues.nodes]);

  const statesByTeam = useMemo(
    () => new Map((data?.teams?.nodes ?? []).map((team) => [team.id, [...(team?.states?.nodes ?? [])].sort((a, b) => a.position - b.position)])),
    [data?.teams?.nodes],
  );
  const [viewerId, setViewerId] = useState<string | null>(null);
  useEffect(() => {
    fetchSessionState().then((session) => setViewerId(session.viewer?.id ?? null)).catch(() => setViewerId(null));
  }, []);
  // Project and work filters narrow the open-bug list; the statistics stay team-wide (INV-1314).
  const [project, setProject] = useProjectParam();
  const workFilters = useWorkFilters();
  const projects = useMemo(
    () => projectsFromCounts((summary?.byRepository ?? []).map((row) => ({ repository: row.repository, project: row.project, count: row.openCount }))),
    [summary?.byRepository],
  );
  const visibleBugs = useMemo(
    () =>
      openBugs.filter((issue) =>
        matchesProject(issue.repository, project, issue.workProject) &&
        matchesWorkFilters(
          {
            title: issue.title,
            description: issue.description,
            kind: issue.kind,
            priority: issue.priority,
            labelNames: issue.labels.nodes.map((label) => label.name),
            assigneeId: issue.assignee?.id ?? null,
          },
          workFilters.filters,
          viewerId,
        ),
      ),
    [openBugs, project, workFilters.filters, viewerId],
  );
  // J/K and Enter like the other queues (INV-1133); Enter opens the bug in the drawer, like a click (INV-1387).
  const listKeys = useListKeys(visibleBugs, {
    onClear: () => undefined,
    onOpen: (issue) => navigate(issueHref(issue, 'drawer'), { preventScrollReset: true }),
    onSelectAll: () => undefined,
    onToggle: () => undefined,
  }, !isReportBugOpen);

  const urgentHighOpen =
    summary?.byPriority
      .filter((entry) => entry.priority === 1 || entry.priority === 2)
      .reduce((sum, entry) => sum + entry.count, 0) ?? 0;
  const maxWeekCount = Math.max(1, ...(summary?.createdPerWeek.map((week) => week.count) ?? [1]));

  return (
    <div className="observation-page">
      <PageHeader
        icon={<IcoBug size={14} />}
        title={t('shell.nav.bugs')}
        count={error ? undefined : summary?.openCount}
        actions={!data || reportTeam?.viewerCanWrite ? (
          // Shown while the page loads, disabled until it knows which team the bug goes to.
          <Btn variant="accent" disabled={!data || (reportProjectsLoading && !reportProjectData)} onClick={() => setIsReportBugOpen(true)}>
            {t('bugs.report.submit')}
          </Btn>
        ) : null}
      />
      <PageToolbar
        aria-label={t('bugs.filters.label')}
        projects={
          <ProjectFilterCombobox
            projects={projects}
            selectedProjectKey={project || null}
            totalCount={summary?.openCount ?? 0}
            onSelectProject={setProject}
            extraOptions={NO_REPOSITORY_OPTIONS}
            showQuickPills
          />
        }
        filters={<WorkFilterBar {...workFilters} />}
      />

      <PageBody width="wide">
        {error ? (
          <div role="alert">
            <EmptyState
              title={t('bugs.error.title')}
              body={t('bugs.common.apiServerHint')}
              action={
                <Btn variant="subtle" onClick={() => void refetch()}>
                  {t('common.retry')}
                </Btn>
              }
            />
          </div>
        ) : loading && !summary ? (
          <LoadingState>{t('bugs.loading')}</LoadingState>
        ) : summary ? (
          <div className="bugs-content">
            <div className="quality-scope">{t('bugs.scope', { scope: teamKey || t('bugs.allTeams') })}</div>
            <StatRow aria-label={t('bugs.stats.label')}>
              <StatTile value={summary.openCount} label={t('bugs.stats.open')} />
              <StatTile value={summary.unclaimedOpenCount} label={t('bugs.stats.unclaimed')} />
              <StatTile value={urgentHighOpen} label={t('bugs.stats.urgentHigh')} />
              <StatTile value={formatAge(summary.avgOpenAgeDays)} label={t('bugs.stats.avgAge')} />
              {summary.metrics && (
                <StatTile
                  tone={summary.metrics.breachedOpen.length ? 'alert' : 'default'}
                  value={`${summary.metrics.breachedOpen.length} / ${summary.metrics.atRiskOpenCount}`}
                  label={t('bugs.triage.pastSla')}
                />
              )}
            </StatRow>

            {summary.metrics && <BugDeadlines metrics={summary.metrics} />}
            <details className="quality-details">
              <summary>{t('bugs.analysis')}</summary>
              <div className="quality-details__body">
                {summary.metrics ? <BugTriageMetrics metrics={summary.metrics} /> : null}
                <FixedBetweenDeploys repositories={summary.byRepository.flatMap((row) => (row.repository ? [row.repository] : []))} />

                <div className="bugs-grid">
                  <section className="bugs-panel" aria-label={t('bugs.byProject.label')}>
                    <h2 className="bugs-panel__title">{t('bugs.byProject.title')}</h2>
                    {summary.byRepository.length === 0 ? (
                      <p className="bugs-panel__empty">{t('bugs.byProject.empty')}</p>
                    ) : (
                      <table className="bugs-table">
                        <thead>
                          <tr>
                            <th>{t('bugs.byProject.project')}</th>
                            <th>{t('bugs.byProject.open')}</th>
                            <th>{t('bugs.byProject.closed')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {summary.byRepository.map((row) => (
                            <tr key={row.repository ?? row.project?.identifier ?? '__none__'}>
                              <td className={row.repository ? 'mono' : undefined}>{row.repository ?? row.project?.title ?? t('project.none')}</td>
                              <td>{row.openCount}</td>
                              <td>{row.closedCount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>

                  <section className="bugs-panel" aria-label={t('bugs.byType.label')}>
                    <h2 className="bugs-panel__title">{t('bugs.byType.title')}</h2>
                    {summary.byTypeLabel.length === 0 ? (
                      <p className="bugs-panel__empty">{t('bugs.byType.empty')}</p>
                    ) : (
                      <table className="bugs-table">
                        <thead>
                          <tr>
                            <th>{t('bugs.byType.labelName')}</th>
                            <th>{t('bugs.byType.open')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {summary.byTypeLabel.map((row) => (
                            <tr key={row.label}>
                              <td>{row.label}</td>
                              <td>{row.count}</td>
                            </tr>
                        ))}
                        </tbody>
                      </table>
                    )}
                  </section>

                  <section className="bugs-panel" aria-label={t('bugs.bySeverity.label')}>
                    <h2 className="bugs-panel__title">{t('bugs.bySeverity.title')}</h2>
                    {(summary.bySeverity ?? []).length === 0 ? (
                      <p className="bugs-panel__empty">{t('bugs.bySeverity.empty')}</p>
                    ) : (
                      <table className="bugs-table">
                        <thead>
                          <tr>
                            <th>{t('bugs.bySeverity.severity')}</th>
                            <th>{t('bugs.bySeverity.open')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(summary.bySeverity ?? []).map((row) => (
                            <tr key={row.severity ?? '__none__'}>
                              <td>{row.severity ? severityLabel(row.severity) : t('severity.none')}</td>
                              <td>{row.count}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>

                  <section className="bugs-panel" aria-label={t('bugs.duplicated.label')}>
                    <h2 className="bugs-panel__title">{t('bugs.duplicated.title')}</h2>
                    {(summary.mostDuplicated ?? []).length === 0 ? (
                      <p className="bugs-panel__empty">{t('bugs.duplicated.empty')}</p>
                    ) : (
                      <table className="bugs-table">
                        <thead>
                          <tr>
                            <th>{t('bugs.duplicated.bug')}</th>
                            <th>{t('bugs.duplicated.duplicates')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(summary.mostDuplicated ?? []).map((bug) => (
                            <tr key={bug.id}>
                              <td>
                                <ListRow
                                  as="div"
                                  variant="compact"
                                  rowTitle={t('bugs.duplicated.rowTitle')}
                                  leading={<PriorityIcon level={bug.priority} size={12} />}
                                  id={bug.identifier}
                                  title={bug.title}
                                  to={`/issue/${encodeURIComponent(bug.identifier)}`}
                                  clickTo={issueHref(bug, 'drawer')}
                                />
                              </td>
                              <td className="mono">{bug.duplicateCount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>
                </div>

                <section className="bugs-panel" aria-label={t('bugs.trend.label')}>
                  <h2 className="bugs-panel__title">{t('bugs.trend.title')}</h2>
                  <div className="bugs-trend">
                    {summary.createdPerWeek.map((week) => (
                      <div className="bugs-trend__week" key={week.weekStart}>
                        <span className="bugs-trend__count">{week.count}</span>
                        <div className="bugs-trend__bar-track">
                          <div
                            className="bugs-trend__bar"
                            style={{ height: `${(week.count / maxWeekCount) * 100}%` }}
                          />
                        </div>
                        <span className="bugs-trend__label">{formatWeekLabel(week.weekStart)}</span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </details>

            <section className="bugs-panel" aria-label={t('bugs.open.label')}>
              <h2 className="bugs-panel__title">{t('bugs.open.title')} <span className="quality-scope">{t('bugs.shown', { count: visibleBugs.length })}</span></h2>
              {page?.hasNextPage && visibleBugs.length === 0 ? (
                <p className="bugs-panel__empty">{t('bugs.partialEmpty')}</p>
              ) : openBugs.length === 0 ? (
                <p className="bugs-panel__empty">{t('bugs.open.empty')}</p>
              ) : visibleBugs.length === 0 ? (
                <p className="bugs-panel__empty">{t('bugs.open.noMatch')}</p>
              ) : (
                <>
                {visibleBugs.some((issue) => issue.viewerCanWrite === false) ? (
                  <p className="page-note page-note--wrap" role="note">{readOnlyTeamMessage()}</p>
                ) : null}
                <ul className="list-rows" aria-label={t('bugs.open.listLabel')}>
                  {visibleBugs.map((issue) => (
                    <BugRow
                      key={issue.id}
                      issue={issue}
                      states={statesByTeam.get(issue.team.id) ?? []}
                      canWrite={issue.viewerCanWrite !== false}
                      viewerId={viewerId}
                      focused={listKeys.focusedId === issue.id}
                      onRefresh={() => void refetch()}
                    />
                  ))}
                </ul>
                </>
              )}
              <MoreResults key={teamKey}
                page={data?.issues?.pageInfo}
                busy={loading}
                load={(after) => fetchMore({
                  variables: { after },
                  updateQuery: (previous, { fetchMoreResult }) => !pageIsCurrent() ? previous : ({
                    ...fetchMoreResult,
                    issues: {
                      ...fetchMoreResult.issues,
                      nodes: mergeRows(previous.issues.nodes, fetchMoreResult.issues.nodes),
                    },
                  }),
                })}
              />
            </section>
          </div>
        ) : null}
      </PageBody>
      {isReportBugOpen && reportTeam?.viewerCanWrite ? (
        <ReportBugDialog
          isOpen
          teamId={reportTeam.id}
          teamKey={reportTeam.key}
          projects={reportProjects}
          labels={data?.issueLabels?.nodes ?? []}
          boardRepository={project}
          onClose={() => setIsReportBugOpen(false)}
          onReported={() => void refetch().catch(() => undefined)}
        />
      ) : null}
    </div>
  );
}

const SOURCE_LABEL: Record<BugMetricsData['bySource'][number]['source'], PlainMessageKey> = {
  HUMAN_REPORT: 'bugs.triage.source.human',
  AGENT: 'bugs.triage.source.agent',
  OTHER: 'bugs.triage.source.other',
};

function formatRate(rate: number | null | undefined): string {
  return rate === null || rate === undefined ? '—' : `${Math.round(rate * 100)}%`;
}

function useFormatHours() {
  const t = useT();
  return (hours: number | null): string => {
    if (hours === null) return '—';
    return hours < 48 ? t('bugs.common.hours', { count: hours }) : t('bugs.common.days', { count: Math.round(hours / 24) });
  };
}

function BugDeadlines({ metrics }: { metrics: BugMetricsData }) {
  const t = useT();
  const formatHours = useFormatHours();
  // The tile above says there are none; a phone keeps the room for the bugs.
  if (usePhoneScreen() && metrics.breachedOpen.length === 0) return null;
  return (
    <section className="bugs-panel" aria-label={t('bugs.triage.pastSlaLabel')}>
      <h2 className="bugs-panel__title">{t('bugs.triage.pastSlaTitle')}</h2>
      {metrics.breachedOpen.length === 0 ? (
        <p className="bugs-panel__empty">{t('bugs.triage.pastSlaEmpty')}</p>
      ) : (
        <ul className="list-rows">
          {metrics.breachedOpen.map((bug) => (
            <IssueRow
              key={bug.id}
              issue={bug}
              open="drawer"
              alert
              meta={<Badge tone="danger">{t('bugs.triage.overdue', { duration: formatHours(bug.overdueHours) })}</Badge>}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Bug route v1 health (INV-751): how fast bugs are triaged and fixed, and where they come from. */
function BugTriageMetrics({ metrics }: { metrics: BugMetricsData }) {
  const t = useT();
  const slaClosed = metrics.slaMetCount + metrics.slaBreachedClosedCount;
  const formatHours = useFormatHours();
  return (
    <>
      <StatRow aria-label={t('bugs.triage.label')}>
        {metrics.regression ? (
          <StatTile
            tone={metrics.regression.regressedCount ? 'alert' : 'default'}
            value={formatRate(metrics.regression.regressionRate)}
            label={t('bugs.triage.regressionRate', {
              regressed: metrics.regression.regressedCount,
              delivered: metrics.regression.deliveredCount,
              days: metrics.regression.windowDays,
            })}
          />
        ) : null}
        <StatTile to="/candidates?type=bug" value={metrics.untriagedCount} label={t('bugs.triage.untriaged')} />
        <StatTile
          value={`${formatHours(metrics.triageHoursP50)} / ${formatHours(metrics.triageHoursP90)}`}
          label={t('bugs.triage.timeToTriage', { count: metrics.triagedCount })}
        />
        <StatTile
          value={metrics.slaMetRate === null ? '—' : `${Math.round(metrics.slaMetRate * 100)}%`}
          label={t('bugs.triage.closedWithinSla', { met: metrics.slaMetCount, total: slaClosed })}
          title={t('bugs.triage.closedWithinSlaTitle')}
        />
        <StatTile
          tone={metrics.unplacedOpenCount ? 'alert' : 'default'}
          value={metrics.unplacedOpenCount}
          label={t('bugs.triage.unplaced')}
        />
        {metrics.reopenedCount !== undefined ? (
          <StatTile
            value={formatRate(metrics.reopenRate)}
            label={t('bugs.triage.reopened', { reopened: metrics.reopenedCount, closed: metrics.closedEverCount ?? 0 })}
          />
        ) : null}
        {metrics.reopenedAfterAutoAcceptCount !== undefined ? (
          <StatTile
            tone={metrics.reopenedAfterAutoAcceptCount ? 'alert' : 'default'}
            value={formatRate(metrics.reopenedAfterAutoAcceptRate)}
            label={t('bugs.triage.reopenedAfterAutoAccept', { count: metrics.reopenedAfterAutoAcceptCount, total: metrics.autoAcceptedCount ?? 0 })}
          />
        ) : null}
      </StatRow>

      <div className="bugs-grid">
        <section className="bugs-panel" aria-label={t('bugs.triage.bySourceLabel')}>
          <h2 className="bugs-panel__title">{t('bugs.triage.bySourceTitle')}</h2>
          {metrics.bySource.length === 0 ? (
            <p className="bugs-panel__empty">{t('bugs.triage.bySourceEmpty')}</p>
          ) : (
            <table className="bugs-table">
              <tbody>
                {metrics.bySource.map((entry) => (
                  <tr key={entry.source}>
                    <td>{t(SOURCE_LABEL[entry.source])}</td>
                    <td className="mono">{entry.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <BugResolutions metrics={metrics} />

        {metrics.regression ? (['byProject', 'byMilestone'] as const).map((key) => {
          const project = key === 'byProject';
          return (
          <section key={key} className="bugs-panel" aria-label={t(project ? 'bugs.triage.regressionsByProject' : 'bugs.triage.regressionsByMilestone')}>
            <h2 className="bugs-panel__title">{t(project ? 'bugs.triage.regressionsByProject' : 'bugs.triage.regressionsByMilestone')}</h2>
            {metrics.regression![key].length === 0 ? <p className="bugs-panel__empty">{t('bugs.triage.noDeliveredWork')}</p> : (
              <div className="bugs-table-scroll" role="region" aria-label={t(project ? 'bugs.triage.distributionByProject' : 'bugs.triage.distributionByMilestone')} tabIndex={0}>
              <table className="bugs-table">
                <thead><tr><th>{t(project ? 'bugs.triage.project' : 'bugs.triage.milestone')}</th><th>{t('bugs.triage.delivered')}</th><th>{t('bugs.triage.regressed')}</th><th>{t('bugs.triage.rate')}</th></tr></thead>
                <tbody>{metrics.regression![key].map((group) => (
                  <tr key={group.id ?? '__none__'}>
                    <td>{key === 'byProject' ? <ProjectBadge repository={null} name={group.title} /> : group.title}</td><td>{group.deliveredCount}</td><td>{group.regressedCount}</td><td>{formatRate(group.regressionRate)}</td>
                  </tr>
                ))}</tbody>
              </table>
              </div>
            )}
          </section>
          );
        }) : null}
      </div>
    </>
  );
}

const SOURCES: Array<BugMetricsData['bySource'][number]['source']> = ['HUMAN_REPORT', 'AGENT', 'OTHER'];
const FALSE_REPORT: ReadonlySet<string> = new Set(['INVALID', 'CANNOT_REPRODUCE']);

/**
 * Why bugs were closed without a fix, by who reported them (INV-1118). The
 * false-report rate — invalid or cannot reproduce, over all bugs from that
 * source — shows which reporter files noise.
 */
function BugResolutions({ metrics }: { metrics: BugMetricsData }) {
  const t = useT();
  const rows = metrics.byResolution ?? [];
  const resolutions = resolutionOptions().filter((option) => rows.some((row) => row.resolution === option.value));
  const count = (resolution: string, source: string) => rows.find((row) => row.resolution === resolution && row.source === source)?.count ?? 0;
  const falseRate = (source: string) => {
    const total = metrics.bySource.find((entry) => entry.source === source)?.count ?? 0;
    if (!total) return '—';
    const noise = rows.filter((row) => row.source === source && FALSE_REPORT.has(row.resolution)).reduce((sum, row) => sum + row.count, 0);
    return `${Math.round((noise / total) * 100)}%`;
  };
  return (
    <section className="bugs-panel" aria-label={t('bugs.triage.closedWithoutFixLabel')}>
      <h2 className="bugs-panel__title">{t('bugs.triage.closedWithoutFixTitle')}</h2>
      {resolutions.length === 0 ? (
        <p className="bugs-panel__empty">{t('bugs.triage.closedWithoutFixEmpty')}</p>
      ) : (
        <table className="bugs-table">
          <thead>
            <tr>
              <th>{t('bugs.triage.resolution')}</th>
              {SOURCES.map((source) => <th key={source}>{t(SOURCE_LABEL[source])}</th>)}
            </tr>
          </thead>
          <tbody>
            {resolutions.map((option) => (
              <tr key={option.value}>
                <td>{option.label}</td>
                {SOURCES.map((source) => <td key={source} className="mono">{count(option.value, source)}</td>)}
              </tr>
            ))}
            <tr>
              <td>{t('bugs.triage.invalidShare')}</td>
              {SOURCES.map((source) => <td key={source} className="mono">{falseRate(source)}</td>)}
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}

const PRIORITIES: Array<[number, PlainMessageKey]> = [
  [1, 'priority.urgent'],
  [2, 'priority.high'],
  [3, 'priority.medium'],
  [4, 'priority.low'],
];

/**
 * One open bug, decided where it is seen (INV-1133): the identifier opens its
 * page, and status, priority and "Assign to me" change it in place. A refusal
 * (a bug cannot go to Backlog; a stale revision) is shown on the row.
 */
export function BugRow({
  issue,
  states,
  canWrite = true,
  viewerId,
  focused,
  onRefresh,
}: {
  issue: IssueSummary;
  states: WorkflowStateSummary[];
  /** False when the viewer may only read the bug's team: the controls are disabled. */
  canWrite?: boolean;
  viewerId: string | null;
  focused: boolean;
  onRefresh: () => void;
}) {
  const t = useT();
  const [runUpdate, updateState] = useMutation<IssueUpdateMutationData, IssueUpdateMutationVariables>(ISSUE_UPDATE_MUTATION);
  const [error, setError] = useState<string | null>(null);
  const saving = Boolean(updateState?.loading);

  async function update(input: IssueUpdateMutationVariables['input']) {
    setError(null);
    try {
      const result = await runUpdate({ variables: { id: issue.id, input: { ...input, expectedRevision: issue.revision } } });
      if (!result.data?.issueUpdate.success) {
        setError(result.data?.issueUpdate.message ?? t('bugs.row.changeNotSaved'));
        return;
      }
      onRefresh();
    } catch (caught) {
      setError(changeErrorMessage(caught, t('bugs.row.changeNotSaved')));
    }
  }

  const mine = Boolean(viewerId && issue.assignee?.id === viewerId);
  // On a phone the row opens the bug, and the changes are made there (INV-1385).
  if (usePhoneScreen()) {
    return (
      <IssueRow
        issue={issue}
        open="drawer"
        data-list-key-id={issue.id}
        meta={(
          <>
            {issue.severity ? <span className="phone-work__alert">{severityLabel(issue.severity)}</span> : null}
            <span>{stateLabel(issue.state)}</span>
            <ProjectBadge repository={issue.repository} name={issue.workProject?.title} />
            {mine ? <span>{t('bugs.row.yours')}</span> : issue.assignee ? <span>{issue.assignee.name ?? issue.assignee.email}</span> : null}
          </>
        )}
        showStatus={false}
      />
    );
  }
  return (
    <IssueRow
      issue={issue}
      open="drawer"
      current={focused}
      aria-current={focused ? 'true' : undefined}
      data-list-key-id={issue.id}
      showStatus={false}
      showProject
      meta={issue.severity ? <Badge mono title={severityLabel(issue.severity)}>{issue.severity}</Badge> : null}
      detail={error ? <InlineError>{error}</InlineError> : null}
      trailing={
        <>
          <Select
            size="sm"
            aria-label={t('bugs.row.statusAria', { identifier: issue.identifier })}
            value={issue.state.id}
            disabled={!canWrite || saving || states.length === 0}
            onChange={(event) => void update({ stateId: event.target.value })}
          >
            {(states.length ? states : [issue.state]).map((state) => (
              <option key={state.id} value={state.id}>{state.name}</option>
            ))}
          </Select>
          <Select
            size="sm"
            aria-label={t('bugs.row.priorityAria', { identifier: issue.identifier })}
            value={issue.priority}
            disabled={!canWrite || saving}
            onChange={(event) => void update({ priority: Number(event.target.value) })}
          >
            {issue.priority === 0 ? <option value={0}>{t('priority.none')}</option> : null}
            {PRIORITIES.map(([value, key]) => (
              <option key={value} value={value}>{t(key)}</option>
            ))}
          </Select>
          {mine ? (
            <Badge tone="accent">{t('bugs.row.yours')}</Badge>
          ) : canWrite ? (
            <Btn variant="ghost" disabled={saving || !viewerId} onClick={() => void update({ assigneeId: viewerId })}>
              {t('bugs.row.assignToMe')}
            </Btn>
          ) : null}
        </>
      }
    />
  );
}
