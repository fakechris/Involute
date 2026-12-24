import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { useT } from '../../i18n';
import { Btn } from '../Primitives';

/**
 * State displays (docs/design-system.md §3 rule 7, INV-1314): one empty state,
 * one loading line, one inline error, one stat tile, one segmented control and
 * one bulk action bar. Styles: styles/layout.css. Badge (INV-1315): styles/content.css.
 */

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger';

export interface BadgeProps {
  children: ReactNode;
  /** neutral (default): hairline chip; the others tint text and border. */
  tone?: BadgeTone | undefined;
  /** Monospace: team keys, severities, identifiers. */
  mono?: boolean | undefined;
  title?: string | undefined;
  /** Makes the chip a button (e.g. "contract change proposed" opens the contract). */
  onClick?: (() => void) | undefined;
}

/**
 * The one small chip for a kind, state, team key or flag (docs/design-system.md
 * §3 rule 7). Never wraps, never shrinks.
 */
export function Badge({ children, tone = 'neutral', mono = false, title, onClick }: BadgeProps) {
  const className = ['badge', tone === 'neutral' ? null : `badge--${tone}`, mono ? 'badge--mono' : null, onClick ? 'badge--action' : null]
    .filter(Boolean)
    .join(' ');
  if (onClick) {
    return (
      <button type="button" className={className} title={title} onClick={onClick}>
        {children}
      </button>
    );
  }
  return (
    <span className={className} title={title}>
      {children}
    </span>
  );
}

export interface EmptyStateProps {
  /** Glyph in a 40px tile above the title (block size only). */
  icon?: ReactNode | undefined;
  title: ReactNode;
  body?: ReactNode | undefined;
  /** A button or link under the body. */
  action?: ReactNode | undefined;
  /** `block`: centred panel for an empty page. `inline`: one dim line inside a section. */
  size?: 'block' | 'inline' | undefined;
}

export function EmptyState({ icon, title, body, action, size = 'block' }: EmptyStateProps) {
  if (size === 'inline') {
    return (
      <div className="empty-state empty-state--inline">
        <p className="empty-state__title">{title}</p>
        {body ? <p className="empty-state__body">{body}</p> : null}
        {action ? <div className="empty-state__action">{action}</div> : null}
      </div>
    );
  }
  return (
    <div className="empty-state">
      {icon ? <div className="empty-state__icon" aria-hidden="true">{icon}</div> : null}
      <h3 className="empty-state__title">{title}</h3>
      {body ? <p className="empty-state__body">{body}</p> : null}
      {action ? <div className="empty-state__action">{action}</div> : null}
    </div>
  );
}

export function QueryErrorState({ title, onRetry }: { title: string; onRetry: () => Promise<unknown> }) {
  const t = useT();
  return (
    <EmptyState
      title={title}
      body={<span role="alert">{t('common.requestFailedRetry')}</span>}
      action={<Btn variant="subtle" onClick={() => void onRetry().catch(() => undefined)}>{t('common.retry')}</Btn>}
    />
  );
}

/** One dim line saying what is loading; announced politely. */
export function LoadingState({ children }: { children?: ReactNode }) {
  const t = useT();
  return (
    <p className="loading-state" aria-live="polite">
      {children ?? t('common.loading')}
    </p>
  );
}

export interface InlineErrorProps {
  children: ReactNode;
  /** `alert` (default) announces it; `none` for errors already announced elsewhere. */
  role?: 'alert' | 'none' | undefined;
  /** `block` adds a tinted box for page-level failures. */
  variant?: 'text' | 'block' | undefined;
}

export function InlineError({ children, role = 'alert', variant = 'text' }: InlineErrorProps) {
  return (
    <p className={variant === 'block' ? 'inline-error inline-error--block' : 'inline-error'} role={role === 'alert' ? 'alert' : undefined}>
      {children}
    </p>
  );
}

export interface StatTileProps {
  label: ReactNode;
  value: ReactNode;
  /** Colours the value: alert (danger), warn, success; default is --fg. */
  tone?: 'default' | 'alert' | 'warn' | 'success' | undefined;
  /** Makes the tile a link. */
  to?: string | undefined;
  title?: string | undefined;
  /** Extra line under the label. */
  detail?: ReactNode | undefined;
}

export function StatTile({ label, value, tone = 'default', to, title, detail }: StatTileProps) {
  const className = tone === 'default' ? 'stat-tile' : `stat-tile stat-tile--${tone}`;
  const content = (
    <>
      <span className="stat-tile__value">{value}</span>
      <span className="stat-tile__label">{label}</span>
      {detail ? <span className="stat-tile__detail">{detail}</span> : null}
    </>
  );
  if (to) {
    return <Link to={to} className={className} title={title}>{content}</Link>;
  }
  return <div className={className} title={title}>{content}</div>;
}

/** A responsive row of StatTiles. */
export function StatRow({ children, 'aria-label': ariaLabel }: { children: ReactNode; 'aria-label'?: string | undefined }) {
  return <div className="stat-row" aria-label={ariaLabel} role={ariaLabel ? 'group' : undefined}>{children}</div>;
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode | undefined;
  /** Accessible name when the label alone is ambiguous. */
  'aria-label'?: string | undefined;
  title?: string | undefined;
}

export interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  'aria-label': string;
  /**
   * `buttons` (default): a group of toggle buttons (aria-pressed).
   * `tabs`: a tablist (aria-selected), for switches that swap the whole view.
   */
  semantics?: 'buttons' | 'tabs' | undefined;
}

export function SegmentedControl<T extends string>({ options, value, onChange, 'aria-label': ariaLabel, semantics = 'buttons' }: SegmentedControlProps<T>) {
  const tabs = semantics === 'tabs';
  return (
    <div className="segmented" role={tabs ? 'tablist' : 'group'} aria-label={ariaLabel}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role={tabs ? 'tab' : undefined}
            aria-selected={tabs ? active : undefined}
            aria-pressed={tabs ? undefined : active}
            aria-label={option['aria-label']}
            title={option.title}
            className={active ? 'segmented__option is-active' : 'segmented__option'}
            onClick={() => onChange(option.value)}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export interface BulkActionBarProps {
  /** Number of selected items; the bar is hidden at 0. */
  count: number;
  /** After the count; without it the count reads "3 selected". */
  noun?: string | undefined;
  onSelectAll?: (() => void) | undefined;
  /** "Select all" unless the page says otherwise. */
  selectAllLabel?: string | undefined;
  /** Disables Select all (everything already selected, or loading). */
  selectAllDisabled?: boolean | undefined;
  onClear: () => void;
  /** "Clear" unless the page says otherwise. */
  clearLabel?: string | undefined;
  /** Status line under the actions (result of the last batch, an error). */
  status?: ReactNode | undefined;
  /** "Bulk actions" unless the page says otherwise. */
  'aria-label'?: string | undefined;
  /** The batch actions, right of the count. */
  children?: ReactNode;
}

/**
 * The one bulk bar: sticky at the bottom of PageBody, raised surface, hairline
 * border, --shadow-md, no blur. Count, Select all / Clear, then the actions.
 * Its own words come from the language the app shows (INV-3479).
 */
export function BulkActionBar({
  count,
  noun,
  onSelectAll,
  selectAllLabel,
  selectAllDisabled,
  onClear,
  clearLabel,
  status,
  'aria-label': ariaLabel,
  children,
}: BulkActionBarProps) {
  const t = useT();
  if (count <= 0) return null;
  return (
    <section className="bulk-action-bar" aria-label={ariaLabel ?? t('common.bulkActions')}>
      <div className="bulk-action-bar__row">
        <strong className="bulk-action-bar__count">
          {noun ? t('common.selectedCountNamed', { count, noun }) : t.plural('common.selectedCount', count)}
        </strong>
        {onSelectAll ? (
          <Btn variant="subtle" onClick={onSelectAll} disabled={selectAllDisabled}>{selectAllLabel ?? t('common.selectAll')}</Btn>
        ) : null}
        <Btn variant="ghost" onClick={onClear}>{clearLabel ?? t('common.clear')}</Btn>
        {children ? <div className="bulk-action-bar__actions">{children}</div> : null}
      </div>
      {status ? <div className="bulk-action-bar__status">{status}</div> : null}
    </section>
  );
}
