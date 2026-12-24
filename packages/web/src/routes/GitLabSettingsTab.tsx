import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';

import { loadErrorMessage } from '../lib/load-errors';
import { Btn } from '../components/Primitives';
import { Field, TextInput } from '../components/controls';
import { SettingsSectionHeader } from '../components/SettingsShell';
import {
  GITLAB_CONNECTION_CONNECT_MUTATION,
  GITLAB_CONNECTION_REMOVE_MUTATION,
  GITLAB_SETUP_QUERY,
  type GitLabConnectionInfo,
  type GitLabSetup,
  type GitLabTeamSetup,
} from './settings-queries';
import { NoticeLine, type Notice } from './WorkspaceSettingsTabs';
import { useT, type Translate } from '../i18n';

/**
 * Settings → GitLab (INV-3494): each team connects the GitLab instances its
 * projects live on — gitlab.com or a self-hosted instance on any hostname.
 * A team Owner pastes the instance URL and a read-only token; Involute checks
 * the token with the instance, seals it on the server and shows the webhook
 * URL and secret to configure in GitLab.
 */

type Refusable<T> = { success: boolean; message?: string | null } & T;

function credentialLabel(credential: string, t: Translate): string {
  if (credential === 'team-token') return t('admin.gitlab.credential.teamToken');
  if (credential === 'env') return t('admin.gitlab.credential.env');
  if (credential === 'none') return t('admin.gitlab.credential.none');
  return credential;
}

export function GitLabSettingsTab() {
  const t = useT();
  const { data, loading, error, refetch } = useQuery<{ gitlabSetup: GitLabSetup }>(GITLAB_SETUP_QUERY);

  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.gitlab.loadError', { message: error.message }))}</p>;
  if (loading && !data) return <p role="status">{t('common.loading')}</p>;
  const setup = data?.gitlabSetup;
  if (!setup) return null;

  return (
    <section aria-label={t('settings.tab.gitlab')}>
      <SettingsSectionHeader title={t('settings.tab.gitlab')}>
        {t('admin.gitlab.intro')}
      </SettingsSectionHeader>
      {!setup.secretKeyConfigured ? (
        <p role="alert">
          {t('admin.gitlab.secretMissing')}
        </p>
      ) : null}
      <dl className="github-setup__facts">
        <dt>{t('admin.gitlab.webhookUrl')}</dt>
        <dd className="mono">{setup.webhookUrl}</dd>
        <dt>{t('admin.gitlab.lastDelivery')}</dt>
        <dd>{setup.lastDeliveryAt ? new Date(setup.lastDeliveryAt).toLocaleString() : t('admin.gitlab.noDelivery')}</dd>
      </dl>
      {setup.envWebhookSecret || setup.envToken ? (
        <p className="settings-section__sub">
          {t('admin.gitlab.envAlso', { names: [setup.envWebhookSecret ? t('admin.gitlab.envWebhookSecret') : null, setup.envToken ? t('admin.gitlab.envToken') : null].filter(Boolean).join(' and ') })}
        </p>
      ) : null}

      <div className="github-setup__step" aria-label={t('admin.gitlab.connectTeamsLabel')} role="group">
        <h3>{t('admin.gitlab.connectTeamsTitle')}</h3>
        <p className="settings-section__sub">
          {t('admin.gitlab.connectTeamsHint')}
        </p>
        {setup.teams.length === 0 ? <p className="settings-section__sub">{t('admin.gitlab.noTeam')}</p> : null}
        {setup.teams.map((entry) => (
          <TeamConnections key={entry.team.id} entry={entry} setup={setup} onChanged={() => void refetch()} />
        ))}
      </div>

      <div className="github-setup__step" aria-label={t('admin.gitlab.workingLabel')} role="group">
        <h3>{t('admin.gitlab.workingTitle')}</h3>
        <p className="settings-section__sub">
          {t('admin.gitlab.workingHint')}
        </p>
        {setup.teams.map((entry) => (
          <RepositoryHealth key={entry.team.id} entry={entry} />
        ))}
      </div>
    </section>
  );
}

function RepositoryHealth({ entry }: { entry: GitLabTeamSetup }) {
  const t = useT();
  if (entry.repositories.length === 0) return null;
  return (
    <div className="github-setup__team" role="region" aria-label={t('admin.gitlab.repositoriesLabel', { team: entry.team.key })}>
      <div className="github-setup__team-head">
        <strong>{entry.team.name}</strong> <span className="mono observation-card__meta">{entry.team.key}</span>
      </div>
      <ul className="issue-children" role="list">
        {entry.repositories.map((repo) => (
          <li key={`${repo.host}/${repo.repository}`} role="listitem" className="issue-children__row github-setup__connection-head">
            <span className="mono">{repo.host}/{repo.repository}</span>
            <span className="observation-card__meta">{repo.project.identifier}</span>
            <span className={repo.credential === 'none' ? 'github-setup__bad' : 'observation-card__meta'}>{t('admin.gitlab.readBy', { credential: credentialLabel(repo.credential, t) })}</span>
            <span className="observation-card__meta">{repo.syncedThrough ? t('admin.gitlab.syncedThrough', { date: new Date(repo.syncedThrough).toLocaleString() }) : t('admin.gitlab.notSynced')}</span>
            {repo.deadLetters > 0 ? <span className="github-setup__bad">{t.plural('admin.gitlab.deadLetters', repo.deadLetters)}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TeamConnections({ entry, setup, onChanged }: { entry: GitLabTeamSetup; setup: GitLabSetup; onChanged: () => void }) {
  const t = useT();
  const [notice, setNotice] = useState<Notice>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [token, setToken] = useState('');
  const [connect, connecting] = useMutation<{ gitlabConnectionConnect: Refusable<{ connection: { id: string } | null }> }, { input: { teamId: string; baseUrl: string; token: string } }>(GITLAB_CONNECTION_CONNECT_MUTATION);

  async function connectInstance() {
    setNotice(null);
    try {
      const result = await connect({ variables: { input: { teamId: entry.team.id, baseUrl: baseUrl.trim(), token } } });
      const payload = result.data?.gitlabConnectionConnect;
      if (!payload?.success) {
        setNotice({ ok: false, text: payload?.message ?? t('admin.gitlab.notSaved') });
        return;
      }
      setToken('');
      setNotice({ ok: true, text: t('admin.gitlab.connectedNotice') });
      onChanged();
    } catch (failure) {
      setNotice({ ok: false, text: failure instanceof Error ? failure.message : t('admin.gitlab.notSaved') });
    }
  }

  return (
    <div className="github-setup__team" role="region" aria-label={t('admin.gitlab.teamLabel', { team: entry.team.key })}>
      <div className="github-setup__team-head">
        <strong>{entry.team.name}</strong> <span className="mono observation-card__meta">{entry.team.key}</span>
      </div>
      {entry.connections.length === 0 ? <p className="settings-section__sub">{t('admin.gitlab.notConnected')}</p> : null}
      <ul className="github-setup__connections" role="list" aria-label={t('admin.gitlab.connectionsLabel', { team: entry.team.key })}>
        {entry.connections.map((connection) => (
          <ConnectionRow key={connection.id} connection={connection} webhookUrl={setup.webhookUrl} canManage={entry.viewerCanManage} onChanged={onChanged} />
        ))}
      </ul>
      {entry.viewerCanManage ? (
        <form
          className="github-setup__form"
          onSubmit={(event) => {
            event.preventDefault();
            void connectInstance();
          }}
        >
          <Field label={t('admin.gitlab.urlLabel')} hint={t('admin.gitlab.urlHint')}>
            <TextInput value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} aria-label={t('admin.gitlab.urlAria')} placeholder={t('admin.gitlab.urlPlaceholder')} autoComplete="off" />
          </Field>
          <Field label={t('admin.gitlab.tokenLabel')} hint={t('admin.gitlab.tokenHint')}>
            <TextInput type="password" value={token} onChange={(event) => setToken(event.target.value)} aria-label={t('admin.gitlab.tokenAria')} autoComplete="off" />
          </Field>
          <Btn size="sm" variant="accent" type="submit" disabled={connecting.loading || !baseUrl.trim() || !token.trim()}>{t('admin.gitlab.connect')}</Btn>
        </form>
      ) : (
        <p className="settings-section__sub">{t('admin.gitlab.teamOwnerConnects')}</p>
      )}
      <NoticeLine notice={notice} />
    </div>
  );
}

function ConnectionRow({ connection, webhookUrl, canManage, onChanged }: { connection: GitLabConnectionInfo; webhookUrl: string; canManage: boolean; onChanged: () => void }) {
  const t = useT();
  const [notice, setNotice] = useState<Notice>(null);
  const [remove, removing] = useMutation<{ gitlabConnectionRemove: Refusable<{ removed: boolean }> }, { id: string }>(GITLAB_CONNECTION_REMOVE_MUTATION);

  async function disconnect() {
    if (!window.confirm(t('admin.gitlab.disconnectPrompt', { url: connection.baseUrl }))) return;
    const result = await remove({ variables: { id: connection.id } }).catch((failure: unknown) => ({
      data: { gitlabConnectionRemove: { success: false, removed: false, message: failure instanceof Error ? failure.message : null } },
    }));
    const payload = result.data?.gitlabConnectionRemove;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.gitlab.connectionNotRemoved') });
      return;
    }
    onChanged();
  }

  return (
    <li role="listitem" className="github-setup__connection">
      <div className="github-setup__connection-head">
        <span className="mono">{connection.baseUrl}</span>
        <span className="observation-card__meta">{connection.accountLogin}</span>
        <span className={connection.status === 'ACTIVE' ? 'observation-card__meta' : 'github-setup__bad'}>{connection.status === 'ACTIVE' ? t('admin.gitlab.connected') : t('admin.gitlab.disconnected')}</span>
        {connection.lastError ? <span className="github-setup__bad">{connection.lastError}</span> : null}
        {canManage ? <Btn size="sm" variant="danger" onClick={() => void disconnect()} disabled={removing.loading}>{t('admin.gitlab.disconnect')}</Btn> : null}
      </div>
      {connection.webhookSecret ? (
        <dl className="github-setup__facts">
          <dt>{t('admin.gitlab.webhookUrl')}</dt>
          <dd className="mono">{webhookUrl}</dd>
          <dt>{t('admin.gitlab.secretToken')}</dt>
          <dd className="mono">{connection.webhookSecret}</dd>
          <dt>{t('admin.gitlab.events')}</dt>
          <dd>{t('admin.gitlab.eventsValue')}</dd>
        </dl>
      ) : null}
      <NoticeLine notice={notice} />
    </li>
  );
}
