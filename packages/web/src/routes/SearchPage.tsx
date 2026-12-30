import { useQuery } from '@apollo/client/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { usePhoneScreen } from '../lib/phone-screen';
import { loadErrorMessage } from '../lib/load-errors';
import { readStoredTeamKey } from '../board/utils';
import { highlight } from '../components/highlight';
import { kindLabel, Message, useT } from '../i18n';
import { ProjectFilterCombobox, type AvailableProject } from '../components/ProjectFilterCombobox';
import { GRAPH_PROJECTS_QUERY, SEARCH_LABELS_QUERY, WORK_SEARCH_QUERY } from '../work/queries';
import { matchLabel } from '../work/search-labels';
import type { GraphProjectsQueryData, SearchLabelsQueryData, WorkSearchQueryData } from '../work/types';
import { Field, Select, TextInput } from '../components/controls';
import { FilterChip, FilterSearch } from '../components/filters';
import { ChoiceGroup, FilterSheetChip } from '../components/phone-filters';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { IssueRow } from '../components/list';
import { Btn } from '../components/Primitives';
import { EmptyState, InlineError, LoadingState } from '../components/status';

const RESULT_LIMIT = 100;
const KINDS = ['ISSUE', 'EPIC', 'MILESTONE', 'PROJECT', 'DECISION'] as const;
const STATE_TYPES = [
  ['BACKLOG', 'state.backlog'],
  ['UNSTARTED', 'state.ready'],
  ['STARTED', 'projects.search.stateInProgress'],
  ['COMPLETED', 'state.done'],
  ['CANCELED', 'state.canceled'],
] as const;

/**
 * Every search hit, with filters (INV-926). Kind, state and label become IQL,
 * the same filter MCP work_search takes, so both return the same items; the
 * project filter is the repository.
 */
export function buildSearchIql(filters: { kind: string; state: string; label: string; iql: string }): string {
  return [
    filters.kind ? `kind:${filters.kind}` : '',
    filters.state ? `state-type:${filters.state}` : '',
    filters.label ? `label:"${filters.label.replace(/"/g, '')}"` : '',
    filters.iql.trim(),
  ].filter(Boolean).join(' ');
}

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const t = useT();
  const isPhone = usePhoneScreen();
  const query = searchParams.get('q') ?? '';
  const project = searchParams.get('project') ?? '';
  const filters = {
    kind: searchParams.get('kind') ?? '',
    state: searchParams.get('state') ?? '',
    label: searchParams.get('label') ?? '',
    iql: searchParams.get('iql') ?? '',
  };
  const [draft, setDraft] = useState(query);
  useEffect(() => setDraft(query), [query]);
  // The query box takes focus on arrival, as the old autoFocus input did.
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    // Results that a link or Back brings up are not covered by a phone's keyboard.
    if (!isPhone || !query.trim()) searchInputRef.current?.focus();
  }, []);

  function update(changes: Record<string, string>) {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    }, { replace: true });
  }

  const iql = buildSearchIql(filters);
  const showIqlHint = !draft.trim() && Boolean(filters.iql.trim());
  const backlogParams = new URLSearchParams({ query: iql });
  if (project) backlogParams.set('project', project);
  const results = useQuery<WorkSearchQueryData>(WORK_SEARCH_QUERY, {
    variables: {
      query,
      first: RESULT_LIMIT,
      ...(iql ? { iql } : {}),
      ...(project ? { repository: project } : {}),
    },
    skip: !query.trim(),
  });
  const teamKey = readStoredTeamKey();
  const projectsQuery = useQuery<GraphProjectsQueryData>(GRAPH_PROJECTS_QUERY, {
    variables: teamKey ? { teamFilter: { key: { eq: teamKey } } } : {},
  });
  const labelsQuery = useQuery<SearchLabelsQueryData>(SEARCH_LABELS_QUERY);

  const projects = useMemo<AvailableProject[]>(
    () =>
      (projectsQuery.data?.projectSummary.projects ?? []).map((item) => ({
        id: item.identifier ?? item.repository,
        identifier: item.identifier ?? item.repository,
        name: item.repository,
        title: item.name || item.repository,
        key: item.repository,
        issueCount: item.totalCount,
      })),
    [projectsQuery.data],
  );
  const hits = query.trim() ? results.data?.search ?? [] : [];

  const projectFilter = projects.length > 0 ? (
    <ProjectFilterCombobox
      projects={projects}
      selectedProjectKey={project || null}
      onSelectProject={(key) => update({ project: key ?? '' })}
      placeholder={t('projects.search.anyProject')}
      showQuickPills
    />
  ) : null;
  const searchForm = (
    <form
      className="search-box"
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        update({ q: draft.trim() });
        // The phone's keyboard makes way for the results.
        if (isPhone) searchInputRef.current?.blur();
      }}
    >
      <FilterSearch
        ref={searchInputRef}
        aria-label={t('projects.search.searchAll')}
        placeholder={t('projects.search.placeholder')}
        value={draft}
        onChange={setDraft}
      />
      <Btn type="submit" variant="subtle" size="sm">{t('projects.search.button')}</Btn>
    </form>
  );
  // A typed filter query is for a computer; one that came with a link is shown here, and can be taken off.
  const phoneFilters = (
    <>
      <FilterSheetChip count={[filters.kind, filters.state, filters.label].filter(Boolean).length} onClear={() => update({ kind: '', state: '', label: '' })}>
        <ChoiceGroup title={t('projects.search.kind')} options={KINDS.map((kind) => ({ value: kind as string, label: kindLabel(kind) }))} value={filters.kind} onChange={(kind) => update({ kind })} />
        <ChoiceGroup title={t('projects.search.state')} options={STATE_TYPES.map(([value, label]) => ({ value: value as string, label: t(label) }))} value={filters.state} onChange={(state) => update({ state })} />
        <Field label={t('projects.search.label')}>
          <Select aria-label={t('projects.search.label')} value={filters.label} onChange={(event) => update({ label: event.target.value })}>
            <option value="">{t('projects.search.anyLabel')}</option>
            {(labelsQuery.data?.issueLabels.nodes ?? []).map((label) => <option key={label.id} value={label.name}>{label.name}</option>)}
          </Select>
        </Field>
      </FilterSheetChip>
      {filters.iql.trim() ? (
        <FilterChip removeLabel={t('board.phone.removeFilter', { name: filters.iql })} onRemove={() => update({ iql: '' })}>{filters.iql}</FilterChip>
      ) : null}
    </>
  );

  return (
    <div className="observation-page">
      <PageHeader title={t('projects.search.title')} hint={t('projects.search.hint')} phoneField={searchForm} />
      <PageToolbar
        aria-label={t('projects.search.filters')}
        projects={projectFilter}
        filters={isPhone ? phoneFilters :
          <>
            {searchForm}
            <Select size="sm" aria-label={t('projects.search.kind')} value={filters.kind} onChange={(event) => update({ kind: event.target.value })}>
              <option value="">{t('projects.search.anyKind')}</option>
              {KINDS.map((kind) => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
            </Select>
            <Select size="sm" aria-label={t('projects.search.state')} value={filters.state} onChange={(event) => update({ state: event.target.value })}>
              <option value="">{t('projects.search.anyState')}</option>
              {STATE_TYPES.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
            </Select>
            <Select size="sm" aria-label={t('projects.search.label')} value={filters.label} onChange={(event) => update({ label: event.target.value })}>
              <option value="">{t('projects.search.anyLabel')}</option>
              {(labelsQuery.data?.issueLabels.nodes ?? []).map((label) => (
                <option key={label.id} value={label.name}>{label.name}</option>
              ))}
            </Select>
            <TextInput
              size="sm"
              key={filters.iql}
              className="search-box__iql"
              aria-label={t('projects.search.filterQuery')}
              aria-describedby={showIqlHint ? 'search-iql-hint' : undefined}
              placeholder={t('projects.search.filterQueryPlaceholder')}
              defaultValue={filters.iql}
              onKeyDown={(event) => {
                if (event.key === 'Enter') update({ iql: event.currentTarget.value });
              }}
              onBlur={(event) => update({ iql: event.target.value })}
            />
            {showIqlHint ? (
              <p id="search-iql-hint" className="observation-hint" role="status">
                <Message
                  id="projects.search.filterHint"
                  values={{
                    link: (
                      <Link to={`/backlog?${backlogParams}`}>{t('projects.search.filterHintLink')}</Link>
                    ),
                  }}
                />
              </p>
            ) : null}
          </>
        }
      />
      <PageBody>
        {!query.trim() ? (
          showIqlHint ? null : <EmptyState size="inline" title={t('projects.search.emptyHint')} />
        ) : results.error ? (
          <InlineError variant="block">{loadErrorMessage(results.error)}</InlineError>
        ) : results.loading && !results.data ? (
          <LoadingState>{t('projects.search.searching')}</LoadingState>
        ) : hits.length === 0 ? (
          <div role="status">
            <EmptyState
              size="inline"
              title={iql || project ? t('projects.search.noMatchFiltered') : t('projects.search.noMatch')}
              action={isPhone ? <Btn variant="subtle" size="md" onClick={() => { setSearchParams({}, { replace: true }); searchInputRef.current?.focus(); }}>{t('projects.search.clear')}</Btn> : undefined}
            />
          </div>
        ) : (
          <>
            <p className="observation-hint" role="status">
              {hits.length === RESULT_LIMIT
                ? t('projects.search.topResults', { count: RESULT_LIMIT })
                : t.plural('projects.search.resultCount', hits.length)}
            </p>
            <ul className="list-rows" aria-label={t('projects.search.results')}>
              {hits.map((hit) => (
                <IssueRow
                  key={hit.issue.id}
                  issue={hit.issue}
                  open="drawer"
                  titleNode={highlight(hit.issue.title, query)}
                  meta={`${hit.issue.state.name} · ${matchLabel(hit)}`}
                  detail={hit.snippet ? <span className="list-row__snippet">{highlight(hit.snippet, query)}</span> : null}
                />
              ))}
            </ul>
          </>
        )}
      </PageBody>
    </div>
  );
}
