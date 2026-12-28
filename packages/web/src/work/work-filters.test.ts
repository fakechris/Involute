import { describe, expect, it } from 'vitest';

import { NO_WORK_FILTERS, normalizeWorkFilters, viewPath } from './work-filters';

describe('work filters in a saved view', () => {
  it('reads what was recorded, drops unknown values, and has none for an older view', () => {
    expect(normalizeWorkFilters({ type: 'bug', priority: '1', owner: 'me', kind: 'EPIC', q: ' login ' })).toEqual({ type: 'bug', priority: '1', owner: 'me', kind: 'EPIC', q: 'login' });
    expect(normalizeWorkFilters({ type: 'nonsense', priority: 1 })).toEqual(NO_WORK_FILTERS);
    expect(normalizeWorkFilters(undefined)).toEqual(NO_WORK_FILTERS);
  });

  it('opens a page with the view on', () => {
    expect(viewPath('/', { workFilters: { ...NO_WORK_FILTERS, type: 'bug', owner: 'me' }, projectKey: 'OPS-3', query: 'state:review' })).toBe('/?project=OPS-3&query=state%3Areview&type=bug&owner=me');
    expect(viewPath('/backlog', { workFilters: NO_WORK_FILTERS })).toBe('/backlog');
  });
});
