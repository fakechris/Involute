import { PersonalWork, PersonalTabs } from './PersonalWork';
import { mergeRows, MoreResults, usePageScope } from '../components/MoreResults';
import { useQuery } from '@apollo/client/react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { BOARD_PAGE_QUERY } from '../board/queries';
import type { BoardPageQueryData, BoardPageQueryVariables, IssueSummary, WorkflowStateType } from '../board/types';
import { readStoredTeamKey } from '../board/utils';
import { formatRowAge, stateLabel, useLocale, useT, type Locale } from '../i18n';
import { Select } from '../components/controls';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { IssueRow } from '../components/list';
import { Avatar, Btn } from '../components/Primitives';
import { ProjectFilterCombobox } from '../components/ProjectFilterCombobox';
import { EmptyState, LoadingState, QueryErrorState } from '../components/status';
import { useWorkFilters, WorkFilterBar, WORK_FILTER_KEYS } from '../components/WorkFilterBar';
import { STATE_TYPE_LABEL } from '../components/graph/graph-colors';
import { matchesProject, matchesWorkFilters, projectsFromCounts, useProjectParam, NO_REPOSITORY_OPTIONS } from './work-filter-match';

/**
 * How long ago a row changed: "just now", "45m", "3h", "2d", "1mo" — the
 * units the row has always used.
 */
function formatTimeAgo(date: string, justNow: string, locale: Locale): string {
  const parsed = new Date(date).getTime();
  if (Number.isNaN(parsed)) return '—';
  return formatRowAge(Date.now() - parsed, justNow, locale);
}

// Groups follow the workflow states by type, in the order work moves (INV-2120):
// In Review is its own group, and Canceled is not counted as Done.
const GROUP_ORDER: WorkflowStateType[] = ['STARTED', 'REVIEW', 'UNSTARTED', 'BACKLOG', 'COMPLETED', 'CANCELED'];

interface IssueGroup {
  label: string;
  items: IssueSummary[];
}

export function MyIssuesPage() {
  const [reminderRevision, setReminderRevision] = useState(0);
  const teamKey = readStoredTeamKey();
  const pageIsCurrent = usePageScope(teamKey);
  const t = useT();
  const locale = useLocale();
  const [filterStateType, setFilterStateType] = useState<WorkflowStateType | ''>('');
  const [params, setParams] = useSearchParams();
  const view = params.get('personal') ?? '';
  const personal = ['delegated', 'waiting', 'following', 'due'].includes(view);
  const [project, setProject] = useProjectParam();
  const workFilters = useWorkFilters();

  const { data, loading, error, refetch, fetchMore } = useQuery<BoardPageQueryData, BoardPageQueryVariables>(BOARD_PAGE_QUERY, {
    skip: personal,
    variables: {
      first: 500,
      // This page searches the bodies, so it asks for them (INV-1470); the
      // board does not, and leaves them out of its list.
      withDescriptions: true,
      filter: {
        ...(teamKey ? { team: { key: { eq: teamKey } } } : {}),
        assignee: { isMe: { eq: true } },
      },
    },
  });

  const allIssues = data?.issues.nodes ?? [];
  const projects = useMemo(
    () => projectsFromCounts(allIssues.map((issue) => ({ repository: issue.repository, project: issue.workProject, count: 1 }))),
    [allIssues],
  );
  const myIssues = useMemo(() => {
    return allIssues.filter((issue) =>
      (!filterStateType || issue.state.type === filterStateType) &&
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
        null,
      ),
    );
  }, [allIssues, filterStateType, project, workFilters.filters]);

  const groups = useMemo<IssueGroup[]>(
    () => GROUP_ORDER.map((type) => ({ label: stateLabel({ name: STATE_TYPE_LABEL[type], type }), items: myIssues.filter((issue) => issue.state.type === type) })),
    [myIssues],
  );

  function clearAllFilters() {
    setFilterStateType('');
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('project');
      for (const key of WORK_FILTER_KEYS) next.delete(key);
      return next;
    });
  }

  const firstAssignee = myIssues[0]?.assignee ?? null;
  const viewerUser = firstAssignee ? { name: firstAssignee.name ?? undefined, email: firstAssignee.email ?? undefined } : null;

  return (
    <div className="observation-page">
      <PageHeader icon={<Avatar user={viewerUser} size={20} />} title={t('projects.myIssues.title')} count={personal || loading || error ? undefined : myIssues.length} />

      <PageToolbar
        aria-label={t('projects.myIssues.filters')}
        view={<PersonalTabs key={reminderRevision} team={teamKey} />}
        projects={!personal &&
          <ProjectFilterCombobox
            projects={projects}
            selectedProjectKey={project || null}
            totalCount={allIssues.length}
            onSelectProject={setProject}
            extraOptions={NO_REPOSITORY_OPTIONS}
            showQuickPills
          />
        }
        filters={!personal &&
          <>
            <WorkFilterBar {...workFilters} />
            <Select
              size="sm"
              aria-label={t('projects.myIssues.filterByState')}
              value={filterStateType}
              onChange={(e) => setFilterStateType(e.target.value as WorkflowStateType | '')}
            >
              <option value="">{t('projects.myIssues.allStates')}</option>
              {GROUP_ORDER.map((type) => (
                <option key={type} value={type}>{stateLabel({ name: STATE_TYPE_LABEL[type], type })}</option>
              ))}
            </Select>
          </>
        }
      />

      {personal ? <PersonalWork onSaved={() => setReminderRevision(n => n + 1)} key={view + ':' + teamKey} view={view} team={teamKey} /> : <>
      <PageBody width="full" padding={loading || error || myIssues.length === 0 ? 'default' : 'none'}>
        {!error && (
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
        )}
        {loading ? (
          <LoadingState>{t('projects.myIssues.loading')}</LoadingState>
        ) : error ? (
          <QueryErrorState title={t('projects.myIssues.loadFailed')} onRetry={refetch} />
        ) : allIssues.length === 0 ? (
          <EmptyState title={t('projects.myIssues.emptyTitle')} body={t('projects.myIssues.emptyBody')} />
        ) : myIssues.length === 0 ? (
          <EmptyState
            title={t('projects.myIssues.noMatchTitle')}
            body={t('projects.myIssues.noMatchBody')}
            action={<Btn variant="subtle" onClick={clearAllFilters}>{t('board.page.clearAllFilters')}</Btn>}
          />
        ) : (
          groups.map((g) =>
            g.items.length === 0 ? null : (
              <div key={g.label}>
                <div className="issue-group-header">
                  <span className="issue-group-header__label">{g.label}</span>
                  <span className="issue-group-header__count">{g.items.length}</span>
                </div>
                <ul className="list-rows list-rows--divided" aria-label={g.label}>
                  {g.items.map((issue) => (
                    <IssueRow
                      key={issue.id}
                      issue={issue}
                      variant="divided"
                      open="drawer"
                      openLabel={t('projects.myIssues.openIssue', { identifier: issue.identifier })}
                      showState
                      age={formatTimeAgo(issue.updatedAt, t('projects.myIssues.justNow'), locale)}
                    />
                  ))}
                </ul>
              </div>
            ),
          )
        )}
      </PageBody>
      </>}
    </div>
  );
}
