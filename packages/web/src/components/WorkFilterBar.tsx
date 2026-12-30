import { useSearchParams } from 'react-router-dom';
import type { WorkKind } from '../work/types';
import { kindLabel, priorityLabel, useT, workTypeLabel } from '../i18n';
import { NO_WORK_FILTERS, PRIORITY_LEVELS, priorityLevels, readWorkFilters, WORK_FILTER_KEYS, WORK_FILTER_TYPES, writeWorkFilters, type WorkFilters } from '../work/work-filters';
import { usePhoneScreen } from '../lib/phone-screen';
import { Select, TextInput } from './controls';
import { ChipGroup, ChoiceGroup, FilterSheetChip } from './phone-filters';

export { normalizeWorkFilters, readWorkFilters, WORK_FILTER_KEYS, type WorkFilters } from '../work/work-filters';

const KEYS = WORK_FILTER_KEYS;
const TYPES = WORK_FILTER_TYPES;

/** The shared filters of /in-review, /candidates, the board and the backlog, compiled to IQL so the server filters. */
export function hasWorkFilters(filters: WorkFilters): boolean {
  return KEYS.some((key) => filters[key] !== '');
}

/** IQL terms for the active filters; empty string when none are set. */
export function filtersToIql(filters: WorkFilters): string {
  const terms: string[] = [];
  if (filters.type === 'untyped') terms.push(`-label:${TYPES.join(',')}`);
  else if (filters.type) terms.push(`label:${filters.type}`);
  if (filters.kind) terms.push(`kind:${filters.kind}`);
  const levels = priorityLevels(filters.priority);
  if (levels.length === 1) terms.push(`priority:${levels[0]}`);
  // IQL names one priority a term and has no "or": several levels are the others left out.
  else if (levels.length > 1) terms.push(...PRIORITY_LEVELS.filter((level) => !levels.includes(level)).map((level) => `-priority:${level}`));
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
  // On a phone each tap in the filter sheet applies: Back leaves the page, not the last tap.
  const replace = usePhoneScreen();
  const filters = readWorkFilters(params);
  function setFilter<K extends keyof WorkFilters>(key: K, value: WorkFilters[K]) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace });
    onChange?.();
  }
  function clearFilters() {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      writeWorkFilters(next, NO_WORK_FILTERS);
      return next;
    }, { replace });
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

export function WorkFilterBar(props: WorkFilterBarProps) {
  const { filters, setFilter, clearFilters, hide = [] } = props;
  const t = useT();
  const isPhone = usePhoneScreen();
  const shows = (field: WorkFilterField) => !hide.includes(field);
  const levels = priorityLevels(filters.priority);
  if (isPhone) return <PhoneWorkFilter {...props} />;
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
        <Select size="sm" aria-label={t('board.workFilter.priority')} value={filters.priority} onChange={(event) => setFilter('priority', event.target.value)}>
          <option value="">{t('board.workFilter.anyPriority')}</option>
          {PRIORITY_LEVELS.map((priority) => <option key={priority} value={String(priority)}>{priorityLabel(priority)}</option>)}
          {/* Several levels, chosen on a phone and opened here by its address. */}
          {levels.length > 1 ? <option value={filters.priority}>{levels.map((level) => priorityLabel(level)).join(', ')}</option> : null}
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

/** The same filters on a phone: a chip that says how many are on, and a sheet with them (INV-1385). */
function PhoneWorkFilter({ filters, setFilter, clearFilters, hide = [] }: WorkFilterBarProps) {
  const t = useT();
  const shows = (field: WorkFilterField) => !hide.includes(field);
  const levels = priorityLevels(filters.priority);
  const count = KEYS.reduce((sum, key) => sum + (key === 'priority' ? levels.length : filters[key] ? 1 : 0), 0);
  return (
    <FilterSheetChip count={count} onClear={clearFilters}>
      {/* What is typed applies once the field is left: with Enter, or by pressing anything else. */}
      <TextInput
        type="search"
        aria-label={t('board.workFilter.text')}
        placeholder={t('board.workFilter.searchPlaceholder')}
        defaultValue={filters.q}
        key={filters.q}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        onBlur={(event) => {
          if (event.target.value.trim() !== filters.q) setFilter('q', event.target.value.trim());
        }}
      />
      {shows('type') ? (
        <ChoiceGroup
          title={t('issue.phone.type')}
          options={[...TYPES.map((type) => ({ value: type as WorkFilters['type'] & string, label: workTypeLabel(type) })), { value: 'untyped' as const, label: t('board.workFilter.noType') }]}
          value={filters.type}
          onChange={(value) => setFilter('type', value as WorkFilters['type'])}
        />
      ) : null}
      {shows('kind') ? (
        <ChoiceGroup title={t('graph.context.kind')} options={KINDS.map((kind) => ({ value: kind, label: kindLabel(kind) }))} value={filters.kind} onChange={(value) => setFilter('kind', value)} />
      ) : null}
      {shows('priority') ? (
        <ChipGroup title={t('board.sort.priority')} options={PRIORITY_LEVELS.map((level) => ({ value: level, label: priorityLabel(level) }))} chosen={levels} onChange={(chosen) => setFilter('priority', [...chosen].sort().join(','))} />
      ) : null}
      {shows('owner') ? (
        <ChoiceGroup
          title={t('graph.context.owner')}
          options={[{ value: 'me', label: t('board.workFilter.mine') }, { value: 'none', label: t('assignee.unassigned') }]}
          value={filters.owner}
          onChange={(value) => setFilter('owner', value)}
        />
      ) : null}
    </FilterSheetChip>
  );
}
