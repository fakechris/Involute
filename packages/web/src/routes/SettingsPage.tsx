import { useEffect, useMemo, useState } from 'react';
import { shortcutsEnabled as readShortcutsEnabled, writeShortcutsEnabled } from '../lib/shortcut-setting';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { IcoPlus, IcoTeam } from '../components/Icons';
import { Avatar, Btn } from '../components/Primitives';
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
import { fetchSessionState, type SessionViewer } from '../lib/session';
import { useMutation, useQuery } from '@apollo/client/react';
import { BOARD_PAGE_QUERY, USER_UPDATE_MUTATION } from '../board/queries';
import type { BoardPageQueryData, BoardPageQueryVariables, UserSummary, UserUpdateMutationData, UserUpdateMutationVariables } from '../board/types';
import { readStoredTeamKey } from '../board/utils';
import { ExtensionsTab } from './ExtensionsTab';
import { GitHubSettingsTab } from './GitHubSettingsTab';
import { GitLabSettingsTab } from './GitLabSettingsTab';

type SettingsTab = 'profile' | 'preferences' | 'extensions' | 'github' | 'gitlab' | 'members' | 'teams' | 'security' | 'autonomy' | 'fields' | 'services' | 'labels' | 'features' | 'rate-limits';

/** Workspace settings → Administration (docs/permissions.md §7); the server refuses everyone else. Agent credentials live under each team's settings. */
const ADMIN_TABS: ReadonlyArray<{ id: SettingsTab; labelKey: PlainMessageKey }> = [
  { id: 'members', labelKey: 'settings.tab.members' },
  { id: 'teams', labelKey: 'settings.tab.teams' },
  { id: 'security', labelKey: 'settings.tab.security' },
  { id: 'autonomy', labelKey: 'settings.tab.autonomy' },
  { id: 'fields', labelKey: 'settings.tab.fields' },
  { id: 'services', labelKey: 'settings.tab.services' },
  { id: 'labels', labelKey: 'settings.tab.labels' },
  { id: 'features', labelKey: 'settings.tab.features' },
  { id: 'rate-limits', labelKey: 'settings.tab.rateLimits' },
];

const THEME_STORAGE_KEY = 'involute.theme';
const DENSITY_STORAGE_KEY = 'involute.density';

type ThemeMode = 'dark' | 'light';
type DensityMode = 'compact' | 'cozy' | 'comfortable';

function getStoredTheme(): ThemeMode {
  try {
    const v = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch { /* ignore */ }
  return 'dark';
}

function getStoredDensity(): DensityMode {
  try {
    const v = window.localStorage.getItem(DENSITY_STORAGE_KEY);
    if (v === 'compact' || v === 'cozy' || v === 'comfortable') return v as DensityMode;
  } catch { /* ignore */ }
  return 'cozy';
}

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void fetchSessionState()
      .then((session) => { if (!cancelled) setIsAdmin(session.viewer?.globalRole === 'ADMIN'); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const t = useT();
  const requested = searchParams.get('tab');
  const tabs: Array<{ id: SettingsTab; labelKey: PlainMessageKey }> = [
    { id: 'profile', labelKey: 'settings.tab.profile' },
    { id: 'preferences', labelKey: 'settings.tab.preferences' },
    { id: 'extensions', labelKey: 'settings.tab.extensions' },
    // Every person sees it: Admins create the App, team Owners connect their accounts (INV-1677).
    { id: 'github', labelKey: 'settings.tab.github' },
    // Same rule as GitHub: team Owners connect the GitLab instances their projects live on (INV-3494).
    { id: 'gitlab', labelKey: 'settings.tab.gitlab' },
    ...(isAdmin ? ADMIN_TABS : []),
  ];
  const tab: SettingsTab = tabs.find((candidate) => candidate.id === requested)?.id ?? 'profile';
  const setTab = (next: SettingsTab) => setSearchParams(next === 'profile' ? {} : { tab: next }, { replace: true });

  const personalTabs = tabs.filter((tab) => !ADMIN_TABS.some((admin) => admin.id === tab.id));
  const adminTabs = tabs.filter((tab) => ADMIN_TABS.some((admin) => admin.id === tab.id));
  const named = (items: typeof tabs) => items.map(({ id, labelKey }) => ({ id, label: t(labelKey) }));

  return (
    <SettingsShell
      navLabel={t('settings.navLabel')}
      title={t('settings.title')}
      groups={[
        { items: named(personalTabs) },
        ...(adminTabs.length > 0 ? [{ label: t('settings.administration'), items: named(adminTabs) }] : []),
      ]}
      active={tab}
      onSelect={setTab}
    >
      {tab === 'profile' && <ProfileTab />}
      {tab === 'preferences' && <PreferencesTab />}
      {tab === 'extensions' && <ExtensionsTab />}
      {tab === 'github' && <GitHubSettingsTab />}
      {tab === 'gitlab' && <GitLabSettingsTab />}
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

function PreferencesTab() {
  const t = useT();
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());
  const [density, setDensity] = useState<DensityMode>(() => getStoredDensity());
  const [useSystemTheme, setUseSystemTheme] = useState<boolean>(() => {
    try { return window.localStorage.getItem('involute.system-theme') === 'true'; } catch { return false; }
  });
  const [shortcutsEnabled, setShortcutsEnabled] = useState<boolean>(() => {
    return readShortcutsEnabled();
  });

  function handleThemeChange(nextTheme: ThemeMode) {
    setTheme(nextTheme);
    setUseSystemTheme(false);
    document.documentElement.setAttribute('data-theme', nextTheme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      window.localStorage.setItem('involute.system-theme', 'false');
    } catch { /* ignore */ }
  }

  function handleSystemTheme() {
    setUseSystemTheme(true);
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const resolved = prefersDark ? 'dark' : 'light';
    setTheme(resolved);
    document.documentElement.setAttribute('data-theme', resolved);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, resolved);
      window.localStorage.setItem('involute.system-theme', 'true');
    } catch { /* ignore */ }
  }

  function handleDensityChange(nextDensity: DensityMode) {
    setDensity(nextDensity);
    document.documentElement.setAttribute('data-density', nextDensity);
    try { window.localStorage.setItem(DENSITY_STORAGE_KEY, nextDensity); } catch { /* ignore */ }
  }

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
          value={useSystemTheme ? 'system' : theme}
          onChange={(next) => next === 'system' ? handleSystemTheme() : handleThemeChange(next)}
          options={[
            { value: 'light', label: t('settings.preferences.themeLight') },
            { value: 'dark', label: t('settings.preferences.themeDark') },
            { value: 'system', label: t('settings.preferences.themeSystem') },
          ]}
        />
      </SettingRow>
      <SettingRow label={t('settings.preferences.density')} hint={t('settings.preferences.densityHint')}>
        <SegmentedControl<DensityMode>
          aria-label={t('settings.preferences.density')}
          value={density}
          onChange={handleDensityChange}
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

function resolveDisplayRole(user: UserSummary, teamRole?: string): string {
  if (user.globalRole === 'ADMIN') {
    return teamRole === 'OWNER' ? 'Admin · Owner' : 'Admin';
  }
  switch (teamRole) {
    case 'OWNER': return 'Owner';
    case 'EDITOR': return 'Editor';
    case 'VIEWER': return 'Viewer';
    default: return 'Member';
  }
}

