import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';

import { loadErrorMessage } from '../lib/apollo';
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

/**
 * Settings → GitLab (INV-3494): each team connects the GitLab instances its
 * projects live on — gitlab.com or a self-hosted instance on any hostname.
 * A team Owner pastes the instance URL and a read-only token; Involute checks
 * the token with the instance, seals it on the server and shows the webhook
 * URL and secret to configure in GitLab.
 */

type Refusable<T> = { success: boolean; message?: string | null } & T;

const CREDENTIAL_LABEL: Record<string, string> = { 'team-token': 'team token', env: 'server token', none: 'none' };

export function GitLabSettingsTab() {
  const { data, loading, error, refetch } = useQuery<{ gitlabSetup: GitLabSetup }>(GITLAB_SETUP_QUERY);

  if (error) return <p role="alert">{loadErrorMessage(error, `Could not load the GitLab setup: ${error.message}`)}</p>;
  if (loading && !data) return <p role="status">Loading…</p>;
  const setup = data?.gitlabSetup;
  if (!setup) return null;

  return (
    <section aria-label="GitLab">
      <SettingsSectionHeader title="GitLab">
        Connect teams to GitLab so merge requests, branches and merges show up on the work they name. Works with gitlab.com and self-hosted instances on any hostname; tokens stay on the server, sealed.
      </SettingsSectionHeader>
      {!setup.secretKeyConfigured ? (
        <p role="alert">
          The server cannot store GitLab credentials yet. Ask the person who runs the server to set its secret key and restart it.
        </p>
      ) : null}
      <dl className="github-setup__facts">
        <dt>Webhook URL</dt>
        <dd className="mono">{setup.webhookUrl}</dd>
        <dt>Last delivery</dt>
        <dd>{setup.lastDeliveryAt ? new Date(setup.lastDeliveryAt).toLocaleString() : 'none yet — GitLab sends events once a project webhook is configured'}</dd>
      </dl>
      {setup.envWebhookSecret || setup.envToken ? (
        <p className="settings-section__sub">
          This server also has {[setup.envWebhookSecret ? 'a deployment webhook secret' : null, setup.envToken ? 'a deployment token' : null].filter(Boolean).join(' and ')} in its environment; it is still used where no team connection applies.
        </p>
      ) : null}

      <div className="github-setup__step" aria-label="Connect your teams" role="group">
        <h3>Connect your teams</h3>
        <p className="settings-section__sub">
          For each team, paste the GitLab instance URL (for example https://gitlab.example.com) and a personal or project access token with read_api access. Then add a webhook to each GitLab project with the URL and secret token shown here: enable merge request events and push events.
        </p>
        {setup.teams.length === 0 ? <p className="settings-section__sub">You are not on any team yet.</p> : null}
        {setup.teams.map((entry) => (
          <TeamConnections key={entry.team.id} entry={entry} setup={setup} onChanged={() => void refetch()} />
        ))}
      </div>

      <div className="github-setup__step" aria-label="Is it working" role="group">
        <h3>Is it working</h3>
        <p className="settings-section__sub">
          Every GitLab repository a team&apos;s project names, how far Involute has read its merge requests, and with which credential. A repository read by nothing shows here as &quot;none&quot;: connect its instance above.
        </p>
        {setup.teams.map((entry) => (
          <RepositoryHealth key={entry.team.id} entry={entry} />
        ))}
      </div>
    </section>
  );
}

function RepositoryHealth({ entry }: { entry: GitLabTeamSetup }) {
  if (entry.repositories.length === 0) return null;
  return (
    <div className="github-setup__team" role="region" aria-label={`${entry.team.key} repositories`}>
      <div className="github-setup__team-head">
        <strong>{entry.team.name}</strong> <span className="mono observation-card__meta">{entry.team.key}</span>
      </div>
      <ul className="issue-children" role="list">
        {entry.repositories.map((repo) => (
          <li key={`${repo.host}/${repo.repository}`} role="listitem" className="issue-children__row github-setup__connection-head">
            <span className="mono">{repo.host}/{repo.repository}</span>
            <span className="observation-card__meta">{repo.project.identifier}</span>
            <span className={repo.credential === 'none' ? 'github-setup__bad' : 'observation-card__meta'}>read by {CREDENTIAL_LABEL[repo.credential] ?? repo.credential}</span>
            <span className="observation-card__meta">{repo.syncedThrough ? `synced through ${new Date(repo.syncedThrough).toLocaleString()}` : 'not synced yet'}</span>
            {repo.deadLetters > 0 ? <span className="github-setup__bad">{repo.deadLetters} merge request{repo.deadLetters === 1 ? '' : 's'} the sync gave up on (Operations)</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TeamConnections({ entry, setup, onChanged }: { entry: GitLabTeamSetup; setup: GitLabSetup; onChanged: () => void }) {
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
        setNotice({ ok: false, text: payload?.message ?? 'The GitLab connection was not saved.' });
        return;
      }
      setToken('');
      setNotice({ ok: true, text: 'Connected. Copy the webhook URL and secret token above into each GitLab project.' });
      onChanged();
    } catch (failure) {
      setNotice({ ok: false, text: failure instanceof Error ? failure.message : 'The GitLab connection was not saved.' });
    }
  }

  return (
    <div className="github-setup__team" role="region" aria-label={`Team ${entry.team.key}`}>
      <div className="github-setup__team-head">
        <strong>{entry.team.name}</strong> <span className="mono observation-card__meta">{entry.team.key}</span>
      </div>
      {entry.connections.length === 0 ? <p className="settings-section__sub">Not connected to GitLab.</p> : null}
      <ul className="issue-children" role="list" aria-label={`${entry.team.key} GitLab connections`}>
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
          <Field label="GitLab URL" hint="The instance base URL, for example https://gitlab.example.com or https://gitlab.com.">
            <TextInput value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} aria-label="GitLab URL" placeholder="https://gitlab.example.com" autoComplete="off" />
          </Field>
          <Field label="Read-only token" hint="A personal or project access token with read_api (and read_repository for commit checks). Stored sealed; never shown again.">
            <TextInput type="password" value={token} onChange={(event) => setToken(event.target.value)} aria-label="GitLab token" autoComplete="off" />
          </Field>
          <Btn size="sm" variant="accent" type="submit" disabled={connecting.loading || !baseUrl.trim() || !token.trim()}>Connect GitLab</Btn>
        </form>
      ) : (
        <p className="settings-section__sub">A team Owner connects this team.</p>
      )}
      <NoticeLine notice={notice} />
    </div>
  );
}

function ConnectionRow({ connection, webhookUrl, canManage, onChanged }: { connection: GitLabConnectionInfo; webhookUrl: string; canManage: boolean; onChanged: () => void }) {
  const [notice, setNotice] = useState<Notice>(null);
  const [remove, removing] = useMutation<{ gitlabConnectionRemove: Refusable<{ removed: boolean }> }, { id: string }>(GITLAB_CONNECTION_REMOVE_MUTATION);

  async function disconnect() {
    if (!window.confirm(`Disconnect ${connection.baseUrl}? Involute stops reading its repositories for this team.`)) return;
    const result = await remove({ variables: { id: connection.id } }).catch((failure: unknown) => ({
      data: { gitlabConnectionRemove: { success: false, removed: false, message: failure instanceof Error ? failure.message : null } },
    }));
    const payload = result.data?.gitlabConnectionRemove;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? 'The connection was not removed.' });
      return;
    }
    onChanged();
  }

  return (
    <li role="listitem" className="issue-children__row github-setup__connection">
      <div className="github-setup__connection-head">
        <span className="mono">{connection.baseUrl}</span>
        <span className="observation-card__meta">{connection.accountLogin}</span>
        <span className={connection.status === 'ACTIVE' ? 'observation-card__meta' : 'github-setup__bad'}>{connection.status === 'ACTIVE' ? 'connected' : 'disconnected'}</span>
        {connection.lastError ? <span className="github-setup__bad">{connection.lastError}</span> : null}
        {canManage ? <Btn size="sm" variant="danger" onClick={() => void disconnect()} disabled={removing.loading}>Disconnect GitLab</Btn> : null}
      </div>
      {connection.webhookSecret ? (
        <dl className="github-setup__facts">
          <dt>Webhook URL</dt>
          <dd className="mono">{webhookUrl}</dd>
          <dt>Secret token</dt>
          <dd className="mono">{connection.webhookSecret}</dd>
          <dt>Events</dt>
          <dd>Merge request events and push events</dd>
        </dl>
      ) : null}
      <NoticeLine notice={notice} />
    </li>
  );
}
