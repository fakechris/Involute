import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';

import { Btn } from '../components/Primitives';
import { Checkbox, Field, Select, TextInput } from '../components/controls';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { useT } from '../i18n';
import { loadErrorMessage } from '../lib/load-errors';
import { NoticeLine, type Notice } from './WorkspaceSettingsTabs';
import {
  FEISHU_CHAT_ROUTE_REMOVE_MUTATION,
  FEISHU_CHAT_ROUTE_UPSERT_MUTATION,
  FEISHU_INSTALLATION_CONNECT_MUTATION,
  FEISHU_INSTALLATION_DISCONNECT_MUTATION,
  FEISHU_SETUP_QUERY,
  FEISHU_USER_LINK_REMOVE_MUTATION,
  type FeishuSetup,
} from './feishu-queries';

const DEFAULT_EVENTS = 'bug.reported,incident.declared,work.review_submitted,work.accepted';

export function FeishuSettingsTab() {
  const t = useT();
  const { data, loading, error, refetch } = useQuery<{ feishuSetup: FeishuSetup }>(FEISHU_SETUP_QUERY);
  const [notice, setNotice] = useState<Notice>(null);

  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [domain, setDomain] = useState('feishu.cn');
  const [verificationToken, setVerificationToken] = useState('');
  const [encryptKey, setEncryptKey] = useState('');

  const [selectedInstallationId, setSelectedInstallationId] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [chatId, setChatId] = useState('');
  const [chatName, setChatName] = useState('');
  const [eventTypesText, setEventTypesText] = useState(DEFAULT_EVENTS);
  const [allowPrivateSummary, setAllowPrivateSummary] = useState(false);

  const [connectApp, { loading: connecting }] = useMutation<{
    feishuInstallationConnect: { success: boolean; message?: string | null };
  }>(FEISHU_INSTALLATION_CONNECT_MUTATION);
  const [disconnectApp, { loading: disconnecting }] = useMutation<{
    feishuInstallationDisconnect: { success: boolean; message?: string | null };
  }>(FEISHU_INSTALLATION_DISCONNECT_MUTATION);
  const [saveRoute, { loading: savingRoute }] = useMutation<{
    feishuChatRouteUpsert: { success: boolean; message?: string | null };
  }>(FEISHU_CHAT_ROUTE_UPSERT_MUTATION);
  const [removeRoute, { loading: removingRoute }] = useMutation<{
    feishuChatRouteRemove: { success: boolean; message?: string | null };
  }>(FEISHU_CHAT_ROUTE_REMOVE_MUTATION);
  const [removeUserLink, { loading: removingLink }] = useMutation<{
    feishuUserLinkRemove: { success: boolean; message?: string | null };
  }>(FEISHU_USER_LINK_REMOVE_MUTATION);

  if (error) {
    return <p role="alert">{loadErrorMessage(error, t('admin.feishu.loadError', { message: error.message }))}</p>;
  }
  if (loading && !data) return <p role="status">{t('common.loading')}</p>;
  const setup = data?.feishuSetup;
  if (!setup) return null;

  const activeInstallations = setup.installations.filter((inst) => inst.status === 'ACTIVE');
  const effectiveInstallationId = selectedInstallationId || activeInstallations[0]?.id || '';
  const effectiveTeamId = selectedTeamId || setup.manageableTeams[0]?.id || '';
  const effectiveTeam = setup.manageableTeams.find((team) => team.id === effectiveTeamId) ?? null;

  async function handleConnectApp(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await connectApp({
      variables: {
        input: {
          appId: appId.trim(),
          appSecret: appSecret.trim(),
          domain,
          verificationToken: verificationToken.trim() || null,
          encryptKey: encryptKey.trim() || null,
        },
      },
    });
    const payload = res.data?.feishuInstallationConnect;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.feishu.connectFailed') });
      return;
    }
    setAppId('');
    setAppSecret('');
    setVerificationToken('');
    setEncryptKey('');
    setNotice({ ok: true, text: t('admin.feishu.connected') });
    await refetch().catch(() => undefined);
  }

  async function handleDisconnect(id: string) {
    setNotice(null);
    const res = await disconnectApp({ variables: { id } });
    const payload = res.data?.feishuInstallationDisconnect;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.feishu.disconnectFailed') });
      return;
    }
    setNotice({ ok: true, text: t('admin.feishu.disconnected') });
    await refetch().catch(() => undefined);
  }

  async function handleSaveRoute(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const eventTypes = eventTypesText
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await saveRoute({
      variables: {
        input: {
          installationId: effectiveInstallationId,
          teamId: effectiveTeamId,
          chatId: chatId.trim(),
          chatName: chatName.trim() || chatId.trim(),
          eventTypes,
          allowPrivateSummary,
          enabled: true,
        },
      },
    });
    const payload = res.data?.feishuChatRouteUpsert;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.feishu.routeSaveFailed') });
      return;
    }
    setChatId('');
    setChatName('');
    setAllowPrivateSummary(false);
    setNotice({ ok: true, text: t('admin.feishu.routeSaved') });
    await refetch().catch(() => undefined);
  }

  async function handleRemoveRoute(id: string) {
    setNotice(null);
    const res = await removeRoute({ variables: { id } });
    const payload = res.data?.feishuChatRouteRemove;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.feishu.routeRemoveFailed') });
      return;
    }
    setNotice({ ok: true, text: t('admin.feishu.routeRemoved') });
    await refetch().catch(() => undefined);
  }

  async function handleUnlink(id: string) {
    setNotice(null);
    const res = await removeUserLink({ variables: { id } });
    const payload = res.data?.feishuUserLinkRemove;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.feishu.unlinkFailed') });
      return;
    }
    setNotice({ ok: true, text: t('admin.feishu.unlinked') });
    await refetch().catch(() => undefined);
  }

  return (
    <div>
      <SettingsSectionHeader title={t('admin.feishu.title')} />
      <p className="settings-section__sub">{t('admin.feishu.subtitle')}</p>

      <NoticeLine notice={notice} />

      <div className="github-setup__step" role="group" aria-label={t('admin.feishu.callbacksTitle')}>
        <h3>{t('admin.feishu.callbacksTitle')}</h3>
        <Field label={t('admin.feishu.eventsUrl')}>
          <TextInput aria-label={t('admin.feishu.eventsUrl')} value={setup.eventsWebhookUrl} readOnly />
        </Field>
        <Field label={t('admin.feishu.cardsUrl')}>
          <TextInput aria-label={t('admin.feishu.cardsUrl')} value={setup.cardsWebhookUrl} readOnly />
        </Field>
      </div>

      {setup.canManageApps && (
        <div className="github-setup__step" role="group" aria-label={t('admin.feishu.connectTitle')}>
          <h3>{t('admin.feishu.connectTitle')}</h3>
          {!setup.secretKeyConfigured && (
            <p role="alert">{t('admin.feishu.secretKeyMissing')}</p>
          )}
          <form onSubmit={(e) => void handleConnectApp(e)}>
            <Field label={t('admin.feishu.appIdLabel')}>
              <TextInput
                aria-label={t('admin.feishu.appIdLabel')}
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
                required
              />
            </Field>
            <Field label={t('admin.feishu.appSecretLabel')}>
              <TextInput
                aria-label={t('admin.feishu.appSecretLabel')}
                type="password"
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
                required
              />
            </Field>
            <Field label={t('admin.feishu.domainLabel')}>
              <Select
                aria-label={t('admin.feishu.domainLabel')}
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
              >
                <option value="feishu.cn">{t('admin.feishu.domainFeishu')}</option>
                <option value="larksuite.com">{t('admin.feishu.domainLark')}</option>
              </Select>
            </Field>
            <Field label={t('admin.feishu.verificationTokenLabel')}>
              <TextInput
                aria-label={t('admin.feishu.verificationTokenLabel')}
                type="password"
                value={verificationToken}
                onChange={(e) => setVerificationToken(e.target.value)}
              />
            </Field>
            <Field label={t('admin.feishu.encryptKeyLabel')}>
              <TextInput
                aria-label={t('admin.feishu.encryptKeyLabel')}
                type="password"
                value={encryptKey}
                onChange={(e) => setEncryptKey(e.target.value)}
              />
            </Field>
            <div className="form-actions">
              <Btn type="submit" variant="primary" disabled={connecting || !setup.secretKeyConfigured}>
                {t('admin.feishu.connectAction')}
              </Btn>
            </div>
          </form>
        </div>
      )}

      <div className="github-setup__step" role="group" aria-label={t('admin.feishu.appsTitle')}>
        <h3>{t('admin.feishu.appsTitle')}</h3>
        {setup.installations.length === 0 ? (
          <p className="settings-section__sub">{t('admin.feishu.noApps')}</p>
        ) : (
          <ul className="issue-children" role="list">
            {setup.installations.map((inst) => (
              <li key={inst.id} role="listitem" className="issue-children__row github-setup__connection-head">
                <strong>{inst.appName}</strong>
                <span className="mono observation-card__meta">{inst.appId}</span>
                <span className="observation-card__meta">{inst.domain}</span>
                {setup.canManageApps && inst.status === 'ACTIVE' && (
                  <Btn
                    type="button"
                    disabled={disconnecting}
                    onClick={() => void handleDisconnect(inst.id)}
                  >
                    {t('admin.feishu.disconnectAction')}
                  </Btn>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {activeInstallations.length > 0 && setup.manageableTeams.length > 0 && (
        <div className="github-setup__step" role="group" aria-label={t('admin.feishu.routesTitle')}>
          <h3>{t('admin.feishu.routesTitle')}</h3>
          <form onSubmit={(e) => void handleSaveRoute(e)}>
            <Field label={t('admin.feishu.routeAppLabel')}>
              <Select
                aria-label={t('admin.feishu.routeAppLabel')}
                value={effectiveInstallationId}
                onChange={(e) => setSelectedInstallationId(e.target.value)}
              >
                {activeInstallations.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.appName}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('admin.feishu.routeTeamLabel')}>
              <Select
                aria-label={t('admin.feishu.routeTeamLabel')}
                value={effectiveTeamId}
                onChange={(e) => setSelectedTeamId(e.target.value)}
              >
                {setup.manageableTeams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name} ({team.key})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('admin.feishu.routeChatIdLabel')}>
              <TextInput
                aria-label={t('admin.feishu.routeChatIdLabel')}
                value={chatId}
                onChange={(e) => setChatId(e.target.value)}
                required
              />
            </Field>
            <Field label={t('admin.feishu.routeChatNameLabel')}>
              <TextInput
                aria-label={t('admin.feishu.routeChatNameLabel')}
                value={chatName}
                onChange={(e) => setChatName(e.target.value)}
              />
            </Field>
            <Field label={t('admin.feishu.routeEventsLabel')}>
              <TextInput
                aria-label={t('admin.feishu.routeEventsLabel')}
                value={eventTypesText}
                onChange={(e) => setEventTypesText(e.target.value)}
              />
            </Field>
            {effectiveTeam?.visibility === 'PRIVATE' && (
              <Checkbox
                checked={allowPrivateSummary}
                onChange={(e) => setAllowPrivateSummary(e.target.checked)}
                label={t('admin.feishu.allowPrivateSummary')}
              />
            )}
            <div className="form-actions">
              <Btn type="submit" variant="primary" disabled={savingRoute}>
                {t('admin.feishu.saveRouteAction')}
              </Btn>
            </div>
          </form>

          {setup.routes.length > 0 && (
            <ul className="issue-children" role="list">
              {setup.routes.map((route) => (
                <li key={route.id} role="listitem" className="issue-children__row github-setup__connection-head">
                  <strong>{route.chatName}</strong>
                  <span className="mono observation-card__meta">{route.chatId}</span>
                  <span className="observation-card__meta">{route.teamName}</span>
                  <Btn
                    type="button"
                    disabled={removingRoute}
                    onClick={() => void handleRemoveRoute(route.id)}
                  >
                    {t('admin.feishu.removeRouteAction')}
                  </Btn>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="github-setup__step" role="group" aria-label={t('admin.feishu.myLinksTitle')}>
        <h3>{t('admin.feishu.myLinksTitle')}</h3>
        {setup.myLinks.length === 0 ? (
          <p className="settings-section__sub">{t('admin.feishu.noLinks')}</p>
        ) : (
          <ul className="issue-children" role="list">
            {setup.myLinks.map((link) => (
              <li key={link.id} role="listitem" className="issue-children__row github-setup__connection-head">
                <strong>{link.appName}</strong>
                <span className="mono observation-card__meta">{link.feishuOpenId}</span>
                <Btn
                  type="button"
                  disabled={removingLink}
                  onClick={() => void handleUnlink(link.id)}
                >
                  {t('admin.feishu.unlinkAction')}
                </Btn>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
