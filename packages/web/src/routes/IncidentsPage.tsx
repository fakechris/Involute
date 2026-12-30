import { useQuery } from '@apollo/client/react';
import { useMemo } from 'react';

import { INCIDENTS_PAGE_QUERY } from '../board/queries';
import { severityLabel } from '../board/severity';
import type { IncidentsPageQueryData, IncidentsPageQueryVariables } from '../board/types';
import { readStoredTeamKey } from '../board/utils';
import { formatImpactDuration } from '../components/IncidentTimesPanel';
import { IcoBell } from '../components/Icons';
import { IssueRow } from '../components/list';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { Btn } from '../components/Primitives';
import { ProjectFilterCombobox } from '../components/ProjectFilterCombobox';
import { ProjectBadge } from '../components/ProjectBadge';
import { EmptyState, LoadingState, StatRow, StatTile } from '../components/status';
import { useWorkFilters, WorkFilterBar } from '../components/WorkFilterBar';
import { matchesProject, matchesWorkFilters, projectsFromCounts, useProjectParam, NO_REPOSITORY_OPTIONS } from './work-filter-match';
import { useT } from '../i18n';
import { usePhoneScreen } from '../lib/phone-screen';

const HOUR_MS = 3_600_000;

/** An average with how many incidents it is over; "—" before any. */
function formatAverage(hours: number | null, samples: number): string {
  return hours === null ? '—' : `${formatImpactDuration(hours * HOUR_MS)} (n=${samples})`;
}

function formatRate(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 100)}%`;
}

/**
 * Incident metrics (INV-1129): how many incidents, how long until mitigated
 * and resolved, and whether their follow-ups get done. Plain averages with
 * their sample size — a month brings single-digit incidents, so percentiles
 * and period comparisons would mislead (decision INV-1130).
 */
/** Incident rows carry no owner or priority, so those filters would match nothing (INV-1385). */
const INCIDENT_HIDDEN_FILTERS = ['priority', 'owner'] as const;

export function IncidentsPage() {
  const t = useT();
  const isPhone = usePhoneScreen();
  const teamKey = readStoredTeamKey();
  const { data, error, loading, refetch } = useQuery<IncidentsPageQueryData, IncidentsPageQueryVariables>(INCIDENTS_PAGE_QUERY, {
    variables: teamKey ? { teamFilter: { key: { eq: teamKey } } } : {},
    fetchPolicy: 'cache-and-network',
  });
  const summary = data?.incidentSummary ?? null;
  const counted = summary ? summary.openCount + summary.resolvedCount : 0;
  // Project and text filters narrow the incident list; the metrics stay team-wide (INV-1314).
  // Every incident is an ISSUE with Type: Incident; owner and priority are not on the row.
  const [project, setProject] = useProjectParam();
  const workFilters = useWorkFilters();
  const projects = useMemo(
    () => projectsFromCounts((summary?.byRepository ?? []).map((row) => ({ repository: row.repository, count: row.openCount + row.resolvedCount }))),
    [summary?.byRepository],
  );
  const visibleIncidents = useMemo(
    () =>
      (summary?.incidents ?? []).filter((item) =>
        matchesProject(item.repository, project) &&
        matchesWorkFilters({ title: item.title, kind: 'ISSUE', labelNames: ['incident'] }, workFilters.filters, null),
      ),
    [summary?.incidents, project, workFilters.filters],
  );

  type Incident = NonNullable<typeof summary>['incidents'][number];
  const impactText = (item: Incident) => item.ongoing ? t('bugs.incidents.impactOngoing', { duration: formatImpactDuration(item.impactHours * HOUR_MS) }) : formatImpactDuration(item.impactHours * HOUR_MS);
  const postmortemText = (item: Incident) => t(item.postmortemAttached
    ? 'bugs.incidents.postmortemAttached'
    : item.postmortemRequired ? 'bugs.incidents.postmortemMissing' : 'bugs.incidents.postmortemNotRequired');
  const followUpText = (item: Incident) => item.followUpTotal === 0
    ? t('bugs.incidents.noFollowUps')
    : `${t('bugs.incidents.followUpProgress', { done: item.followUpCompleted, total: item.followUpTotal - item.followUpDeclined })}${item.followUpOverdueOpen > 0 ? t('bugs.incidents.followUpOverdue', { count: item.followUpOverdueOpen }) : ''}`;

  return (
    <div className="observation-page">
      <PageHeader icon={<IcoBell size={14} />} title={t('shell.nav.incidents')} count={summary && !error ? counted : undefined} />
      <PageToolbar
        aria-label={t('bugs.incidents.filters')}
        projects={
          <ProjectFilterCombobox
            projects={projects}
            selectedProjectKey={project || null}
            totalCount={counted}
            onSelectProject={setProject}
            extraOptions={NO_REPOSITORY_OPTIONS}
            showQuickPills
          />
        }
        filters={<WorkFilterBar {...workFilters} hide={INCIDENT_HIDDEN_FILTERS} />}
      />

      <PageBody width="wide">
        {error ? (
          <div role="alert">
            <EmptyState
              title={t('bugs.incidents.errorTitle')}
              body={t('bugs.common.apiServerHint')}
              action={
                <Btn variant="subtle" onClick={() => void refetch()}>
                  {t('common.retry')}
                </Btn>
              }
            />
          </div>
        ) : loading && !summary ? (
          <LoadingState>{t('bugs.incidents.loading')}</LoadingState>
        ) : summary && counted === 0 ? (
          <EmptyState
            title={t('bugs.incidents.emptyTitle')}
            body={
              <>
                {t('bugs.incidents.emptyBody')}
                {summary.excludedCount > 0 ? ` ${t('bugs.incidents.excluded', { count: summary.excludedCount })}` : null}
              </>
            }
          />
        ) : summary ? (
          <div className="bugs-content">
            <div className="quality-scope">{t('bugs.scope', { scope: teamKey || t('bugs.allTeams') })}</div>
            <StatRow aria-label={t('bugs.incidents.statsLabel')}>
              <StatTile value={summary.openCount} label={t('bugs.incidents.ongoing')} />
              <StatTile value={summary.resolvedCount} label={t('bugs.incidents.resolved')} />
              <StatTile
                title={t('bugs.incidents.mttmTitle')}
                value={formatAverage(summary.mttmHours, summary.mttmSampleCount)}
                label={t('bugs.incidents.mttm')}
              />
              <StatTile
                title={t('bugs.incidents.mttrTitle')}
                value={formatAverage(summary.mttrHours, summary.mttrSampleCount)}
                label={t('bugs.incidents.mttr')}
              />
              <StatTile
                tone={summary.followUps.overdueOpen ? 'alert' : 'default'}
                value={summary.followUps.overdueOpen}
                label={t('bugs.incidents.overdueOpen')}
              />
            </StatRow>

            <details className="quality-details">
              <summary>{t('bugs.incidentAnalysis')}</summary>
              <div className="quality-details__body">
                <StatRow aria-label={t('bugs.incidents.followUpsLabel')}>
                  <StatTile
                    title={t('bugs.incidents.followUpsDoneTitle')}
                    value={formatRate(summary.followUps.completionRate)}
                    label={t('bugs.incidents.followUpsDone', {
                      done: summary.followUps.completed,
                      total: summary.followUps.total - summary.followUps.declined,
                    })}
                  />
                  <StatTile value={summary.followUps.overdue} label={t('bugs.incidents.overdueTotal')} />
                  <StatTile value={summary.followUps.declined} label={t('bugs.incidents.declined')} />
                </StatRow>

                <div className="bugs-grid">
                  <section className="bugs-panel" aria-label={t('bugs.incidents.bySeverityLabel')}>
                    <h2 className="bugs-panel__title">{t('bugs.incidents.bySeverityTitle')}</h2>
                    <table className="bugs-table">
                      <thead>
                        <tr>
                          <th>{t('bugs.incidents.severity')}</th>
                          <th>{t('bugs.incidents.ongoing')}</th>
                          <th>{t('bugs.incidents.resolved')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.bySeverity.map((row) => (
                          <tr key={row.severity ?? '__none__'}>
                            <td>{severityLabel(row.severity)}</td>
                            <td>{row.openCount}</td>
                            <td>{row.resolvedCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>

                  <section className="bugs-panel" aria-label={t('bugs.incidents.byProjectLabel')}>
                    <h2 className="bugs-panel__title">{t('bugs.incidents.byProjectTitle')}</h2>
                    <table className="bugs-table">
                      <thead>
                        <tr>
                          <th>{t('bugs.incidents.project')}</th>
                          <th>{t('bugs.incidents.ongoing')}</th>
                          <th>{t('bugs.incidents.resolved')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.byProject.map((row) => (
                          <tr key={row.project?.id ?? '__none__'}>
                            <td><ProjectBadge repository={null} name={row.project?.title} emptyLabel={t('project.none')} /></td>
                            <td>{row.openCount}</td>
                            <td>{row.resolvedCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                </div>
              </div>
            </details>

            <section className="bugs-panel" aria-label={t('bugs.incidents.listLabel')}>
              <h2 className="bugs-panel__title">{t('bugs.incidents.listTitle')} <span className="quality-scope">{t('bugs.shown', { count: visibleIncidents.length })}</span></h2>
              {isPhone ? (
                visibleIncidents.length === 0 ? <p className="bugs-panel__empty">{t('bugs.incidents.noMatch')}</p> : (
                  <ul className="list-rows">
                    {visibleIncidents.map((item) => (
                      <IssueRow
                        key={item.id}
                        issue={item}
                        open="drawer"
                        meta={(
                          <>
                            <span className={item.ongoing ? 'phone-work__alert' : undefined}>{severityLabel(item.severity)}</span>
                            <span>{impactText(item)}</span>
                          </>
                        )}
                        detail={<span className="list-row__note">{[postmortemText(item), item.followUpTotal > 0 ? `${t('bugs.incidents.followUps')} ${followUpText(item)}` : null].filter(Boolean).join(' · ')}</span>}
                      />
                    ))}
                  </ul>
                )
              ) : (
              <table className="bugs-table">
                <thead>
                  <tr>
                    <th>{t('bugs.incidents.incident')}</th>
                    <th>{t('bugs.incidents.severity')}</th>
                    <th>{t('bugs.incidents.impact')}</th>
                    <th title={t('bugs.incidents.postmortemTitle')}>{t('bugs.incidents.postmortem')}</th>
                    <th>{t('bugs.incidents.followUps')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleIncidents.length === 0 ? (
                    <tr>
                      <td colSpan={5}>{t('bugs.incidents.noMatch')}</td>
                    </tr>
                  ) : null}
                  {visibleIncidents.map((item) => (
                    <tr key={item.id} data-testid={`incident-${item.identifier}`}>
                      <td>
                        <IssueRow as="div" variant="compact" issue={item} open="drawer" />
                      </td>
                      <td>{severityLabel(item.severity)}</td>
                      <td>{impactText(item)}</td>
                      <td>{postmortemText(item)}</td>
                      <td>{followUpText(item)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              )}
              {summary.excludedCount > 0 ? (
                <p className="bugs-panel__empty">{t('bugs.incidents.excluded', { count: summary.excludedCount })}</p>
              ) : null}
            </section>
          </div>
        ) : null}
      </PageBody>
    </div>
  );
}
