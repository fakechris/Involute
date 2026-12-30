import { PortfolioGoals } from './PortfolioGoals';
import { mergeRows, MoreResults, usePageScope } from '../components/MoreResults';
import { ResolutionSelect, type WorkResolution } from '../components/CloseReasonDialog';
import { useMutation, useQuery } from '@apollo/client/react';
import {
  isValidRepositoryPath,
  normalizeCodeHostHost,
  parseRepositoryLocation,
  type CodeHostProvider,
} from '@lumenopen/involute-shared';
import { MarkdownRenderer } from '../components/MarkdownRenderer';

import { ProjectSharing } from '../components/ProjectSharing';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { Message, stateLabel, useT } from '../i18n';

import {
  BOARD_PAGE_QUERY,
  PROJECT_ISSUES_QUERY,
  ISSUE_CREATE_MUTATION,
  ISSUE_UPDATE_MUTATION,
  ISSUE_DELETE_MUTATION,
  PROJECT_MIGRATION_FREEZE_SET_MUTATION,
} from '../board/queries';
import type {
  BoardPageQueryData,
  BoardPageQueryVariables,
  ProjectIssuesQueryData,
  ProjectIssuesQueryVariables,
  ProjectIssueSummary,
  IssueCreateMutationData,
  IssueCreateMutationVariables,
  IssueUpdateMutationData,
  IssueUpdateMutationVariables,
  IssueDeleteMutationData,
  IssueDeleteMutationVariables,
  UserSummary,
  WorkflowStateType,
} from '../board/types';
import { readStoredTeamKey } from '../board/utils';
import { IcoChevL, IcoClose, IcoGraph, IcoHistory, IcoMore, IcoPlus, IcoProject, IcoSettings } from '../components/Icons';
import { ListRow } from '../components/list';
import { PhoneRecord, PhoneRecordMissing, useOpenRecord } from '../components/PhoneRecord';
import { SheetMenu } from '../components/PhoneSheet';
import { StatusIcon } from '../components/StatusIcon';
import { usePhoneScreen } from '../lib/phone-screen';
import { Avatar, Btn } from '../components/Primitives';
import { DialogShell } from '../components/DialogShell';
import { Checkbox, Field, Select, TextArea, TextInput } from '../components/controls';
import { AutonomyBadge, ProjectAutonomyField } from './AutonomyTab';
import { PageBody, PageHeader } from '../components/layout';
import { EmptyState, LoadingState, QueryErrorState } from '../components/status';
import { ProjectBadge } from '../components/ProjectBadge';

/** The project's workflow state as a pill, tinted by state type. */
function ProjectStateBadge({ project }: { project: { state: { name: string; type: WorkflowStateType } } }) {
  return (
    <span className={`projects-state projects-state--${project.state.type.toLowerCase()}`}>
      {project.state.name}
    </span>
  );
}

const PROGRESS_SEGMENTS: ReadonlyArray<{
  type: WorkflowStateType;
  label: 'projects.progress.done' | 'projects.progress.review' | 'projects.progress.active' | 'projects.progress.ready' | 'projects.progress.backlog' | 'projects.progress.canceled';
}> = [
  { type: 'COMPLETED', label: 'projects.progress.done' },
  { type: 'REVIEW', label: 'projects.progress.review' },
  { type: 'STARTED', label: 'projects.progress.active' },
  { type: 'UNSTARTED', label: 'projects.progress.ready' },
  { type: 'BACKLOG', label: 'projects.progress.backlog' },
  { type: 'CANCELED', label: 'projects.progress.canceled' },
];

function ProjectProgressBar({
  issues,
}: {
  issues: Array<{ state?: { type: WorkflowStateType } | null }>;
}) {
  const t = useT();
  const total = issues.length;
  if (total === 0) return null;

  const segments = PROGRESS_SEGMENTS
    .map((segment) => ({ ...segment, count: issues.filter((i) => i.state?.type === segment.type).length }))
    .filter((segment) => segment.count > 0);
  const completed = issues.filter((i) => i.state?.type === 'COMPLETED').length;
  const percent = completed === total ? 100 : Math.min(99, Math.round((completed / total) * 100));
  const countOf = (type: WorkflowStateType) => issues.filter((i) => i.state?.type === type).length;

  return (
    <div className="projects-progress">
      <div className="projects-progress__summary">
        <span className="projects-progress__percent">{t('projects.progress.percent', { percent })}</span>
        <span>{t('projects.progress.issues', { completed, total })}</span>
      </div>
      <div
        className="projects-progress__bar"
        title={t('projects.progress.title', {
          completed: countOf('COMPLETED'),
          review: countOf('REVIEW'),
          progress: countOf('STARTED'),
          ready: countOf('UNSTARTED'),
          backlog: countOf('BACKLOG'),
          canceled: countOf('CANCELED'),
        })}
      >
        {segments.map((segment) => (
          <div
            key={segment.type}
            className={`projects-progress__segment projects-state--${segment.type.toLowerCase()}`}
            style={{ width: `${(segment.count / total) * 100}%` }}
          />
        ))}
      </div>
      <div className="projects-progress__legend">
        {segments.map((segment) => (
          <span key={segment.type} className="projects-progress__key">
            <span className={`projects-progress__dot projects-state--${segment.type.toLowerCase()}`} aria-hidden="true" />
            {segment.count} {t(segment.label)}
          </span>
        ))}
      </div>
    </div>
  );
}

const ALIAS_PATTERN = /^[A-Z]{2,10}$/;

function originalHost(provider: CodeHostProvider, host: string | null | undefined): string {
  return normalizeCodeHostHost(host) ?? (provider === 'github' ? 'github.com' : '');
}

function hostFormValue(provider: CodeHostProvider, host: string | null | undefined): string {
  const normalized = originalHost(provider, host);
  // github.com is the default for GitHub; leave the box empty so the placeholder shows it.
  return provider === 'github' && normalized === 'github.com' ? '' : normalized;
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const t = useT();
  const [searchParams] = useSearchParams();
  // Projects belong to a team. The sidebar links carry the team in the URL;
  // older links without `team` still use the last team the person opened.
  const queryTeamKey = searchParams.get('team')?.trim().toUpperCase() || null;
  const teamKey = queryTeamKey ?? readStoredTeamKey();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const isPhone = usePhoneScreen();
  // On a phone the open project is in the address, so Back returns to the list where it was left.
  const record = useOpenRecord();
  const [selectedHere, setSelectedHere] = useState<string | null>(null);
  const selectedProjectId = isPhone ? record.openId : selectedHere;
  function setSelectedProjectId(projectId: string | null) {
    if (!isPhone) setSelectedHere(projectId);
    else if (projectId === record.openId) return;
    else if (projectId) record.open(projectId);
    else record.close();
  }
  const [dialogMode, setDialogMode] = useState<'create' | 'edit'>('create');
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formStateId, setFormStateId] = useState('');
  // Canceling a project says why (INV-1118).
  const [formResolution, setFormResolution] = useState<WorkResolution | ''>('');
  const [formLeadId, setFormLeadId] = useState('');
  // Code-host routing (INV-793, INV-3494): which repository the project owns
  // (GitHub or GitLab, on any host), and the extra reference prefix its PRs
  // and merge requests may use (LUM-398 for lumenbox).
  const [formRepository, setFormRepository] = useState('');
  const [formProvider, setFormProvider] = useState<CodeHostProvider>('github');
  const [formHost, setFormHost] = useState('');
  const [formAlias, setFormAlias] = useState('');
  const [formCascade, setFormCascade] = useState(true);
  const [formAutoAccept, setFormAutoAccept] = useState(false);
  // Where the project's web app runs (INV-1146): the bug-capture extension
  // files a page's bug under the project that owns its origin.
  const [formWebOrigins, setFormWebOrigins] = useState('');
  const [editingOriginal, setEditingOriginal] = useState<{ repository: string; provider: CodeHostProvider; host: string; alias: string; autoAcceptBugs: boolean; webOrigins: string[]; stateId: string | null } | null>(null);
  /** The project the form is about: on a phone, Back can leave its page while the form is open. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { data: boardData, loading: teamsLoading, error: teamsError, refetch: refetchTeams } = useQuery<BoardPageQueryData, BoardPageQueryVariables>(BOARD_PAGE_QUERY, {
    variables: { first: 1, ...(teamKey ? { filter: { team: { key: { eq: teamKey } } } } : {}) },
  });

  const activeTeam = boardData?.teams.nodes.find((t) => t.key === teamKey) ?? boardData?.teams.nodes[0];
  const teamId = activeTeam?.id ?? '';
  const currentTeamKey = activeTeam?.key ?? teamKey ?? null;
  const pageIsCurrent = usePageScope(currentTeamKey);
  const teamStates = activeTeam?.states?.nodes ?? [];
  // Creating a project is a write on the team; the server decides who may.
  const canCreate = activeTeam?.viewerCanWrite ?? false;
  const users: UserSummary[] = boardData?.users.nodes ?? [];

  const { data, loading, error, refetch, fetchMore } = useQuery<ProjectIssuesQueryData, ProjectIssuesQueryVariables>(PROJECT_ISSUES_QUERY, {
    skip: !currentTeamKey || !boardData || Boolean(teamsError),
    variables: { teamKey: currentTeamKey },
    fetchPolicy: 'cache-and-network',
  });

  const [runCreate] = useMutation<IssueCreateMutationData, IssueCreateMutationVariables>(ISSUE_CREATE_MUTATION);
  const [runUpdate] = useMutation<IssueUpdateMutationData, IssueUpdateMutationVariables>(ISSUE_UPDATE_MUTATION);
  const [runDelete] = useMutation<IssueDeleteMutationData, IssueDeleteMutationVariables>(ISSUE_DELETE_MUTATION);

  const [showGoals, setShowGoals] = useState<boolean | null>(null);
  const projects = data?.issues.nodes ?? [];
  const isLoading = teamsLoading || loading;
  const loadError = teamsError ?? error;
  const listedProject = selectedProjectId ? projects.find((p) => p.id === selectedProjectId) ?? null : null;
  // On a phone the address may name a project from a later page of the list.
  const lookup = useQuery<ProjectIssuesQueryData, ProjectIssuesQueryVariables>(PROJECT_ISSUES_QUERY, {
    skip: !isPhone || !record.openId || !data || Boolean(listedProject),
    variables: { teamKey: currentTeamKey, under: record.openId },
    fetchPolicy: 'network-only',
  });
  const selectedProject = listedProject ?? lookup.data?.issues.nodes.find((p) => p.id === selectedProjectId) ?? null;
  const cancelingProject = dialogMode === 'edit'
    && teamStates.find((state) => state.id === formStateId)?.type === 'CANCELED'
    && editingOriginal?.stateId !== formStateId;

  function openCreateDialog() {
    setDialogMode('create');
    setFormName('');
    setFormDesc('');
    setFormStateId(teamStates[0]?.id ?? '');
    setFormLeadId('');
    setFormRepository('');
    setFormProvider('github');
    setFormHost('');
    setFormAlias('');
    setFormCascade(true);
    setFormAutoAccept(false);
    setFormWebOrigins('');
    setEditingOriginal(null);
    setFormError(null);
    setIsDialogOpen(true);
  }

  function openEditDialog(project: ProjectIssueSummary) {
    setDialogMode('edit');
    setSelectedProjectId(project.id);
    setEditingId(project.id);
    setFormName(project.title);
    setFormDesc(project.description ?? '');
    setFormStateId(project.state?.id ?? '');
    setFormResolution('');
    setFormLeadId(project.assignee?.id ?? '');
    const provider: CodeHostProvider = project.repositoryProvider === 'gitlab' ? 'gitlab' : 'github';
    setFormRepository(project.repository ?? '');
    setFormProvider(provider);
    setFormHost(hostFormValue(provider, project.repositoryHost));
    setFormAlias(project.alias ?? '');
    setFormCascade(true);
    setFormAutoAccept(project.autoAcceptBugs ?? false);
    setFormWebOrigins((project.webOrigins ?? []).join('\n'));
    setEditingOriginal({
      repository: project.repository ?? '',
      provider,
      host: originalHost(provider, project.repositoryHost),
      alias: project.alias ?? '',
      autoAcceptBugs: project.autoAcceptBugs ?? false,
      webOrigins: project.webOrigins ?? [],
      stateId: project.state?.id ?? null,
    });
    setFormError(null);
    setIsDialogOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!formName.trim()) return;
    const rawRepository = formRepository.trim();
    const alias = formAlias.trim().toUpperCase();
    // Comma or line separated; the server normalizes and checks each one.
    const webOrigins = formWebOrigins.split(/[\s,]+/).map((origin) => origin.trim()).filter(Boolean);
    const provider = formProvider;
    // A pasted repository URL or SSH remote fills the host and keeps only its path.
    const location = rawRepository ? parseRepositoryLocation(rawRepository) : null;
    if (rawRepository && !location) {
      setFormError(provider === 'gitlab'
        ? t('projects.error.repositoryGitlabUrl')
        : t('projects.error.repositoryGithubUrl'));
      return;
    }
    const repository = location?.path ?? '';
    const typedHost = formHost.trim();
    const host = normalizeCodeHostHost(typedHost || location?.host || '') ?? (provider === 'github' ? 'github.com' : '');
    if (repository && provider === 'gitlab' && !host) {
      setFormError(t('projects.error.gitlabHost'));
      return;
    }
    if (repository && !isValidRepositoryPath(repository, provider)) {
      setFormError(provider === 'gitlab'
        ? t('projects.error.repositoryGitlabPath')
        : t('projects.error.repositoryGithubPath'));
      return;
    }
    if (alias && !ALIAS_PATTERN.test(alias)) {
      setFormError(t('projects.error.alias'));
      return;
    }
    setFormError(null);
    setSaving(true);
    const refetchQueries = [{ query: PROJECT_ISSUES_QUERY, variables: { teamKey: currentTeamKey } }];

    try {
      let projectId = editingId;
      if (dialogMode === 'create') {
        const targetStateId = formStateId || teamStates[0]?.id;
        const input: IssueCreateMutationVariables['input'] = {
          teamId,
          title: formName.trim(),
          description: formDesc || null,
          kind: 'PROJECT',
          assigneeId: formLeadId || null,
          ...(repository ? { repository, repositoryProvider: provider, repositoryHost: host } : {}),
        };
        if (targetStateId) {
          input.stateId = targetStateId;
        }
        const created = await runCreate({ variables: { input }, refetchQueries });
        const payload = created.data?.issueCreate;
        if (!payload?.success || !payload.issue) {
          setFormError(payload?.message ?? t('projects.error.notCreated'));
          return;
        }
        projectId = payload.issue.id;
        // issueCreate has no alias or web origins; set them on the new project.
        if (alias || webOrigins.length > 0) {
          const aliased = await runUpdate({
            variables: { id: projectId, input: { ...(alias ? { alias } : {}), ...(webOrigins.length > 0 ? { webOrigins } : {}) } },
            refetchQueries,
          });
          if (!aliased.data?.issueUpdate.success) {
            const message = aliased.data?.issueUpdate.message ?? t('projects.error.refused');
            setFormError(alias
              ? t('projects.error.aliasNotSaved', { message })
              : t('projects.error.originsNotSaved', { message }));
            setDialogMode('edit');
            setSelectedProjectId(projectId);
            setEditingId(projectId);
            setEditingOriginal({ repository, provider, host, alias: '', autoAcceptBugs: false, webOrigins: [], stateId: targetStateId ?? null });
            return;
          }
        }
      } else if (projectId) {
        const input: IssueUpdateMutationVariables['input'] = {
          title: formName.trim(),
          description: formDesc || null,
          assigneeId: formLeadId || null,
        };
        if (formStateId) {
          input.stateId = formStateId;
        }
        if (cancelingProject && formResolution) {
          input.resolution = formResolution;
        }
        const identityChanged = provider !== (editingOriginal?.provider ?? 'github')
          || host !== (editingOriginal?.host ?? 'github.com');
        if (repository !== (editingOriginal?.repository ?? '') || identityChanged) {
          input.repository = repository || null;
          input.repositoryProvider = repository ? provider : null;
          input.repositoryHost = repository ? host : null;
          input.cascadeRepository = formCascade;
        }
        if (alias !== (editingOriginal?.alias ?? '')) {
          input.alias = alias || null;
        }
        if (formAutoAccept !== (editingOriginal?.autoAcceptBugs ?? false)) {
          input.autoAcceptBugs = formAutoAccept;
        }
        if (webOrigins.join('\n') !== (editingOriginal?.webOrigins ?? []).join('\n')) {
          input.webOrigins = webOrigins;
        }
        const updated = await runUpdate({ variables: { id: projectId, input }, refetchQueries });
        if (!updated.data?.issueUpdate.success) {
          setFormError(updated.data?.issueUpdate.message ?? t('projects.error.notSaved'));
          return;
        }
      }
      setIsDialogOpen(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t('projects.error.notSaved'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(projectId: string) {
    if (!window.confirm(t('projects.list.deleteConfirm'))) return;
    await runDelete({
      variables: { id: projectId },
      refetchQueries: [{ query: PROJECT_ISSUES_QUERY, variables: { teamKey: currentTeamKey } }],
    });
    if (isPhone) record.closeIf(projectId);
    else if (selectedProjectId === projectId) setSelectedProjectId(null);
  }

  // Rendered in both views: Edit lives in the detail view's menu (INV-793).
  const projectDialog = (
    isDialogOpen ? (
      <DialogShell
        variant="modal"
        title={dialogMode === 'create' ? t('projects.list.new') : t('projects.list.edit')}
        onClose={() => setIsDialogOpen(false)}
        onSubmit={handleSubmit}
        footer={(
          <>
            <Btn variant="subtle" size="md" onClick={() => setIsDialogOpen(false)}>{t('common.cancel')}</Btn>
            <Btn type="submit" variant="accent" size="md" disabled={saving}>
              {dialogMode === 'create' ? t('common.create') : t('issue.action.save')}
            </Btn>
          </>
        )}
      >
        <Field label={t('projects.dialog.name')}>
          <TextInput
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            placeholder={t('projects.dialog.namePlaceholder')}
            required
          />
        </Field>
        <Field label={t('issue.field.description')}>
          <TextArea
            size="sm"
            value={formDesc}
            onChange={(e) => setFormDesc(e.target.value)}
            placeholder={t('projects.dialog.descriptionPlaceholder')}
          />
        </Field>
        <div className="field-grid">
          <Field label={t('projects.dialog.codeHost')}>
            <Select
              aria-label={t('projects.dialog.codeHost')}
              value={formProvider}
              onChange={(e) => setFormProvider(e.target.value === 'gitlab' ? 'gitlab' : 'github')}
            >
              <option value="github">{t('projects.dialog.providerGithub')}</option>
              <option value="gitlab">{t('projects.dialog.providerGitlab')}</option>
            </Select>
          </Field>
          <Field
            label={t('projects.dialog.repositoryHost')}
            hint={formProvider === 'gitlab'
              ? t('projects.dialog.repositoryHostHintGitlab')
              : t('projects.dialog.repositoryHostHintGithub')}
          >
            <TextInput
              aria-label={t('projects.dialog.repositoryHost')}
              value={formHost}
              onChange={(e) => setFormHost(e.target.value)}
              placeholder={formProvider === 'gitlab'
                ? t('projects.dialog.repositoryHostPlaceholderGitlab')
                : t('projects.dialog.repositoryHostPlaceholderGithub')}
            />
          </Field>
        </div>
        <div className="field-grid">
          <Field label={t('projects.dialog.repository')}>
            <TextInput
              aria-label={t('projects.dialog.repository')}
              value={formRepository}
              onChange={(e) => setFormRepository(e.target.value)}
              placeholder={formProvider === 'gitlab' ? t('projects.dialog.repositoryPlaceholderGitlab') : t('projects.dialog.repositoryPlaceholderGithub')}
            />
          </Field>
          <Field label={t('projects.dialog.alias')}>
            <TextInput
              aria-label={t('projects.dialog.alias')}
              value={formAlias}
              onChange={(e) => setFormAlias(e.target.value)}
              placeholder={t('projects.dialog.aliasPlaceholder')}
            />
          </Field>
        </div>
        <p className="field__hint">
          <Message
            id="projects.dialog.aliasHint"
            values={{
              reference: <span className="mono">{(formAlias.trim() || 'ALIAS').toUpperCase()}-123</span>,
            }}
          />
        </p>
        <Field
          label={t('projects.dialog.webOrigins')}
          hint={t('projects.dialog.webOriginsHint')}
        >
          <TextArea
            aria-label={t('projects.dialog.webOrigins')}
            size="sm"
            className="mono"
            value={formWebOrigins}
            onChange={(e) => setFormWebOrigins(e.target.value)}
            placeholder={t('projects.dialog.webOriginsPlaceholder')}
          />
        </Field>
        {dialogMode === 'edit' && editingId ? (
          // The lone "Auto-accept verified bug fixes" switch became the project's autonomy level (INV-1489, docs/autonomy-policy.md §2.3).
          <ProjectAutonomyField
            projectId={editingId}
            autonomy={(selectedProject?.id === editingId ? selectedProject : projects.find((project) => project.id === editingId))?.autonomy ?? null}
            onChanged={() => void refetch()}
          />
        ) : null}
        {dialogMode === 'edit' && editingOriginal?.repository && (
          formRepository.trim() !== editingOriginal.repository
          || (formProvider !== editingOriginal.provider)
          || (normalizeCodeHostHost(formHost) ?? (formProvider === 'github' ? 'github.com' : '')) !== editingOriginal.host
        ) ? (
          <Checkbox
            checked={formCascade}
            onChange={(e) => setFormCascade(e.target.checked)}
            label={(
              <Message
                id="projects.dialog.cascade"
                values={{ repository: <span className="mono">{editingOriginal.repository}</span> }}
              />
            )}
          />
        ) : null}
        <div className="field-grid">
          <Field label={t('issue.field.status')}>
            <Select
              value={formStateId}
              onChange={(e) => setFormStateId(e.target.value)}
            >
              {teamStates.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          {cancelingProject ? (
            <Field label={t('projects.dialog.resolution')}>
              <ResolutionSelect ariaLabel={t('projects.dialog.resolutionAria')} value={formResolution} onChange={setFormResolution} />
            </Field>
          ) : null}
          <Field label={t('projects.dialog.lead')}>
            <Select
              value={formLeadId}
              onChange={(e) => setFormLeadId(e.target.value)}
            >
              <option value="">{t('projects.dialog.noLead')}</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name ?? u.email ?? u.id}</option>)}
            </Select>
          </Field>
        </div>
        {formError ? (
          <p role="alert" className="dialog-shell__error">{formError}</p>
        ) : null}
      </DialogShell>
    ) : null
  );

  const projectDetail = selectedProject && !loadError ? (
    <ProjectDetailView
      project={selectedProject}
      onBack={() => setSelectedProjectId(null)}
      onEdit={() => openEditDialog(selectedProject)}
      onDelete={() => handleDelete(selectedProject.id)}
      navigate={navigate}
      teamKey={currentTeamKey}
    />
  ) : null;
  if (projectDetail && !isPhone) return <>{projectDetail}{projectDialog}</>;

  const moreResults = !error ? (
    <MoreResults key={currentTeamKey}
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
  ) : null;

  return (
    <div className="observation-page">
      <PageHeader
        icon={<IcoProject />}
        title={t('projects.list.title')}
        count={isLoading || loadError ? undefined : projects.length}
        actions={canCreate && !loadError ? <Btn variant="subtle" icon={<IcoPlus size={12} />} size="sm" onClick={openCreateDialog}>{t('projects.list.new')}</Btn> : null}
      />

      <PageBody width="wide">
        <Btn aria-expanded={!!showGoals} onClick={() => setShowGoals(!showGoals)}>{t('projects.goal.list')}</Btn>
        {showGoals !== null && <div hidden={!showGoals}><PortfolioGoals /></div>}
        {isPhone ? null : moreResults}
        {isLoading ? (
          <LoadingState>{t('projects.list.loading')}</LoadingState>
        ) : loadError ? (
          <QueryErrorState title={t('projects.list.loadFailed')} onRetry={teamsError ? refetchTeams : refetch} />
        ) : projects.length === 0 ? (
          <EmptyState
            icon={<IcoProject size={20} />}
            title={t('projects.list.emptyTitle')}
            body={canCreate ? t('projects.list.emptyBody') : t('projects.list.emptyBodyNoAccess')}
            action={canCreate ? (
              <Btn variant="subtle" icon={<IcoPlus size={12} />} size="md" onClick={openCreateDialog}>
                {t('projects.list.new')}
              </Btn>
            ) : null}
          />
        ) : isPhone ? (
          <div className="projects-grid">
            {projects.map((project) => (
              <button key={project.id} type="button" className="card card--interactive projects-card" onClick={() => setSelectedProjectId(project.id)}>
                <span className="projects-card__title">{project.title}</span>
                <span className="projects-card__facts">
                  <span className="mono">{project.identifier}</span>
                  <span>{project.state.name}</span>
                  <ProjectBadge repository={project.repository} repositoryHost={project.repositoryHost} titlePrefix="Repository" />
                </span>
                <ProjectProgressBar issues={project.children?.nodes ?? []} />
              </button>
            ))}
          </div>
        ) : (
          <div className="projects-grid">
            {projects.map((project) => {
              const childIssues = project.children?.nodes ?? [];
              return (
                <button
                  key={project.id}
                  type="button"
                  className="card card--interactive projects-card"
                  onClick={() => setSelectedProjectId(project.id)}
                >
                  <div className="projects-card__head">
                    <span className="mono projects-identifier">{project.identifier}</span>
                    <span className="projects-card__title">{project.title}</span>
                    <ProjectBadge repository={project.repository} repositoryHost={project.repositoryHost} titlePrefix="Repository" />
                    {project.alias && (
                      <span className="mono projects-card__alias" title={t('projects.list.aliasTitle', { alias: project.alias })}>
                        {project.alias}
                      </span>
                    )}
                    <AutonomyBadge autonomy={project.autonomy} />
                  </div>

                  <ProjectProgressBar issues={childIssues} />

                  <div className="projects-card__foot">
                    <ProjectStateBadge project={project} />
                    {project.assignee && (
                      <span className="projects-person projects-person--sm">
                        <Avatar user={{ name: project.assignee.name ?? undefined }} size={14} />
                        {project.assignee.name}
                      </span>
                    )}
                    <div className="projects-card__links">
                      <Link
                        to={`/?project=${encodeURIComponent(project.repository || project.identifier)}`}
                        className="ui-action ui-action--subtle ui-action--sm"
                        onClick={(e) => e.stopPropagation()}
                        title={t('projects.list.openOnBoardTitle', { title: project.title })}
                      >
                        {t('projects.list.boardLink')}
                      </Link>
                      <Link
                        to={`/graph?project=${encodeURIComponent(project.repository || project.identifier)}`}
                        className="ui-action ui-action--subtle ui-action--sm"
                        onClick={(e) => e.stopPropagation()}
                        title={t('projects.list.openOnGraphTitle', { title: project.title })}
                      >
                        {t('projects.list.graphLink')}
                      </Link>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
        {isPhone ? moreResults : null}
      </PageBody>

      {isPhone && projectDetail ? (
        <PhoneRecord label={selectedProject!.title} onClose={() => setSelectedProjectId(null)}>{projectDetail}</PhoneRecord>
      ) : isPhone && record.openId && data && !loadError ? <PhoneRecordMissing id={record.openId} lookup={lookup} onClose={record.close} /> : null}
      {projectDialog}
    </div>
  );
}

function ProjectDetailView({
  project,
  onBack,
  onEdit,
  onDelete,
  navigate,
  teamKey,
}: {
  project: ProjectIssueSummary;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => void;
  navigate: ReturnType<typeof useNavigate>;
  teamKey: string | null;
}) {
  // What a share holder opens: the board, scoped to this team and project.
  const shareParams = new URLSearchParams({
    ...(teamKey ? { team: teamKey } : {}),
    project: project.repository || project.identifier,
  });
  const shareUrl = `${window.location.origin}/?${shareParams.toString()}`;
  const [menuOpen, setMenuOpen] = useState(false);
  const issues = project.children?.nodes ?? [];
  const t = useT();
  const isPhone = usePhoneScreen();
  const boardPath = `/?project=${encodeURIComponent(project.repository || project.identifier)}`;
  const graphPath = `/graph?project=${encodeURIComponent(project.repository || project.identifier)}`;

  const facts = (
    <div className="projects-detail__facts">
      {project.assignee && (
        <span className="projects-person">
          <Avatar user={{ name: project.assignee.name ?? undefined }} size={18} />
          {t('projects.detail.lead', { name: project.assignee.name ?? '' })}
        </span>
      )}
      {project.repository && (
        <span>
          {t('projects.detail.repository', {
            repository: project.repositoryProvider === 'gitlab' && project.repositoryHost
              ? `${project.repositoryHost}/${project.repository}`
              : project.repository,
          })}
        </span>
      )}
      {project.alias && <span>{t('projects.detail.alias', { alias: project.alias })}</span>}
      <span>{t('projects.detail.childIssues', { count: issues.length })}</span>
    </div>
  );
  const description = project.description ? (
    <MarkdownRenderer content={project.description} size="sm" className="projects-detail__description" />
  ) : null;

  if (isPhone) {
    return (
      <div className="observation-page">
        <PageHeader
          title={<span className="mono projects-identifier">{project.identifier}</span>}
          actions={(
            <SheetMenu
              label={t('projects.detail.actionsTitle')}
              eyebrow={project.title}
              choices={[
                { key: 'graph', label: t('projects.phone.openGraph'), icon: <IcoGraph size={18} />, onPick: () => navigate(graphPath) },
                { key: 'context', label: t('graph.context.title'), icon: <IcoHistory size={18} />, onPick: () => navigate(`/work/${project.id}`) },
                { key: 'edit', label: t('issue.action.edit'), icon: <IcoSettings size={18} />, onPick: onEdit },
                { key: 'delete', label: t('issue.action.delete'), icon: <IcoClose size={18} />, danger: true, onPick: onDelete },
              ]}
            />
          )}
        />
        <PageBody>
          <h2 className="projects-detail__title">{project.title}</h2>
          <ProjectStateBadge project={project} />
          {description}
          {facts}
          <ProjectProgressBar issues={issues} />
          <Btn variant="subtle" size="md" className="projects-detail__open" onClick={() => navigate(boardPath)}>{t('projects.phone.openWork')}</Btn>
          {issues.length > 0 ? (
            <ul className="list-rows" aria-label={t('projects.detail.childIssues', { count: issues.length })}>
              {issues.map((issue) => (
                <ListRow
                  key={issue.id}
                  leading={issue.state ? <StatusIcon stateName={issue.state.name} stateType={issue.state.type} size={18} /> : undefined}
                  id={issue.identifier}
                  title={issue.title}
                  meta={<>{issue.state ? <span>{stateLabel(issue.state)}</span> : null}{issue.assignee?.name ? <span>{issue.assignee.name}</span> : null}</>}
                  to={`/issue/${issue.id}`}
                />
              ))}
            </ul>
          ) : <EmptyState size="inline" title={t('projects.detail.noChildren')} />}
          <ProjectSharing projectId={project.id} shareUrl={shareUrl} />
          <ProjectMigrationFreezePanel project={project} />
        </PageBody>
      </div>
    );
  }

  return (
    <div className="observation-page">
      <PageHeader
        back={<Btn variant="ghost" icon={<IcoChevL size={12} />} size="sm" onClick={onBack}>{t('projects.list.title')}</Btn>}
        title={(
          <>
            <span className="mono projects-identifier">{project.identifier}</span> {project.title}
          </>
        )}
        hint={<ProjectStateBadge project={project} />}
        actions={(
          <>
            <Btn variant="subtle" size="sm" onClick={() => navigate(boardPath)}>
              {t('projects.detail.openOnBoard')}
            </Btn>
            <Btn variant="subtle" size="sm" onClick={() => navigate(graphPath)}>
              {t('projects.list.graphLink')}
            </Btn>
            <Btn variant="subtle" size="sm" onClick={() => navigate(`/work/${project.id}`)}>
              {t('graph.context.title')}
            </Btn>
            <div className="projects-menu">
              <Btn variant="ghost" icon={<IcoMore size={14} />} size="sm" title={t('projects.detail.actionsTitle')} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)} />
              {menuOpen && (
                <div className="projects-menu__popover">
                  <button type="button" className="projects-menu__item" onClick={() => { setMenuOpen(false); onEdit(); }}>
                    {t('issue.action.edit')}
                  </button>
                  <button type="button" className="projects-menu__item projects-menu__item--danger" onClick={() => { setMenuOpen(false); onDelete(); }}>
                    {t('issue.action.delete')}
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      />

      <PageBody width="wide">
        {description}

        {facts}

        <ProjectProgressBar issues={issues} />

        <ProjectSharing projectId={project.id} shareUrl={shareUrl} />

        <ProjectMigrationFreezePanel project={project} />

        {issues.length > 0 ? (
          <div className="projects-issues">
            {issues.map((issue) => (
              <button
                key={issue.id}
                type="button"
                className="projects-issues__row"
                onClick={() => navigate(`/issue/${issue.id}`)}
              >
                <span className="mono projects-issues__id">{issue.identifier}</span>
                <span className="projects-issues__title">{issue.title}</span>
                {issue.state && <span className="projects-issues__state">{issue.state.name}</span>}
                {issue.assignee && (
                  <span className="projects-person projects-person--sm">
                    <Avatar user={{ name: issue.assignee.name ?? undefined }} size={14} />
                    {issue.assignee.name}
                  </span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <EmptyState
            size="inline"
            title={t('projects.detail.noChildren')}
          />
        )}
      </PageBody>
    </div>
  );
}

function ProjectMigrationFreezePanel({
  project,
}: {
  project: ProjectIssueSummary;
}) {
  const isFrozen = Boolean(project.migrationFrozenAt);
  const [origin, setOrigin] = useState(project.migratedToOrigin ?? '');
  const [root, setRoot] = useState(project.migratedToRoot ?? '');
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [setFreeze, freezeState] = useMutation<
    { projectMigrationFreezeSet: { success: boolean; message?: string | null } },
    { projectId: string; frozen: boolean; migratedToOrigin?: string | null; migratedToRoot?: string | null }
  >(PROJECT_MIGRATION_FREEZE_SET_MUTATION);
  const loading = Boolean(freezeState?.loading);
  const t = useT();

  async function handleToggle(frozen: boolean) {
    setError(null);
    setStatusMessage(null);
    try {
      const result = (
        await setFreeze({
          variables: {
            projectId: project.id,
            frozen,
            migratedToOrigin: frozen && origin.trim() ? origin.trim() : null,
            migratedToRoot: frozen && root.trim() ? root.trim() : null,
          },
        })
      ).data?.projectMigrationFreezeSet;
      if (result?.success) {
        setStatusMessage(result.message ?? (frozen ? t('projects.migration.frozenStatus') : t('projects.migration.unfrozenStatus')));
        // The mutation returns the normalized issue and all freeze fields.
        // Refetching page one would discard the selected project on later pages.
      } else {
        setError(result?.message ?? t('projects.migration.updateFailed'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('projects.migration.updateFailed'));
    }
  }

  return (
    <section className="work-context__section" aria-label={t('projects.migration.title')}>
      <h3>{t('projects.migration.title')}</h3>
      {isFrozen ? (
        <p role="status">
          {t('projects.migration.frozen', { date: new Date(project.migrationFrozenAt!).toLocaleString() })}
          {project.migratedToOrigin ? ` ${t('projects.migration.migratedTo', { origin: project.migratedToOrigin })}` : ''}
          {project.migratedToRoot ? ` (${project.migratedToRoot})` : ''}.
        </p>
      ) : (
        <div className="request-actions">
          <Field label={t('projects.migration.targetUrl')}>
            <TextInput
              aria-label={t('projects.migration.targetUrl')}
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
              placeholder={t('projects.migration.targetUrlPlaceholder')}
            />
          </Field>
          <Field label={t('projects.migration.targetRoot')}>
            <TextInput
              aria-label={t('projects.migration.targetRoot')}
              value={root}
              onChange={(e) => setRoot(e.target.value)}
              placeholder={t('projects.migration.targetRootPlaceholder')}
            />
          </Field>
        </div>
      )}
      <div className="request-actions">
        {isFrozen ? (
          <Btn variant="subtle" size="sm" disabled={loading} onClick={() => void handleToggle(false)}>
            {t('projects.migration.unfreeze')}
          </Btn>
        ) : (
          <Btn variant="subtle" size="sm" disabled={loading} onClick={() => void handleToggle(true)}>
            {t('projects.migration.freeze')}
          </Btn>
        )}
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {statusMessage ? <p role="status">{statusMessage}</p> : null}
    </section>
  );
}
