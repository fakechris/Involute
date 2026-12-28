import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';

import { Btn } from '../components/Primitives';
import { Checkbox, Field, Select, TextInput } from '../components/controls';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { useT } from '../i18n';
import { loadErrorMessage } from '../lib/load-errors';
import { NoticeLine, type Notice } from './WorkspaceSettingsTabs';
import {
  SLACK_CHANNEL_ROUTE_REMOVE_MUTATION,
  SLACK_CHANNEL_ROUTE_UPSERT_MUTATION,
  SLACK_INSTALL_START_MUTATION,
  SLACK_INSTALLATION_DISCONNECT_MUTATION,
  SLACK_SETUP_QUERY,
  SLACK_USER_LINK_REMOVE_MUTATION,
  type SlackSetup,
} from './slack-queries';

const DEFAULT_EVENTS = 'bug.reported,incident.declared,work.review_submitted,work.accepted';

export function SlackSettingsTab({
  go = (url: string) => { window.location.assign(url); },
}: {
  go?: (url: string) => void;
}) {
  const t = useT();
  const { data, loading, error, refetch } = useQuery<{ slackSetup: SlackSetup }>(SLACK_SETUP_QUERY);
  const [notice, setNotice] = useState<Notice>(null);

  const [selectedInstallationId, setSelectedInstallationId] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [channelId, setChannelId] = useState('');
  const [channelName, setChannelName] = useState('');
  const [eventTypesText, setEventTypesText] = useState(DEFAULT_EVENTS);
  const [allowPrivateSummary, setAllowPrivateSummary] = useState(false);

  const [startInstall, { loading: startingInstall }] = useMutation<{
    slackInstallStart: { success: boolean; message?: string | null; url: string | null };
  }>(SLACK_INSTALL_START_MUTATION);
  const [disconnectWorkspace, { loading: disconnecting }] = useMutation<{
    slackInstallationDisconnect: { success: boolean; message?: string | null };
  }>(SLACK_INSTALLATION_DISCONNECT_MUTATION);
  const [saveRoute, { loading: savingRoute }] = useMutation<{
    slackChannelRouteUpsert: { success: boolean; message?: string | null };
  }>(SLACK_CHANNEL_ROUTE_UPSERT_MUTATION);
  const [removeRoute, { loading: removingRoute }] = useMutation<{
    slackChannelRouteRemove: { success: boolean; message?: string | null };
  }>(SLACK_CHANNEL_ROUTE_REMOVE_MUTATION);
  const [removeUserLink, { loading: removingLink }] = useMutation<{
    slackUserLinkRemove: { success: boolean; message?: string | null };
  }>(SLACK_USER_LINK_REMOVE_MUTATION);

  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.slack.loadError', { message: error.message }))}</p>;
  if (loading && !data) return <p role="status">{t('common.loading')}</p>;
  const setup = data?.slackSetup;
  if (!setup) return null;

  const activeInstallations = setup.installations.filter((inst) => inst.status === 'ACTIVE');
  const effectiveInstallationId = selectedInstallationId || activeInstallations[0]?.id || '';
  const effectiveTeamId = selectedTeamId || setup.manageableTeams[0]?.id || '';
  const effectiveTeam = setup.manageableTeams.find((team) => team.id === effectiveTeamId) ?? null;

  async function handleStartInstall() {
    setNotice(null);
    const res = await startInstall();
    const payload = res.data?.slackInstallStart;
    if (!payload?.success || !payload.url) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.slack.installFailed') });
      return;
    }
    go(payload.url);
  }

  async function handleDisconnect(id: string) {
    setNotice(null);
    const res = await disconnectWorkspace({ variables: { id } });
    const payload = res.data?.slackInstallationDisconnect;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.slack.disconnectFailed') });
      return;
    }
    await refetch();
    setNotice({ ok: true, text: t('admin.slack.disconnectedNotice') });
  }

  async function handleSaveRoute(event: React.FormEvent) {
    event.preventDefault();
    setNotice(null);
    const eventTypes = eventTypesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await saveRoute({
      variables: {
        input: {
          installationId: effectiveInstallationId,
          teamId: effectiveTeamId,
          channelId: channelId.trim(),
          channelName: channelName.trim() || channelId.trim(),
          eventTypes,
          allowPrivateSummary,
          enabled: true,
        },
      },
    });
    const payload = res.data?.slackChannelRouteUpsert;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.slack.routeSaveFailed') });
      return;
    }
    setChannelId('');
    setChannelName('');
    setAllowPrivateSummary(false);
    await refetch();
    setNotice({ ok: true, text: t('admin.slack.routeSaved') });
  }

  async function handleRemoveRoute(id: string) {
    setNotice(null);
    const res = await removeRoute({ variables: { id } });
    const payload = res.data?.slackChannelRouteRemove;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.slack.routeRemoveFailed') });
      return;
    }
    await refetch();
    setNotice({ ok: true, text: t('admin.slack.routeRemoved') });
  }

  async function handleUnlinkAccount(id: string) {
    setNotice(null);
    const res = await removeUserLink({ variables: { id } });
    const payload = res.data?.slackUserLinkRemove;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.slack.unlinkFailed') });
      return;
    }
    await refetch();
    setNotice({ ok: true, text: t('admin.slack.unlinkedNotice') });
  }

  return (
    <section aria-label={t('settings.tab.slack')}>
      <SettingsSectionHeader title={t('settings.tab.slack')}>
        {t('admin.slack.intro')}
      </SettingsSectionHeader>

      {!setup.secretKeyConfigured ? <p role="alert">{t('admin.slack.secretMissing')}</p> : null}
      {!setup.configured ? <p role="status">{t('admin.slack.notConfigured')}</p> : null}
      <NoticeLine notice={notice} />

      <dl className="github-setup__facts">
        <dt>{t('admin.slack.eventsUrl')}</dt>
        <dd className="mono">{setup.eventsUrl}</dd>
        <dt>{t('admin.slack.interactionsUrl')}</dt>
        <dd className="mono">{setup.interactionsUrl}</dd>
        <dt>{t('admin.slack.commandsUrl')}</dt>
        <dd className="mono">{setup.commandsUrl}</dd>
        <dt>{t('admin.slack.callbackUrl')}</dt>
        <dd className="mono">{setup.callbackUrl}</dd>
      </dl>

      <div className="github-setup__step" role="group" aria-label={t('admin.slack.workspacesTitle')}>
        <h3>{t('admin.slack.workspacesTitle')}</h3>
        <p className="settings-section__sub">{t('admin.slack.workspacesHint')}</p>
        {setup.canInstallWorkspace ? (
          <Btn
            type="button"
            variant="primary"
            disabled={!setup.configured || !setup.secretKeyConfigured || startingInstall}
            onClick={() => void handleStartInstall()}
          >
            {t('admin.slack.connectWorkspace')}
          </Btn>
        ) : (
          <p className="settings-section__sub">{t('admin.slack.adminInstalls')}</p>
        )}
        {setup.installations.length === 0 ? (
          <p className="settings-section__sub">{t('admin.slack.noWorkspaces')}</p>
        ) : (
          <ul className="issue-children" role="list">
            {setup.installations.map((inst) => (
              <li key={inst.id} role="listitem" className="issue-children__row github-setup__connection-head">
                <strong>{inst.slackTeamName}</strong>
                <span className="mono observation-card__meta">{inst.slackTeamId}</span>
                <span className={inst.status === 'ACTIVE' ? 'observation-card__meta' : 'github-setup__bad'}>
                  {inst.status === 'ACTIVE' ? t('admin.slack.connected') : t('admin.slack.disconnected')}
                </span>
                {setup.canInstallWorkspace && inst.status === 'ACTIVE' ? (
                  <Btn
                    type="button"
                    disabled={disconnecting}
                    onClick={() => void handleDisconnect(inst.id)}
                  >
                    {t('admin.slack.disconnectWorkspace')}
                  </Btn>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="github-setup__step" role="group" aria-label={t('admin.slack.routesTitle')}>
        <h3>{t('admin.slack.routesTitle')}</h3>
        <p className="settings-section__sub">{t('admin.slack.routesHint')}</p>

        {activeInstallations.length > 0 && setup.manageableTeams.length > 0 ? (
          <form onSubmit={(e) => void handleSaveRoute(e)}>
            <Field label={t('admin.slack.workspaceField')}>
              <Select
                aria-label={t('admin.slack.workspaceField')}
                value={effectiveInstallationId}
                onChange={(e) => setSelectedInstallationId(e.target.value)}
              >
                {activeInstallations.map((inst) => (
                  <option key={inst.id} value={inst.id}>{inst.slackTeamName}</option>
                ))}
              </Select>
            </Field>
            <Field label={t('admin.slack.teamField')}>
              <Select
                aria-label={t('admin.slack.teamField')}
                value={effectiveTeamId}
                onChange={(e) => setSelectedTeamId(e.target.value)}
              >
                {setup.manageableTeams.map((team) => (
                  <option key={team.id} value={team.id}>{team.key} — {team.name}</option>
                ))}
              </Select>
            </Field>
            <Field label={t('admin.slack.channelIdField')}>
              <TextInput
                aria-label={t('admin.slack.channelIdField')}
                value={channelId}
                onChange={(e) => setChannelId(e.target.value)}
                placeholder="C0123456789"
              />
            </Field>
            <Field label={t('admin.slack.channelNameField')}>
              <TextInput
                aria-label={t('admin.slack.channelNameField')}
                value={channelName}
                onChange={(e) => setChannelName(e.target.value)}
                placeholder={t('admin.slack.channelNamePlaceholder')}
              />
            </Field>
            <Field label={t('admin.slack.eventsField')}>
              <TextInput
                aria-label={t('admin.slack.eventsField')}
                value={eventTypesText}
                onChange={(e) => setEventTypesText(e.target.value)}
              />
            </Field>
            {effectiveTeam?.visibility === 'PRIVATE' ? (
              <Checkbox
                checked={allowPrivateSummary}
                onChange={(e) => setAllowPrivateSummary(e.target.checked)}
                label={t('admin.slack.allowPrivateSummary')}
              />
            ) : null}
            <Btn type="submit" variant="primary" disabled={savingRoute || !channelId.trim()}>
              {t('admin.slack.saveRoute')}
            </Btn>
          </form>
        ) : null}

        {setup.routes.length === 0 ? (
          <p className="settings-section__sub">{t('admin.slack.noRoutes')}</p>
        ) : (
          <ul className="issue-children" role="list">
            {setup.routes.map((route) => (
              <li key={route.id} role="listitem" className="issue-children__row github-setup__connection-head">
                <strong>{route.teamKey}</strong>
                <span>{route.slackTeamName}</span>
                <span className="mono">{route.channelName} ({route.channelId})</span>
                <Btn
                  type="button"
                  disabled={removingRoute}
                  onClick={() => void handleRemoveRoute(route.id)}
                >
                  {t('admin.slack.removeRoute')}
                </Btn>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="github-setup__step" role="group" aria-label={t('admin.slack.personalTitle')}>
        <h3>{t('admin.slack.personalTitle')}</h3>
        <p className="settings-section__sub">{t('admin.slack.personalHint')}</p>
        {setup.myLinks.length === 0 ? (
          <p className="settings-section__sub">{t('admin.slack.noPersonalLinks')}</p>
        ) : (
          <ul className="issue-children" role="list">
            {setup.myLinks.map((link) => (
              <li key={link.id} role="listitem" className="issue-children__row github-setup__connection-head">
                <strong>{link.slackTeamName}</strong>
                <span className="mono observation-card__meta">{link.slackUserId}</span>
                <Btn
                  type="button"
                  disabled={removingLink}
                  onClick={() => void handleUnlinkAccount(link.id)}
                >
                  {t('admin.slack.unlinkAccount')}
                </Btn>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
