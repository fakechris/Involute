import { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@apollo/client/react';
import { useNavigate } from 'react-router-dom';

import { SAVED_VIEW_DELETE_MUTATION, SAVED_VIEW_UPSERT_MUTATION } from '../work/queries';

import { readSavedBoardViews, writeSavedBoardViews, BOARD_SAVED_VIEWS_EVENT, storeProjectOfBacklogView, writeStoredBoardViewState, type SavedBoardView } from '../board/views';
import { readSavedBacklogViews, writeSavedBacklogViews, BACKLOG_SAVED_VIEWS_EVENT, writeStoredBacklogViewState, type SavedBacklogView } from '../backlog/views';
import { readStoredTeamKey } from '../board/utils';
import { SAVED_VIEWS_ACCOUNT_EVENT } from '../lib/saved-views-account';
import { IcoPlus, IcoViews } from '../components/Icons';
import { Btn } from '../components/Primitives';
import { DialogShell } from '../components/DialogShell';
import { Field, Select, TextInput } from '../components/controls';
import { PageBody, PageHeader } from '../components/layout';
import { Badge, EmptyState, InlineError } from '../components/status';
import { useT } from '../i18n';
import { NO_WORK_FILTERS, viewPath } from '../work/work-filters';

interface ViewEntry {
  id: string;
  name: string;
  kind: 'Board' | 'Backlog';
  route: string;
  view: SavedBoardView | SavedBacklogView;
}

export function ViewsPage() {
  const t = useT();
  const navigate = useNavigate();
  const teamKey = readStoredTeamKey();
  const [boardViews, setBoardViews] = useState<SavedBoardView[]>(() => readSavedBoardViews(teamKey));
  const [backlogViews, setBacklogViews] = useState<SavedBacklogView[]>(() => readSavedBacklogViews(teamKey));
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [runUpsert] = useMutation<{ savedViewUpsert: { success: boolean; message?: string | null } }>(SAVED_VIEW_UPSERT_MUTATION);
  const [runDelete] = useMutation<{ savedViewDelete: { success: boolean; message?: string | null } }>(SAVED_VIEW_DELETE_MUTATION);
  const [error, setError] = useState<string | null>(null);

  // Sharing and deleting go to the server (INV-1005); the local list follows.
  async function setVisibility(entry: ViewEntry, visibility: 'PRIVATE' | 'TEAM') {
    if (!teamKey) return;
    setError(null);
    const result = await runUpsert({ variables: { input: { id: entry.id, teamKey, name: entry.name, kind: entry.kind.toLowerCase(), visibility, stateJson: JSON.stringify(entry.view.state) } } }).catch((caught: unknown) => ({ data: { savedViewUpsert: { success: false, message: caught instanceof Error ? caught.message : t('admin.views.updateFailed') } } }));
    if (!result.data?.savedViewUpsert.success) { setError(result.data?.savedViewUpsert.message ?? t('admin.views.updateFailed')); return; }
    if (entry.kind === 'Board') {
      const next = boardViews.map((view) => (view.id === entry.id ? { ...view, visibility } : view));
      writeSavedBoardViews(teamKey, next); setBoardViews(next);
    } else {
      const next = backlogViews.map((view) => (view.id === entry.id ? { ...view, visibility } : view));
      writeSavedBacklogViews(teamKey, next); setBacklogViews(next);
    }
  }
  async function remove(entry: ViewEntry) {
    if (!teamKey) return;
    setError(null);
    const result = await runDelete({ variables: { id: entry.id } }).catch((caught: unknown) => ({ data: { savedViewDelete: { success: false, message: caught instanceof Error ? caught.message : t('admin.views.deleteFailed') } } }));
    if (!result.data?.savedViewDelete.success) { setError(result.data?.savedViewDelete.message ?? t('admin.views.deleteFailed')); return; }
    if (entry.kind === 'Board') {
      const next = boardViews.filter((view) => view.id !== entry.id);
      writeSavedBoardViews(teamKey, next); setBoardViews(next);
    } else {
      const next = backlogViews.filter((view) => view.id !== entry.id);
      writeSavedBacklogViews(teamKey, next); setBacklogViews(next);
    }
  }
  const [newViewName, setNewViewName] = useState('');
  const [newViewKind, setNewViewKind] = useState<'Board' | 'Backlog'>('Board');

  useEffect(() => {
    setBoardViews(readSavedBoardViews(teamKey));
    setBacklogViews(readSavedBacklogViews(teamKey));
  }, [teamKey]);

  useEffect(() => {
    function handleBoardUpdate() {
      setBoardViews(readSavedBoardViews(teamKey));
    }
    function handleBacklogUpdate() {
      setBacklogViews(readSavedBacklogViews(teamKey));
    }

    function handleAccountChange() {
      handleBoardUpdate();
      handleBacklogUpdate();
    }

    window.addEventListener(BOARD_SAVED_VIEWS_EVENT, handleBoardUpdate);
    window.addEventListener(BACKLOG_SAVED_VIEWS_EVENT, handleBacklogUpdate);
    // The signed-in account's copy, once the session says who that is (INV-1194).
    window.addEventListener(SAVED_VIEWS_ACCOUNT_EVENT, handleAccountChange);
    return () => {
      window.removeEventListener(BOARD_SAVED_VIEWS_EVENT, handleBoardUpdate);
      window.removeEventListener(BACKLOG_SAVED_VIEWS_EVENT, handleBacklogUpdate);
      window.removeEventListener(SAVED_VIEWS_ACCOUNT_EVENT, handleAccountChange);
    };
  }, [teamKey]);

  const views = useMemo<ViewEntry[]>(() => {
    const entries: ViewEntry[] = [];
    for (const v of boardViews) {
      entries.push({ id: v.id, name: v.name, kind: 'Board', route: '/', view: v });
    }
    for (const v of backlogViews) {
      entries.push({ id: v.id, name: v.name, kind: 'Backlog', route: '/backlog', view: v });
    }
    return entries;
  }, [boardViews, backlogViews]);

  return (
    <div className="observation-page">
      <PageHeader
        icon={<IcoViews />}
        title={t('shell.nav.views')}
        count={views.length}
        actions={(
          <Btn variant="subtle" icon={<IcoPlus size={12} />} size="sm" onClick={() => {
            setNewViewName('');
            setNewViewKind('Board');
            setIsDialogOpen(true);
          }}>{t('admin.views.new')}</Btn>
        )}
      />

      <PageBody width="wide">
        {error ? <InlineError>{error}</InlineError> : null}
        {views.length === 0 ? (
          <EmptyState
            icon={<IcoViews size={20} />}
            title={t('admin.views.none')}
            body={t('admin.views.noneHint')}
          />
        ) : (
          <div className="views-grid">
            {views.map((v) => (
              <div key={v.id} className="card saved-view-card" aria-label={t('admin.views.viewLabel', { name: v.name })}>
                <button
                  type="button"
                  className="views-card__open"
                  onClick={() => {
                    // Neither page is mounted yet; each reads the active filters from storage on entry.
                    if (v.kind === 'Board') {
                      writeStoredBoardViewState(teamKey, (v.view as SavedBoardView).state);
                    } else {
                      writeStoredBacklogViewState(teamKey, (v.view as SavedBacklogView).state);
                      storeProjectOfBacklogView(teamKey, v.view.state.projectKey);
                    }
                    const { workFilters, projectKey } = v.view.state;
                    navigate(v.kind === 'Board' ? viewPath('/', { workFilters, projectKey, query: v.view.state.query }) : viewPath('/backlog', { workFilters, projectKey }));
                  }}
                >
                  <span className="views-card__title">
                    <span className="views-card__icon"><IcoViews size={14} /></span>
                    <span className="views-card__name">{v.name}</span>
                  </span>
                  <span className="views-card__meta">
                    <Badge tone={v.kind === 'Board' ? 'accent' : 'neutral'}>{v.kind}</Badge>
                    {v.view.visibility === 'TEAM' ? <span className="observation-card__meta">{t('admin.views.sharedWithTeam')}</span> : null}
                  </span>
                </button>
                <div className="request-actions">
                  {v.view.visibility === 'TEAM' ? (
                    <Btn variant="ghost" onClick={() => void setVisibility(v, 'PRIVATE')}>{t('admin.views.makePrivate')}</Btn>
                  ) : (
                    <Btn variant="ghost" onClick={() => void setVisibility(v, 'TEAM')}>{t('admin.views.shareWithTeam')}</Btn>
                  )}
                  <Btn variant="ghost" onClick={() => void remove(v)}>{t('admin.views.delete')}</Btn>
                </div>
              </div>
            ))}
          </div>
        )}
      </PageBody>

      {isDialogOpen ? (
        <DialogShell
          variant="modal"
          title={t('admin.views.new')}
          onClose={() => setIsDialogOpen(false)}
          onSubmit={(e) => {
            e.preventDefault();
            if (!newViewName.trim() || !teamKey) return;
            const id = `view-${Date.now()}`;
            if (newViewKind === 'Board') {
              const next: SavedBoardView[] = [...boardViews, { id, name: newViewName.trim(), state: { groupBy: 'status', sortField: 'updatedAt', sortDirection: 'asc', query: '', assigneeIds: [], labelIds: [], stateIds: [], viewMode: 'board', workFilters: NO_WORK_FILTERS } }];
              writeSavedBoardViews(teamKey, next);
              setBoardViews(next);
            } else {
              const next: SavedBacklogView[] = [...backlogViews, { id, name: newViewName.trim(), state: { sortField: 'identifier', sortDirection: 'desc', query: '', assigneeIds: [], labelIds: [], stateIds: [], workFilters: NO_WORK_FILTERS } }];
              writeSavedBacklogViews(teamKey, next);
              setBacklogViews(next);
            }
            setIsDialogOpen(false);
            navigate(newViewKind === 'Board' ? '/' : '/backlog');
          }}
          footer={(
            <>
              <Btn variant="subtle" size="md" onClick={() => setIsDialogOpen(false)}>{t('common.cancel')}</Btn>
              <Btn type="submit" variant="accent" size="md">{t('common.create')}</Btn>
            </>
          )}
        >
          <Field label={t('admin.views.name')}>
            <TextInput
              value={newViewName}
              onChange={(e) => setNewViewName(e.target.value)}
              placeholder={t('admin.views.namePlaceholder')}
              required
            />
          </Field>
          <Field label={t('admin.views.type')}>
            <Select
              value={newViewKind}
              onChange={(e) => setNewViewKind(e.target.value as 'Board' | 'Backlog')}
            >
              <option value="Board">{t('shell.nav.board')}</option>
              <option value="Backlog">{t('shell.nav.backlog')}</option>
            </Select>
          </Field>
        </DialogShell>
      ) : null}
    </div>
  );
}
