export interface RecentViewEntry {
  path: string;
  label: string;
  at: number;
}

export const RECENT_VIEWS_STORAGE_KEY = 'involute.recentViews';
export const RECENT_VIEWS_CAP = 8;

const PATHNAME_LABELS: Record<string, string> = {
  '/': 'Board',
  '/backlog': 'Backlog',
  '/candidates': 'Candidates',
  '/in-review': 'In Review',
  '/bugs': 'Bugs',
  '/incidents': 'Incidents',
  '/graph': 'Graph',
  '/inbox': 'Activity',
  '/my-issues': 'My Issues',
  '/views': 'Views',
  '/projects': 'Projects',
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

export function deriveViewLabel(pathname: string, search: string): string | null {
  let baseLabel = PATHNAME_LABELS[pathname];

  if (!baseLabel) {
    if (/^\/(issue|issues|work)\/[^/]+$/.test(pathname)) {
      baseLabel = 'Work';
    } else {
      return null;
    }
  }

  let label = baseLabel;
  const params = new URLSearchParams(search);

  const team = params.get('team');
  if (team) {
    label += ` · ${team}`;
  }

  const project = params.get('project');
  if (project && project !== 'all') {
    label += project === '__none__' ? ' · No project' : ` · ${shortProjectName(project)}`;
  }

  const issue = params.get('issue');
  if (issue) {
    label += ` · ${issue}`;
  }

  return label;
}

export function pushRecentView(
  list: RecentViewEntry[],
  entry: RecentViewEntry,
  cap: number = RECENT_VIEWS_CAP,
): RecentViewEntry[] {
  return [
    entry,
    ...list.filter((item) => item.path !== entry.path && item.label !== entry.label),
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
    const seenPaths = new Set<string>();
    const seenLabels = new Set<string>();
    return parsed
      .filter(isRecentViewEntry)
      // Drop configuration pages stored by earlier builds, and repeated titles.
      .filter((item) => !isConfigurationPath(item.path))
      .filter((item) => {
        if (seenPaths.has(item.path) || seenLabels.has(item.label)) return false;
        seenPaths.add(item.path);
        seenLabels.add(item.label);
        return true;
      })
      .slice(0, RECENT_VIEWS_CAP);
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
