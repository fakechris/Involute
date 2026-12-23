import { t, type PlainMessageKey } from './i18n';

export interface RecentViewEntry {
  path: string;
  label: string;
  at: number;
}

export const RECENT_VIEWS_STORAGE_KEY = 'involute.recentViews';
export const RECENT_VIEWS_CAP = 8;

/** Where a view lives, by the message that names it; read in the language the app shows. */
const PATHNAME_LABELS: Record<string, PlainMessageKey> = {
  '/': 'shell.nav.board',
  '/backlog': 'shell.nav.backlog',
  '/candidates': 'shell.nav.candidates',
  '/in-review': 'shell.nav.inReview',
  '/bugs': 'shell.nav.bugs',
  '/incidents': 'shell.nav.incidents',
  '/graph': 'shell.nav.graph',
  '/inbox': 'shell.nav.activity',
  '/my-issues': 'shell.nav.myIssues',
  '/views': 'shell.nav.views',
  '/projects': 'shell.nav.projects',
};

// Pages for changing settings or a roster, not work views worth returning to.
// Recording them filled Recent with six identical "Team settings · YSH" rows.
const CONFIGURATION_PATH = /^\/(settings|ops|members)(\/|$)|^\/teams\/[^/]+\/(members|settings)(\/|$)/;

function isConfigurationPath(path: string): boolean {
  const pathname = path.split(/[?#]/, 1)[0] ?? '';
  return CONFIGURATION_PATH.test(pathname);
}

function shortProjectName(repository: string): string {
  const shortName = repository.split('/').pop()?.trim();
  return shortName || repository;
}

/** What names a view, before the language is applied. */
interface ViewParts {
  base: PlainMessageKey;
  team: string | null;
  project: string | null;
  issue: string | null;
}

function viewParts(pathname: string, search: string): ViewParts | null {
  let base = PATHNAME_LABELS[pathname];

  if (!base) {
    if (/^\/(issue|issues|work)\/[^/]+$/.test(pathname)) {
      base = 'shell.recent.work';
    } else {
      return null;
    }
  }

  const params = new URLSearchParams(search);
  const project = params.get('project');

  return { base, team: params.get('team'), project: project && project !== 'all' ? project : null, issue: params.get('issue') };
}

/** The view's name in the language the app shows. */
export function deriveViewLabel(pathname: string, search: string): string | null {
  const parts = viewParts(pathname, search);
  if (!parts) {
    return null;
  }

  let label = t(parts.base);

  if (parts.team) {
    label += t('shell.recent.suffix', { name: parts.team });
  }

  if (parts.project) {
    label += parts.project === '__none__' ? t('shell.recent.noProject') : t('shell.recent.suffix', { name: shortProjectName(parts.project) });
  }

  if (parts.issue) {
    label += t('shell.recent.suffix', { name: parts.issue });
  }

  return label;
}

/**
 * The title a view shows now, read from where it leads. A title stored by an
 * earlier build is only used when its path is not a view any more.
 */
function viewTitle(entry: RecentViewEntry): string {
  const queryAt = entry.path.indexOf('?');
  return deriveViewLabel(queryAt < 0 ? entry.path : entry.path.slice(0, queryAt), queryAt < 0 ? '' : entry.path.slice(queryAt + 1)) ?? entry.label;
}

/**
 * The same page, or the same title. Titles are compared in the language shown
 * now, never as stored: a view visited in English and again in Chinese is one
 * view, not two.
 */
function sameView(left: RecentViewEntry, right: RecentViewEntry): boolean {
  return left.path === right.path || viewTitle(left) === viewTitle(right);
}

export function pushRecentView(
  list: RecentViewEntry[],
  entry: RecentViewEntry,
  cap: number = RECENT_VIEWS_CAP,
): RecentViewEntry[] {
  return [
    entry,
    ...list.filter((item) => !sameView(item, entry)),
  ].slice(0, cap);
}

interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function isRecentViewEntry(value: unknown): value is RecentViewEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Partial<RecentViewEntry>;
  return (
    typeof entry.path === 'string' &&
    typeof entry.label === 'string' &&
    typeof entry.at === 'number'
  );
}

export function readRecentViews(storage: StorageLike): RecentViewEntry[] {
  try {
    const raw = storage.getItem(RECENT_VIEWS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const kept: RecentViewEntry[] = [];
    for (const item of parsed) {
      if (!isRecentViewEntry(item) || isConfigurationPath(item.path)) continue;
      // Configuration pages were stored by earlier builds; so was the same view
      // twice, once per language, before titles were told apart without one.
      if (!kept.some((existing) => sameView(existing, item))) kept.push(item);
    }
    return kept.slice(0, RECENT_VIEWS_CAP);
  } catch {
    return [];
  }
}

export function writeRecentViews(storage: StorageLike, list: RecentViewEntry[]): void {
  try {
    storage.setItem(RECENT_VIEWS_STORAGE_KEY, JSON.stringify(list.slice(0, RECENT_VIEWS_CAP)));
  } catch {
    // Ignore storage failures in restricted browser contexts.
  }
}
