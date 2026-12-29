/**
 * The filters a person reaches for when deciding a batch (INV-1077): type,
 * kind, priority, owner and text. They live in the address, so a filtered list
 * can be shared, and a saved view records them with its own filters.
 */
export interface WorkFilters {
  type: '' | 'bug' | 'feature' | 'improvement' | 'research' | 'untyped';
  kind: '' | 'ISSUE' | 'MILESTONE' | 'EPIC' | 'DECISION' | 'PROJECT';
  /** One level (`1`), or on a phone several (`1,2`): any of them. */
  priority: string;
  owner: '' | 'me' | 'none';
  q: string;
}

export const WORK_FILTER_KEYS = ['type', 'kind', 'priority', 'owner', 'q'] as const;
export const WORK_FILTER_TYPES = ['bug', 'feature', 'improvement', 'research'];

export const NO_WORK_FILTERS: WorkFilters = { type: '', kind: '', priority: '', owner: '', q: '' };

/** Priorities in the order a person reads them: Urgent first, none last. */
export const PRIORITY_LEVELS = [1, 2, 3, 4, 0] as const;

/** The levels a priority filter names, in reading order; anything else in it is dropped. */
export function priorityLevels(value: string | undefined): number[] {
  const named = (value ?? '').split(',').map((level) => level.trim());
  return PRIORITY_LEVELS.filter((level) => named.includes(String(level)));
}

const ALLOWED: Record<Exclude<keyof WorkFilters, 'q' | 'priority'>, readonly string[]> = {
  type: [...WORK_FILTER_TYPES, 'untyped'],
  kind: ['ISSUE', 'MILESTONE', 'EPIC', 'DECISION', 'PROJECT'],
  owner: ['me', 'none'],
};

function pickFilters(read: (key: keyof WorkFilters) => unknown): WorkFilters {
  const text = (key: keyof WorkFilters) => {
    const value = read(key);
    return typeof value === 'string' ? value.trim() : '';
  };
  const pick = (key: keyof typeof ALLOWED) => (ALLOWED[key].includes(text(key)) ? text(key) : '');
  return { type: pick('type'), kind: pick('kind'), priority: priorityLevels(text('priority')).join(','), owner: pick('owner'), q: text('q') } as WorkFilters;
}

export function readWorkFilters(params: URLSearchParams): WorkFilters {
  return pickFilters((key) => params.get(key));
}

/** The filters a saved view recorded; none for a view saved before views recorded them. */
export function normalizeWorkFilters(value: unknown): WorkFilters {
  const saved = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return pickFilters((key) => saved[key]);
}

/** Writes the filters into an address, removing the ones that are off. */
export function writeWorkFilters(params: URLSearchParams, filters: WorkFilters): void {
  for (const key of WORK_FILTER_KEYS) {
    if (filters[key]) params.set(key, filters[key]);
    else params.delete(key);
  }
}

/** The address that opens a page with a saved view's filters, project and query on. */
export function viewPath(page: '/' | '/backlog', view: { workFilters: WorkFilters; projectKey?: string | null | undefined; query?: string | undefined }): string {
  const params = new URLSearchParams();
  if (view.projectKey) params.set('project', view.projectKey);
  if (view.query?.trim()) params.set('query', view.query);
  writeWorkFilters(params, view.workFilters);
  const search = params.toString();
  return search ? `${page}?${search}` : page;
}
