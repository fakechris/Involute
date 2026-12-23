import { Suspense, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { getApolloContext } from '@apollo/client/react';
import { installShortcutGuard } from './lib/shortcut-setting';
import { NavLink, Route, Routes, useLocation, useNavigate, useSearchParams, type NavigateFunction, type NavigateOptions, type To } from 'react-router-dom';

import { IcoInbox, IcoIssues, IcoViews, IcoProject, IcoTeam, IcoSettings, IcoSearch, IcoChevD, IcoCycle, IcoSun, IcoMoon, IcoCheck, IcoGraph, IcoFilter, IcoBug, IcoBell, IcoHistory, IcoKeyboard } from './components/Icons';
import { CommandPalette, type PaletteAction } from './app/CommandPalette';
import { KeyboardShortcutsDialog } from './app/KeyboardShortcutsDialog';
import { LegacyTeamRedirect } from './routes/LegacyTeamRedirect';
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
import { lazyRoute, RouteErrorBoundary } from './lib/lazy-route';
import { CommentUndoHost } from './undo/CommentUndoHost';
import { CommitUndoHost } from './undo/CommitUndoHost';
import { DeleteUndoHost } from './undo/DeleteUndoHost';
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
  undoStatusGesture,
} from './undo/status-undo';
import { isQuestionKey, isSlashKey } from './lib/keys';
import { PageBody } from './components/layout';
import { LoadingState } from './components/status';

const BoardPage = lazyRoute(async () => (await import('./routes/BoardPage')).BoardPage);
const ExtensionConnectPage = lazyRoute(async () => (await import('./routes/ExtensionConnectPage')).ExtensionConnectPage);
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

function getStoredTheme(): ThemeMode {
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

function TweaksPanel({
  density,
  onClose,
  open,
  setDensity,
  setSidebarWidth,
  setTheme,
  sidebarWidth,
  theme,
}: {
  density: DensityMode;
  onClose: () => void;
  open: boolean;
  setDensity: (nextDensity: DensityMode) => void;
  setSidebarWidth: (nextSidebarWidth: number) => void;
  setTheme: (nextTheme: ThemeMode) => void;
  sidebarWidth: number;
  theme: ThemeMode;
}) {
  if (!open) {
    return null;
  }

  return (
    <section className="tweaks-panel" aria-label="Interface tweaks">
      <div className="tweaks-panel__header">
        <strong>Tweaks</strong>
        <button type="button" className="tweaks-panel__close" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="tweaks-panel__section">
        <span className="tweaks-panel__label">Theme</span>
        <div className="tweaks-panel__options">
          {(['dark', 'light'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`tweaks-panel__option${theme === mode ? ' tweaks-panel__option--active' : ''}`}
              onClick={() => setTheme(mode)}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      <div className="tweaks-panel__section">
        <span className="tweaks-panel__label">Density</span>
        <div className="tweaks-panel__options">
          {(
            [
              ['compact', 'Compact'],
              ['cozy', 'Cozy'],
              ['comfortable', 'Comfortable'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={`tweaks-panel__option${density === mode ? ' tweaks-panel__option--active' : ''}`}
              onClick={() => setDensity(mode)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="tweaks-panel__section">
        <div className="tweaks-panel__slider-row">
          <span className="tweaks-panel__label">Sidebar width</span>
          <span className="tweaks-panel__value">{sidebarWidth}px</span>
        </div>
        <input
          type="range"
          min="220"
          max="320"
          step="4"
          value={sidebarWidth}
          onChange={(event) => setSidebarWidth(Number(event.target.value))}
        />
      </div>
    </section>
  );
}

// The workspace role in words (docs/permissions.md); USER is shown as Member.
const WORKSPACE_ROLE_WORDS: Record<string, string> = { ADMIN: 'Admin', USER: 'Member', GUEST: 'Guest' };

export function App() {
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
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());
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
        setSessionError('Could not load session state.');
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

      if (handleSessionUndoKey(event)) {
        if (!isTextEditingTarget(event.target)) {
          const top = getStatusUndoSnapshot().undo.at(-1) ?? getStatusUndoSnapshot().redo.at(-1);
          const path = locationPathnameRef.current;
          if (top && !('items' in top) && path !== '/' && path !== '/backlog') {
            navigate('/');
          }
        }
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
        setTheme((currentTheme) => (currentTheme === 'dark' ? 'light' : 'dark'));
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

  const paletteActions = useMemo<PaletteAction[]>(() => {
    const actions: PaletteAction[] = [
      {
        id: 'go-candidates',
        label: 'Go to candidates',
        description: 'Review proposed work before it is committed',
        group: 'Navigation',
        shortcut: 'G C',
        run: () => navigate('/candidates'),
      },
      {
        id: 'go-in-review',
        label: 'Go to In Review',
        description: 'Review completed agent runs awaiting human acceptance',
        group: 'Navigation',
        shortcut: 'G N',
        run: () => navigate('/in-review'),
      },
      {
        id: 'go-graph',
        label: 'Go to graph',
        description: 'Inspect contains and blocks relationships',
        group: 'Navigation',
        shortcut: 'G R',
        run: () => navigate('/graph'),
      },
      {
        id: 'go-hygiene',
        label: 'Go to work health',
        description: 'Unplaced work, unlinked mentions, dependencies without BLOCKS, research with nothing derived',
        group: 'Navigation',
        shortcut: 'G H',
        run: () => navigate('/hygiene'),
      },
      {
        id: 'go-todo',
        label: 'Go to Needs you',
        description: 'Every decision waiting on you, in one queue',
        group: 'Navigation',
        shortcut: 'G T',
        run: () => navigate('/todo'),
      },
      {
        id: 'go-inbox',
        label: 'Go to Activity',
        description: 'What happened on your work; decisions are in Needs you',
        group: 'Navigation',
        shortcut: 'G I',
        run: () => navigate('/inbox'),
      },
      {
        id: 'go-board',
        label: 'Go to board',
        description: 'Open the committed-issue board',
        group: 'Navigation',
        shortcut: 'G B',
        run: () => navigate('/'),
      },
      {
        id: 'go-backlog',
        label: 'Go to backlog',
        description: 'Open the list view',
        group: 'Navigation',
        shortcut: 'G L',
        run: () => navigate('/backlog'),
      },
      {
        id: 'go-my-issues',
        label: 'Go to my issues',
        description: 'Open your assigned issues',
        group: 'Navigation',
        shortcut: 'G M',
        run: () => navigate('/my-issues'),
      },
      {
        id: 'go-projects',
        label: 'Go to projects',
        description: "Open the current team's projects",
        group: 'Navigation',
        shortcut: 'G P',
        run: () => navigate('/projects'),
      },
      {
        id: 'go-cycles',
        label: 'Go to milestones',
        description: 'Open the milestones & cycles view',
        group: 'Navigation',
        shortcut: 'G V',
        run: () => navigate('/cycles'),
      },
      {
        id: 'go-views',
        label: 'Go to views',
        description: 'Open saved views',
        group: 'Navigation',
        shortcut: 'G W',
        run: () => navigate('/views'),
      },
      {
        id: 'go-members',
        label: 'Go to team members',
        description: 'Open the current team\'s roster',
        group: 'Navigation',
        shortcut: 'G E',
        run: () => navigate('/members'),
      },
      {
        id: 'go-settings',
        label: 'Go to settings',
        description: 'Open workspace settings',
        group: 'Navigation',
        shortcut: 'G S',
        run: () => navigate('/settings'),
      },
      {
        id: 'create-issue',
        label: 'Create issue',
        description: 'Open the quick issue composer on the active team',
        group: 'Actions',
        shortcut: 'C',
        run: () => openCreateIssueSurface(navigate, location.pathname),
      },
      {
        id: 'undo-status',
        label: statusUndo.undo.length > 0 ? `Undo · ${formatUndoEntry(statusUndo.undo[statusUndo.undo.length - 1]!)}` : 'Undo',
        description: statusUndo.undo.length > 0 ? 'Revert the latest change' : 'Nothing to undo',
        group: 'Actions',
        shortcut: '⌘ Z',
        run: () => {
          const top = statusUndo.undo.at(-1);
          if (top && 'items' in top) navigate('/candidates');
          else if (location.pathname !== '/' && location.pathname !== '/backlog') navigate('/');
          void undoStatusGesture();
        },
      },
      {
        id: 'redo-status',
        label: statusUndo.redo.length > 0 ? `Redo · ${formatUndoEntry(statusUndo.redo[statusUndo.redo.length - 1]!)}` : 'Redo',
        description: statusUndo.redo.length > 0 ? 'Repeat the latest undone change' : 'Nothing to redo',
        group: 'Actions',
        shortcut: '⇧ ⌘ Z',
        run: () => {
          const top = statusUndo.redo.at(-1);
          if (top && 'items' in top) navigate('/candidates');
          else if (location.pathname !== '/' && location.pathname !== '/backlog') navigate('/');
          void redoStatusGesture();
        },
      },
      // Board field shortcuts, reachable from the palette too (INV-1087).
      ...([
        ['state', 'Change status…', 'S'],
        ['priority', 'Set priority…', 'P'],
        ['assignee', 'Assign to…', 'A'],
        ['label', 'Toggle label…', 'L'],
      ] as const).map(([kind, label, shortcut]) => ({
        id: `board-${kind}`,
        label,
        description: 'On the board: the selected issues, or the focused one',
        group: 'Actions',
        shortcut,
        run: () => {
          if (location.pathname !== '/') navigate('/');
          window.setTimeout(() => window.dispatchEvent(new CustomEvent(BOARD_PICKER_EVENT, { detail: { kind } })), 0);
        },
      })),
      {
        id: 'toggle-theme',
        label: `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`,
        description: 'Toggle the workspace theme',
        group: 'Preferences',
        shortcut: 'T',
        run: () => setTheme((currentTheme) => (currentTheme === 'dark' ? 'light' : 'dark')),
      },
      {
        id: 'open-shortcuts',
        label: 'Keyboard shortcuts',
        description: 'Open keyboard shortcuts and navigation chords cheat sheet',
        group: 'Help',
        shortcut: '?',
        run: () => setIsShortcutsOpen(true),
      },
      {
        id: 'open-tweaks',
        label: 'Open interface tweaks',
        description: 'Adjust density, theme, and sidebar width',
        group: 'Preferences',
        run: () => setIsTweaksOpen(true),
      },
    ];

    if (session?.authenticated) {
      actions.push({
        id: 'go-access',
        label: 'Go to team settings',
        description: "Current team's settings; agent tokens under Agent credentials",
        group: 'Navigation',
        shortcut: 'G A',
        run: () => navigate('/settings/access'),
      });
    }

    if (activeTeamKey) {
      for (const view of savedBoardViews) {
        actions.push({
          id: `board-view-${view.id}`,
          label: `Load board view · ${view.name}`,
          description: `Apply saved board filters for ${activeTeamKey}`,
          group: 'Views',
          hint: 'Board',
          run: () => {
            writeStoredBoardViewState(activeTeamKey, view.state);
            dispatchApplyBoardView({ state: view.state, viewId: view.id });
            navigate('/');
          },
        });
      }

      for (const view of savedBacklogViews) {
        actions.push({
          id: `backlog-view-${view.id}`,
          label: `Load backlog view · ${view.name}`,
          description: `Apply saved backlog filters for ${activeTeamKey}`,
          group: 'Views',
          hint: 'Backlog',
          run: () => {
            writeStoredBacklogViewState(activeTeamKey, view.state);
            dispatchApplyBacklogView({ state: view.state, viewId: view.id });
            navigate('/backlog');
          },
        });
      }
    }

    for (const team of shellTeams) {
      actions.push({
        id: `team-${team.key}`,
        label: `Open ${team.name}`,
        description: `${team.key} board`,
        group: 'Teams',
        hint: team.key,
        run: () => {
          writeStoredTeamKey(team.key);
          setActiveTeamKey(team.key);
          setExpandedTeamKey(team.key);
          navigate('/');
        },
      });
    }

    for (const issue of shellIssues) {
      actions.push({
        id: `issue-${issue.id}`,
        label: `${issue.identifier} · ${issue.title}`,
        description: `${issue.teamKey} · ${issue.stateName}`,
        group: 'Issues',
        hint: issue.identifier,
        run: () => navigate(`/issue/${issue.id}`),
      });
    }

    return actions;
  }, [
    activeTeamKey,
    location.pathname,
    navigate,
    savedBacklogViews,
    savedBoardViews,
    session?.authenticated,
    shellIssues,
    shellTeams,
    statusUndo,
    theme,
  ]);

  const provider = session?.authProviders[0];
  const expiredSessionSignInUrl = provider
    ? getProviderLoginUrl(provider.startUrl)
    : session?.googleOAuthConfigured ? getGoogleLoginUrl() : null;

  const shell = (
    <div className={`app-shell${isMobileNavOpen ? ' app-shell--nav-open' : ''}`}>
      {isMobileNavOpen ? (
        <button
          type="button"
          className="app-shell__nav-backdrop"
          aria-label="Close navigation"
          onClick={() => setIsMobileNavOpen(false)}
        />
      ) : null}
      <aside
        id="app-shell-sidebar"
        className={`app-shell__sidebar${isMobileNavOpen ? ' app-shell__sidebar--open' : ''}`}
        aria-label="Workspace navigation"
      >
        <div className="app-shell__sidebar-top">
          <div className="app-shell__workspace-switcher">
            <div className="app-shell__workspace-mark">I</div>
            <div className="app-shell__workspace-copy">
              <strong>Involute</strong>
              <span>Self-hosted issue tracker</span>
            </div>
          </div>

          <button
            type="button"
            className="app-shell__search-trigger"
            onClick={() => setIsPaletteOpen(true)}
            aria-label="Open command palette"
          >
            <span className="app-shell__nav-icon"><IcoSearch size={14} /></span>
            <span className="app-shell__search-label">Search</span>
            <kbd>⌘K</kbd>
          </button>

          <nav className="app-shell__nav-section" aria-label="Primary">
            <NeedsYouNavLink authenticated={Boolean(session?.authenticated)} className={getNavLinkClassName} />
            <NavLink to="/" className={getNavLinkClassName} end title="Go to Board · G B">
              <span className="app-shell__nav-icon"><IcoIssues size={14} /></span>
              <span className="app-shell__link-label">Board</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G B</kbd>
            </NavLink>
            <NavLink to="/candidates" className={getNavLinkClassName} title="Go to Candidates · G C">
              <span className="app-shell__nav-icon"><IcoCheck size={14} /></span>
              <span className="app-shell__link-label">Candidates</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G C</kbd>
            </NavLink>
            <NavLink to="/in-review" className={getNavLinkClassName} title="Go to In Review · G N">
              <span className="app-shell__nav-icon"><IcoFilter size={14} /></span>
              <span className="app-shell__link-label">In Review</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G N</kbd>
            </NavLink>
            <NavLink to="/bugs" className={getNavLinkClassName} title="Go to Bugs · G U">
              <span className="app-shell__nav-icon"><IcoBug size={14} /></span>
              <span className="app-shell__link-label">Bugs</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G U</kbd>
            </NavLink>
            <NavLink to="/incidents" className={getNavLinkClassName} title="Go to Incidents">
              <span className="app-shell__nav-icon"><IcoBell size={14} /></span>
              <span className="app-shell__link-label">Incidents</span>
            </NavLink>
            <NavLink to="/delivery" className={getNavLinkClassName} title="Go to Delivery latency">
              <span className="app-shell__nav-icon"><IcoCycle size={14} /></span>
              <span className="app-shell__link-label">Delivery latency</span>
            </NavLink>
            <NavLink to="/graph" className={getNavLinkClassName} title="Go to Graph · G R">
              <span className="app-shell__nav-icon"><IcoGraph size={14} /></span>
              <span className="app-shell__link-label">Graph</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G R</kbd>
            </NavLink>
            <NavLink to="/hygiene" className={getNavLinkClassName} title="Go to work health · G H">
              <span className="app-shell__nav-icon"><IcoCheck size={14} /></span>
              <span className="app-shell__link-label">Work health</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G H</kbd>
            </NavLink>
            <NavLink to="/inbox" className={getNavLinkClassName} title="Go to Activity · G I">
              <span className="app-shell__nav-icon"><IcoInbox size={14} /></span>
              <span className="app-shell__link-label">Activity</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G I</kbd>
            </NavLink>
            <NavLink to="/my-issues" className={getNavLinkClassName} title="Go to My Issues · G M">
              <span className="app-shell__nav-icon"><IcoIssues size={14} /></span>
              <span className="app-shell__link-label">My Issues</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G M</kbd>
            </NavLink>
            <NavLink to="/views" className={getNavLinkClassName} title="Go to Views · G W">
              <span className="app-shell__nav-icon"><IcoViews size={14} /></span>
              <span className="app-shell__link-label">Views</span>
              <kbd className="app-shell__link-kbd" aria-hidden="true">G W</kbd>
            </NavLink>
          </nav>

          {recentViews.length > 0 ? (
            <div className="app-shell__team-section">
              <div className="app-shell__section-label">Recent</div>
              <nav className="app-shell__nav-section" aria-label="Recent views">
                {recentViews.map((view) => (
                  <button
                    key={view.path}
                    type="button"
                    className="app-shell__link app-shell__recent-link"
                    title={view.label}
                    onClick={() => navigate(view.path)}
                  >
                    <span className="app-shell__nav-icon"><IcoHistory size={14} /></span>
                    <span className="app-shell__link-label">{view.label}</span>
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
              <div className="app-shell__section-label">Teams</div>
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
                            className={`app-shell__team-subnav-link${location.pathname !== '/backlog' && location.pathname !== '/cycles' && location.pathname !== '/projects' && isActive ? ' app-shell__team-subnav-link--active' : ''}`}
                            onClick={() => {
                              writeStoredTeamKey(team.key);
                              setActiveTeamKey(team.key);
                            }}
                          >
                            <span className="app-shell__subnav-icon"><IcoIssues size={12} /></span>
                            Issues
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
                            Backlog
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
                            Projects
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
                            Milestones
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
                            Members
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
                              Settings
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
            <div className="app-shell__section-label">Workspace</div>
            <nav className="app-shell__nav-section">
              <NavLink to="/agents" className={getNavLinkClassName} title="Go to Agents">
                <span className="app-shell__nav-icon"><IcoTeam size={14} /></span>
                <span className="app-shell__link-label">Agents</span>
              </NavLink>
              <NavLink to="/settings" className={getNavLinkClassName} title="Go to Workspace settings · G S">
                <span className="app-shell__nav-icon"><IcoSettings size={14} /></span>
                <span className="app-shell__link-label">Workspace settings</span>
                <kbd className="app-shell__link-kbd" aria-hidden="true">G S</kbd>
              </NavLink>
              {session?.viewer?.globalRole === 'ADMIN' ? (
                <NavLink to="/ops" className={getNavLinkClassName} title="Go to Ops: sync, webhooks, traceability">
                  <span className="app-shell__nav-icon"><IcoSettings size={14} /></span>
                  <span className="app-shell__link-label">Operations</span>
                </NavLink>
              ) : null}
            </nav>
          </div>

        </div>

        <div className="app-shell__sidebar-footer">
          {sessionError ? (
            <div className="app-shell__sidebar-meta">
              <span className="app-shell__session-status">{sessionError}</span>
            </div>
          ) : null}

          {session?.authenticated && session.viewer ? (
            <div className="app-shell__sidebar-footer-stack">
              <div
                className="app-shell__sidebar-footer-user-row"
                onClick={() => navigate('/settings')}
                title="Account & settings · G S"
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
                  <div className="app-shell__footer-name">{session.viewer.name ?? session.viewer.email ?? 'Signed-in viewer'}</div>
                  <div className="app-shell__footer-role">{WORKSPACE_ROLE_WORDS[session.viewer.globalRole] ?? session.viewer.globalRole}</div>
                </div>
                <span className="app-shell__footer-settings-hint" title="Settings">
                  <IcoSettings size={14} />
                </span>
              </div>
              <div className="app-shell__sidebar-footer-actions-row">
                <NotificationsBell authenticated />
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title="Keyboard shortcuts · ?"
                  onClick={() => setIsShortcutsOpen(true)}
                  aria-label="Keyboard shortcuts"
                >
                  <IcoKeyboard size={14} />
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
                  onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                  aria-label="Toggle theme"
                >
                  {theme === 'dark' ? <IcoSun size={14} /> : <IcoMoon size={14} />}
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title="Settings · G S"
                  onClick={() => navigate('/settings')}
                  aria-label="Settings"
                >
                  <IcoSettings size={14} />
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn app-shell__footer-action-btn--text"
                  title="Tweaks"
                  onClick={() => setIsTweaksOpen((v) => !v)}
                >
                  Tweaks
                </button>
              </div>
            </div>
          ) : !isSessionLoaded ? (
            <div className="app-shell__sidebar-meta">
              <span className="app-shell__session-status">Loading session…</span>
            </div>
          ) : (
            <div className="app-shell__sidebar-footer-stack">
              <div className="app-shell__sidebar-footer-actions-row">
                <NotificationsBell authenticated={Boolean(session?.authenticated)} />
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title="Keyboard shortcuts · ?"
                  onClick={() => setIsShortcutsOpen(true)}
                  aria-label="Keyboard shortcuts"
                >
                  <IcoKeyboard size={14} />
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
                  onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                  aria-label="Toggle theme"
                >
                  {theme === 'dark' ? <IcoSun size={14} /> : <IcoMoon size={14} />}
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn"
                  title="Settings · G S"
                  onClick={() => navigate('/settings')}
                  aria-label="Settings"
                >
                  <IcoSettings size={14} />
                </button>
                <button
                  type="button"
                  className="app-shell__footer-action-btn app-shell__footer-action-btn--text"
                  title="Tweaks"
                  onClick={() => setIsTweaksOpen((v) => !v)}
                >
                  Tweaks
                </button>
              </div>
            </div>
          )}

          <div className="app-shell__sidebar-actions">
            {session?.authenticated && session.viewer ? (
              <button
                type="button"
                className="app-shell__session-action"
                onClick={() => {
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
                      setSessionError('Could not sign out.');
                    });
                }}
              >
                Sign out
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
                Sign in with Google
              </a>
            ) : null}
          </div>
        </div>
      </aside>

      <div className="app-shell__viewport">
        <header className="app-shell__mobilebar">
          <div className="app-shell__mobile-brand">Involute</div>
          <div className="app-shell__mobile-actions">
            {!session?.authenticated && session?.authProviders && session.authProviders.length > 0 ? (
              <a
                className="app-shell__session-action"
                href={getProviderLoginUrl(session.authProviders[0]!.startUrl)}
                onClick={rememberSignInReturn}
              >
                Sign in
              </a>
            ) : !session?.authenticated && session?.googleOAuthConfigured ? (
              <a className="app-shell__session-action" href={getGoogleLoginUrl()} onClick={rememberSignInReturn}>
                Sign in
              </a>
            ) : null}
            <button
              type="button"
              className="app-shell__session-action"
              onClick={() => setIsPaletteOpen(true)}
            >
              Search
            </button>
            <button
              type="button"
              className="app-shell__session-action"
              aria-controls="app-shell-sidebar"
              aria-expanded={isMobileNavOpen}
              onClick={() => setIsMobileNavOpen((open) => !open)}
            >
              Menu
            </button>
          </div>
        </header>

        <div className="app-shell__content" data-route={location.pathname}>
          {authenticationFailed && !sessionExpired ? (
            // A workspace with no administrator waits for the first one (INV-3348).
            session?.onboardingRequired ? (
              <OnboardingPage authError={authError} />
            ) : (
              <SignInPage session={session} authError={authError} />
            )
          ) : restoringPage ? (
            <main><PageBody><LoadingState>Restoring your page…</LoadingState></PageBody></main>
          ) : (
          <RouteErrorBoundary resetKey={location.pathname}>
          <Suspense
            fallback={
              <main className="board-page board-page--state">
                <PageBody>
                  <LoadingState>Loading view…</LoadingState>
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
              <Route path="/todo" element={<AttentionPage />} />
              <Route path="/extension/connect" element={<ExtensionConnectPage />} />
              <Route path="/onboarding" element={<OnboardingPage />} />
              <Route path="/inbox" element={<InboxPage />} />
              <Route path="/my-issues" element={<MyIssuesPage />} />
              <Route path="/views" element={<ViewsPage />} />
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/teams/:key/members" element={<TeamMembersPage />} />
              <Route path="/teams/:key/settings" element={<TeamSettingsPage />} />
              {/* Old addresses of a team's roster and settings (INV-850). */}
              <Route path="/members" element={<LegacyTeamRedirect to="members" />} />
              <Route path="/agents" element={<AgentsPage />} />
              <Route path="/agents/:handle" element={<AgentsPage />} />
              <Route path="/settings/access" element={<LegacyTeamRedirect to="settings" />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/settings/*" element={<SettingsPage />} />
              <Route path="/cycles" element={<CyclesPage />} />
              <Route path="/milestones" element={<CyclesPage />} />
              <Route path="/issue/:id" element={<IssuePage />} />
              <Route path="/issues/:id" element={<IssuePage />} />
            </Routes>
            {/* ?issue= opens the drawer on any route that does not host its own (INV-1387). */}
            <IssueDrawerHost />
          </Suspense>
          </RouteErrorBoundary>
          )}
        </div>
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
          <span>Go to… (B, L, C, N, U, R, I, M, P, V, W, E, S)</span>
        </div>
      ) : null}
      <KeyboardShortcutsDialog
        open={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />
      <StatusUndoToast />
      <CommitUndoHost />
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
