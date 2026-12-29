import { Suspense, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { getApolloContext } from '@apollo/client/react';
import { installShortcutGuard } from './lib/shortcut-setting';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate, useSearchParams, type NavigateFunction, type NavigateOptions, type To } from 'react-router-dom';

import { IcoInbox, IcoIssues, IcoViews, IcoProject, IcoTeam, IcoSettings, IcoSearch, IcoChevD, IcoCycle, IcoSun, IcoMoon, IcoCheck, IcoGraph, IcoFilter, IcoBug, IcoBell, IcoHistory, IcoKeyboard } from './components/Icons';
import { CommandPalette, type PaletteAction } from './app/CommandPalette';
import { TweaksPanel } from './app/TweaksPanel';
import { PhoneTabs } from './app/PhoneTabs';
import { PHONE_TAB_PATHS, phoneTabOf } from './app/phone-tab';
import { KeyboardShortcutsDialog } from './app/KeyboardShortcutsDialog';
import { LegacyTeamRedirect } from './routes/LegacyTeamRedirect';
import { MorePage } from './routes/MorePage';
import { NotificationsBell } from './components/NotificationsBell';
import { NeedsYouNavLink } from './components/NeedsYouNavLink';
import { IssueDrawerHost } from './components/IssueDrawerHost';
import { ShellTeamsSync } from './app/ShellTeamsSync';
import { OnboardingPage } from './app/OnboardingPage';
import { SignInPage } from './app/SignInPage';
import { ImageHostConfig } from './components/ImageHostConfig';
import { RateLimitNotice } from './components/RateLimitNotice';
import { SessionEndedNotice, SessionEndedProvider } from './components/SessionEndedNotice';
import { useSavedViewsSync } from './app/useSavedViewsSync';
import { Avatar } from './components/Primitives';
import {
  deriveViewLabel,
  pushRecentView,
  readRecentViews,
  writeRecentViews,
  type RecentViewEntry,
} from './recent-views';

import {
  ACTIVE_TEAM_STORAGE_KEY,
  OPEN_CREATE_ISSUE_EVENT,
  OPEN_WORK_SEARCH_EVENT,
  readStoredTeamKey,
  writeStoredTeamKey,
} from './board/utils';
import {
  BOARD_SAVED_VIEWS_EVENT,
  dispatchApplyBoardView,
  readSavedBoardViews,
  storeProjectOfBacklogView,
  writeStoredBoardViewState,
  type SavedBoardView,
  type SavedBoardViewsEventDetail,
} from './board/views';
import {
  BACKLOG_SAVED_VIEWS_EVENT,
  dispatchApplyBacklogView,
  readSavedBacklogViews,
  writeStoredBacklogViewState,
  type SavedBacklogView,
  type SavedBacklogViewsEventDetail,
} from './backlog/views';
import {
  APP_SHELL_ISSUES_EVENT,
  APP_SHELL_ISSUES_STORAGE_KEY,
  APP_SHELL_TEAMS_EVENT,
  APP_SHELL_TEAMS_STORAGE_KEY,
  readStoredShellIssues,
  readStoredShellTeams,
  type AppShellIssueSummary,
  type AppShellTeamSummary,
} from './lib/app-shell-state';
import { getAuthToken, getConfiguredViewerAssertion, useAuthenticationFailure } from './lib/apollo';
import { clearSignInReturn, fetchSessionState, getGoogleLoginUrl, getProviderLoginUrl, logoutSession, readSignInReturn, rememberSignInReturn, type SessionState } from './lib/session';
import { SAVED_VIEWS_ACCOUNT_EVENT, setSavedViewsAccount } from './lib/saved-views-account';
import { SAVED_VIEWS_ACCOUNT_QUERY } from './work/queries';
import { viewPath } from './work/work-filters';
import { lazyRoute, RouteErrorBoundary } from './lib/lazy-route';
import { CommentUndoHost } from './undo/CommentUndoHost';
import { CommitUndoHost } from './undo/CommitUndoHost';
import { DeleteUndoHost } from './undo/DeleteUndoHost';
import { DecisionUndoHost } from './undo/DecisionUndoHost';
import { FieldUndoHost } from './undo/FieldUndoHost';
import { setGotoChordPending } from './app/goto-chord';
import { BOARD_PICKER_EVENT } from './routes/board-picker-event';
import { LinkUndoHost } from './undo/LinkUndoHost';
import { StatusUndoToast } from './undo/StatusUndoToast';
import {
  formatUndoEntry,
  getStatusUndoSnapshot,
  handleSessionUndoKey,
  isTextEditingTarget,
  redoStatusGesture,
  subscribeStatusUndo,
  undoNeedsBoard,
  undoStatusGesture,
} from './undo/status-undo';
import { isQuestionKey, isSlashKey } from './lib/keys';
import { usePhoneScreen } from './lib/phone-screen';
import { PageBody, PhoneBarContext, type PhoneBar } from './components/layout';
import { LoadingState } from './components/status';
import { getLocale, setLocale, useLocale, useT, type PlainMessageKey } from './i18n';

const BoardPage = lazyRoute(async () => (await import('./routes/BoardPage')).BoardPage);
const ExtensionConnectPage = lazyRoute(async () => (await import('./routes/ExtensionConnectPage')).ExtensionConnectPage);
const SlackLinkPage = lazyRoute(async () => (await import('./routes/SlackLinkPage')).SlackLinkPage);
const FeishuLinkPage = lazyRoute(async () => (await import('./routes/FeishuLinkPage')).FeishuLinkPage);
const DingTalkLinkPage = lazyRoute(async () => (await import('./routes/DingTalkLinkPage')).DingTalkLinkPage);
const AttentionPage = lazyRoute(async () => (await import('./routes/AttentionPage')).AttentionPage);
const InboxPage = lazyRoute(async () => (await import('./routes/InboxPage')).InboxPage);
const IssuePage = lazyRoute(async () => (await import('./routes/IssuePage')).IssuePage);
const MyIssuesPage = lazyRoute(async () => (await import('./routes/MyIssuesPage')).MyIssuesPage);
const ViewsPage = lazyRoute(async () => (await import('./routes/ViewsPage')).ViewsPage);
const ProjectsPage = lazyRoute(async () => (await import('./routes/ProjectsPage')).ProjectsPage);
const AgentsPage = lazyRoute(async () => (await import('./routes/AgentsPage')).AgentsPage);

const TeamMembersPage = lazyRoute(async () => (await import('./routes/TeamPages')).TeamMembersPage);
const TeamSettingsPage = lazyRoute(async () => (await import('./routes/TeamPages')).TeamSettingsPage);
const SettingsPage = lazyRoute(async () => (await import('./routes/SettingsPage')).SettingsPage);
const CyclesPage = lazyRoute(async () => (await import('./routes/CyclesPage')).CyclesPage);
const CandidatesPage = lazyRoute(async () => (await import('./routes/CandidatesPage')).CandidatesPage);
const InReviewPage = lazyRoute(async () => (await import('./routes/InReviewPage')).InReviewPage);
const BugsPage = lazyRoute(async () => (await import('./routes/BugsPage')).BugsPage);
const IncidentsPage = lazyRoute(async () => (await import('./routes/IncidentsPage')).IncidentsPage);
const DeliveryPage = lazyRoute(async () => (await import('./routes/DeliveryPage')).DeliveryPage);
const HygienePage = lazyRoute(async () => (await import('./routes/HygienePage')).HygienePage);
const OpsPage = lazyRoute(async () => (await import('./routes/OpsPage')).OpsPage);
const GraphPage = lazyRoute(async () => (await import('./routes/GraphPage')).GraphPage);
const SearchPage = lazyRoute(async () => (await import('./routes/SearchPage')).SearchPage);
const WorkContextPage = lazyRoute(async () => (await import('./routes/WorkContextPage')).WorkContextPage);

const THEME_STORAGE_KEY = 'involute.theme';
const DENSITY_STORAGE_KEY = 'involute.density';
const SIDEBAR_WIDTH_STORAGE_KEY = 'involute.sidebar-width';

type ThemeMode = 'dark' | 'light';
type DensityMode = 'compact' | 'cozy' | 'comfortable';

function getNavLinkClassName({ isActive }: { isActive: boolean }) {
  return `app-shell__link${isActive ? ' app-shell__link--active' : ''}`;
}

const SYSTEM_THEME_KEY = 'involute.system-theme';
const DARK_SCHEME = '(prefers-color-scheme: dark)';

function followsSystem() {
  try { return window.localStorage.getItem(SYSTEM_THEME_KEY) === 'true'; }
  catch { return false; }
}

function getStoredTheme(): ThemeMode {
  if (followsSystem() && window.matchMedia) return window.matchMedia(DARK_SCHEME).matches ? 'dark' : 'light';
  try {
    const storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);

    if (storedTheme === 'light' || storedTheme === 'dark') {
      return storedTheme;
    }
  } catch {
    // Ignore localStorage failures and fall back to the Atelier light default.
  }

  return 'light';
}

function persistTheme(nextTheme: ThemeMode) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  } catch {
    // Ignore localStorage failures; the theme will still apply for this session.
  }
}

function getStoredDensity(): DensityMode {
  try {
    const storedDensity = window.localStorage.getItem(DENSITY_STORAGE_KEY);

    if (storedDensity === 'compact' || storedDensity === 'cozy' || storedDensity === 'comfortable') {
      return storedDensity;
    }
  } catch {
    // Ignore localStorage failures and fall back to cozy.
  }

  return 'cozy';
}

function persistDensity(nextDensity: DensityMode) {
  try {
    window.localStorage.setItem(DENSITY_STORAGE_KEY, nextDensity);
  } catch {
    // Ignore localStorage failures.
  }
}

function getStoredSidebarWidth() {
  try {
    const storedSidebarWidth = Number(window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY));

    if (!Number.isNaN(storedSidebarWidth) && storedSidebarWidth >= 220 && storedSidebarWidth <= 320) {
      return storedSidebarWidth;
    }
  } catch {
    // Ignore localStorage failures and fall back to the default sidebar width.
  }

  return 248;
}

function getStoredRecentViews(): RecentViewEntry[] {
  if (typeof window === 'undefined') {
    return [];
  }

  return readRecentViews(window.localStorage);
}

function persistSidebarWidth(nextSidebarWidth: number) {
  try {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(nextSidebarWidth));
  } catch {
    // Ignore localStorage failures.
  }
}

function openCreateIssueSurface(
  navigate: ReturnType<typeof useNavigate>,
  pathname: string,
) {
  if (pathname === '/' || pathname === '/backlog') {
    window.dispatchEvent(new Event(OPEN_CREATE_ISSUE_EVENT));
    return;
  }

  navigate('/', {
    state: {
      openCreateIssue: true,
    },
  });
}

// The workspace role in words (docs/permissions.md); USER is shown as Member.
const WORKSPACE_ROLE_WORDS: Record<string, PlainMessageKey> = { ADMIN: 'shell.role.admin', USER: 'shell.role.member', GUEST: 'shell.role.guest' };

export function App() {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const location = useLocation();
  const atSignInLanding = location.pathname === '/' && !location.search && !location.hash;
  const [signInReturn, setSignInReturn] = useState(() => atSignInLanding ? readSignInReturn() : null);
  const [loadedSession, setSession] = useState<SessionState | null | undefined>(undefined);
  const authenticationFailed = useAuthenticationFailure();
  const sessionExpired = authenticationFailed && loadedSession?.authenticated;
  const session = authenticationFailed && loadedSession
    ? { ...loadedSession, authMode: 'none' as const, authenticated: false, viewer: null }
    : loadedSession;
  const hasCookieSession = session?.authMode === 'session' && session.authenticated;
  // Don't mount the Board at the callback URL: its URL sync can override the return navigation.
  const restoringPage = signInReturn && atSignInLanding && (loadedSession === undefined || hasCookieSession);
  const [isSessionLoaded, setIsSessionLoaded] = useState(false);
  // Which failure happened, by the message that names it: it reads in the language shown now.
  const [sessionError, setSessionError] = useState<PlainMessageKey | null>(null);
  const [theme, setResolvedTheme] = useState<ThemeMode>(getStoredTheme);
  const [system, setSystem] = useState(followsSystem);
  function toggleTheme() {
    setSystem(false);
    setResolvedTheme((current) => current === 'dark' ? 'light' : 'dark');
  }
  function setTheme(choice: ThemeMode | 'system') {
    setSystem(choice === 'system');
    if (choice !== 'system') setResolvedTheme(choice);
  }
  useEffect(() => {
    try { window.localStorage.setItem(SYSTEM_THEME_KEY, String(system)); } catch { /* session only */ }
    if (!system || !window.matchMedia) return;
    const media = window.matchMedia(DARK_SCHEME);
    const sync = () => setResolvedTheme(media.matches ? 'dark' : 'light');
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [system]);
  const [density, setDensity] = useState<DensityMode>(() => getStoredDensity());
  const [sidebarWidth, setSidebarWidth] = useState(() => getStoredSidebarWidth());
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [paletteInitialQuery, setPaletteInitialQuery] = useState('');
  const [isTweaksOpen, setIsTweaksOpen] = useState(false);
  // Below the 980px breakpoint the sidebar is hidden; this opens it as a drawer.
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isGotoActive, setIsGotoActive] = useState(false);
  const [shellTeams, setShellTeams] = useState<AppShellTeamSummary[]>(() => readStoredShellTeams());
  const [shellIssues, setShellIssues] = useState<AppShellIssueSummary[]>(() => readStoredShellIssues());
  const [activeTeamKey, setActiveTeamKey] = useState<string | null>(() => readStoredTeamKey());
  const [savedBoardViews, setSavedBoardViews] = useState<SavedBoardView[]>(() =>
    readSavedBoardViews(readStoredTeamKey()),
  );
  const [savedBacklogViews, setSavedBacklogViews] = useState<SavedBacklogView[]>(() =>
    readSavedBacklogViews(readStoredTeamKey()),
  );
  const [expandedTeamKey, setExpandedTeamKey] = useState<string | null>(() => readStoredTeamKey());
  const [recentViews, setRecentViews] = useState<RecentViewEntry[]>(() => getStoredRecentViews());
  const [searchParams] = useSearchParams();
  const authError = searchParams.get('authError');
  const urlTeam = searchParams.get('team');
  const statusUndo = useSyncExternalStore(subscribeStatusUndo, getStatusUndoSnapshot, getStatusUndoSnapshot);

  // Settings → Keyboard shortcuts off stops single-key shortcuts everywhere (INV-2126).
  useEffect(() => installShortcutGuard(), []);

  // The page's language follows the app, for screen readers, fonts and spell-check (INV-3475).
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    if (!session?.authenticated) {
      return;
    }

    const label = deriveViewLabel(location.pathname, location.search);
    if (!label) {
      return;
    }

    setRecentViews((currentViews) => {
      const nextViews = pushRecentView(currentViews, {
        path: `${location.pathname}${location.search}`,
        label,
        at: Date.now(),
      });
      writeRecentViews(window.localStorage, nextViews);
      return nextViews;
    });
  }, [location.pathname, location.search, session?.authenticated]);

  useEffect(() => {
    if (urlTeam && urlTeam !== activeTeamKey) {
      writeStoredTeamKey(urlTeam);
      setActiveTeamKey(urlTeam);
      setExpandedTeamKey(urlTeam);
    }
  }, [urlTeam, activeTeamKey]);

  const gotoPrefixTimeoutRef = useRef<number | null>(null);
  const isPaletteOpenRef = useRef(isPaletteOpen);
  isPaletteOpenRef.current = isPaletteOpen;
  const isShortcutsOpenRef = useRef(isShortcutsOpen);
  isShortcutsOpenRef.current = isShortcutsOpen;
  const locationPathnameRef = useRef(location.pathname);
  locationPathnameRef.current = location.pathname;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const issuesByTeamKey = useMemo(() => {
    const nextMap = new Map<string, AppShellIssueSummary[]>();

    for (const issue of shellIssues) {
      const currentIssues = nextMap.get(issue.teamKey) ?? [];
      currentIssues.push(issue);
      nextMap.set(issue.teamKey, currentIssues);
    }

    return nextMap;
  }, [shellIssues]);

  useEffect(() => {
    let cancelled = false;

    fetchSessionState()
      .then((nextSession) => {
        if (cancelled) {
          return;
        }

        // Saved views are read per account, and only once the account is known (INV-1194).
        setSavedViewsAccount(nextSession.authenticated ? nextSession.viewer?.id ?? null : null);
        setSession(nextSession);
        setIsSessionLoaded(true);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }

        console.error('Could not load session state.', error);
        setSavedViewsAccount(null);
        setSession(null);
        setSessionError('shell.session.loadError');
        setIsSessionLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!signInReturn) return;
    if (!atSignInLanding) {
      setSignInReturn(null);
    } else if (hasCookieSession) {
      clearSignInReturn();
      navigate(signInReturn, { replace: true });
    }
  }, [atSignInLanding, hasCookieSession, navigate, signInReturn]);

  // Token sign-in (a bearer token and viewer assertion, no cookie session) leaves /auth/session
  // without a viewer, but GraphQL knows who it is; saved views are kept for that person (INV-2157).
  const apolloClient = useContext(getApolloContext()).client ?? null;
  const [tokenAccountId, setTokenAccountId] = useState<string | null>(null);
  const sessionAuthenticated = Boolean(loadedSession?.authenticated);
  useEffect(() => {
    if (!isSessionLoaded || sessionAuthenticated || authenticationFailed || !apolloClient) return;
    if (getAuthToken() === null && getConfiguredViewerAssertion() === null) return;
    let cancelled = false;
    apolloClient
      .query<{ viewer: { id: string } | null }>({ query: SAVED_VIEWS_ACCOUNT_QUERY, fetchPolicy: 'network-only' })
      .then((result) => {
        if (cancelled) return;
        const id = result.data?.viewer?.id ?? null;
        setSavedViewsAccount(id);
        setTokenAccountId(id);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [apolloClient, authenticationFailed, isSessionLoaded, sessionAuthenticated]);

  // The saved-views server sync runs for the signed-in account and active team (INV-1196).
  // setSavedViewsAccount runs before setSession, so the sync starts with the account already set.
  useSavedViewsSync(session?.authenticated ? session.viewer?.id ?? null : authenticationFailed ? null : tokenAccountId, activeTeamKey);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    persistTheme(theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-density', density);
    persistDensity(density);
  }, [density]);

  useEffect(() => {
    document.documentElement.style.setProperty('--sidebar-w', `${sidebarWidth}px`);
    document.documentElement.style.setProperty('--sidebar-width', `${sidebarWidth}px`);
    persistSidebarWidth(sidebarWidth);
  }, [sidebarWidth]);

  useEffect(() => {
    setIsMobileNavOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    function reloadSavedViews() {
      setSavedBoardViews(readSavedBoardViews(activeTeamKey));
      setSavedBacklogViews(readSavedBacklogViews(activeTeamKey));
    }
    reloadSavedViews();
    // Another account's copy once the session says who is signed in (INV-1194).
    window.addEventListener(SAVED_VIEWS_ACCOUNT_EVENT, reloadSavedViews);
    return () => window.removeEventListener(SAVED_VIEWS_ACCOUNT_EVENT, reloadSavedViews);
  }, [activeTeamKey]);

  useEffect(() => {
    function handleTeamsUpdate(event: Event) {
      const nextTeams =
        event instanceof CustomEvent && Array.isArray(event.detail)
          ? (event.detail as AppShellTeamSummary[])
          : readStoredShellTeams();
      setShellTeams(nextTeams);
    }

    function handleActiveTeamUpdate(event: Event) {
      const nextTeamKey =
        event instanceof CustomEvent && (typeof event.detail === 'string' || event.detail === null)
          ? (event.detail as string | null)
          : readStoredTeamKey();
      setActiveTeamKey(nextTeamKey);

      if (nextTeamKey === null) {
        setExpandedTeamKey(null);
      }
    }

    function handleIssuesUpdate(event: Event) {
      const nextIssues =
        event instanceof CustomEvent && Array.isArray(event.detail)
          ? (event.detail as AppShellIssueSummary[])
          : readStoredShellIssues();
      setShellIssues(nextIssues);
    }

    function handleStorage(event: StorageEvent) {
      if (event.key === null || event.key === APP_SHELL_TEAMS_STORAGE_KEY) {
        setShellTeams(readStoredShellTeams());
      }

      if (event.key === null || event.key === APP_SHELL_ISSUES_STORAGE_KEY) {
        setShellIssues(readStoredShellIssues());
      }

      if (event.key === null || event.key === ACTIVE_TEAM_STORAGE_KEY) {
        const nextTeamKey = readStoredTeamKey();
        setActiveTeamKey(nextTeamKey);
        setExpandedTeamKey(nextTeamKey);
      }
    }

    function handleBoardSavedViewsUpdate(event: Event) {
      const detail =
        event instanceof CustomEvent && event.detail
          ? (event.detail as SavedBoardViewsEventDetail)
          : null;

      if (detail?.teamKey === activeTeamKey) {
        setSavedBoardViews(detail.views);
      }
    }

    function handleBacklogSavedViewsUpdate(event: Event) {
      const detail =
        event instanceof CustomEvent && event.detail
          ? (event.detail as SavedBacklogViewsEventDetail)
          : null;

      if (detail?.teamKey === activeTeamKey) {
        setSavedBacklogViews(detail.views);
      }
    }

    // A writer that ran before this listener attached (the shell teams query
    // answering during the first render) left its teams in storage only.
    setShellTeams(readStoredShellTeams());
    setShellIssues(readStoredShellIssues());

    window.addEventListener(APP_SHELL_TEAMS_EVENT, handleTeamsUpdate as EventListener);
    window.addEventListener(APP_SHELL_ISSUES_EVENT, handleIssuesUpdate as EventListener);
    window.addEventListener('involute:active-team-key', handleActiveTeamUpdate as EventListener);
    window.addEventListener(BOARD_SAVED_VIEWS_EVENT, handleBoardSavedViewsUpdate as EventListener);
    window.addEventListener(BACKLOG_SAVED_VIEWS_EVENT, handleBacklogSavedViewsUpdate as EventListener);
    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener(APP_SHELL_TEAMS_EVENT, handleTeamsUpdate as EventListener);
      window.removeEventListener(APP_SHELL_ISSUES_EVENT, handleIssuesUpdate as EventListener);
      window.removeEventListener('involute:active-team-key', handleActiveTeamUpdate as EventListener);
      window.removeEventListener(BOARD_SAVED_VIEWS_EVENT, handleBoardSavedViewsUpdate as EventListener);
      window.removeEventListener(BACKLOG_SAVED_VIEWS_EVENT, handleBacklogSavedViewsUpdate as EventListener);
      window.removeEventListener('storage', handleStorage);
    };
  }, [activeTeamKey]);

  // A board or backlog search box hands its text to the palette to search all work (INV-925).
  useEffect(() => {
    function handleOpenWorkSearch(event: Event) {
      setPaletteInitialQuery(event instanceof CustomEvent && typeof event.detail === 'string' ? event.detail : '');
      setIsPaletteOpen(true);
    }

    window.addEventListener(OPEN_WORK_SEARCH_EVENT, handleOpenWorkSearch);
    return () => window.removeEventListener(OPEN_WORK_SEARCH_EVENT, handleOpenWorkSearch);
  }, []);

  // However the palette closes (Esc, ⌘K, a result), the next open starts empty.
  useEffect(() => {
    if (!isPaletteOpen) {
      setPaletteInitialQuery('');
    }
  }, [isPaletteOpen]);

  // The shortcut handler is registered once and reads navigate through a ref:
  // navigate changes on every address change, and re-registering the handler
  // dropped a pending g whenever a redirect or a page's URL sync landed between
  // the two keys (INV-1541).
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    const navigate = ((to: To | number, options?: NavigateOptions) =>
      typeof to === 'number' ? navigateRef.current(to) : navigateRef.current(to, options)) as NavigateFunction;
    function handleGlobalKeyDown(event: KeyboardEvent) {
      const isTypingField = isTextEditingTarget(event.target);

      // Read before the key is handled: handling it takes the entry off the stack.
      const needsBoard = undoNeedsBoard(event.shiftKey ? 'redo' : 'undo');
      if (handleSessionUndoKey(event)) {
        const path = locationPathnameRef.current;
        if (needsBoard && path !== '/' && path !== '/backlog') navigate('/');
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsPaletteOpen((currentValue) => !currentValue);
        return;
      }

      if ((event.metaKey || event.ctrlKey) && isSlashKey(event)) {
        event.preventDefault();
        setIsShortcutsOpen((currentValue) => !currentValue);
        return;
      }

      if (event.isComposing) {
        return;
      }

      if (isTypingField || isPaletteOpenRef.current) {
        return;
      }

      if (isShortcutsOpenRef.current) {
        if (event.key === 'Escape') {
          event.preventDefault();
          setIsShortcutsOpen(false);
        }
        return;
      }

      if (gotoPrefixTimeoutRef.current !== null) {
        window.clearTimeout(gotoPrefixTimeoutRef.current);
        gotoPrefixTimeoutRef.current = null;
        setIsGotoActive(false);
        setGotoChordPending(false);

        if (event.key === 'Escape') {
          event.preventDefault();
          return;
        }

        if (!event.metaKey && !event.ctrlKey && !event.altKey) {
          const shortcutKey = event.key.toLowerCase();
          const routes: Record<string, string> = {
            b: '/',
            l: '/backlog',
            c: '/candidates',
            n: '/in-review',
            u: '/bugs',
            r: '/graph',
            h: '/hygiene',
            i: '/inbox',
            t: '/todo',
            m: '/my-issues',
            p: '/projects',
            v: '/cycles',
            w: '/views',
            e: '/members',
            s: '/settings',
          };

          if (shortcutKey === 'a' && sessionRef.current?.authenticated) {
            event.preventDefault();
            navigate('/settings/access');
            return;
          }

          const route = routes[shortcutKey];
          if (route) {
            event.preventDefault();
            navigate(route);
            return;
          }
        }
      }

      if (event.key.toLowerCase() === 'g' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        setIsGotoActive(true);
        setGotoChordPending(true);
        gotoPrefixTimeoutRef.current = window.setTimeout(() => {
          gotoPrefixTimeoutRef.current = null;
          setIsGotoActive(false);
          setGotoChordPending(false);
        }, 1500);
        return;
      }

      if (event.key.toLowerCase() === 'c' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        openCreateIssueSurface(navigate, locationPathnameRef.current);
        return;
      }

      if (isQuestionKey(event) && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setIsShortcutsOpen(true);
        return;
      }

      if (event.key.toLowerCase() === 't' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        toggleTheme();
        return;
      }
    }

    window.addEventListener('keydown', handleGlobalKeyDown);

    return () => {
      if (gotoPrefixTimeoutRef.current !== null) {
        window.clearTimeout(gotoPrefixTimeoutRef.current);
        gotoPrefixTimeoutRef.current = null;
      }
      setGotoChordPending(false);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, []);

  // The words follow the language; the ids, shortcuts and routes do not.
  const paletteActions = useMemo<PaletteAction[]>(() => {
    const navigation = t('shell.palette.group.navigation');
    const actions = t('shell.palette.group.actions');
    const preferences = t('shell.palette.group.preferences');
    const issues = t('shell.palette.group.issues');
    const undoEntry = statusUndo.undo.length > 0 ? formatUndoEntry(statusUndo.undo[statusUndo.undo.length - 1]!) : null;
    const redoEntry = statusUndo.redo.length > 0 ? formatUndoEntry(statusUndo.redo[statusUndo.redo.length - 1]!) : null;
    const nextTheme = theme === 'dark' ? 'light' : 'dark';

    const list: PaletteAction[] = [
      {
        id: 'go-candidates',
        label: t('shell.palette.goCandidates'),
        description: t('shell.palette.goCandidates.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G C',
        run: () => navigate('/candidates'),
      },
      {
        id: 'go-in-review',
        label: t('shell.palette.goInReview'),
        description: t('shell.palette.goInReview.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G N',
        run: () => navigate('/in-review'),
      },
      {
        id: 'go-graph',
        label: t('shell.palette.goGraph'),
        description: t('shell.palette.goGraph.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G R',
        run: () => navigate('/graph'),
      },
      {
        id: 'go-hygiene',
        label: t('shell.palette.goHygiene'),
        description: t('shell.palette.goHygiene.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G H',
        run: () => navigate('/hygiene'),
      },
      {
        id: 'go-todo',
        label: t('shell.palette.goNeedsYou'),
        description: t('shell.palette.goNeedsYou.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G T',
        run: () => navigate('/todo'),
      },
      {
        id: 'go-inbox',
        label: t('shell.palette.goActivity'),
        description: t('shell.palette.goActivity.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G I',
        run: () => navigate('/inbox'),
      },
      {
        id: 'go-board',
        label: t('shell.palette.goBoard'),
        description: t('shell.palette.goBoard.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G B',
        run: () => navigate('/'),
      },
      {
        id: 'go-backlog',
        label: t('shell.palette.goBacklog'),
        description: t('shell.palette.goBacklog.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G L',
        run: () => navigate('/backlog'),
      },
      {
        id: 'go-my-issues',
        label: t('shell.palette.goMyIssues'),
        description: t('shell.palette.goMyIssues.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G M',
        run: () => navigate('/my-issues'),
      },
      {
        id: 'go-projects',
        label: t('shell.palette.goProjects'),
        description: t('shell.palette.goProjects.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G P',
        run: () => navigate('/projects'),
      },
      {
        id: 'go-cycles',
        label: t('shell.palette.goMilestones'),
        description: t('shell.palette.goMilestones.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G V',
        run: () => navigate('/cycles'),
      },
      {
        id: 'go-views',
        label: t('shell.palette.goViews'),
        description: t('shell.palette.goViews.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G W',
        run: () => navigate('/views'),
      },
      {
        id: 'go-members',
        label: t('shell.palette.goMembers'),
        description: t('shell.palette.goMembers.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G E',
        run: () => navigate('/members'),
      },
      {
        id: 'go-settings',
        label: t('shell.palette.goSettings'),
        description: t('shell.palette.goSettings.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G S',
        run: () => navigate('/settings'),
      },
      {
        id: 'create-issue',
        label: t('shell.palette.createIssue'),
        description: t('shell.palette.createIssue.hint'),
        group: actions,
        groupId: 'actions',
        shortcut: 'C',
        run: () => openCreateIssueSurface(navigate, location.pathname),
      },
      {
        id: 'undo-status',
        label: undoEntry ? t('shell.palette.undoWith', { entry: undoEntry }) : t('shell.palette.undo'),
        description: undoEntry ? t('shell.palette.undo.hint') : t('shell.palette.undoNothing'),
        group: actions,
        groupId: 'actions',
        shortcut: '⌘ Z',
        run: () => {
          if (undoNeedsBoard('undo') && location.pathname !== '/' && location.pathname !== '/backlog') navigate('/');
          void undoStatusGesture();
        },
      },
      {
        id: 'redo-status',
        label: redoEntry ? t('shell.palette.redoWith', { entry: redoEntry }) : t('shell.palette.redo'),
        description: redoEntry ? t('shell.palette.redo.hint') : t('shell.palette.redoNothing'),
        group: actions,
        groupId: 'actions',
        shortcut: '⇧ ⌘ Z',
        run: () => {
          if (undoNeedsBoard('redo') && location.pathname !== '/' && location.pathname !== '/backlog') navigate('/');
          void redoStatusGesture();
        },
      },
      // Board field shortcuts, reachable from the palette too (INV-1087).
      ...([
        ['state', 'shell.palette.changeStatus', 'S'],
        ['priority', 'shell.palette.setPriority', 'P'],
        ['assignee', 'shell.palette.assignTo', 'A'],
        ['label', 'shell.palette.toggleLabel', 'L'],
      ] as const).map(([kind, labelKey, shortcut]) => ({
        id: `board-${kind}`,
        label: t(labelKey),
        description: t('shell.palette.boardPicker'),
        group: actions,
        groupId: 'actions',
        shortcut,
        run: () => {
          if (location.pathname !== '/') navigate('/');
          window.setTimeout(() => window.dispatchEvent(new CustomEvent(BOARD_PICKER_EVENT, { detail: { kind } })), 0);
        },
      })),
      {
        id: 'toggle-theme',
        label: t('shell.theme.switchTo', { mode: t(nextTheme === 'dark' ? 'shell.theme.dark' : 'shell.theme.light') }),
        description: t('shell.palette.theme.hint'),
        group: preferences,
        groupId: 'preferences',
        shortcut: 'T',
        run: () => toggleTheme(),
      },
      {
        id: 'toggle-language',
        label: t('shell.palette.language'),
        description: t('shell.palette.language.hint'),
        group: preferences,
        groupId: 'preferences',
        run: () => setLocale(getLocale() === 'en' ? 'zh-CN' : 'en'),
      },
      {
        id: 'open-shortcuts',
        label: t('shell.footer.shortcuts'),
        description: t('shell.palette.shortcuts.hint'),
        group: t('shell.palette.group.help'),
        groupId: 'help',
        shortcut: '?',
        run: () => setIsShortcutsOpen(true),
      },
      {
        id: 'open-tweaks',
        label: t('shell.palette.tweaks'),
        description: t('shell.palette.tweaks.hint'),
        group: preferences,
        groupId: 'preferences',
        run: () => setIsTweaksOpen(true),
      },
    ];

    if (session?.authenticated) {
      list.push({
        id: 'go-access',
        label: t('shell.palette.goTeamSettings'),
        description: t('shell.palette.goTeamSettings.hint'),
        group: navigation,
        groupId: 'navigation',
        shortcut: 'G A',
        run: () => navigate('/settings/access'),
      });
    }

    if (activeTeamKey) {
      for (const view of savedBoardViews) {
        list.push({
          id: `board-view-${view.id}`,
          label: t('shell.palette.loadBoardView', { name: view.name }),
          description: t('shell.palette.boardView.hint', { team: activeTeamKey }),
          group: t('shell.palette.group.views'),
          groupId: 'views',
          hint: t('shell.nav.board'),
          run: () => {
            writeStoredBoardViewState(activeTeamKey, view.state);
            dispatchApplyBoardView({ state: view.state, viewId: view.id });
            navigate(viewPath('/', view.state));
          },
        });
      }

      for (const view of savedBacklogViews) {
        list.push({
          id: `backlog-view-${view.id}`,
          label: t('shell.palette.loadBacklogView', { name: view.name }),
          description: t('shell.palette.backlogView.hint', { team: activeTeamKey }),
          group: t('shell.palette.group.views'),
          groupId: 'views',
          hint: t('shell.nav.backlog'),
          run: () => {
            writeStoredBacklogViewState(activeTeamKey, view.state);
            storeProjectOfBacklogView(activeTeamKey, view.state.projectKey);
            dispatchApplyBacklogView({ state: view.state, viewId: view.id });
            // The backlog's own search box is part of its state, not of the address.
            navigate(viewPath('/backlog', { workFilters: view.state.workFilters, projectKey: view.state.projectKey }));
          },
        });
      }
    }

    for (const team of shellTeams) {
      list.push({
        id: `team-${team.key}`,
        label: t('shell.palette.openTeam', { name: team.name }),
        description: t('shell.palette.teamBoard', { key: team.key }),
        group: t('shell.palette.group.teams'),
        groupId: 'teams',
        hint: team.key,
        run: () => {
          pickTeam(team.key);
          navigate('/');
        },
      });
    }

    for (const issue of shellIssues) {
      list.push({
        id: `issue-${issue.id}`,
        label: `${issue.identifier} · ${issue.title}`,
        description: `${issue.teamKey} · ${issue.stateName}`,
        group: issues,
        groupId: 'issues',
        hint: issue.identifier,
        run: () => navigate(`/issue/${issue.id}`),
      });
    }

    return list;
  }, [
    activeTeamKey,
    locale,
    location.pathname,
    navigate,
    savedBacklogViews,
    savedBoardViews,
    session?.authenticated,
    shellIssues,
    shellTeams,
    statusUndo,
    t,
    theme,
  ]);

  // A recent view is named in the language shown now, not the one shown when it was visited.
  const recentViewLabel = (view: RecentViewEntry) => {
    const queryAt = view.path.indexOf('?');
    return deriveViewLabel(queryAt < 0 ? view.path : view.path.slice(0, queryAt), queryAt < 0 ? '' : view.path.slice(queryAt + 1)) ?? view.label;
  };
  const viewerRole = session?.viewer?.globalRole ? WORKSPACE_ROLE_WORDS[session.viewer.globalRole] : undefined;

  function pickTeam(key: string) {
    writeStoredTeamKey(key);
    setActiveTeamKey(key);
    setExpandedTeamKey(key);
  }

  function signOut() {
    logoutSession()
      .then((didLogout) => {
        if (didLogout) {
          setSavedViewsAccount(null);
          setSessionError(null);
          setSession(null);
          setIsSessionLoaded(true);
          setTimeout(() => {
            window.location.reload();
          }, 0);
        }
      })
      .catch((error: unknown) => {
        console.error('Could not sign out.', error);
        setSessionError('shell.session.signOutError');
      });
  }

  // A phone has five tabs at the bottom in place of the sidebar and its menu, and the
  // page's own header is the one bar at the top (INV-1385).
  const isPhone = usePhoneScreen();
  const signingIn = authenticationFailed && !sessionExpired;
  const phoneBar = useMemo<PhoneBar | null>(() => {
    if (!isPhone) return null;
    const home = PHONE_TAB_PATHS[phoneTabOf(location.pathname)];
    return {
      goBack: location.pathname === home ? null : () => {
        // The first page of a visit (a link, a bookmark) has nothing behind it.
        if ((window.history.state as { idx?: number } | null)?.idx) navigate(-1);
        else navigate(location.pathname === '/backlog' || location.pathname === '/my-issues' ? '/more' : home);
      },
      openSearch: () => setIsPaletteOpen(true),
    };
  }, [isPhone, location.pathname, navigate]);

  const provider = session?.authProviders[0];
  const expiredSessionSignInUrl = provider
    ? getProviderLoginUrl(provider.startUrl)
    : session?.googleOAuthConfigured ? getGoogleLoginUrl() : null;

  const shell = (
    <div className={`app-shell${isMobileNavOpen ? ' app-shell--nav-open' : ''}`}>
      {isMobileNavOpen && !isPhone ? (
        <button
          type="button"
          className="app-shell__nav-backdrop"
          aria-label={t('shell.nav.close')}
          onClick={() => setIsMobileNavOpen(false)}
        />
      ) : null}
      {isPhone ? null : <aside
        id="app-shell-sidebar"
        className={`app-shell__sidebar${isMobileNavOpen ? ' app-shell__sidebar--open' : ''}`}
        aria-label={t('shell.nav.workspaceLabel')}
      >
        <div className="app-shell__sidebar-top">
          <div className="app-shell__workspace-switcher">
            <div className="app-shell__workspace-mark">I</div>
            <div className="app-shell__workspace-copy">
              <strong>{t('common.appName')}</strong>
              <span>{t('shell.workspace.tagline')}</span>
            </div>
          </div>

          <button
            type="button"
            className="app-shell__search-trigger"
            onClick={() => setIsPaletteOpen(true)}
            aria-label={t('shell.search.trigger')}
          >
            <span className="app-shell__nav-icon"><IcoSearch size={14} /></span>
            <span className="app-shell__search-label">{t('shell.search.label')}</span>
            <kbd>⌘K</kbd>
          </button>

          <nav className="app-shell__nav-section" aria-label={t('shell.nav.primary')}>
            <NeedsYouNavLink authenticated={Boolean(session?.authenticated)} className={getNavLinkClassName} />
            <NavLink to="/inbox" className={getNavLinkClassName} title={t('shell.nav.goto', { name: t('shell.nav.activity'), keys: 'G I' })}>
              <span className="app-shell__nav-icon"><IcoInbox size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.activity')}</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G I</kbd>
            </NavLink>
            <NavLink to="/my-issues" className={getNavLinkClassName} title={t('shell.nav.goto', { name: t('shell.nav.myIssues'), keys: 'G M' })}>
              <span className="app-shell__nav-icon"><IcoIssues size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.myIssues')}</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G M</kbd>
            </NavLink>
            <NavLink to="/views" className={getNavLinkClassName} title={t('shell.nav.goto', { name: t('shell.nav.views'), keys: 'G W' })}>
              <span className="app-shell__nav-icon"><IcoViews size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.views')}</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G W</kbd>
            </NavLink>
            <div className="app-shell__section-label">{t('shell.nav.work')}</div>
            <NavLink to="/" className={getNavLinkClassName} end title={t('shell.nav.goto', { name: t('shell.nav.board'), keys: 'G B' })}>
              <span className="app-shell__nav-icon"><IcoIssues size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.board')}</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G B</kbd>
            </NavLink>
            <NavLink to="/candidates" className={getNavLinkClassName} title={t('shell.nav.goto', { name: t('shell.nav.candidates'), keys: 'G C' })}>
              <span className="app-shell__nav-icon"><IcoCheck size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.candidates')}</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G C</kbd>
            </NavLink>
            <NavLink to="/in-review" className={getNavLinkClassName} title={t('shell.nav.goto', { name: t('shell.nav.inReview'), keys: 'G N' })}>
              <span className="app-shell__nav-icon"><IcoFilter size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.inReview')}</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G N</kbd>
            </NavLink>
            <div className="app-shell__section-label">{t('shell.nav.quality')}</div>
            <NavLink to="/bugs" className={getNavLinkClassName} title={t('shell.nav.goto', { name: t('shell.nav.bugs'), keys: 'G U' })}>
              <span className="app-shell__nav-icon"><IcoBug size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.bugs')}</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G U</kbd>
            </NavLink>
            <NavLink to="/incidents" className={getNavLinkClassName} title={t('shell.nav.gotoPlain', { name: t('shell.nav.incidents') })}>
              <span className="app-shell__nav-icon"><IcoBell size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.incidents')}</span>
            </NavLink>
            <NavLink to="/delivery" className={getNavLinkClassName} title={t('shell.nav.gotoPlain', { name: t('shell.nav.delivery') })}>
              <span className="app-shell__nav-icon"><IcoCycle size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.delivery')}</span>
            </NavLink>
            <NavLink to="/graph" className={getNavLinkClassName} title={t('shell.nav.goto', { name: t('shell.nav.graph'), keys: 'G R' })}>
              <span className="app-shell__nav-icon"><IcoGraph size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.graph')}</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G R</kbd>
            </NavLink>
            <NavLink to="/hygiene" className={getNavLinkClassName} title={t('shell.nav.goto', { name: t('shell.nav.hygiene'), keys: 'G H' })}>
              <span className="app-shell__nav-icon"><IcoCheck size={14} /></span>
              <span className="app-shell__link-label">{t('shell.nav.hygiene')}</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G H</kbd>
            </NavLink>
          </nav>

          {recentViews.length > 0 ? (
            <div className="app-shell__team-section">
              <div className="app-shell__section-label">{t('shell.nav.recent')}</div>
              <nav className="app-shell__nav-section" aria-label={t('shell.nav.recentLabel')}>
                {recentViews.map((view) => (
                  <button
                    key={view.path}
                    type="button"
                    className="app-shell__link app-shell__recent-link"
                    title={recentViewLabel(view)}
                    onClick={() => navigate(view.path)}
                  >
                    <span className="app-shell__nav-icon"><IcoHistory size={14} /></span>
                    <span className="app-shell__link-label">{recentViewLabel(view)}</span>
                  </button>
                ))}
              </nav>
            </div>
          ) : null}

          {/* Teams come before the workspace's own destinations: most of the
              work a person does belongs to a team, and a team's Projects,
              Members and Settings live inside that team rather than at the
              workspace level. Workspace keeps only what is workspace-wide. */}
          {shellTeams.length > 0 ? (
            <div className="app-shell__team-section">
              <div className="app-shell__section-label">{t('shell.nav.teams')}</div>
              <div className="app-shell__team-list">
                {shellTeams.map((team) => {
                  const isActive = activeTeamKey === team.key;
                  const isExpanded = expandedTeamKey === team.key;
                  const teamIssues = issuesByTeamKey.get(team.key) ?? [];

                  return (
                    <div key={team.id} className="app-shell__team-group">
                      <NavLink
                        to={`/?team=${encodeURIComponent(team.key)}`}
                        className={`app-shell__team-link${isActive ? ' app-shell__team-link--active' : ''}`}
                        onClick={() => {
                          writeStoredTeamKey(team.key);
                          setActiveTeamKey(team.key);
                          if (!isExpanded) {
                            setExpandedTeamKey(team.key);
                          }
                        }}
                      >
                        <span
                          className={`app-shell__team-caret${isExpanded ? ' app-shell__team-caret--expanded' : ''}`}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setExpandedTeamKey(isExpanded ? null : team.key);
                          }}
                        >
                          <IcoChevD size={12} />
                        </span>
                        <span className="app-shell__team-key">{team.key}</span>
                        <span className="app-shell__team-name">{team.name}</span>
                        <span className="app-shell__team-count">{team.issueCount ?? teamIssues.length}</span>
                      </NavLink>
                      {isExpanded ? (
                        <div className="app-shell__team-subnav">
                          <NavLink
                            to={`/?team=${encodeURIComponent(team.key)}`}
                            end
                            className={`app-shell__team-subnav-link${location.pathname === '/' && isActive ? ' app-shell__team-subnav-link--active' : ''}`}
                            onClick={() => {
                              writeStoredTeamKey(team.key);
                              setActiveTeamKey(team.key);
                            }}
                          >
                            <span className="app-shell__subnav-icon"><IcoIssues size={12} /></span>
                            {t('shell.nav.issues')}
                          </NavLink>
                          <NavLink
                            to={`/backlog?team=${encodeURIComponent(team.key)}`}
                            className={`app-shell__team-subnav-link${location.pathname === '/backlog' && isActive ? ' app-shell__team-subnav-link--active' : ''}`}
                            onClick={() => {
                              writeStoredTeamKey(team.key);
                              setActiveTeamKey(team.key);
                            }}
                          >
                            <span className="app-shell__subnav-icon"><IcoIssues size={12} /></span>
                            {t('shell.nav.backlog')}
                          </NavLink>
                          {/* Projects belong to a team (Project.teamId); a workspace-wide list of projects hides whose they are. */}
                          <NavLink
                            to={`/projects?team=${encodeURIComponent(team.key)}`}
                            className={`app-shell__team-subnav-link${location.pathname === '/projects' && isActive ? ' app-shell__team-subnav-link--active' : ''}`}
                            onClick={() => {
                              writeStoredTeamKey(team.key);
                              setActiveTeamKey(team.key);
                            }}
                          >
                            <span className="app-shell__subnav-icon"><IcoProject size={12} /></span>
                            {t('shell.nav.projects')}
                          </NavLink>
                          <NavLink
                            to={`/cycles?team=${encodeURIComponent(team.key)}`}
                            className={`app-shell__team-subnav-link${location.pathname === '/cycles' && isActive ? ' app-shell__team-subnav-link--active' : ''}`}
                            onClick={() => {
                              writeStoredTeamKey(team.key);
                              setActiveTeamKey(team.key);
                            }}
                          >
                            <span className="app-shell__subnav-icon"><IcoCycle size={12} /></span>
                            {t('shell.nav.milestones')}
                          </NavLink>
                          {/* Members are a team's roster, so they live under the team (not in Workspace). */}
                          <NavLink
                            to={`/teams/${encodeURIComponent(team.key)}/members`}
                            className={`app-shell__team-subnav-link${location.pathname === `/teams/${team.key}/members` ? ' app-shell__team-subnav-link--active' : ''}`}
                            onClick={() => {
                              writeStoredTeamKey(team.key);
                              setActiveTeamKey(team.key);
                            }}
                          >
                            <span className="app-shell__subnav-icon"><IcoTeam size={12} /></span>
                            {t('shell.nav.members')}
                          </NavLink>
                          {team.viewerCanManage ? (
                            <NavLink
                              to={`/teams/${encodeURIComponent(team.key)}/settings`}
                              className={`app-shell__team-subnav-link${location.pathname === `/teams/${team.key}/settings` ? ' app-shell__team-subnav-link--active' : ''}`}
                              onClick={() => {
                                writeStoredTeamKey(team.key);
                                setActiveTeamKey(team.key);
                              }}
                            >
                              <span className="app-shell__subnav-icon"><IcoSettings size={12} /></span>
                              {t('shell.nav.settings')}
                            </NavLink>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="app-shell__team-section">
            <div className="app-shell__section-label">{t('shell.nav.workspace')}</div>
            <nav className="app-shell__nav-section">
              <NavLink to="/agents" className={getNavLinkClassName} title={t('shell.nav.gotoPlain', { name: t('shell.nav.agents') })}>
                <span className="app-shell__nav-icon"><IcoTeam size={14} /></span>
                <span className="app-shell__link-label">{t('shell.nav.agents')}</span>
              </NavLink>
              <NavLink to="/settings" className={getNavLinkClassName} title={t('shell.nav.goto', { name: t('shell.nav.workspaceSettings'), keys: 'G S' })}>
                <span className="app-shell__nav-icon"><IcoSettings size={14} /></span>
                <span className="app-shell__link-label">{t('shell.nav.workspaceSettings')}</span>
                <kbd className="app-shell__link-kbd" aria-hidden="true">G S</kbd>
              </NavLink>
              {session?.viewer?.globalRole === 'ADMIN' ? (
                <NavLink to="/ops" className={getNavLinkClassName} title={t('shell.nav.gotoOps')}>
                  <span className="app-shell__nav-icon"><IcoSettings size={14} /></span>
                  <span className="app-shell__link-label">{t('shell.nav.operations')}</span>
                </NavLink>
              ) : null}
            </nav>
          </div>

        </div>

        <div className="app-shell__sidebar-footer">
          {sessionError ? (
            <div className="app-shell__sidebar-meta">
              <span className="app-shell__session-status">{t(sessionError)}</span>
            </div>
          ) : null}

          {session?.authenticated && session.viewer ? (
            <div className="app-shell__sidebar-footer-stack">
              <div
                className="app-shell__sidebar-footer-user-row"
                onClick={() => navigate('/settings')}
                title={t('shell.footer.account')}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate('/settings');
                  }
                }}
              >
                <Avatar user={session.viewer.name ? { name: session.viewer.name } : null} size={24} />
                <div className="app-shell__footer-user">
                  <div className="app-shell__footer-name">{session.viewer.name ?? session.viewer.email ?? t('shell.footer.signedInViewer')}</div>
                  <div className="app-shell__footer-role">{viewerRole ? t(viewerRole) : session.viewer.globalRole}</div>
                </div>
                <span className="app-shell__footer-settings-hint" title={t('shell.nav.settings')}>
                  <IcoSettings size={14} />
                </span>
              </div>
              <div className="app-shell__sidebar-footer-actions-row">
                <NotificationsBell authenticated />
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title={t('shell.footer.shortcutsTitle')}
                  onClick={() => setIsShortcutsOpen(true)}
                  aria-label={t('shell.footer.shortcuts')}
                >
                  <IcoKeyboard size={14} />
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title={t('shell.theme.switchTo', { mode: t(theme === 'dark' ? 'shell.theme.light' : 'shell.theme.dark') })}
                  onClick={() => toggleTheme()}
                  aria-label={t('shell.footer.toggleTheme')}
                >
                  {theme === 'dark' ? <IcoSun size={14} /> : <IcoMoon size={14} />}
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title={t('shell.footer.settingsTitle')}
                  onClick={() => navigate('/settings')}
                  aria-label={t('shell.nav.settings')}
                >
                  <IcoSettings size={14} />
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn app-shell__footer-action-btn--text"
                  title={t('shell.footer.tweaks')}
                  onClick={() => setIsTweaksOpen((v) => !v)}
                >
                  {t('shell.footer.tweaks')}
                </button>
              </div>
            </div>
          ) : !isSessionLoaded ? (
            <div className="app-shell__sidebar-meta">
              <span className="app-shell__session-status">{t('shell.session.loading')}</span>
            </div>
          ) : (
            <div className="app-shell__sidebar-footer-stack">
              <div className="app-shell__sidebar-footer-actions-row">
                <NotificationsBell authenticated={Boolean(session?.authenticated)} />
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title={t('shell.footer.shortcutsTitle')}
                  onClick={() => setIsShortcutsOpen(true)}
                  aria-label={t('shell.footer.shortcuts')}
                >
                  <IcoKeyboard size={14} />
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title={t('shell.theme.switchTo', { mode: t(theme === 'dark' ? 'shell.theme.light' : 'shell.theme.dark') })}
                  onClick={() => toggleTheme()}
                  aria-label={t('shell.footer.toggleTheme')}
                >
                  {theme === 'dark' ? <IcoSun size={14} /> : <IcoMoon size={14} />}
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title={t('shell.footer.settingsTitle')}
                  onClick={() => navigate('/settings')}
                  aria-label={t('shell.nav.settings')}
                >
                  <IcoSettings size={14} />
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn app-shell__footer-action-btn--text"
                  title={t('shell.footer.tweaks')}
                  onClick={() => setIsTweaksOpen((v) => !v)}
                >
                  {t('shell.footer.tweaks')}
                </button>
              </div>
            </div>
          )}

          <div className="app-shell__sidebar-actions">
            {session?.authenticated && session.viewer ? (
              <button
                type="button"
                className="app-shell__session-action"
                onClick={signOut}
              >
                {t('shell.session.signOut')}
              </button>
            ) : session?.authProviders && session.authProviders.length > 0 ? (
              session.authProviders.map((provider) => (
                <a
                  key={provider.id}
                  className="app-shell__session-action"
                  href={getProviderLoginUrl(provider.startUrl)}
                  onClick={rememberSignInReturn}
                >
                  {provider.label}
                </a>
              ))
            ) : session?.googleOAuthConfigured ? (
              <a className="app-shell__session-action" href={getGoogleLoginUrl()} onClick={rememberSignInReturn}>
                {t('auth.signIn.google')}
              </a>
            ) : null}
          </div>
        </div>
      </aside>}

      <div className="app-shell__viewport">
        {isPhone ? null : <header className="app-shell__mobilebar">
          <div className="app-shell__mobile-brand">{t('common.appName')}</div>
          <div className="app-shell__mobile-actions">
            {!session?.authenticated && session?.authProviders && session.authProviders.length > 0 ? (
              <a
                className="app-shell__session-action"
                href={getProviderLoginUrl(session.authProviders[0]!.startUrl)}
                onClick={rememberSignInReturn}
              >
                {t('shell.session.signIn')}
              </a>
            ) : !session?.authenticated && session?.googleOAuthConfigured ? (
              <a className="app-shell__session-action" href={getGoogleLoginUrl()} onClick={rememberSignInReturn}>
                {t('shell.session.signIn')}
              </a>
            ) : null}
            <button
              type="button"
              className="app-shell__session-action"
              onClick={() => setIsPaletteOpen(true)}
            >
              {t('shell.search.label')}
            </button>
            <button
              type="button"
              className="app-shell__session-action"
              aria-controls="app-shell-sidebar"
              aria-expanded={isMobileNavOpen}
              onClick={() => setIsMobileNavOpen((open) => !open)}
            >
              {t('shell.mobile.menu')}
            </button>
          </div>
        </header>}

        <div className="app-shell__content" data-route={location.pathname}>
          {signingIn ? (
            // A workspace with no administrator waits for the first one (INV-3348).
            session?.onboardingRequired ? (
              <OnboardingPage authError={authError} />
            ) : (
              <SignInPage session={session} authError={authError} />
            )
          ) : restoringPage ? (
            <main><PageBody><LoadingState>{t('shell.loading.restore')}</LoadingState></PageBody></main>
          ) : (
          <PhoneBarContext value={phoneBar}>
          <RouteErrorBoundary resetKey={location.pathname}>
          <Suspense
            fallback={
              <main className="board-page board-page--state">
                <PageBody>
                  <LoadingState>{t('shell.loading.view')}</LoadingState>
                </PageBody>
              </main>
            }
          >
            <Routes>
              <Route path="/" element={<BoardPage />} />
              <Route path="/backlog" element={<BoardPage />} />
              <Route path="/candidates" element={<CandidatesPage />} />
              <Route path="/in-review" element={<InReviewPage />} />
              <Route path="/bugs" element={<BugsPage />} />
              <Route path="/incidents" element={<IncidentsPage />} />
              <Route path="/delivery" element={<DeliveryPage />} />
              <Route path="/graph" element={<GraphPage />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/hygiene" element={<HygienePage />} />
              <Route path="/ops" element={<OpsPage />} />
              <Route path="/work/:id" element={<WorkContextPage />} />
              <Route path="/todo/:ref?" element={<AttentionPage />} />
              <Route path="/extension/connect" element={<ExtensionConnectPage />} />
              <Route path="/slack/link" element={<SlackLinkPage />} />
              <Route path="/feishu/link" element={<FeishuLinkPage />} />
              <Route path="/dingtalk/link" element={<DingTalkLinkPage />} />
              <Route path="/onboarding" element={<OnboardingPage />} />
              <Route path="/inbox" element={<InboxPage />} />
              <Route path="/my-issues" element={<MyIssuesPage />} />
              <Route path="/views" element={<ViewsPage />} />
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/more" element={isPhone ? (
                <MorePage
                  session={session}
                  role={session?.viewer ? (viewerRole ? t(viewerRole) : session.viewer.globalRole) : null}
                  sessionError={sessionError ? t(sessionError) : null}
                  teams={shellTeams}
                  activeTeamKey={activeTeamKey}
                  onPickTeam={pickTeam}
                  recentViews={recentViews.map((view) => ({ path: view.path, label: recentViewLabel(view) }))}
                  onSignOut={signOut}
                />
              ) : <Navigate to="/" replace />} />
              <Route path="/teams/:key/members" element={<TeamMembersPage />} />
              <Route path="/teams/:key/settings" element={<TeamSettingsPage />} />
              {/* Old addresses of a team's roster and settings (INV-850). */}
              <Route path="/members" element={<LegacyTeamRedirect to="members" />} />
              <Route path="/agents" element={<AgentsPage />} />
              <Route path="/agents/:handle" element={<AgentsPage />} />
              <Route path="/settings/access" element={<LegacyTeamRedirect to="settings" />} />
              <Route path="/settings" element={<SettingsPage theme={system ? 'system' : theme} setTheme={setTheme} density={density} setDensity={setDensity} />} />
              <Route path="/settings/*" element={<SettingsPage theme={system ? 'system' : theme} setTheme={setTheme} density={density} setDensity={setDensity} />} />
              <Route path="/cycles" element={<CyclesPage />} />
              <Route path="/milestones" element={<CyclesPage />} />
              <Route path="/issue/:id" element={<IssuePage />} />
              <Route path="/issues/:id" element={<IssuePage />} />
            </Routes>
            {/* ?issue= opens the drawer on any route that does not host its own (INV-1387). */}
            <IssueDrawerHost />
          </Suspense>
          </RouteErrorBoundary>
          </PhoneBarContext>
          )}
        </div>
        {isPhone && !signingIn && location.pathname !== '/onboarding' ? (
          <PhoneTabs
            authenticated={Boolean(session?.authenticated)}
            onCreate={() => openCreateIssueSurface(navigate, location.pathname)}
          />
        ) : null}
      </div>

      <SessionEndedNotice floating />
      <RateLimitNotice />

      {/* The sidebar's team list comes from the server, not only from the last board visit (INV-853). */}
      {session?.authenticated ? <ShellTeamsSync /> : null}
      {session?.authenticated ? <ImageHostConfig /> : null}

      <CommandPalette
        actions={paletteActions}
        initialQuery={paletteInitialQuery}
        open={isPaletteOpen}
        onClose={() => setIsPaletteOpen(false)}
      />
      <TweaksPanel
        density={density}
        open={isTweaksOpen}
        onClose={() => setIsTweaksOpen(false)}
        setDensity={setDensity}
        setSidebarWidth={setSidebarWidth}
        setTheme={setTheme}
        sidebarWidth={sidebarWidth}
        theme={theme}
      />
      {isGotoActive ? (
        <div className="goto-chord-indicator" role="status" aria-live="polite">
          <kbd>G</kbd>
          <span>{t('shell.goto.chord')}</span>
        </div>
      ) : null}
      <KeyboardShortcutsDialog
        open={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />
      <StatusUndoToast />
      <CommitUndoHost />
      <DecisionUndoHost />
      <FieldUndoHost />
      <DeleteUndoHost />
      <LinkUndoHost />
      <CommentUndoHost />
    </div>
  );

  return <SessionEndedProvider signInUrl={sessionExpired ? expiredSessionSignInUrl : undefined}>{shell}</SessionEndedProvider>;
}

export { CommandPalette } from './app/CommandPalette';
export { KeyboardShortcutsDialog } from './app/KeyboardShortcutsDialog';
export { TweaksPanel } from './app/TweaksPanel';
export {
  getStoredDensity,
  getStoredSidebarWidth,
  getStoredTheme,
  openCreateIssueSurface,
  persistDensity,
  persistSidebarWidth,
  persistTheme,
} from './app/shellStorage';
