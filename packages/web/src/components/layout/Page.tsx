import { useContext, type ReactNode } from 'react';

import { useT } from '../../i18n';
import { IcoChevL, IcoSearch } from '../Icons';
import { Btn } from '../Primitives';
import { PhoneBarContext } from './phone-bar';

/**
 * The one page skeleton (docs/design-system.md §3 rule 1, INV-1314):
 * PageHeader, an optional PageToolbar, then PageBody. Styles: styles/layout.css.
 */

export interface PageHeaderProps {
  /** Leading glyph before the title (14px, --fg-dim). */
  icon?: ReactNode | undefined;
  /** Rendered as the page's h1. */
  title: ReactNode;
  /** A number (or short node) beside the title, mono and dim. */
  count?: ReactNode | undefined;
  /** One line of dim text after the title / count; ellipsised when short of room. */
  hint?: ReactNode | undefined;
  /** The page's own way back (link or button), placed before the icon. */
  back?: ReactNode | undefined;
  /** Where the page is (team, breadcrumb), in the same place. It is not a way back, so a phone adds one. */
  crumbs?: ReactNode | undefined;
  /** Right-aligned controls (buttons, selects). */
  actions?: ReactNode | undefined;
  /** On a phone, a search field in place of the title and the bar's own search button; the title is read out only. */
  phoneField?: ReactNode | undefined;
}

/** 44px bar: [back | crumbs] [icon] title [count] [hint] … [actions]. A phone adds back and search. */
export function PageHeader({ icon, title, count, hint, back, crumbs, actions, phoneField }: PageHeaderProps) {
  const t = useT();
  const phone = useContext(PhoneBarContext);
  if (phone && phoneField) {
    return (
      <header className="page-header page-header--field">
        {phone.goBack ? <Btn className="page-header__phone-back" icon={<IcoChevL size={20} />} aria-label={t('shell.phone.back')} onClick={phone.goBack} /> : null}
        <h1 className="sr-only">{title}</h1>
        {phoneField}
      </header>
    );
  }
  return (
    <header className="page-header">
      {phone?.goBack && !back ? (
        <Btn className="page-header__phone-back" icon={<IcoChevL size={20} />} aria-label={t('shell.phone.back')} onClick={phone.goBack} />
      ) : null}
      {back || crumbs ? <div className="page-header__back">{back}{crumbs}</div> : null}
      {icon ? <span className="page-header__icon" aria-hidden="true">{icon}</span> : null}
      <h1 className="page-header__title">{title}</h1>
      {count !== undefined && count !== null && count !== false ? (
        <span className="page-header__count mono">{count}</span>
      ) : null}
      {hint ? <span className="page-header__hint">{hint}</span> : null}
      {actions ? <div className="page-header__actions">{actions}</div> : null}
      {phone?.openSearch ? (
        <Btn className="page-header__phone-search" icon={<IcoSearch size={20} />} aria-label={t('shell.search.label')} onClick={phone.openSearch} />
      ) : null}
    </header>
  );
}

export interface PageToolbarProps {
  /** Project scope: `ProjectFilterCombobox` (with quick pills). Always first. */
  projects?: ReactNode | undefined;
  /** What narrows the list: `WorkFilterBar`, search, IQL, FilterMenus, chips. */
  filters?: ReactNode | undefined;
  /** How the list is shown: sort, saved views, view switch. Right-aligned on the last filter row. */
  view?: ReactNode | undefined;
  'aria-label'?: string | undefined;
}

/**
 * The filter strip under the header. Slots render in a fixed order —
 * projects → filters → view — on one `--pad-x` gutter, so every list page
 * lines its filters up the same way.
 */
export function PageToolbar({ projects, filters, view, 'aria-label': ariaLabel }: PageToolbarProps) {
  if (!projects && !filters && !view) return null;
  return (
    <section className="page-toolbar" aria-label={ariaLabel}>
      {projects ? <div className="page-toolbar__slot page-toolbar__projects">{projects}</div> : null}
      {filters ? <div className="page-toolbar__slot page-toolbar__filters">{filters}</div> : null}
      {view ? <div className="page-toolbar__slot page-toolbar__view">{view}</div> : null}
    </section>
  );
}

export type PageBodyWidth = 'narrow' | 'default' | 'wide' | 'full';

export interface PageBodyProps {
  /** Content column: narrow 640 | default 880 | wide 1100 | full. */
  width?: PageBodyWidth | undefined;
  /** `none` for surfaces that draw to the edges (kanban, tables, graph canvas). */
  padding?: 'default' | 'none' | undefined;
  /** Extra classes on the content column (page scopes such as `ops`). */
  className?: string | undefined;
  'aria-label'?: string | undefined;
  children?: ReactNode;
}

/** The scrolling region under the header: padding `20px var(--pad-x)`, one of four widths. */
export function PageBody({ width = 'default', padding = 'default', className, 'aria-label': ariaLabel, children }: PageBodyProps) {
  const outer = ['page-body', padding === 'none' ? 'page-body--flush' : null].filter(Boolean).join(' ');
  const inner = ['page-body__inner', `page-body__inner--${width}`, className].filter(Boolean).join(' ');
  return (
    <div className={outer} aria-label={ariaLabel}>
      <div className={inner}>{children}</div>
    </div>
  );
}
