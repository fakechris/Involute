import { useEffect, useState } from 'react';
import { shortcutsEnabled as readShortcutsEnabled, writeShortcutsEnabled } from '../lib/shortcut-setting';
import { useSearchParams } from 'react-router-dom';

import { Checkbox, Field, TextInput } from '../components/controls';
import { LanguageControl } from '../components/LanguageControl';
import { useT, type PlainMessageKey } from '../i18n';
import { SettingsSectionHeader, SettingsShell } from '../components/SettingsShell';
import { SegmentedControl } from '../components/status';
import { AdminMembersTab, AdminSecurityTab, AdminTeamsTab } from './AdministrationTabs';
import { AdminAutonomyTab } from './AutonomyTab';
import { AdminRateLimitsTab } from './RateLimitsTab';
import { AdminFieldsTab } from './FieldsTab';
import { EmailNotificationsField, LabelsTab, ServerFeaturesTab, ServiceActorForm } from './WorkspaceSettingsTabs';
import { usePhoneScreen } from '../lib/phone-screen';
import { fetchSessionState, type SessionViewer } from '../lib/session';
import { useMutation } from '@apollo/client/react';
import { USER_UPDATE_MUTATION } from '../board/queries';
import type { UserUpdateMutationData, UserUpdateMutationVariables } from '../board/types';
import { ExtensionsTab } from './ExtensionsTab';
import { GitHubSettingsTab } from './GitHubSettingsTab';
import { GitLabSettingsTab } from './GitLabSettingsTab';
import { SlackSettingsTab } from './SlackSettingsTab';
import { FeishuSettingsTab } from './FeishuSettingsTab';
import { DingTalkSettingsTab } from './DingTalkSettingsTab';
import { LlmSettingsTab } from './LlmSettingsTab';

const sections = {
  'profile': 'settings.tab.profile',
  'preferences': 'settings.tab.preferences',
  'extensions': 'settings.tab.extensions',
  'github': 'settings.tab.github',
  'gitlab': 'settings.tab.gitlab',
  'slack': 'settings.tab.slack',
  'feishu': 'settings.tab.feishu',
  'dingtalk': 'settings.tab.dingtalk',
  'llm': 'settings.tab.llm',
  'members': 'settings.tab.members',
  'teams': 'settings.tab.teams',
  'security': 'settings.tab.security',
  'autonomy': 'settings.tab.autonomy',
  'fields': 'settings.tab.fields',
  'services': 'settings.tab.services',
  'labels': 'settings.tab.labels',
  'features': 'settings.tab.features',
  'rate-limits': 'settings.tab.rateLimits',
} as const satisfies Record<string, PlainMessageKey>;
type SettingsTab = keyof typeof sections;

interface Appearance {
  theme: 'dark' | 'light' | 'system';
  density: 'compact' | 'cozy' | 'comfortable';
  setTheme: (theme: Appearance['theme']) => void;
  setDensity: (density: Appearance['density']) => void;
}

export function SettingsPage(appearance: Appearance) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [knownAdmin, setIsAdmin] = useState<boolean | null>(null);
  const isAdmin = knownAdmin === true;
  const isPhone = usePhoneScreen();
  useEffect(() => {
    let cancelled = false;
    void fetchSessionState()
      .then((session) => { if (!cancelled) setIsAdmin(session.viewer?.globalRole === 'ADMIN'); })
      .catch(() => { if (!cancelled) setIsAdmin(false); });
    return () => { cancelled = true; };
  }, []);
  const t = useT();
  const requested = searchParams.get('tab');
  // Connections have their own permission checks. Team owners may connect
  // repositories even when they cannot administer the workspace.
  const group = (label: PlainMessageKey, ids: SettingsTab[]) => ({
    label: t(label),
    items: ids.map((id) => ({
      id,
      label: t(sections[id]),
    })),
  });
  const groups = [
    group('settings.personal', ['profile', 'preferences', 'extensions']),
    group('settings.integrations', isAdmin ? ['github', 'gitlab', 'slack', 'feishu', 'dingtalk', 'llm'] : ['github', 'gitlab', 'slack', 'feishu', 'dingtalk']),
    ...(isAdmin ? [
      group('settings.administration', ['members', 'teams', 'security']),
      group('settings.workflow', ['fields', 'labels', 'autonomy']),
      group('settings.advanced', ['services', 'rate-limits', 'features']),
    ] : []),
  ];
  const named = groups.flatMap(({ items }) => items).find(({ id }) => id === requested)?.id;
  const tab = named ?? 'profile';
  // On a phone no section in the address is the list, so every section has its name there.
  const setTab = (next: SettingsTab) => setSearchParams(next === 'profile' && !isPhone ? {} : { tab: next });

  return (
    <SettingsShell
      navLabel={t('settings.navLabel')}
      title={t('settings.title')}
      groups={groups}
      active={tab}
      onSelect={setTab}
      phoneSection={named ?? (requested && requested in sections && knownAdmin === null ? 'loading' : null)}
      onPhoneList={() => setSearchParams({}, { replace: true })}
    >
      {tab === 'profile' && <ProfileTab />}
      {tab === 'preferences' && <PreferencesTab {...appearance} />}
      {tab === 'extensions' && <ExtensionsTab />}
      {tab === 'github' && <GitHubSettingsTab />}
      {tab === 'gitlab' && <GitLabSettingsTab />}
      {tab === 'slack' && <SlackSettingsTab />}
      {tab === 'feishu' && <FeishuSettingsTab />}
      {tab === 'dingtalk' && <DingTalkSettingsTab />}
      {tab === 'llm' && <LlmSettingsTab />}
      {tab === 'labels' && <LabelsTab />}
      {tab === 'members' && <AdminMembersTab />}
      {tab === 'teams' && <AdminTeamsTab />}
      {tab === 'security' && <AdminSecurityTab />}
      {tab === 'autonomy' && <AdminAutonomyTab />}
      {tab === 'fields' && <AdminFieldsTab />}
      {tab === 'services' && <ServiceActorForm />}
      {tab === 'features' && <ServerFeaturesTab />}
      {tab === 'rate-limits' && <AdminRateLimitsTab />}
    </SettingsShell>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <SettingsSectionHeader title={children} />;
}

function SectionSub({ children }: { children: React.ReactNode }) {
  return <p className="settings-section__sub">{children}</p>;
}

function SettingRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <Field label={label} hint={hint} layout="aside">{children}</Field>;
}

function ProfileTab() {
  const t = useT();
  const [viewer, setViewer] = useState<SessionViewer | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');

  const [runUserUpdate] = useMutation<UserUpdateMutationData, UserUpdateMutationVariables>(USER_UPDATE_MUTATION);

  useEffect(() => {
    fetchSessionState().then((session) => {
      if (session.viewer) {
        setViewer(session.viewer);
        setName(session.viewer.name ?? '');
        setEmail(session.viewer.email ?? '');
      }
    });
  }, []);

  const initials = viewer?.name
    ? viewer.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()
    : '?';

  async function handleNameBlur() {
    const trimmed = name.trim();
    if (!trimmed || trimmed === viewer?.name) return;
    await runUserUpdate({ variables: { input: { name: trimmed } } });
  }

  async function handleEmailBlur() {
    const trimmed = email.trim();
    if (!trimmed || trimmed === viewer?.email) return;
    await runUserUpdate({ variables: { input: { email: trimmed } } });
  }


  return (
    <>
      <SectionHeading>{t('settings.profile.heading')}</SectionHeading>
      <SectionSub>{t('settings.profile.sub')}</SectionSub>
      {/* Photos are not supported yet: there is no avatar field to save to (INV-2132). */}
      <SettingRow label={t('settings.profile.avatar')} hint={t('settings.profile.avatarHint')}>
        <div className="settings-avatar">
          <div className="settings-avatar__initials">{initials}</div>
        </div>
      </SettingRow>
      <SettingRow label={t('settings.profile.name')}>
        <TextInput
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={handleNameBlur}
        />
      </SettingRow>
      <SettingRow label={t('settings.profile.email')} hint={t('settings.profile.emailHint')}>
        <TextInput
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={handleEmailBlur}
        />
      </SettingRow>
    </>
  );
}

function PreferencesTab({ theme, density, setTheme, setDensity }: Appearance) {
  const t = useT();
  const [shortcutsEnabled, setShortcutsEnabled] = useState(readShortcutsEnabled);

  function handleShortcutsToggle(enabled: boolean) {
    setShortcutsEnabled(enabled);
    writeShortcutsEnabled(enabled);
  }

  return (
    <>
      <SectionHeading>{t('settings.preferences.heading')}</SectionHeading>
      <SectionSub>{t('settings.preferences.sub')}</SectionSub>
      <SettingRow label={t('settings.preferences.theme')} hint={t('settings.preferences.themeHint')}>
        <SegmentedControl
          aria-label={t('settings.preferences.theme')}
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'light', label: t('settings.preferences.themeLight') },
            { value: 'dark', label: t('settings.preferences.themeDark') },
            { value: 'system', label: t('settings.preferences.themeSystem') },
          ]}
        />
      </SettingRow>
      <SettingRow label={t('settings.preferences.density')} hint={t('settings.preferences.densityHint')}>
        <SegmentedControl<Appearance['density']>
          aria-label={t('settings.preferences.density')}
          value={density}
          onChange={setDensity}
          options={[
            { value: 'compact', label: t('settings.preferences.densityCompact') },
            { value: 'cozy', label: t('settings.preferences.densityCozy') },
            { value: 'comfortable', label: t('settings.preferences.densityComfortable') },
          ]}
        />
      </SettingRow>
      <SettingRow label={t('settings.preferences.language')} hint={t('settings.preferences.languageHint')}>
        <LanguageControl />
      </SettingRow>
      <SettingRow label={t('settings.preferences.email')} hint={t('settings.preferences.emailHint')}>
        <EmailNotificationsField />
      </SettingRow>
      <SettingRow label={t('settings.preferences.shortcuts')} hint={t('settings.preferences.shortcutsHint')}>
        <Checkbox
          label={shortcutsEnabled ? t('settings.preferences.enabled') : t('settings.preferences.disabled')}
          checked={shortcutsEnabled}
          onChange={(e) => handleShortcutsToggle(e.target.checked)}
        />
      </SettingRow>
    </>
  );
}

function roleRank(role: string | undefined): number {
  switch (role) {
    case 'OWNER': return 3;
    case 'EDITOR': return 2;
    case 'VIEWER': return 1;
    default: return 0;
  }
}

