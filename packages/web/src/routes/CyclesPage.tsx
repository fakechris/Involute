import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useState, useMemo, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  BOARD_PAGE_QUERY,
  CYCLES_QUERY,
  CYCLE_CREATE_MUTATION,
  CYCLE_UPDATE_MUTATION,
  CYCLE_DELETE_MUTATION,
  ISSUE_CREATE_MUTATION,
  ISSUE_UPDATE_MUTATION,
  ISSUE_DELETE_MUTATION,
  MILESTONE_ISSUES_QUERY,
} from '../board/queries';
import { PlacementPicker } from '../components/PlacementPicker';
import { GRAPH_PROJECTS_QUERY } from '../work/queries';
import type { GraphProjectsQueryData } from '../work/types';
import { placementProjects, type CreatePlacement } from '../work/placement';
import type {
  BoardPageQueryData,
  BoardPageQueryVariables,
  CyclesQueryData,
  CyclesQueryVariables,
  CycleSummary,
  CycleCreateMutationData,
  CycleCreateMutationVariables,
  CycleUpdateMutationData,
  CycleUpdateMutationVariables,
  CycleDeleteMutationData,
  CycleDeleteMutationVariables,
  IssueCreateMutationData,
  IssueCreateMutationVariables,
  IssueUpdateMutationData,
  IssueUpdateMutationVariables,
  IssueDeleteMutationData,
  IssueDeleteMutationVariables,
  MilestoneIssueSummary,
  MilestoneIssuesQueryData,
  MilestoneIssuesQueryVariables,
  WorkflowStateType,
} from '../board/types';
import { readStoredTeamKey } from '../board/utils';
import { stateLabel, useT, type Translate } from '../i18n';
import { IcoClose, IcoCycle, IcoHistory, IcoPlus, IcoSettings } from '../components/Icons';
import { Btn } from '../components/Primitives';
import { IssueRow, ListRow } from '../components/list';
import { STATE_TYPE_LABEL } from '../components/graph/graph-colors';
import { DialogShell } from '../components/DialogShell';
import { Field, TextArea, TextInput } from '../components/controls';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { SheetMenu, type SheetChoice } from '../components/PhoneSheet';
import { usePhoneScreen } from '../lib/phone-screen';
import { Badge, EmptyState, InlineError, LoadingState, QueryErrorState, SegmentedControl } from '../components/status';
import { changeErrorMessage, readOnlyTeamMessage } from '../lib/load-errors';

type ViewTab = 'milestones' | 'cycles';

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(iso));
}

function isCycleActive(cycle: CycleSummary): boolean {
  const now = Date.now();
  return new Date(cycle.startsAt).getTime() <= now && new Date(cycle.endsAt).getTime() >= now;
}

function isCycleCompleted(cycle: CycleSummary): boolean {
  return new Date(cycle.endsAt).getTime() < Date.now();
}

export function CyclesPage() {
  const navigate = useNavigate();
  const t = useT();
  const isPhone = usePhoneScreen();
  const [teamKey, setTeamKey] = useState<string | null>(() => readStoredTeamKey());
  const [activeTab, setActiveTab] = useState<ViewTab>('milestones');

  const [isCycleDialogOpen, setIsCycleDialogOpen] = useState(false);
  const [isMilestoneDialogOpen, setIsMilestoneDialogOpen] = useState(false);

  useEffect(() => {
    function handleActiveTeamKeyChange(event: Event) {
      const nextTeamKey =
        event instanceof CustomEvent && (typeof event.detail === 'string' || event.detail === null)
          ? (event.detail as string | null)
          : readStoredTeamKey();
      setTeamKey(nextTeamKey);
    }

    window.addEventListener('involute:active-team-key', handleActiveTeamKeyChange as EventListener);

    return () => {
      window.removeEventListener('involute:active-team-key', handleActiveTeamKeyChange as EventListener);
    };
  }, []);

  // Legacy cycle modal state
  const [cycleDialogMode, setCycleDialogMode] = useState<'create' | 'edit'>('create');
  const [editingCycleId, setEditingCycleId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formStartsAt, setFormStartsAt] = useState('');
  const [formEndsAt, setFormEndsAt] = useState('');

  // Milestone modal state
  const [milestoneDialogMode, setMilestoneDialogMode] = useState<'create' | 'edit'>('create');
  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null);
  const [milestoneTitle, setMilestoneTitle] = useState('');
  const [milestoneDescription, setMilestoneDescription] = useState('');
  const [milestoneOutcome, setMilestoneOutcome] = useState('');
  // A new milestone goes directly under its project (INV-744/792).
  const [milestonePlacement, setMilestonePlacement] = useState<CreatePlacement | null>(null);
  const [milestoneError, setMilestoneError] = useState<string | null>(null);
  const [milestoneListError, setMilestoneListError] = useState<string | null>(null);
  const { data: milestoneProjectsData } = useQuery<GraphProjectsQueryData>(GRAPH_PROJECTS_QUERY, {
    variables: teamKey ? { teamFilter: { key: { eq: teamKey } } } : {},
  });
  const milestoneProjects = useMemo(() => placementProjects(milestoneProjectsData?.projectSummary), [milestoneProjectsData?.projectSummary]);

  const { data: boardData } = useQuery<BoardPageQueryData, BoardPageQueryVariables>(BOARD_PAGE_QUERY, {
    variables: { first: 1, ...(teamKey ? { filter: { team: { key: { eq: teamKey } } } } : {}) },
  });

  const selectedTeam = boardData?.teams.nodes.find((t) => t.key === teamKey) ?? boardData?.teams.nodes[0] ?? null;
  const canWriteTeam = selectedTeam?.viewerCanWrite ?? false;
  const teamId = selectedTeam?.id ?? '';

  const milestoneQueryVariables: MilestoneIssuesQueryVariables = {};
  if (teamKey) {
    milestoneQueryVariables.teamKey = teamKey;
  }

  // Milestones query
  const { data: milestoneData, error: milestoneLoadError, loading: milestoneLoading, refetch: refetchMilestones } = useQuery<
    MilestoneIssuesQueryData,
    MilestoneIssuesQueryVariables
  >(MILESTONE_ISSUES_QUERY, {
    variables: milestoneQueryVariables,
    fetchPolicy: 'cache-and-network',
  });

  // Legacy cycles query
  const { data: cyclesData, loading: cyclesLoading, refetch: refetchCycles } = useQuery<
    CyclesQueryData,
    CyclesQueryVariables
  >(CYCLES_QUERY, {
    skip: !teamId,
    variables: { teamId },
  });

  // Cycle mutations
  const [runCycleCreate] = useMutation<CycleCreateMutationData, CycleCreateMutationVariables>(CYCLE_CREATE_MUTATION);
  const [runCycleUpdate] = useMutation<CycleUpdateMutationData, CycleUpdateMutationVariables>(CYCLE_UPDATE_MUTATION);
  const [runCycleDelete] = useMutation<CycleDeleteMutationData, CycleDeleteMutationVariables>(CYCLE_DELETE_MUTATION);

  // Milestone (Issue) mutations
  const [runIssueCreate] = useMutation<IssueCreateMutationData, IssueCreateMutationVariables>(ISSUE_CREATE_MUTATION);
  const [runIssueUpdate] = useMutation<IssueUpdateMutationData, IssueUpdateMutationVariables>(ISSUE_UPDATE_MUTATION);
  const [runIssueDelete] = useMutation<IssueDeleteMutationData, IssueDeleteMutationVariables>(ISSUE_DELETE_MUTATION);

  const milestones = useMemo(() => milestoneData?.issues?.nodes ?? [], [milestoneData?.issues?.nodes]);
  const activeMilestones = useMemo(
    () => milestones.filter((m) => m.state.type === 'STARTED'),
    [milestones],
  );
  const upcomingMilestones = useMemo(
    () => milestones.filter((m) => m.state.type === 'UNSTARTED' || m.state.type === 'BACKLOG'),
    [milestones],
  );
  const completedMilestones = useMemo(
    () => milestones.filter((m) => m.state.type === 'COMPLETED' || m.state.type === 'CANCELED'),
    [milestones],
  );

  const cycles = cyclesData?.cycles.nodes ?? [];
  const activeCycle = useMemo(() => cycles.find(isCycleActive) ?? null, [cycles]);
  const completedCycles = useMemo(() => cycles.filter(isCycleCompleted), [cycles]);
  const upcomingCycles = useMemo(
    () => cycles.filter((c) => !isCycleActive(c) && !isCycleCompleted(c)),
    [cycles],
  );

  function openCreateMilestone() {
    setMilestoneDialogMode('create');
    setEditingMilestoneId(null);
    setMilestoneTitle('');
    setMilestoneDescription('');
    setMilestoneOutcome('');
    setMilestonePlacement(null);
    setMilestoneError(null);
    setMilestoneOutcome('');
    setIsMilestoneDialogOpen(true);
  }

  function openEditMilestone(milestone: MilestoneIssueSummary) {
    setMilestoneDialogMode('edit');
    setEditingMilestoneId(milestone.id);
    setMilestoneTitle(milestone.title);
    setMilestoneDescription(milestone.description ?? '');
    setMilestoneOutcome(milestone.outcome ?? '');
    setMilestoneError(null);
    setIsMilestoneDialogOpen(true);
  }

  async function handleMilestoneSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!milestoneTitle.trim() || !teamId) return;
    setMilestoneError(null);

    if (milestoneDialogMode === 'create') {
      if (!milestonePlacement) return;
      const defaultState = selectedTeam?.states.nodes[0];
      const result = await runIssueCreate({
        variables: {
          input: {
            teamId,
            title: milestoneTitle.trim(),
            description: milestoneDescription.trim() || null,
            kind: 'MILESTONE',
            parentId: milestonePlacement.parentId,
            ...(milestoneOutcome.trim() ? { outcome: milestoneOutcome.trim() } : {}),
            ...(defaultState ? { stateId: defaultState.id } : {}),
          },
        },
      });
      if (!result.data?.issueCreate.success) {
        setMilestoneError(result.data?.issueCreate.message ?? t('projects.cycles.createFailed'));
        return;
      }
    } else if (editingMilestoneId) {
      const result = await runIssueUpdate({
        variables: {
          id: editingMilestoneId,
          input: {
            title: milestoneTitle.trim(),
            description: milestoneDescription.trim() || null,
            outcome: milestoneOutcome.trim() || null,
          },
        },
      });
      if (!result.data?.issueUpdate.success) {
        setMilestoneError(result.data?.issueUpdate.message ?? t('projects.cycles.saveFailed'));
        return;
      }
    }

    void refetchMilestones();
    setIsMilestoneDialogOpen(false);
  }

  async function submitMilestone(e: React.FormEvent) {
    try {
      await handleMilestoneSubmit(e);
    } catch (error) {
      // A refusal thrown by the server (no edit access) is shown in the dialog (INV-2160).
      setMilestoneError(changeErrorMessage(error, milestoneDialogMode === 'create' ? t('projects.cycles.createFailed') : t('projects.cycles.saveFailed')));
    }
  }

  async function handleMilestoneDelete(id: string) {
    if (!window.confirm(t('projects.cycles.deleteConfirm'))) return;
    setMilestoneListError(null);
    try {
      const result = await runIssueDelete({ variables: { id } });
      if (result.data && !result.data.issueDelete.success) {
        setMilestoneListError(t('projects.cycles.deleteFailed'));
        return;
      }
    } catch (error) {
      setMilestoneListError(changeErrorMessage(error, t('projects.cycles.deleteFailed')));
      return;
    }
    void refetchMilestones();
  }

  function openCreateCycleDialog() {
    setCycleDialogMode('create');
    setEditingCycleId(null);
    setFormName('');
    const now = new Date();
    setFormStartsAt(now.toISOString().slice(0, 10));
    const end = new Date(now.getTime() + 14 * 86400000);
    setFormEndsAt(end.toISOString().slice(0, 10));
    setIsCycleDialogOpen(true);
  }

  function openEditCycleDialog(cycle: CycleSummary) {
    setCycleDialogMode('edit');
    setEditingCycleId(cycle.id);
    setFormName(cycle.name);
    setFormStartsAt(new Date(cycle.startsAt).toISOString().slice(0, 10));
    setFormEndsAt(new Date(cycle.endsAt).toISOString().slice(0, 10));
    setIsCycleDialogOpen(true);
  }

  async function handleCycleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!formName.trim() || !formStartsAt || !formEndsAt) return;

    if (cycleDialogMode === 'create') {
      await runCycleCreate({
        variables: {
          input: {
            teamId,
            name: formName.trim(),
            startsAt: new Date(formStartsAt).toISOString(),
            endsAt: new Date(formEndsAt).toISOString(),
          },
        },
      });
    } else if (editingCycleId) {
      await runCycleUpdate({
        variables: {
          id: editingCycleId,
          input: {
            name: formName.trim(),
            startsAt: new Date(formStartsAt).toISOString(),
            endsAt: new Date(formEndsAt).toISOString(),
          },
        },
      });
    }
    void refetchCycles();
    setIsCycleDialogOpen(false);
  }

  async function handleCycleDelete(cycleId: string) {
    if (!window.confirm(t('projects.cycles.deleteCycleConfirm'))) return;
    await runCycleDelete({ variables: { id: cycleId } });
    void refetchCycles();
  }

  function renderProgress(items: Array<{ state: { type: WorkflowStateType } }>, withCount: boolean) {
    const total = items.length;
    if (total === 0) return null;
    const completed = items.filter(
      (c) => c.state.type === 'COMPLETED' || c.state.type === 'CANCELED',
    ).length;
    const pct = Math.round((completed / total) * 100);

    return (
      <div className="cycles-progress">
        <div className="cycles-progress__track">
          <div className="cycles-progress__fill" style={{ width: `${pct}%` }} />
        </div>
        <span className="cycles-progress__label">
          {withCount ? `${completed}/${total} (${pct}%)` : `${pct}%`}
        </span>
      </div>
    );
  }

  function renderIssueLinks(items: Array<{ id: string; identifier: string; title: string; state: { type: WorkflowStateType } }>) {
    return (
      <ul className="list-rows cycles-card__issues">
        {items.map((child) => (
          <IssueRow key={child.id} issue={{ ...child, state: { name: stateLabel({ name: STATE_TYPE_LABEL[child.state.type], type: child.state.type }), type: child.state.type } }} />
        ))}
      </ul>
    );
  }

  const milestoneRow = (milestone: MilestoneIssueSummary, progress: ReactNode = null) => (
    <MilestoneRow
      key={milestone.id}
      milestone={milestone}
      progress={progress}
      onEdit={() => openEditMilestone(milestone)}
      onDelete={() => void handleMilestoneDelete(milestone.id)}
      canEdit={milestone.viewerCanWrite !== false}
      onNavigate={() => navigate(`/work/${milestone.id}`)}
    />
  );
  const tabs = (
    <SegmentedControl
      aria-label={t('projects.cycles.view')}
      value={activeTab}
      onChange={setActiveTab}
      options={[
        { value: 'milestones', label: t('projects.cycles.milestonesTab') },
        { value: 'cycles', label: t('projects.cycles.cyclesTab') },
      ]}
    />
  );
  const newLabel = activeTab === 'milestones' ? t('projects.cycles.newMilestone') : t('projects.cycles.newCycle');
  const openNew = activeTab === 'milestones' ? openCreateMilestone : openCreateCycleDialog;

  return (
    <div className="observation-page">
      <PageHeader
        icon={<IcoCycle />}
        title={activeTab === 'milestones' ? t('projects.cycles.milestones') : t('projects.cycles.cycles')}
        hint={teamKey ? <Badge mono>{teamKey}</Badge> : null}
        actions={(
          <>
            {isPhone ? null : tabs}
            {canWriteTeam ? (
              <Btn variant="subtle" icon={<IcoPlus size={12} />} size="sm" onClick={openNew}>{newLabel}</Btn>
            ) : null}
          </>
        )}
      />
      {isPhone ? <PageToolbar filters={tabs} /> : null}

      <PageBody width="wide">
        {activeTab === 'milestones' ? (
          milestoneLoading && milestones.length === 0 ? (
            <LoadingState>{t('projects.cycles.loadingMilestones')}</LoadingState>
          ) : milestoneLoadError && milestones.length === 0 ? (
            // A failed read is not "no milestones" (INV-2162); an ended session is shown by the shell notice.
            <QueryErrorState title={t('projects.cycles.loadFailed')} onRetry={refetchMilestones} />
          ) : milestones.length === 0 ? (
            <EmptyState
              icon={<IcoCycle size={20} />}
              title={t('projects.cycles.emptyMilestonesTitle')}
              body={t('projects.cycles.emptyMilestonesBody')}
              action={canWriteTeam ? (
                <Btn variant="subtle" icon={<IcoPlus size={12} />} size="md" onClick={openCreateMilestone}>
                  {t('projects.cycles.newMilestone')}
                </Btn>
              ) : null}
            />
          ) : (
            <>
              {milestoneListError ? <InlineError>{milestoneListError}</InlineError> : null}
              {milestones.some((milestone) => milestone.viewerCanWrite === false) ? <p className="page-note page-note--wrap" role="note">{readOnlyTeamMessage()}</p> : null}
              {activeMilestones.length > 0 && (
                <section className="cycles-section">
                  <h2 className="cycles-section__title">{t('projects.cycles.inProgress')}</h2>
                  {activeMilestones.map((milestone) => isPhone ? milestoneRow(milestone, renderProgress(milestone.children?.nodes ?? [], true)) : (
                    <div key={milestone.id} className="card cycles-card">
                      <div className="cycles-card__head">
                        <span className="mono cycles-row__id">{milestone.identifier}</span>
                        <span className="cycles-row__title">{milestone.title}</span>
                        <Btn variant="ghost" size="sm" onClick={() => navigate(`/work/${milestone.id}`)}>
                          {t('graph.context.title')}
                        </Btn>
                        {milestone.viewerCanWrite !== false ? (
                          <Btn variant="ghost" icon={<IcoSettings size={12} />} size="sm" onClick={() => openEditMilestone(milestone)}>
                            {t('projects.cycles.configure')}
                          </Btn>
                        ) : null}
                      </div>
                      {renderProgress(milestone.children?.nodes ?? [], true)}
                      {(milestone.children?.nodes ?? []).length > 0 && renderIssueLinks(milestone.children.nodes)}
                    </div>
                  ))}
                </section>
              )}

              {upcomingMilestones.length > 0 && (
                <section className="cycles-section">
                  <h2 className="cycles-section__title">{t('projects.cycles.upcomingBacklog')}</h2>
                  {upcomingMilestones.map((milestone) => milestoneRow(milestone))}
                </section>
              )}

              {completedMilestones.length > 0 && (
                <section className="cycles-section">
                  <h2 className="cycles-section__title">{t('projects.cycles.completed')}</h2>
                  {completedMilestones.map((milestone) => milestoneRow(milestone))}
                </section>
              )}
            </>
          )
        ) : (
          cyclesLoading ? (
            <LoadingState>{t('projects.cycles.loadingCycles')}</LoadingState>
          ) : cycles.length === 0 ? (
            <EmptyState
              icon={<IcoCycle size={20} />}
              title={t('projects.cycles.emptyCyclesTitle')}
              body={t('projects.cycles.emptyCyclesBody')}
              action={canWriteTeam ? (
                <Btn variant="subtle" icon={<IcoPlus size={12} />} size="md" onClick={openCreateCycleDialog}>
                  {t('projects.cycles.newCycle')}
                </Btn>
              ) : null}
            />
          ) : (
            <>
              {activeCycle && (
                <section className="cycles-section">
                  <h2 className="cycles-section__title">{t('projects.cycles.activeCycle')}</h2>
                  <div className="card cycles-card">
                    <div className="cycles-card__head">
                      <span className="cycles-row__title">{activeCycle.name}</span>
                      <span className="cycles-row__meta">
                        {formatDate(activeCycle.startsAt)} – {formatDate(activeCycle.endsAt)}
                      </span>
                      <Btn variant="ghost" icon={<IcoSettings size={12} />} size="sm" onClick={() => openEditCycleDialog(activeCycle)}>
                        {t('projects.cycles.configure')}
                      </Btn>
                    </div>
                    {renderProgress(activeCycle.issues?.nodes ?? [], false)}
                    {(activeCycle.issues?.nodes ?? []).length > 0 && renderIssueLinks(activeCycle.issues!.nodes)}
                  </div>
                </section>
              )}

              {upcomingCycles.length > 0 && (
                <section className="cycles-section">
                  <h2 className="cycles-section__title">{t('projects.cycles.upcoming')}</h2>
                  {upcomingCycles.map((cycle) => (
                    <CycleRow key={cycle.id} cycle={cycle} onEdit={() => openEditCycleDialog(cycle)} onDelete={() => void handleCycleDelete(cycle.id)} />
                  ))}
                </section>
              )}

              {completedCycles.length > 0 && (
                <section className="cycles-section">
                  <h2 className="cycles-section__title">{t('projects.cycles.completed')}</h2>
                  {completedCycles.map((cycle) => (
                    <CycleRow key={cycle.id} cycle={cycle} onEdit={() => openEditCycleDialog(cycle)} onDelete={() => void handleCycleDelete(cycle.id)} />
                  ))}
                </section>
              )}
            </>
          )
        )}
      </PageBody>

      {/* Milestone Dialog */}
      {isMilestoneDialogOpen ? (
        <DialogShell
          variant="modal"
          title={milestoneDialogMode === 'create' ? t('projects.cycles.newMilestone') : t('projects.cycles.editMilestone')}
          onClose={() => setIsMilestoneDialogOpen(false)}
          onSubmit={(e) => void submitMilestone(e)}
          footer={(
            <>
              <Btn variant="subtle" size="md" onClick={() => setIsMilestoneDialogOpen(false)}>{t('common.cancel')}</Btn>
              <Btn type="submit" variant="accent" size="md" disabled={milestoneDialogMode === 'create' && !milestonePlacement}>
                {milestoneDialogMode === 'create' ? t('common.create') : t('issue.action.save')}
              </Btn>
            </>
          )}
        >
          <Field label={t('board.create.titleLabel')}>
            <TextInput
              value={milestoneTitle}
              onChange={(e) => setMilestoneTitle(e.target.value)}
              placeholder={t('projects.cycles.titlePlaceholder')}
              required
            />
          </Field>
          <Field label={t('issue.field.description')}>
            <TextArea
              value={milestoneDescription}
              onChange={(e) => setMilestoneDescription(e.target.value)}
              placeholder={t('projects.cycles.descriptionPlaceholder')}
            />
          </Field>
          <Field label={t('issue.contract.outcome')}>
            <TextArea
              aria-label={t('projects.cycles.outcomeAria')}
              size="sm"
              value={milestoneOutcome}
              onChange={(e) => setMilestoneOutcome(e.target.value)}
              placeholder={t('projects.cycles.outcomePlaceholder')}
            />
          </Field>
          {milestoneDialogMode === 'create' ? (
            <PlacementPicker
              projects={milestoneProjects}
              value={milestonePlacement}
              source={null}
              kind="MILESTONE"
              onChange={setMilestonePlacement}
            />
          ) : null}
          {milestoneError ? (
            <p role="alert" className="dialog-shell__error">
              {milestoneError}
            </p>
          ) : null}
        </DialogShell>
      ) : null}

      {/* Cycle Dialog */}
      {isCycleDialogOpen ? (
        <DialogShell
          variant="modal"
          title={cycleDialogMode === 'create' ? t('projects.cycles.newCycle') : t('projects.cycles.editCycle')}
          onClose={() => setIsCycleDialogOpen(false)}
          onSubmit={(e) => void handleCycleSubmit(e)}
          footer={(
            <>
              <Btn variant="subtle" size="md" onClick={() => setIsCycleDialogOpen(false)}>{t('common.cancel')}</Btn>
              <Btn type="submit" variant="accent" size="md">
                {cycleDialogMode === 'create' ? t('common.create') : t('issue.action.save')}
              </Btn>
            </>
          )}
        >
          <Field label={t('projects.dialog.name')}>
            <TextInput
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder={t('projects.cycles.namePlaceholder')}
              required
            />
          </Field>
          <div className="field-grid">
            <Field label={t('projects.cycles.startDate')}>
              <TextInput
                type="date"
                value={formStartsAt}
                onChange={(e) => setFormStartsAt(e.target.value)}
                required
              />
            </Field>
            <Field label={t('projects.cycles.endDate')}>
              <TextInput
                type="date"
                value={formEndsAt}
                onChange={(e) => setFormEndsAt(e.target.value)}
                required
              />
            </Field>
          </div>
        </DialogShell>
      ) : null}
    </div>
  );
}

function MilestoneRow({
  milestone,
  progress,
  canEdit,
  onEdit,
  onDelete,
  onNavigate,
}: {
  milestone: MilestoneIssueSummary;
  /** Under the title, for one in progress on a phone. */
  progress?: ReactNode;
  /** False when the viewer may only read this milestone: no Edit or Delete (INV-2160). */
  canEdit: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onNavigate: () => void;
}) {
  const childCount = milestone.children?.nodes.length ?? 0;
  const t = useT();
  if (usePhoneScreen()) {
    const context: SheetChoice = { key: 'context', label: t('graph.context.title'), icon: <IcoHistory size={18} />, onPick: onNavigate };
    return (
      <ListRow
        as="div"
        id={milestone.identifier}
        title={milestone.title}
        to={`/issue/${milestone.id}`}
        meta={<span>{t.plural('projects.phone.issueCount', childCount)}</span>}
        detail={progress}
        trailing={<SheetMenu label={t('projects.phone.rowActions', { name: milestone.title })} choices={canEdit ? [context, ...editChoices(t, onEdit, onDelete)] : [context]} />}
      />
    );
  }
  return (
    <ListRow
      as="div"
      leading={<IcoCycle size={14} />}
      id={milestone.identifier}
      title={milestone.title}
      meta={<span className="mono">{t('projects.cycles.taskCount', { count: childCount })}</span>}
      trailing={
        <>
          <Btn variant="ghost" size="sm" onClick={onNavigate}>{t('projects.cycles.context')}</Btn>
          {canEdit ? (
            <>
              <Btn variant="ghost" size="sm" onClick={onEdit}>{t('issue.action.edit')}</Btn>
              <Btn variant="danger" size="sm" onClick={onDelete}>{t('issue.action.delete')}</Btn>
            </>
          ) : null}
        </>
      }
    />
  );
}

function editChoices(t: Translate, onEdit: () => void, onDelete: () => void): SheetChoice[] {
  return [
    { key: 'edit', label: t('issue.action.edit'), icon: <IcoSettings size={18} />, onPick: onEdit },
    { key: 'delete', label: t('issue.action.delete'), icon: <IcoClose size={18} />, danger: true, onPick: onDelete },
  ];
}

function CycleRow({ cycle, onEdit, onDelete }: { cycle: CycleSummary; onEdit: () => void; onDelete: () => void }) {
  const issueCount = cycle.issues?.nodes.length ?? 0;
  const t = useT();
  const isPhone = usePhoneScreen();
  return (
    <ListRow
      as="div"
      leading={isPhone ? undefined : <IcoCycle size={14} />}
      title={cycle.name}
      meta={
        <>
          <span>{formatDate(cycle.startsAt)} – {formatDate(cycle.endsAt)}</span>
          <span className="mono">{t('projects.cycles.issueCount', { count: issueCount })}</span>
        </>
      }
      trailing={isPhone ? <SheetMenu label={t('projects.phone.rowActions', { name: cycle.name })} choices={editChoices(t, onEdit, onDelete)} /> :
        <>
          <Btn variant="ghost" size="sm" onClick={onEdit}>{t('issue.action.edit')}</Btn>
          <Btn variant="danger" size="sm" onClick={onDelete}>{t('issue.action.delete')}</Btn>
        </>
      }
    />
  );
}
