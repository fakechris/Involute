import { useLazyQuery, useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { loadErrorMessage } from '../lib/load-errors';
import { Btn } from '../components/Primitives';
import { Field, TextInput } from '../components/controls';
import { SettingsSectionHeader } from '../components/SettingsShell';
import {
  GITHUB_APP_MANIFEST_START_MUTATION,
  GITHUB_CONNECTION_REMOVE_MUTATION,
  GITHUB_CONNECTION_REPOSITORIES_QUERY,
  GITHUB_INSTALL_START_MUTATION,
  GITHUB_PROJECT_CREATE_MUTATION,
  GITHUB_SETUP_QUERY,
  GITHUB_TOKEN_CONNECT_MUTATION,
  type GitHubConnectionInfo,
  type GitHubRepositoryInfo,
  type GitHubSetup,
  type GitHubTeamSetup,
} from './settings-queries';
import { NoticeLine, type Notice } from './WorkspaceSettingsTabs';
import { useT, type Translate } from '../i18n';

/**
 * Settings → GitHub (INV-1677): the steps that connect this deployment to
 * GitHub, in the order a person does them. Step 1 — a workspace Admin creates
 * the deployment's GitHub App once; GitHub hands its credentials straight to
 * the server. Teams install it on their own accounts in the next step.
 */

/** GitHub's manifest flow wants a browser form POST; a fetch cannot follow it onto github.com. */
export function postManifest(postUrl: string, manifest: string, doc: Document = document): void {
  const form = doc.createElement('form');
  form.method = 'post';
  form.action = postUrl;
  const input = doc.createElement('input');
  input.type = 'hidden';
  input.name = 'manifest';
  input.value = manifest;
  form.appendChild(input);
  doc.body.appendChild(form);
  form.submit();
}

function defaultName(): string {
  return `Involute ${window.location.hostname}`.slice(0, 34).trim();
}

type Refusable<T> = { success: boolean; message?: string | null } & T;

export function GitHubSettingsTab({
  submit = postManifest,
  go = (url: string) => window.location.assign(url),
}: {
  submit?: (postUrl: string, manifest: string) => void;
  go?: (url: string) => void;
}) {
  const t = useT();
  const [searchParams] = useSearchParams();
  const { data, loading, error, refetch } = useQuery<{ githubSetup: GitHubSetup }>(GITHUB_SETUP_QUERY);
  const [start, starting] = useMutation<{ githubAppManifestStart: { success: boolean; message?: string | null; postUrl: string | null; manifest: string | null } }, { input: { owner?: string | null; name?: string | null } }>(GITHUB_APP_MANIFEST_START_MUTATION);
  const [owner, setOwner] = useState('');
  const [name, setName] = useState(defaultName);
  const [notice, setNotice] = useState<Notice>(null);

  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.github.loadError', { message: error.message }))}</p>;
  if (loading && !data) return <p role="status">{t('common.loading')}</p>;
  const setup = data?.githubSetup;
  if (!setup) return null;

  const returned = searchParams.get('github');
  const returnedError = searchParams.get('github_error');

  async function create() {
    setNotice(null);
    try {
      const result = await start({ variables: { input: { owner: owner.trim() || null, name: name.trim() || null } } });
      const payload = result.data?.githubAppManifestStart;
      if (!payload?.success || !payload.postUrl || !payload.manifest) {
        setNotice({ ok: false, text: payload?.message ?? t('admin.github.startFailed') });
        return;
      }
      submit(payload.postUrl, payload.manifest);
    } catch (failure) {
      setNotice({ ok: false, text: failure instanceof Error ? failure.message : t('admin.github.startFailed') });
    }
  }

  return (
    <section aria-label={t('settings.tab.github')}>
      <SettingsSectionHeader title={t('settings.tab.github')}>
        {t('admin.github.intro')}
      </SettingsSectionHeader>
      {returned === 'app-created' ? <NoticeLine notice={{ ok: true, text: t('admin.github.appCreated') }} /> : null}
      {returned === 'connected' ? <NoticeLine notice={{ ok: true, text: t('admin.github.connectedAccount', { account: searchParams.get('account') ?? t('admin.github.unknownOwner') }) }} /> : null}
      {returnedError ? <NoticeLine notice={{ ok: false, text: returnedError }} /> : null}

      <div className="github-setup__step" aria-label={t('admin.github.step1Label')} role="group">
        <h3>{t('admin.github.step1Title')}</h3>
        {!setup.secretKeyConfigured ? (
          <p role="alert">
            {t('admin.github.secretMissing')}
          </p>
        ) : setup.app ? (
          <dl className="github-setup__facts">
            <dt>{t('admin.github.app')}</dt>
            <dd>
              <a href={setup.app.htmlUrl} target="_blank" rel="noreferrer">{setup.app.name}</a>{t('admin.github.ownedBy', { owner: setup.app.ownerLogin || t('admin.github.unknownOwner') })}
            </dd>
            <dt>{t('admin.github.webhookUrl')}</dt>
            <dd className="mono">{setup.webhookUrl}</dd>
            <dt>{t('admin.github.lastDelivery')}</dt>
            <dd>{setup.lastDeliveryAt ? new Date(setup.lastDeliveryAt).toLocaleString() : t('admin.github.noDelivery')}</dd>
          </dl>
        ) : setup.viewerCanCreateApp ? (
          <form
            className="github-setup__form"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <p className="settings-section__sub">
              {t('admin.github.manifestHint', { url: setup.webhookUrl })}
            </p>
            <Field label={t('admin.github.appName')} hint={t('admin.github.appNameHint')}>
              <TextInput value={name} maxLength={34} onChange={(event) => setName(event.target.value)} aria-label={t('admin.github.appName')} />
            </Field>
            <Field label={t('admin.github.organisation')} hint={t('admin.github.organisationHint')}>
              <TextInput value={owner} onChange={(event) => setOwner(event.target.value)} aria-label={t('admin.github.organisationAria')} placeholder={t('admin.github.organisationPlaceholder')} />
            </Field>
            <NoticeLine notice={notice} />
            <Btn variant="accent" type="submit" disabled={starting.loading}>{t('admin.github.createApp')}</Btn>
          </form>
        ) : (
          <p className="settings-section__sub">{t('admin.github.notCreated')}</p>
        )}
        {setup.envWebhookSecret || setup.envToken ? (
          <p className="settings-section__sub">
            {t('admin.github.envAlso', { names: [setup.envWebhookSecret ? 'GITHUB_WEBHOOK_SECRET' : null, setup.envToken ? 'GITHUB_TOKEN' : null].filter(Boolean).join(' and ') })}
          </p>
        ) : null}
      </div>

      <div className="github-setup__step" aria-label={t('admin.github.step2Label')} role="group">
        <h3>{t('admin.github.step2Title')}</h3>
        <p className="settings-section__sub">
          {t('admin.github.step2Hint')}
        </p>
        {setup.teams.length === 0 ? <p className="settings-section__sub">{t('admin.github.noTeam')}</p> : null}
        {setup.teams.map((entry) => (
          <TeamConnections key={entry.team.id} entry={entry} appReady={Boolean(setup.app)} go={go} onChanged={() => void refetch()} />
        ))}
      </div>

      <div className="github-setup__step" aria-label={t('admin.github.step3Label')} role="group">
        <h3>{t('admin.github.step3Title')}</h3>
        <p className="settings-section__sub">
          {t('admin.github.step3Hint')}
        </p>
        {setup.teams.map((entry) => (
          <RepositoryHealth key={entry.team.id} entry={entry} />
        ))}
      </div>
    </section>
  );
}

function credentialLabel(credential: string, t: Translate): string {
  if (credential === 'app') return t('admin.github.credential.app');
  if (credential === 'team-token') return t('admin.github.credential.teamToken');
  if (credential === 'env') return t('admin.github.credential.env', { name: 'GITHUB_TOKEN' });
  if (credential === 'none') return t('admin.github.credential.none');
  return credential;
}

function RepositoryHealth({ entry }: { entry: GitHubTeamSetup }) {
  const t = useT();
  if (entry.repositories.length === 0) return null;
  return (
    <div className="github-setup__team" role="region" aria-label={t('admin.github.repositoriesLabel', { team: entry.team.key })}>
      <div className="github-setup__team-head">
        <strong>{entry.team.name}</strong> <span className="mono observation-card__meta">{entry.team.key}</span>
      </div>
      <ul className="issue-children" role="list">
        {entry.repositories.map((repo) => (
          <li key={repo.repository} role="listitem" className="issue-children__row github-setup__connection-head">
            <span className="mono">{repo.repository}</span>
            <span className="observation-card__meta">{repo.project.identifier}</span>
            <span className={repo.credential === 'none' ? 'github-setup__bad' : 'observation-card__meta'}>{t('admin.github.readBy', { credential: credentialLabel(repo.credential, t) })}</span>
            <span className="observation-card__meta">{repo.syncedThrough ? t('admin.github.syncedThrough', { date: new Date(repo.syncedThrough).toLocaleString() }) : t('admin.github.notSynced')}</span>
            {repo.deadLetters > 0 ? <span className="github-setup__bad">{t.plural('admin.github.deadLetters', repo.deadLetters)}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TeamConnections({ entry, appReady, go, onChanged }: { entry: GitHubTeamSetup; appReady: boolean; go: (url: string) => void; onChanged: () => void }) {
  const t = useT();
  const [notice, setNotice] = useState<Notice>(null);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [account, setAccount] = useState('');
  const [token, setToken] = useState('');
  const [install, installing] = useMutation<{ githubInstallStart: Refusable<{ url: string | null }> }, { teamId: string }>(GITHUB_INSTALL_START_MUTATION);
  const [connect, connecting] = useMutation<{ githubTokenConnect: Refusable<{ connection: { id: string } | null }> }, { input: { teamId: string; accountLogin: string; token: string } }>(GITHUB_TOKEN_CONNECT_MUTATION);

  async function startInstall() {
    setNotice(null);
    try {
      const result = await install({ variables: { teamId: entry.team.id } });
      const payload = result.data?.githubInstallStart;
      if (!payload?.success || !payload.url) {
        setNotice({ ok: false, text: payload?.message ?? t('admin.github.installFailed') });
        return;
      }
      go(payload.url);
    } catch (failure) {
      setNotice({ ok: false, text: failure instanceof Error ? failure.message : t('admin.github.installFailed') });
    }
  }

  async function connectWithToken() {
    setNotice(null);
    try {
      const result = await connect({ variables: { input: { teamId: entry.team.id, accountLogin: account.trim(), token } } });
      const payload = result.data?.githubTokenConnect;
      if (!payload?.success) {
        setNotice({ ok: false, text: payload?.message ?? t('admin.github.tokenNotSaved') });
        return;
      }
      setToken('');
      setTokenOpen(false);
      setNotice({ ok: true, text: t('admin.github.connectedWithToken', { account: account.trim() }) });
      onChanged();
    } catch (failure) {
      setNotice({ ok: false, text: failure instanceof Error ? failure.message : t('admin.github.tokenNotSaved') });
    }
  }

  return (
    <div className="github-setup__team" role="region" aria-label={t('admin.github.teamLabel', { team: entry.team.key })}>
      <div className="github-setup__team-head">
        <strong>{entry.team.name}</strong> <span className="mono observation-card__meta">{entry.team.key}</span>
      </div>
      {entry.connections.length === 0 ? <p className="settings-section__sub">{t('admin.github.notConnected')}</p> : null}
      <ul className="github-setup__connections" role="list" aria-label={t('admin.github.connectionsLabel', { team: entry.team.key })}>
        {entry.connections.map((connection) => (
          <ConnectionRow key={connection.id} connection={connection} canManage={entry.viewerCanManage} teamId={entry.team.id} onChanged={onChanged} />
        ))}
      </ul>
      {entry.viewerCanManage ? (
        <div className="github-setup__actions">
          <Btn size="sm" variant="accent" onClick={() => void startInstall()} disabled={!appReady || installing.loading} title={appReady ? undefined : t('admin.github.appFirst')}>
            {t('admin.github.install')}
          </Btn>
          <Btn size="sm" variant="subtle" onClick={() => setTokenOpen((open) => !open)}>{t('admin.github.useToken')}</Btn>
        </div>
      ) : (
        <p className="settings-section__sub">{t('admin.github.teamOwnerConnects')}</p>
      )}
      {tokenOpen ? (
        <form
          className="github-setup__form"
          onSubmit={(event) => {
            event.preventDefault();
            void connectWithToken();
          }}
        >
          <Field label={t('admin.github.accountLabel')} hint={t('admin.github.accountHint')}>
            <TextInput value={account} onChange={(event) => setAccount(event.target.value)} aria-label={t('admin.github.accountAria')} />
          </Field>
          <Field label={t('admin.github.tokenLabel')} hint={t('admin.github.tokenHint')}>
            <TextInput type="password" value={token} onChange={(event) => setToken(event.target.value)} aria-label={t('admin.github.tokenAria')} autoComplete="off" />
          </Field>
          <Btn size="sm" variant="accent" type="submit" disabled={connecting.loading || !account.trim() || !token.trim()}>{t('admin.github.connectWithToken')}</Btn>
        </form>
      ) : null}
      <NoticeLine notice={notice} />
    </div>
  );
}

function ConnectionRow({ connection, canManage, teamId, onChanged }: { connection: GitHubConnectionInfo; canManage: boolean; teamId: string; onChanged: () => void }) {
  const t = useT();
  const [notice, setNotice] = useState<Notice>(null);
  const [remove, removing] = useMutation<{ githubConnectionRemove: Refusable<{ removed: boolean }> }, { id: string }>(GITHUB_CONNECTION_REMOVE_MUTATION);
  const [loadRepositories, repositories] = useLazyQuery<{ githubConnectionRepositories: GitHubRepositoryInfo[] }, { connectionId: string }>(GITHUB_CONNECTION_REPOSITORIES_QUERY, { fetchPolicy: 'network-only' });
  const [createProject] = useMutation<{ issueCreate: Refusable<{ issue: { id: string; identifier: string } | null }> }, { input: { teamId: string; title: string; kind: 'PROJECT'; repository: string } }>(GITHUB_PROJECT_CREATE_MUTATION);

  async function disconnect() {
    if (!window.confirm(t('admin.github.disconnectPrompt', { account: connection.accountLogin }))) return;
    const result = await remove({ variables: { id: connection.id } }).catch((failure: unknown) => ({ data: { githubConnectionRemove: { success: false, removed: false, message: failure instanceof Error ? failure.message : null } } }));
    const payload = result.data?.githubConnectionRemove;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.github.connectionNotRemoved') });
      return;
    }
    onChanged();
  }

  async function addProject(repository: string) {
    setNotice(null);
    const result = await createProject({ variables: { input: { teamId, title: repository, kind: 'PROJECT', repository } } }).catch((failure: unknown) => ({ data: { issueCreate: { success: false, issue: null, message: failure instanceof Error ? failure.message : null } } }));
    const payload = result.data?.issueCreate;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.github.projectNotCreated') });
      return;
    }
    setNotice({ ok: true, text: t('admin.github.projectCreated', { identifier: payload.issue?.identifier ?? 'the project', repository }) });
    void repositories.refetch?.();
  }

  const kind = connection.kind === 'APP_INSTALLATION'
    ? (connection.repositorySelection === 'selected' ? t('admin.github.appKindSelected') : t('admin.github.appKindAll'))
    : t('admin.github.tokenKind');
  return (
    <li role="listitem" className="github-setup__connection">
      <div className="github-setup__connection-head">
        <span className="mono">{connection.accountLogin}</span>
        <span className="observation-card__meta">{kind}</span>
        <span className={connection.status === 'ACTIVE' ? 'observation-card__meta' : 'github-setup__bad'}>{connection.status === 'ACTIVE' ? t('admin.github.connected') : t('admin.github.disconnected')}</span>
        {connection.lastError ? <span className="github-setup__bad">{connection.lastError}</span> : null}
        <Btn size="sm" variant="subtle" onClick={() => void loadRepositories({ variables: { connectionId: connection.id } })}>{t('admin.github.repositories')}</Btn>
        {canManage ? <Btn size="sm" variant="danger" onClick={() => void disconnect()} disabled={removing.loading}>{t('admin.github.removeConnection')}</Btn> : null}
      </div>
      {repositories.error ? <p role="alert">{loadErrorMessage(repositories.error)}</p> : null}
      {repositories.data ? (
        <ul className="github-setup__repos" aria-label={t('admin.github.repositoriesLabel', { team: connection.accountLogin })}>
          {repositories.data.githubConnectionRepositories.map((repo) => (
            <li key={repo.fullName}>
              <span className="mono">{repo.fullName}</span>
              {repo.private ? <span className="observation-card__meta">{t('admin.github.privateRepo')}</span> : null}
              {repo.project ? (
                <span className="observation-card__meta">{t('admin.github.projectOf', { identifier: repo.project.identifier })}</span>
              ) : canManage ? (
                <> · <button type="button" className="ui-action" onClick={() => void addProject(repo.fullName)}>{t('admin.github.createProject')}</button></>
              ) : (
                <span className="observation-card__meta">{t('admin.github.noProject')}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <NoticeLine notice={notice} />
    </li>
  );
}
