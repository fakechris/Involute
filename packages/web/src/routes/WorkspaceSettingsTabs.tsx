import { useState } from 'react';
import { useMutation, useQuery } from '@apollo/client/react';

import { loadErrorMessage } from '../lib/load-errors';
import { useT, type Translate } from '../i18n';
import { readStoredTeamKey } from '../board/utils';
import { Checkbox, Field, Select, TextInput } from '../components/controls';
import { DataTable } from '../components/DataTable';
import { Btn } from '../components/Primitives';
import { SettingsSectionHeader } from '../components/SettingsShell';
import {
  EMAIL_NOTIFICATIONS_QUERY,
  LABEL_CREATE_MUTATION,
  LABEL_DELETE_MUTATION,
  LABEL_UPDATE_MUTATION,
  NOTIFICATION_PREFERENCES_UPDATE_MUTATION,
  SERVER_FEATURES_QUERY,
  SERVICE_ACTOR_CREATE_MUTATION,
  SETTINGS_LABELS_QUERY,
  SETTINGS_PEOPLE_QUERY,
  SETTINGS_STATES_QUERY,
  USER_SET_GLOBAL_ROLE_MUTATION,
  WORKFLOW_STATE_CREATE_MUTATION,
  WORKFLOW_STATE_DELETE_MUTATION,
  WORKFLOW_STATE_UPDATE_MUTATION,
  type Refusable,
  type ServerFeature,
  type SettingsLabel,
  type SettingsState,
  type SettingsUser,
  type WorkflowStateType,
} from './settings-queries';

// Workspace settings a person used to change with SQL, env edits or the CLI
// (INV-797). The server refuses non-admins; these tabs are shown to admins.

export type Notice = { ok: boolean; text: string } | null;

export function NoticeLine({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return (
    <p role={notice.ok ? 'status' : 'alert'} style={{ fontSize: 14, color: notice.ok ? 'var(--fg-muted)' : 'var(--danger)' }}>
      {notice.text}
    </p>
  );
}

/** Runs a settings mutation and turns its payload into a notice: the server's reason when refused. */
export function useAttempt() {
  const t = useT();
  return async function attempt<T>(
    run: () => Promise<{ data?: T | null }>,
    pick: (data: NonNullable<T>) => Refusable<object> | undefined,
    done: string,
    setNotice: (notice: Notice) => void,
  ): Promise<boolean> {
    try {
      const result = await run();
      const payload = result.data ? pick(result.data as NonNullable<T>) : undefined;
      if (!payload?.success) {
        setNotice({ ok: false, text: payload?.message ?? t('admin.common.notSaved') });
        return false;
      }
      setNotice({ ok: true, text: done });
      return true;
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : t('admin.common.notSaved') });
      return false;
    }
  };
}

// --- Labels ---------------------------------------------------------------

const BUILT_IN_LABELS = new Set(['bug', 'feature', 'improvement', 'research']);

export function LabelsTab() {
  const t = useT();
  const attempt = useAttempt();
  const { data, loading, error, refetch } = useQuery<{ issueLabels: { nodes: SettingsLabel[] } }>(SETTINGS_LABELS_QUERY);
  const [runCreate] = useMutation<{ labelCreate: Refusable<{ label: SettingsLabel | null }> }, { name: string }>(LABEL_CREATE_MUTATION);
  const [runUpdate] = useMutation<{ labelUpdate: Refusable<{ label: SettingsLabel | null }> }, { id: string; name: string }>(LABEL_UPDATE_MUTATION);
  const [runDelete] = useMutation<{ labelDelete: Refusable<{ labelId: string | null }> }, { id: string }>(LABEL_DELETE_MUTATION);
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.workspace.loadError.labels', { message: error.message }))}</p>;
  if (loading && !data) return <p role="status">{t('common.loading')}</p>;
  const labels = [...(data?.issueLabels.nodes ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <section aria-label={t('settings.tab.labels')}>
      <SettingsSectionHeader title={t('settings.tab.labels')}>
        {t('admin.workspace.labelsHint')}
      </SettingsSectionHeader>
      <form
        className="inline-form"
        onSubmit={(event) => {
          event.preventDefault();
          void attempt(() => runCreate({ variables: { name: newName } }), (d) => d.labelCreate, t('admin.workspace.labelCreated', { name: newName.trim() }), setNotice)
            .then((ok) => { if (ok) { setNewName(''); void refetch(); } });
        }}
      >
        <TextInput aria-label={t('admin.workspace.newLabelName')} placeholder={t('admin.workspace.newLabelPlaceholder')} value={newName} onChange={(e) => setNewName(e.target.value)} />
        <Btn type="submit" variant="subtle" size="md" disabled={!newName.trim()}>{t('admin.workspace.addLabel')}</Btn>
      </form>
      <NoticeLine notice={notice} />
      <DataTable
        label={t('admin.workspace.labelList')}
        rows={labels}
        rowKey={(label) => label.id}
        empty={t('common.empty.noLabelsYet')}
        columns={[
          {
            key: 'name',
            header: t('admin.common.name'),
            render: (label) => (editing?.id === label.id ? (
              <TextInput
                size="sm"
                aria-label={t('admin.workspace.renameLabel', { name: label.name })}
                value={editing.name}
                onChange={(e) => setEditing({ id: label.id, name: e.target.value })}
              />
            ) : label.name),
          },
          { key: 'items', header: t('admin.workspace.items'), width: '90px', render: (label) => <span className="data-table__secondary">{t('admin.workspace.itemCount', { count: label.issueCount })}</span> },
          {
            key: 'actions',
            header: '',
            align: 'end',
            render: (label) => {
              if (BUILT_IN_LABELS.has(label.name.toLowerCase())) {
                return <span className="data-table__secondary">{t('admin.workspace.builtIn')}</span>;
              }
              if (editing?.id === label.id) {
                return (
                  <>
                    <Btn
                      variant="subtle"
                      onClick={() => void attempt(() => runUpdate({ variables: { id: label.id, name: editing.name } }), (d) => d.labelUpdate, t('admin.workspace.labelRenamed'), setNotice)
                        .then((ok) => { if (ok) { setEditing(null); void refetch(); } })}
                    >{t('admin.workspace.save')}</Btn>
                    <Btn variant="ghost" onClick={() => setEditing(null)}>{t('common.cancel')}</Btn>
                  </>
                );
              }
              return (
                <>
                  <Btn variant="subtle" onClick={() => setEditing({ id: label.id, name: label.name })}>{t('admin.workspace.rename')}</Btn>
                  <Btn
                    variant="danger"
                    aria-label={t('admin.workspace.deleteLabel', { name: label.name })}
                    onClick={() => {
                      const warning = label.issueCount > 0 ? t('admin.workspace.deleteLabelWarning', { count: label.issueCount }) : '';
                      if (!window.confirm(t('admin.workspace.deleteLabelPrompt', { name: label.name }) + warning)) return;
                      void attempt(() => runDelete({ variables: { id: label.id } }), (d) => d.labelDelete, t('admin.workspace.labelDeleted', { name: label.name }), setNotice)
                        .then((ok) => { if (ok) void refetch(); });
                    }}
                  >{t('admin.workspace.delete')}</Btn>
                </>
              );
            },
          },
        ]}
      />
    </section>
  );
}

// --- Workflow states --------------------------------------------------------

const STATE_TYPES: WorkflowStateType[] = ['BACKLOG', 'UNSTARTED', 'STARTED', 'REVIEW', 'COMPLETED', 'CANCELED'];
const TYPE_KEYS: Record<WorkflowStateType, 'admin.workspace.stateType.backlog' | 'admin.workspace.stateType.ready' | 'admin.workspace.stateType.inProgress' | 'admin.workspace.stateType.review' | 'admin.workspace.stateType.done' | 'admin.workspace.stateType.canceled'> = {
  BACKLOG: 'admin.workspace.stateType.backlog', UNSTARTED: 'admin.workspace.stateType.ready', STARTED: 'admin.workspace.stateType.inProgress', REVIEW: 'admin.workspace.stateType.review', COMPLETED: 'admin.workspace.stateType.done', CANCELED: 'admin.workspace.stateType.canceled',
};

function typeLabel(type: WorkflowStateType, t: Translate): string {
  return t(TYPE_KEYS[type]);
}

export function WorkflowStatesTab({ teamKey: fixedTeamKey }: { teamKey?: string } = {}) {
  const t = useT();
  const attempt = useAttempt();
  const teamKey = fixedTeamKey ?? readStoredTeamKey() ?? 'INV';
  const { data, loading, error, refetch } = useQuery<
    { teams: { nodes: Array<{ id: string; name: string; states: { nodes: SettingsState[] } }> } },
    { teamKey: string }
  >(SETTINGS_STATES_QUERY, { variables: { teamKey } });
  const [runCreate] = useMutation<{ workflowStateCreate: Refusable<object> }, { input: { teamId: string; name: string; type: WorkflowStateType } }>(
    WORKFLOW_STATE_CREATE_MUTATION,
  );
  const [runUpdate] = useMutation<{ workflowStateUpdate: Refusable<object> }, { id: string; input: { name?: string; position?: number } }>(
    WORKFLOW_STATE_UPDATE_MUTATION,
  );
  const [runDelete] = useMutation<{ workflowStateDelete: Refusable<object> }, { id: string }>(WORKFLOW_STATE_DELETE_MUTATION);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<WorkflowStateType>('STARTED');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.workspace.loadError.states', { message: error.message }))}</p>;
  if (loading && !data) return <p role="status">{t('common.loading')}</p>;
  const team = data?.teams.nodes[0];
  if (!team) return <p>{t('admin.workspace.noTeamSelected')}</p>;
  const states = [...team.states.nodes].sort((a, b) => a.position - b.position);

  // Swaps positions with the neighbour: two updates, so refetch either way.
  async function move(index: number, delta: number) {
    const a = states[index]!;
    const b = states[index + delta]!;
    const save = (id: string, position: number) =>
      attempt(() => runUpdate({ variables: { id, input: { position } } }), (d) => d.workflowStateUpdate, t('admin.workspace.orderSaved'), setNotice);
    if (await save(a.id, b.position)) await save(b.id, a.position);
    void refetch();
  }

  return (
    <section aria-label={t('admin.workspace.states')}>
      <SettingsSectionHeader title={t('admin.workspace.statesTitle', { team: team.name })}>
        {t('admin.workspace.statesHint')}
      </SettingsSectionHeader>
      <NoticeLine notice={notice} />
      <DataTable
        label={t('admin.workspace.stateList')}
        rows={states}
        rowKey={(state) => state.id}
        columns={[
          {
            key: 'name',
            header: t('admin.common.name'),
            render: (state) => (renaming?.id === state.id ? (
              <TextInput
                size="sm"
                aria-label={t('admin.workspace.renameState', { name: state.name })}
                value={renaming.name}
                onChange={(e) => setRenaming({ id: state.id, name: e.target.value })}
              />
            ) : state.name),
          },
          { key: 'type', header: t('admin.workspace.type'), width: '100px', render: (state) => <span className="data-table__secondary">{typeLabel(state.type, t)}</span> },
          { key: 'items', header: t('admin.workspace.items'), width: '80px', render: (state) => <span className="data-table__secondary">{t('admin.workspace.itemCount', { count: state.issueCount })}</span> },
          {
            key: 'actions',
            header: '',
            align: 'end',
            render: (state) => {
              const index = states.indexOf(state);
              return (
                <>
                  <Btn variant="ghost" aria-label={t('admin.workspace.moveUp', { name: state.name })} disabled={index === 0} onClick={() => void move(index, -1)}>↑</Btn>
                  <Btn variant="ghost" aria-label={t('admin.workspace.moveDown', { name: state.name })} disabled={index === states.length - 1} onClick={() => void move(index, 1)}>↓</Btn>
                  {renaming?.id === state.id ? (
                    <>
                      <Btn
                        variant="subtle"
                        onClick={() => void attempt(() => runUpdate({ variables: { id: state.id, input: { name: renaming.name } } }), (d) => d.workflowStateUpdate, t('admin.workspace.stateRenamed'), setNotice)
                          .then((ok) => { if (ok) { setRenaming(null); void refetch(); } })}
                      >{t('admin.workspace.save')}</Btn>
                      <Btn variant="ghost" onClick={() => setRenaming(null)}>{t('common.cancel')}</Btn>
                    </>
                  ) : (
                    <>
                      <Btn variant="subtle" onClick={() => setRenaming({ id: state.id, name: state.name })}>{t('admin.workspace.rename')}</Btn>
                      <Btn
                        variant="danger"
                        aria-label={t('admin.workspace.deleteState', { name: state.name })}
                        onClick={() => {
                          if (!window.confirm(t('admin.workspace.deleteStatePrompt', { name: state.name }))) return;
                          void attempt(() => runDelete({ variables: { id: state.id } }), (d) => d.workflowStateDelete, t('admin.workspace.stateDeleted', { name: state.name }), setNotice)
                            .then((ok) => { if (ok) void refetch(); });
                        }}
                      >{t('admin.workspace.delete')}</Btn>
                    </>
                  )}
                </>
              );
            },
          },
        ]}
      />
      <form
        className="inline-form"
        onSubmit={(event) => {
          event.preventDefault();
          void attempt(() => runCreate({ variables: { input: { teamId: team.id, name: newName, type: newType } } }), (d) => d.workflowStateCreate, t('admin.workspace.stateAdded', { name: newName.trim() }), setNotice)
            .then((ok) => { if (ok) { setNewName(''); void refetch(); } });
        }}
      >
        <TextInput aria-label={t('admin.workspace.newStateName')} placeholder={t('admin.workspace.newStatePlaceholder')} value={newName} onChange={(e) => setNewName(e.target.value)} />
        <Select aria-label={t('admin.workspace.newStateType')} value={newType} onChange={(e) => setNewType(e.target.value as WorkflowStateType)}>
          {STATE_TYPES.map((type) => <option key={type} value={type}>{typeLabel(type, t)}</option>)}
        </Select>
        <Btn type="submit" variant="subtle" size="md" disabled={!newName.trim()}>{t('admin.workspace.addState')}</Btn>
      </form>
    </section>
  );
}

// --- Admins ------------------------------------------------------------------

// --- Server features (read only) ------------------------------------------------

export function ServerFeaturesTab() {
  const t = useT();
  const { data, loading, error } = useQuery<{ serverFeatures: ServerFeature[] }>(SERVER_FEATURES_QUERY);
  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.workspace.loadError.features', { message: error.message }))}</p>;
  if (loading && !data) return <p role="status">{t('common.loading')}</p>;
  return (
    <section aria-label={t('settings.tab.features')}>
      <SettingsSectionHeader title={t('settings.tab.features')}>
        {t('admin.workspace.featuresHint')}
      </SettingsSectionHeader>
      <DataTable
        label={t('admin.workspace.featureList')}
        rows={data?.serverFeatures ?? []}
        rowKey={(feature) => feature.key}
        columns={[
          { key: 'feature', header: t('admin.workspace.feature'), width: 'minmax(0, 1fr)', render: (feature) => feature.label },
          { key: 'state', header: t('admin.workspace.state'), width: '60px', render: (feature) => (feature.enabled ? t('admin.workspace.on') : <span className="data-table__secondary">{t('admin.workspace.off')}</span>) },
          { key: 'detail', header: t('admin.workspace.detail'), width: 'minmax(0, 2fr)', render: (feature) => <span className="data-table__secondary">{feature.detail}</span> },
        ]}
      />
    </section>
  );
}

// --- Service actors -----------------------------------------------------------

/** A SERVICE actor is an external program (CI, cron, a bridge) with its own identity; issue it a credential under Agent credentials. */
export function ServiceActorForm({ onCreated }: { onCreated?: () => void }) {
  const t = useT();
  const attempt = useAttempt();
  const [runCreate] = useMutation<
    { serviceActorCreate: Refusable<{ actor: { id: string; handle: string | null } | null }> },
    { input: { name: string; handle: string; description?: string | null } }
  >(SERVICE_ACTOR_CREATE_MUTATION);
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [description, setDescription] = useState('');
  const [notice, setNotice] = useState<Notice>(null);

  return (
    <section aria-label={t('admin.workspace.newServiceActor')}>
      <SettingsSectionHeader title={t('admin.workspace.newServiceActor')}>
        {t('admin.workspace.newServiceActorHint')}
      </SettingsSectionHeader>
      <form
        className="inline-form"
        onSubmit={(event) => {
          event.preventDefault();
          void attempt(
            () => runCreate({ variables: { input: { name, handle, description: description.trim() || null } } }),
            (d) => d.serviceActorCreate,
            t('admin.workspace.createdService', { handle: handle.trim() }),
            setNotice,
          ).then((ok) => {
            if (!ok) return;
            setName(''); setHandle(''); setDescription('');
            onCreated?.();
          });
        }}
      >
        <Field label={t('admin.workspace.serviceName')}>
          <TextInput aria-label={t('admin.workspace.serviceNameAria')} placeholder={t('admin.workspace.serviceNamePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('admin.workspace.serviceHandle')}>
          <TextInput aria-label={t('admin.workspace.serviceHandleAria')} placeholder={t('admin.workspace.serviceHandlePlaceholder')} value={handle} onChange={(e) => setHandle(e.target.value)} />
        </Field>
        <Field label={t('admin.workspace.serviceWhat')}>
          <TextInput aria-label={t('admin.workspace.serviceWhatAria')} placeholder={t('admin.workspace.serviceWhatPlaceholder')} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Btn type="submit" variant="subtle" size="md" disabled={!name.trim() || !handle.trim()}>{t('admin.workspace.createService')}</Btn>
      </form>
      <NoticeLine notice={notice} />
    </section>
  );
}

// --- Email notifications -------------------------------------------------------

export function EmailNotificationsField() {
  const t = useT();
  const attempt = useAttempt();
  const { data, loading } = useQuery<{ viewer: { id: string; emailNotifications: boolean | null } | null }>(EMAIL_NOTIFICATIONS_QUERY);
  const [runUpdate] = useMutation<
    { notificationPreferencesUpdate: Refusable<{ emailNotifications: boolean }> },
    { emailNotifications: boolean }
  >(NOTIFICATION_PREFERENCES_UPDATE_MUTATION, { refetchQueries: [{ query: EMAIL_NOTIFICATIONS_QUERY }] });
  const [notice, setNotice] = useState<Notice>(null);
  const enabled = data?.viewer?.emailNotifications ?? true;

  return (
    <div>
      <Checkbox
          label={enabled ? t('admin.workspace.emailActivity') : t('admin.workspace.activityOnly')}
          aria-label={t('admin.workspace.emailNotifications')}
          checked={enabled}
          disabled={loading && !data}
          onChange={(e) => {
            const next = e.target.checked;
            void attempt(
              () => runUpdate({ variables: { emailNotifications: next } }),
              (d) => d.notificationPreferencesUpdate,
              next ? t('admin.workspace.emailOnNotice') : t('admin.workspace.emailOffNotice'),
              setNotice,
            );
          }}
      />
      <NoticeLine notice={notice} />
    </div>
  );
}
