import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { IssueSummary, TeamSummary, UserSummary } from '../board/types';
import { openWorkSearch } from '../board/utils';
import { formatDate, kindLabel, stateLabel, useT } from '../i18n';
import { SAVED_VIEWS_ACCOUNT_EVENT } from '../lib/saved-views-account';
import {
  applyBacklogViewState,
  APPLY_BACKLOG_VIEW_EVENT,
  getDefaultBacklogViewState,
  readSavedBacklogViews,
  readStoredBacklogViewState,
  type ApplyBacklogViewDetail,
  type BacklogViewState,
  type SavedBacklogView,
  writeSavedBacklogViews,
  writeStoredBacklogViewState,
  BACKLOG_SAVED_VIEWS_EVENT,
  type SavedBacklogViewsEventDetail,
} from '../backlog/views';
import { FilterChip, FilterMenu, FilterSearch, SavedViewControl, SortControl } from '../components/filters';
import { PageBody, PageToolbar } from '../components/layout';
import { ProjectBadge } from '../components/ProjectBadge';
import { BulkActionBar, EmptyState, LoadingState } from '../components/status';
import { WorkFilterBar, type useWorkFilters } from '../components/WorkFilterBar';
import type { WorkFilters } from '../work/work-filters';
import { Btn } from '../components/Primitives';
import { newViewId } from '../lib/view-id';
import { Checkbox, Select } from '../components/controls';

interface BacklogPageProps {
  issues: IssueSummary[];
  labels: Array<{
    id: string;
    name: string;
  }>;
  selectedTeam: TeamSummary | null;
  users: UserSummary[];
  onSelectIssue: (issue: IssueSummary) => void;
  focusedIssueId: string | null;
  selectedIds: string[];
  setSelectedIds: React.Dispatch<React.SetStateAction<string[]>>;
  onVisibleIssuesChange: (issues: IssueSummary[]) => void;
  /** The Board's project combobox, shown in the toolbar's `projects` slot. */
  projectFilter?: ReactNode | undefined;
  /** The project the list is on; a saved view records it. */
  projectKey?: string | null | undefined;
  /** Type, kind, priority, owner and text, shared with the Board through the address. */
  workFilterState: ReturnType<typeof useWorkFilters>;
  /** Puts a saved view's project and shared filters on. */
  onApplyScope: (scope: { workFilters: WorkFilters; projectKey?: string | null | undefined }) => void;
  /** Notices from the Board (partial load, save errors), under the toolbar. */
  notices?: ReactNode | undefined;
  /** The Board's first page is still loading. */
  loading?: boolean | undefined;
  onBulkStateChange?: (stateId: string, issues: IssueSummary[]) => Promise<string[] | undefined>;
  onSupersededFilter?: () => void;
}

export function BacklogPage({
  issues,
  labels,
  selectedTeam,
  users,
  onSelectIssue,
  focusedIssueId,
  selectedIds,
  setSelectedIds,
  onVisibleIssuesChange,
  projectFilter,
  projectKey = null,
  workFilterState,
  onApplyScope,
  notices,
  loading = false,
  onBulkStateChange,
  onSupersededFilter,
}: BacklogPageProps) {
  const t = useT();
  const [targetStateId, setTargetStateId] = useState('');
  const [saving, setSaving] = useState(false);
  const teamKey = selectedTeam?.key ?? null;
  const [viewState, setViewState] = useState<BacklogViewState>(() => readStoredBacklogViewState(teamKey));
  const [savedViews, setSavedViews] = useState<SavedBacklogView[]>(() => readSavedBacklogViews(teamKey));
  const [activeSavedViewId, setActiveSavedViewId] = useState<string>('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  // What the person changed before the team loaded. The team's stored filters arrive
  // with it, and used to put back a filter that had just been cleared.
  const earlyChanges = useRef<Array<(state: BacklogViewState) => BacklogViewState>>([]);
  function changeViewState(change: (state: BacklogViewState) => BacklogViewState) {
    if (!teamKey) earlyChanges.current.push(change);
    setViewState(change);
  }

  useLayoutEffect(() => {
    setSelectedIds([]);
    setTargetStateId('');
    const early = teamKey ? earlyChanges.current.splice(0) : [];
    setViewState(early.reduce((state, change) => change(state), readStoredBacklogViewState(teamKey)));
    setSavedViews(readSavedBacklogViews(teamKey));
    setActiveSavedViewId('');
  }, [teamKey]);

  // The signed-in account's copy, once the session says who that is (INV-1194).
  useEffect(() => {
    function reloadSavedViews() {
      setSavedViews(readSavedBacklogViews(teamKey));
    }
    // The server sync replaces the list (views saved on another device): a later save keeps them (INV-2157).
    function syncSavedViews(event: Event) {
      if ((event as CustomEvent<SavedBacklogViewsEventDetail>).detail?.teamKey === teamKey) reloadSavedViews();
    }
    window.addEventListener(SAVED_VIEWS_ACCOUNT_EVENT, reloadSavedViews);
    window.addEventListener(BACKLOG_SAVED_VIEWS_EVENT, syncSavedViews);
    return () => {
      window.removeEventListener(SAVED_VIEWS_ACCOUNT_EVENT, reloadSavedViews);
      window.removeEventListener(BACKLOG_SAVED_VIEWS_EVENT, syncSavedViews);
    };
  }, [teamKey]);

  useEffect(() => {
    function handleApplyBacklogView(event: Event) {
      const detail =
        event instanceof CustomEvent && event.detail
          ? (event.detail as ApplyBacklogViewDetail)
          : null;

      if (!detail) {
        return;
      }

      setViewState(detail.state);
      onApplyScope(detail.state);
      setActiveSavedViewId(detail.viewId ?? '');
    }

    window.addEventListener(APPLY_BACKLOG_VIEW_EVENT, handleApplyBacklogView as EventListener);

    return () => {
      window.removeEventListener(APPLY_BACKLOG_VIEW_EVENT, handleApplyBacklogView as EventListener);
    };
  }, [onApplyScope]);

  useEffect(() => {
    writeStoredBacklogViewState(teamKey, viewState);
  }, [teamKey, viewState]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target;

      const isTypingField =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.getAttribute('contenteditable') === 'true');

      if (isTypingField || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (event.key === '/') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const filteredIssues = useMemo(
    () => applyBacklogViewState(issues, viewState, users),
    [issues, users, viewState],
  );

  useLayoutEffect(() => {
    onVisibleIssuesChange(loading ? [] : filteredIssues);
  }, [filteredIssues, loading, onVisibleIssuesChange]);

  useEffect(() => {
    if (focusedIssueId) {
      document.getElementById(`backlog-row-${focusedIssueId}`)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [focusedIssueId]);

  function toggleFilterValue(key: 'stateIds' | 'assigneeIds' | 'labelIds', value: string) {
    changeViewState((currentState) => {
      const currentValues = currentState[key];

      return {
        ...currentState,
        [key]: currentValues.includes(value)
          ? currentValues.filter((entry) => entry !== value)
          : [...currentValues, value],
      };
    });
  }

  function resetViewState() {
    changeViewState(getDefaultBacklogViewState);
    workFilterState.clearFilters();
    setActiveSavedViewId('');
  }

  function saveCurrentView() {
    if (!teamKey) {
      return;
    }

    const viewName = window.prompt(t('backlog.saveViewPrompt'), selectedTeam ? t('backlog.saveViewDefault', { team: selectedTeam.name }) : t('backlog.saveViewDefaultPlain'));
    const trimmedName = viewName?.trim();

    if (!trimmedName) {
      return;
    }

    const nextView: SavedBacklogView = {
      id: createSavedViewId(),
      name: trimmedName,
      state: { ...viewState, projectKey, workFilters: workFilterState.filters },
    };
    const nextSavedViews = [nextView, ...savedViews].slice(0, 12);
    setSavedViews(nextSavedViews);
    setActiveSavedViewId(nextView.id);
    writeSavedBacklogViews(teamKey, nextSavedViews);
  }

  function loadSavedView(nextViewId: string) {
    setActiveSavedViewId(nextViewId);

    if (!nextViewId) {
      setViewState(readStoredBacklogViewState(teamKey));
      return;
    }

    const nextView = savedViews.find((view) => view.id === nextViewId);

    if (nextView) {
      setViewState(nextView.state);
      onApplyScope(nextView.state);
    }
  }

  function deleteSavedView() {
    if (!teamKey || !activeSavedViewId) {
      return;
    }

    const nextSavedViews = savedViews.filter((view) => view.id !== activeSavedViewId);
    setSavedViews(nextSavedViews);
    setActiveSavedViewId('');
    writeSavedBacklogViews(teamKey, nextSavedViews);
  }

  const teamStates = selectedTeam?.states.nodes ?? [];
  const userName = (userId: string) => {
    if (userId === 'unassigned') return t('assignee.unassigned');
    const user = users.find((candidate) => candidate.id === userId);
    return user?.name ?? user?.email ?? userId;
  };
  const toggleAndUnload = (key: 'stateIds' | 'assigneeIds' | 'labelIds', value: string) => {
    toggleFilterValue(key, value);
    setActiveSavedViewId('');
  };

  // The same toolbar pieces as the Board (INV-1314): projects → filters → view.
  const filters = (
    <>
      <FilterSearch
        ref={searchInputRef}
        aria-label={t('backlog.searchLabel')}
        placeholder={t('backlog.searchPlaceholder')}
        value={viewState.query}
        shortcut="/"
        onChange={(query) => {
          changeViewState((currentState) => ({ ...currentState, query }));
          setActiveSavedViewId('');
        }}
        trailing={(
          // The box filters what the list loaded; this searches everything (INV-925).
          <button type="button" className="search-all-work" onClick={() => openWorkSearch(viewState.query.trim())}>
            {t('board.page.searchAllWork')}
          </button>
        )}
      />
      <WorkFilterBar
        {...workFilterState}
        setFilter={(key, value) => {
          workFilterState.setFilter(key, value);
          setActiveSavedViewId('');
        }}
      />
      {onSupersededFilter ? <Btn variant="subtle" size="sm" onClick={onSupersededFilter}>{t('board.page.supersededOpen')}</Btn> : null}
      <FilterMenu
        label={t('board.page.states')}
        options={teamStates.map((state) => ({ value: state.id, label: stateLabel(state) }))}
        selected={viewState.stateIds}
        onToggle={(stateId) => toggleAndUnload('stateIds', stateId)}
      />
      <FilterMenu
        label={t('board.page.labels')}
        options={labels.map((label) => ({ value: label.id, label: label.name }))}
        selected={viewState.labelIds}
        onToggle={(labelId) => toggleAndUnload('labelIds', labelId)}
      />
      <FilterMenu
        label={t('board.page.assignees')}
        options={[
          { value: 'unassigned', label: t('assignee.unassigned') },
          ...users.map((user) => ({ value: user.id, label: user.name ?? user.email ?? user.id })),
        ]}
        selected={viewState.assigneeIds}
        onToggle={(assigneeId) => toggleAndUnload('assigneeIds', assigneeId)}
      />
      {viewState.stateIds.map((stateId) => {
        const chipState = teamStates.find((state) => state.id === stateId);
        const stateName = chipState ? stateLabel(chipState) : stateId;
        return (
          <FilterChip key={stateId} removeLabel={t('board.page.removeState', { name: stateName })} onRemove={() => toggleAndUnload('stateIds', stateId)}>
            {t('board.summary.state', { name: stateName })}
          </FilterChip>
        );
      })}
      {viewState.assigneeIds.map((assigneeId) => (
        <FilterChip key={assigneeId} removeLabel={t('board.page.removeAssignee', { name: userName(assigneeId) })} onRemove={() => toggleAndUnload('assigneeIds', assigneeId)}>
          {t('board.summary.assignee', { name: userName(assigneeId) })}
        </FilterChip>
      ))}
      {viewState.labelIds.map((labelId) => {
        const labelName = labels.find((label) => label.id === labelId)?.name ?? labelId;
        return (
          <FilterChip key={labelId} removeLabel={t('board.page.removeLabel', { name: labelName })} onRemove={() => toggleAndUnload('labelIds', labelId)}>
            {t('board.summary.label', { name: labelName })}
          </FilterChip>
        );
      })}
      <span className="page-note">
        {t('backlog.visibleCount', { count: filteredIssues.length })}
        {activeSavedViewId ? ` · ${t('board.page.loadedView', { name: savedViews.find((view) => view.id === activeSavedViewId)?.name ?? t('board.page.unknownView') })}` : ''}
      </span>
    </>
  );

  const view = (
    <>
      <SortControl
        sort={{
          'aria-label': t('backlog.sortBy'),
          value: viewState.sortField,
          options: [
            { value: 'identifier', label: t('backlog.col.identifier') },
            { value: 'title', label: t('board.sort.title') },
            { value: 'state', label: t('backlog.col.state') },
            { value: 'assignee', label: t('assignee.label') },
            { value: 'updatedAt', label: t('board.sort.updated') },
            { value: 'createdAt', label: t('board.sort.created') },
          ],
          onChange: (sortField: BacklogViewState['sortField']) => {
            changeViewState((currentState) => ({ ...currentState, sortField }));
            setActiveSavedViewId('');
          },
        }}
        direction={{
          'aria-label': t('backlog.sortDirection'),
          value: viewState.sortDirection,
          onChange: (sortDirection) => {
            changeViewState((currentState) => ({ ...currentState, sortDirection }));
            setActiveSavedViewId('');
          },
        }}
      />
      <SavedViewControl
        aria-label={t('backlog.loadSavedView')}
        placeholder={t('backlog.currentFilters')}
        views={savedViews}
        activeViewId={activeSavedViewId}
        onLoad={loadSavedView}
        onSave={saveCurrentView}
        onDelete={deleteSavedView}
        onClear={resetViewState}
      />
    </>
  );

  return (
    <>
      <PageToolbar aria-label={t('backlog.toolbarLabel')} projects={projectFilter} filters={filters} view={view} />
      {notices}
      <PageBody width="full" padding="none">
        {loading ? (
          <div className="backlog-surface backlog-surface--padded">
            <LoadingState>{t('board.page.loading')}</LoadingState>
          </div>
        ) : filteredIssues.length > 0 ? (
          <div className="backlog-surface">
            <table className="backlog-table">
              <thead>
                <tr>
                  <th scope="col">{t('backlog.col.identifier')}</th>
                  <th scope="col">{t('board.sort.title')}</th>
                  <th scope="col">{kindLabel('PROJECT')}</th>
                  <th scope="col">{t('backlog.col.state')}</th>
                  <th scope="col">{t('board.sort.label')}</th>
                  <th scope="col">{t('assignee.label')}</th>
                  <th scope="col">{t('board.sort.updated')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredIssues.map((issue) => (
                  <tr key={issue.id} id={`backlog-row-${issue.id}`} data-issue-id={issue.id} className={focusedIssueId === issue.id ? 'backlog-table__focused' : undefined}>
                    <td>
                      {onBulkStateChange ? (
                        <Checkbox
                          aria-label={t('board.card.select', { identifier: issue.identifier })}
                          label={issue.identifier}
                          checked={selectedIds.includes(issue.id)}
                          onChange={() => setSelectedIds((ids) => ids.includes(issue.id) ? ids.filter((id) => id !== issue.id) : [...ids, issue.id])}
                        />
                      ) : issue.identifier}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="backlog-table__issue-link"
                        onClick={() => onSelectIssue(issue)}
                      >
                        {issue.title}
                      </button>
                    </td>
                    <td>
                      {issue.repository || issue.workProject ? (
                        <ProjectBadge repository={issue.repository} name={issue.workProject?.title} />
                      ) : (
                        <span className="backlog-table__none">—</span>
                      )}
                    </td>
                    <td>{stateLabel(issue.state)}</td>
                    <td>
                      {issue.labels.nodes.length > 0
                        ? [...new Set(issue.labels.nodes.map((label) => label.name))].join(', ')
                        : '—'}
                    </td>
                    <td>{issue.assignee?.name ?? issue.assignee?.email ?? t('assignee.unassigned')}</td>
                    <td>{formatBacklogTimestamp(issue.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title={t('backlog.emptyTitle')} />
        )}
      </PageBody>
      {onBulkStateChange ? <BulkActionBar count={filteredIssues.filter((issue) => selectedIds.includes(issue.id)).length} onSelectAll={() => setSelectedIds(filteredIssues.map((issue) => issue.id))} onClear={() => setSelectedIds([])}>
        <Select size="sm" aria-label={t('board.bulk.moveLabel')} value={targetStateId} onChange={(event) => setTargetStateId(event.target.value)}>
          <option value="">{t('board.bulk.moveTo')}</option>
          {teamStates.map((state) => <option key={state.id} value={state.id}>{stateLabel(state)}</option>)}
        </Select>
        {targetStateId ? <Btn variant="accent" disabled={saving} onClick={() => {
          setSaving(true);
          void onBulkStateChange(targetStateId, filteredIssues.filter((issue) => selectedIds.includes(issue.id))).then((failedIds) => {
            if (!failedIds) return;
            setSelectedIds(failedIds);
            if (failedIds.length === 0) setTargetStateId('');
          }).finally(() => {
            setSaving(false);
          });
        }}>{t('board.bulk.applyToSelected')}</Btn> : null}
      </BulkActionBar> : null}
    </>
  );
}

function formatBacklogTimestamp(value: string): string {
  return formatDate(value);
}

function createSavedViewId(): string {
  return newViewId();
}
