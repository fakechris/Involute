import { useSearchParams } from 'react-router-dom';
import type { WorkKind } from '../work/types';
import { kindLabel, priorityLabel, useT, workTypeLabel } from '../i18n';
import { Select, TextInput } from './controls';

/**
 * The filters a person reaches for when deciding a batch (INV-1077): type,
 * kind, priority, owner and text. Shared by /in-review and /candidates, kept
 * in the URL so a filtered list can be shared, and compiled to IQL so the
 * server does the filtering (pagination and "Select all" stay honest).
 */
export interface WorkFilters {
  type: '' | 'bug' | 'feature' | 'improvement' | 'research' | 'untyped';
  kind: '' | 'ISSUE' | 'MILESTONE' | 'EPIC' | 'DECISION' | 'PROJECT';
  priority: '' | '1' | '2' | '3' | '4' | '0';
  owner: '' | 'me' | 'none';
  q: string;
}

export const WORK_FILTER_KEYS = ['type', 'kind', 'priority', 'owner', 'q'] as const;
const KEYS = WORK_FILTER_KEYS;
const TYPES = ['bug', 'feature', 'improvement', 'research'];

export function readWorkFilters(params: URLSearchParams): WorkFilters {
  const pick = <T extends string>(key: string, allowed: readonly string[]): T => {
    const value = (params.get(key) ?? '').trim();
    return (allowed.includes(value) ? value : '') as T;
  };
  return {
    type: pick('type', [...TYPES, 'untyped']),
    kind: pick('kind', ['ISSUE', 'MILESTONE', 'EPIC', 'DECISION', 'PROJECT']),
    priority: pick('priority', ['0', '1', '2', '3', '4']),
    owner: pick('owner', ['me', 'none']),
    q: (params.get('q') ?? '').trim(),
  };
}

export function hasWorkFilters(filters: WorkFilters): boolean {
  return KEYS.some((key) => filters[key] !== '');
}

/** IQL terms for the active filters; empty string when none are set. */
export function filtersToIql(filters: WorkFilters): string {
  const terms: string[] = [];
  if (filters.type === 'untyped') terms.push(`-label:${TYPES.join(',')}`);
  else if (filters.type) terms.push(`label:${filters.type}`);
  if (filters.kind) terms.push(`kind:${filters.kind}`);
  if (filters.priority) terms.push(`priority:${filters.priority}`);
  if (filters.owner) terms.push(`assignee:${filters.owner}`);
  if (filters.q) terms.push(`"${filters.q.replace(/"/g, '')}"`);
  return terms.join(' ');
}

/** Join IQL fragments, skipping empty ones. */
export function joinIql(...parts: Array<string | null | undefined>): string {
  return parts.map((part) => (part ?? '').trim()).filter(Boolean).join(' ');
}

export function useWorkFilters(onChange?: () => void) {
  const [params, setParams] = useSearchParams();
  const filters = readWorkFilters(params);
  function setFilter<K extends keyof WorkFilters>(key: K, value: WorkFilters[K]) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
    onChange?.();
  }
  function clearFilters() {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      for (const key of KEYS) next.delete(key);
      return next;
    });
    onChange?.();
  }
  return { filters, setFilter, clearFilters };
}

export type WorkFilterField = 'type' | 'kind' | 'priority' | 'owner';

export interface WorkFilterBarProps extends ReturnType<typeof useWorkFilters> {
  /** Filters with no data behind them on this page (e.g. Incidents carry no owner or priority on the row). */
  hide?: ReadonlyArray<WorkFilterField> | undefined;
}

const KINDS: WorkKind[] = ['ISSUE', 'EPIC', 'MILESTONE', 'DECISION', 'PROJECT'];

export function WorkFilterBar({ filters, setFilter, clearFilters, hide = [] }: WorkFilterBarProps) {
  const t = useT();
  const shows = (field: WorkFilterField) => !hide.includes(field);
  return (
    <div className="work-filter-bar" role="group" aria-label={t('board.workFilter.group')}>
      {shows('type') ? (
        <Select size="sm" aria-label={t('board.workFilter.type')} value={filters.type} onChange={(event) => setFilter('type', event.target.value as WorkFilters['type'])}>
          <option value="">{t('board.workFilter.allTypes')}</option>
          {TYPES.map((type) => <option key={type} value={type}>{workTypeLabel(type)}</option>)}
          <option value="untyped">{t('board.workFilter.noType')}</option>
        </Select>
      ) : null}
      {shows('kind') ? (
        <Select size="sm" aria-label={t('board.workFilter.kind')} value={filters.kind} onChange={(event) => setFilter('kind', event.target.value as WorkFilters['kind'])}>
          <option value="">{t('board.workFilter.allKinds')}</option>
          {KINDS.map((kind) => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
        </Select>
      ) : null}
      {shows('priority') ? (
        <Select size="sm" aria-label={t('board.workFilter.priority')} value={filters.priority} onChange={(event) => setFilter('priority', event.target.value as WorkFilters['priority'])}>
          <option value="">{t('board.workFilter.anyPriority')}</option>
          {[1, 2, 3, 4, 0].map((priority) => <option key={priority} value={String(priority)}>{priorityLabel(priority)}</option>)}
        </Select>
      ) : null}
      {shows('owner') ? (
        <Select size="sm" aria-label={t('board.workFilter.owner')} value={filters.owner} onChange={(event) => setFilter('owner', event.target.value as WorkFilters['owner'])}>
          <option value="">{t('board.workFilter.anyOwner')}</option>
          <option value="me">{t('board.workFilter.mine')}</option>
          <option value="none">{t('assignee.unassigned')}</option>
        </Select>
      ) : null}
      <TextInput
        type="search"
        size="sm"
        className="work-filter-bar__search"
        aria-label={t('board.workFilter.text')}
        placeholder={t('board.workFilter.searchPlaceholder')}
        defaultValue={filters.q}
        key={filters.q}
        onKeyDown={(event) => {
          if (event.key === 'Enter') setFilter('q', (event.target as HTMLInputElement).value.trim());
        }}
        onBlur={(event) => {
          if (event.target.value.trim() !== filters.q) setFilter('q', event.target.value.trim());
        }}
      />
      {hasWorkFilters(filters) ? (
        <button type="button" className="work-filter-bar__clear" onClick={clearFilters}>
          {t('board.workFilter.clear')}
        </button>
      ) : null}
    </div>
  );
}
