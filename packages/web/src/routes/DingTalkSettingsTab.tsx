import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useRef, useState } from 'react';

import { WorkReference } from '../components/WorkReference';
import { Btn } from '../components/Primitives';
import { Checkbox, Field, Select, TextInput } from '../components/controls';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { useT } from '../i18n';
import { loadErrorMessage } from '../lib/load-errors';
import { NoticeLine, type Notice } from './WorkspaceSettingsTabs';
import {
  DINGTALK_CHAT_ROUTE_REMOVE_MUTATION,
  DINGTALK_CHAT_ROUTE_UPSERT_MUTATION,
  DINGTALK_INSTALLATION_CONNECT_MUTATION,
  DINGTALK_INSTALLATION_DISCONNECT_MUTATION,
  DINGTALK_INSTALLATION_ROTATE_SECRET_MUTATION,
  DINGTALK_SETUP_QUERY,
  DINGTALK_USER_LINK_REMOVE_MUTATION,
  type DingTalkSetup,
} from './dingtalk-queries';

const DEFAULT_EVENTS = 'bug.reported,incident.declared,work.review_submitted,work.accepted';

export function DingTalkSettingsTab() {
  const t = useT();
  const [receiptAfter, setReceiptAfter] = useState<string>();
  const { data, loading, error, refetch } = useQuery<{ dingTalkSetup: DingTalkSetup }, { receiptAfter?: string }>(
    DINGTALK_SETUP_QUERY, receiptAfter ? { variables: { receiptAfter } } : {},
  );
  const [notice, setNotice] = useState<Notice>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [issuedSecret, setIssuedSecret] = useState<string | null>(null);
  const noticeAnchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (notice && typeof noticeAnchorRef.current?.scrollIntoView === 'function') {
      noticeAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [notice]);

  const [corpId, setCorpId] = useState('');
  const [corpName, setCorpName] = useState('');
  const [botName, setBotName] = useState('旺财');
  const [dwsProfile, setDwsProfile] = useState('');
  const [allowedChatIdsText, setAllowedChatIdsText] = useState('');

  const [selectedInstallationId, setSelectedInstallationId] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [chatId, setChatId] = useState('');
  const [chatName, setChatName] = useState('');
  const [eventTypesText, setEventTypesText] = useState(DEFAULT_EVENTS);
  const [allowPrivateSummary, setAllowPrivateSummary] = useState(false);

  const [connectBridge, { loading: connecting }] = useMutation<{
    dingTalkInstallationConnect: {
      success: boolean;
      message?: string | null;
      bridgeSecret?: string | null;
    };
  }>(DINGTALK_INSTALLATION_CONNECT_MUTATION);
  const [rotateSecret, { loading: rotating }] = useMutation<{
    dingTalkInstallationRotateSecret: {
      success: boolean;
      message?: string | null;
      bridgeSecret?: string | null;
    };
  }>(DINGTALK_INSTALLATION_ROTATE_SECRET_MUTATION);
  const [disconnectBridge, { loading: disconnecting }] = useMutation<{
    dingTalkInstallationDisconnect: { success: boolean; message?: string | null };
  }>(DINGTALK_INSTALLATION_DISCONNECT_MUTATION);
  const [saveRoute, { loading: savingRoute }] = useMutation<{
    dingTalkChatRouteUpsert: { success: boolean; message?: string | null };
  }>(DINGTALK_CHAT_ROUTE_UPSERT_MUTATION);
  const [removeRoute, { loading: removingRoute }] = useMutation<{
    dingTalkChatRouteRemove: { success: boolean; message?: string | null };
  }>(DINGTALK_CHAT_ROUTE_REMOVE_MUTATION);
  const [removeUserLink, { loading: removingLink }] = useMutation<{
    dingTalkUserLinkRemove: { success: boolean; message?: string | null };
  }>(DINGTALK_USER_LINK_REMOVE_MUTATION);

  if (error) {
    return (
      <p role="alert">
        {loadErrorMessage(error, t('admin.dingtalk.loadError', { message: error.message }))}
      </p>
    );
  }
  if (loading && !data) return <p role="status">{t('common.loading')}</p>;
  const setup = data?.dingTalkSetup;
  if (!setup) return null;

  const activeInstallations = setup.installations.filter((inst) => inst.status === 'ACTIVE');
  const effectiveInstallationId = selectedInstallationId || activeInstallations[0]?.id || '';
  const effectiveTeamId = selectedTeamId || setup.manageableTeams[0]?.id || '';
  const effectiveTeam = setup.manageableTeams.find((team) => team.id === effectiveTeamId) ?? null;

  async function handleConnectBridge(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setIssuedSecret(null);
    const allowedChatIds = allowedChatIdsText
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await connectBridge({
      variables: {
        input: {
          corpId: corpId.trim(),
          corpName: corpName.trim() || null,
          botName: botName.trim() || null,
          dwsProfile: dwsProfile.trim() || null,
          allowedChatIds,
        },
      },
    });
    const payload = res.data?.dingTalkInstallationConnect;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.dingtalk.connectFailed') });
      return;
    }
    setCorpId('');
    setCorpName('');
    setBotName('旺财');
    setDwsProfile('');
    setAllowedChatIdsText('');
    if (payload.bridgeSecret) {
      setIssuedSecret(payload.bridgeSecret);
    }
    setNotice({ ok: true, text: t('admin.dingtalk.connected') });
    await refetch().catch(() => undefined);
  }

  async function handleRotateSecret(id: string) {
    setNotice(null);
    setIssuedSecret(null);
    const res = await rotateSecret({ variables: { id } });
    const payload = res.data?.dingTalkInstallationRotateSecret;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.dingtalk.rotateFailed') });
      return;
    }
    if (payload.bridgeSecret) {
      setIssuedSecret(payload.bridgeSecret);
    }
    setNotice({ ok: true, text: t('admin.dingtalk.rotated') });
    await refetch().catch(() => undefined);
  }

  async function handleDisconnect(id: string) {
    setNotice(null);
    setIssuedSecret(null);
    const res = await disconnectBridge({ variables: { id } });
    const payload = res.data?.dingTalkInstallationDisconnect;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.dingtalk.disconnectFailed') });
      return;
    }
    setNotice({ ok: true, text: t('admin.dingtalk.disconnected') });
    await refetch().catch(() => undefined);
  }

  async function handleSaveRoute(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setRouteError(null);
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
    const payload = res.data?.dingTalkChatRouteUpsert;
    if (!payload?.success) {
      const message = payload?.message ?? t('admin.dingtalk.routeSaveFailed');
      setRouteError(message);
      setNotice({ ok: false, text: message });
      return;
    }
    setChatId('');
    setChatName('');
    setAllowPrivateSummary(false);
    setNotice({ ok: true, text: t('admin.dingtalk.routeSaved') });
    await refetch().catch(() => undefined);
  }

  async function handleRemoveRoute(id: string) {
    setNotice(null);
    const res = await removeRoute({ variables: { id } });
    const payload = res.data?.dingTalkChatRouteRemove;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.dingtalk.routeRemoveFailed') });
      return;
    }
    setNotice({ ok: true, text: t('admin.dingtalk.routeRemoved') });
    await refetch().catch(() => undefined);
  }

  async function handleUnlink(id: string) {
    setNotice(null);
    const res = await removeUserLink({ variables: { id } });
    const payload = res.data?.dingTalkUserLinkRemove;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.dingtalk.unlinkFailed') });
      return;
    }
    setNotice({ ok: true, text: t('admin.dingtalk.unlinked') });
    await refetch().catch(() => undefined);
  }

  return (
    <div>
      <SettingsSectionHeader title={t('admin.dingtalk.title')} />
      <p className="settings-section__sub">{t('admin.dingtalk.subtitle')}</p>

      <div ref={noticeAnchorRef}>
        <NoticeLine notice={notice} />
      </div>

      <div className="github-setup__step" role="group" aria-label={t('admin.dingtalk.endpointTitle')}>
        <h3>{t('admin.dingtalk.endpointTitle')}</h3>
        <Field label={t('admin.dingtalk.eventsUrl')}>
          <TextInput aria-label={t('admin.dingtalk.eventsUrl')} value={setup.bridgeEventsUrl} readOnly />
        </Field>
        {issuedSecret && (
          <Field label={t('admin.dingtalk.issuedSecretLabel')} hint={t('admin.dingtalk.issuedSecretHint')}>
            <TextInput aria-label={t('admin.dingtalk.issuedSecretLabel')} value={issuedSecret} readOnly />
          </Field>
        )}
      </div>

      {setup.canManageApps && (
        <div className="github-setup__step" role="group" aria-label={t('admin.dingtalk.receipts')}>
          <h3>{t('admin.dingtalk.receipts')}</h3>
          <p className="settings-section__sub">{t('admin.dingtalk.receiptHint')}</p>
          {!setup.receipts.length && <p>{t('admin.dingtalk.noReceipts')}</p>}
          {setup.receipts.map(row => (
            <p key={row.id}>
              <strong>{row.phase === 'queued' ? t('admin.dingtalk.queued')
                : row.phase === 'reading' ? t('admin.dingtalk.reading')
                : row.phase === 'applying' ? t('admin.dingtalk.applying')
                : row.phase === 'awaiting' ? t('admin.dingtalk.awaiting')
                : row.phase === 'unconfirmed-delivery' ? t('admin.dingtalk.deliveryUnknown')
                : row.phase === 'failed' ? t('admin.dingtalk.failed')
                : t('admin.dingtalk.uncertain')}</strong>
              {' · '}{setup.installations.find(inst => inst.id === row.installationId)?.corpName}
              {' · '}{new Date(row.receivedAt).toLocaleString()}{' · '}<code>{row.eventId}</code>
              {row.identifiers.map(id => <WorkReference key={id} reference={id} />)}
            </p>
          ))}
          <Btn type="button" onClick={() => receiptAfter ? setReceiptAfter(undefined) : void refetch().catch(() => undefined)}>
            {t('admin.dingtalk.latest')}
          </Btn>
          {setup.receipts.length === 25 && (
            <Btn type="button" onClick={() => setReceiptAfter(setup.receipts.at(-1)?.id)}>{t('admin.dingtalk.older')}</Btn>
          )}
        </div>
      )}

      {setup.canManageApps && (
        <div className="github-setup__step" role="group" aria-label={t('admin.dingtalk.connectTitle')}>
          <h3>{t('admin.dingtalk.connectTitle')}</h3>
          {!setup.secretKeyConfigured && (
            <p role="alert">{t('admin.dingtalk.secretKeyMissing')}</p>
          )}
          <form onSubmit={(e) => void handleConnectBridge(e)}>
            <Field label={t('admin.dingtalk.corpIdLabel')}>
              <TextInput
                aria-label={t('admin.dingtalk.corpIdLabel')}
                value={corpId}
                onChange={(e) => setCorpId(e.target.value)}
                required
              />
            </Field>
            <Field label={t('admin.dingtalk.corpNameLabel')}>
              <TextInput
                aria-label={t('admin.dingtalk.corpNameLabel')}
                value={corpName}
                onChange={(e) => setCorpName(e.target.value)}
              />
            </Field>
            <Field label={t('admin.dingtalk.botNameLabel')}>
              <TextInput
                aria-label={t('admin.dingtalk.botNameLabel')}
                value={botName}
                onChange={(e) => setBotName(e.target.value)}
              />
            </Field>
            <Field label={t('admin.dingtalk.profileLabel')} hint={t('admin.dingtalk.profileHint')}>
              <TextInput
                aria-label={t('admin.dingtalk.profileLabel')}
                value={dwsProfile}
                onChange={(e) => setDwsProfile(e.target.value)}
              />
            </Field>
            <Field label={t('admin.dingtalk.allowedChatsLabel')} hint={t('admin.dingtalk.allowedChatsHint')}>
              <TextInput
                aria-label={t('admin.dingtalk.allowedChatsLabel')}
                value={allowedChatIdsText}
                onChange={(e) => setAllowedChatIdsText(e.target.value)}
              />
            </Field>
            <div className="form-actions">
              <Btn type="submit" variant="primary" disabled={connecting || !setup.secretKeyConfigured}>
                {t('admin.dingtalk.connectAction')}
              </Btn>
            </div>
          </form>
        </div>
      )}

      <div className="github-setup__step" role="group" aria-label={t('admin.dingtalk.bridgesTitle')}>
        <h3>{t('admin.dingtalk.bridgesTitle')}</h3>
        {setup.installations.length === 0 ? (
          <p className="settings-section__sub">{t('admin.dingtalk.noBridges')}</p>
        ) : (
          <ul className="issue-children" role="list">
            {setup.installations.map((inst) => (
              <li key={inst.id} role="listitem" className="issue-children__row github-setup__connection-head">
                <strong>{inst.corpName}</strong>
                <span className="mono observation-card__meta">{inst.corpId}</span>
                <span className="observation-card__meta">{inst.botName}</span>
                {inst.dwsProfile && <span className="mono observation-card__meta">{inst.dwsProfile}</span>}
                {inst.profileExpiresAt && (
                  <span className="observation-card__meta">
                    {t('admin.dingtalk.tokenExpiry', { date: inst.profileExpiresAt.slice(0, 10) })}
                  </span>
                )}
                {inst.status !== 'ACTIVE' && (
                  <span className="observation-card__meta" data-status={inst.status}>
                    {t('admin.dingtalk.statusDisconnected')}
                  </span>
                )}
                {setup.canManageApps && inst.status === 'ACTIVE' && (
                  <>
                    <Btn
                      type="button"
                      disabled={rotating}
                      onClick={() => void handleRotateSecret(inst.id)}
                    >
                      {t('admin.dingtalk.rotateAction')}
                    </Btn>
                    <Btn
                      type="button"
                      disabled={disconnecting}
                      onClick={() => void handleDisconnect(inst.id)}
                    >
                      {t('admin.dingtalk.disconnectAction')}
                    </Btn>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {activeInstallations.length > 0 && setup.manageableTeams.length > 0 && (
        <div className="github-setup__step" role="group" aria-label={t('admin.dingtalk.routesTitle')}>
          <h3>{t('admin.dingtalk.routesTitle')}</h3>
          <form onSubmit={(e) => void handleSaveRoute(e)}>
            <Field label={t('admin.dingtalk.routeBridgeLabel')}>
              <Select
                aria-label={t('admin.dingtalk.routeBridgeLabel')}
                value={effectiveInstallationId}
                onChange={(e) => setSelectedInstallationId(e.target.value)}
              >
                {activeInstallations.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.corpName}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('admin.dingtalk.routeTeamLabel')}>
              <Select
                aria-label={t('admin.dingtalk.routeTeamLabel')}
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
            <Field label={t('admin.dingtalk.routeChatIdLabel')}>
              <TextInput
                aria-label={t('admin.dingtalk.routeChatIdLabel')}
                value={chatId}
                onChange={(e) => setChatId(e.target.value)}
                required
              />
            </Field>
            <Field label={t('admin.dingtalk.routeChatNameLabel')}>
              <TextInput
                aria-label={t('admin.dingtalk.routeChatNameLabel')}
                value={chatName}
                onChange={(e) => setChatName(e.target.value)}
              />
            </Field>
            <Field label={t('admin.dingtalk.routeEventsLabel')}>
              <TextInput
                aria-label={t('admin.dingtalk.routeEventsLabel')}
                value={eventTypesText}
                onChange={(e) => setEventTypesText(e.target.value)}
              />
            </Field>
            {effectiveTeam?.visibility === 'PRIVATE' && (
              <Checkbox
                checked={allowPrivateSummary}
                onChange={(e) => setAllowPrivateSummary(e.target.checked)}
                label={t('admin.dingtalk.allowPrivateSummary')}
              />
            )}
            {routeError && <p role="alert">{routeError}</p>}
            <div className="form-actions">
              <Btn type="submit" variant="primary" disabled={savingRoute}>
                {t('admin.dingtalk.saveRouteAction')}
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
                    {t('admin.dingtalk.removeRouteAction')}
                  </Btn>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="github-setup__step" role="group" aria-label={t('admin.dingtalk.myLinksTitle')}>
        <h3>{t('admin.dingtalk.myLinksTitle')}</h3>
        {setup.myLinks.length === 0 ? (
          <p className="settings-section__sub">{t('admin.dingtalk.noLinks')}</p>
        ) : (
          <ul className="issue-children" role="list">
            {setup.myLinks.map((link) => (
              <li key={link.id} role="listitem" className="issue-children__row github-setup__connection-head">
                <strong>{link.corpName}</strong>
                <span className="mono observation-card__meta">{link.openDingTalkId}</span>
                <Btn
                  type="button"
                  disabled={removingLink}
                  onClick={() => void handleUnlink(link.id)}
                >
                  {t('admin.dingtalk.unlinkAction')}
                </Btn>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
