import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { usePhoneScreen } from '../lib/phone-screen';
import { IcoChevR } from './Icons';
import { PageBody, PageHeader } from './layout';
import { PhoneBarContext } from './layout/phone-bar';
import { LoadingState } from './status';

export interface SettingsNavGroup<Id extends string> {
  /** Group heading in the rail (sentence case); the first group may omit it. */
  label?: string | undefined;
  items: ReadonlyArray<{ id: Id; label: string }>;
}

export interface SettingsShellProps<Id extends string> {
  /** Accessible name of the section navigation. */
  navLabel: string;
  /**
   * Page title, e.g. "Settings": rendered as a PageHeader (the page's h1) above
   * rail and content. Omit it when the route draws its own header (team pages).
   */
  title?: string | undefined;
  /** The route's own header, in place of `title`. */
  header?: ReactNode | undefined;
  groups: ReadonlyArray<SettingsNavGroup<Id>>;
  active: Id;
  onSelect: (id: Id) => void;
  /**
   * What a phone shows (INV-1385): `null` is the list of sections, `loading` a section
   * not known yet, else the open one. A phone has one or the other on screen, never both.
   */
  phoneSection: Id | 'loading' | null;
  /** Whose settings these are, said beside a section's name on a phone: a team's key. */
  phoneScope?: string | undefined;
  /** From a section that was opened by its address, Back on a phone goes to the list. */
  onPhoneList: () => void;
  children: ReactNode;
}

/** On a phone the bar already says the section's name: its heading is not said again. */
const PhoneSectionContext = createContext<string | null>(null);

/**
 * The settings layout shared by workspace and team settings: an optional
 * PageHeader, then a 200px side rail of sections and a content column
 * (padding 24px var(--pad-x), max-width 760). On a phone, a list of sections,
 * each of which opens as a page of its own.
 */
export function SettingsShell<Id extends string>(props: SettingsShellProps<Id>) {
  const { navLabel, title, header, groups, active, onSelect, children } = props;
  if (usePhoneScreen()) return <PhoneSettings {...props} />;
  const shell = (
    <div className="settings-shell">
      <nav className="settings-shell__nav" aria-label={navLabel}>
        {groups.map((group, index) => (
          <div key={group.label ?? `group-${index}`} role="group" aria-label={group.label} className="settings-shell__group">
            {group.label ? <div className="settings-shell__group-label">{group.label}</div> : null}
            {group.items.map((item) => (
              <button
                key={item.id}
                type="button"
                className={['settings-shell__item', item.id === active ? 'is-active' : null].filter(Boolean).join(' ')}
                aria-current={item.id === active ? 'page' : undefined}
                onClick={() => onSelect(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div key={active} className="settings-shell__content">
        <div className="settings-shell__inner">{children}</div>
      </div>
    </div>
  );
  return (
    <div className="observation-page">
      {header ?? <PageHeader title={title} />}
      {shell}
    </div>
  );
}

function PhoneSettings<Id extends string>({ navLabel, title, header, groups, phoneSection, phoneScope, onPhoneList, onSelect, children }: SettingsShellProps<Id>) {
  const navigate = useNavigate();
  const phone = useContext(PhoneBarContext);
  const bar = useMemo(() => (phone ? {
    ...phone,
    goBack: () => {
      if ((window.history.state as { idx?: number } | null)?.idx) void navigate(-1);
      else onPhoneList();
    },
  } : null), [phone, navigate, onPhoneList]);
  if (phoneSection) {
    const name = groups.flatMap(({ items }) => items).find(({ id }) => id === phoneSection)?.label ?? title ?? navLabel;
    return (
      <PhoneBarContext value={bar}>
        <div className="observation-page">
          <PageHeader crumbs={phoneScope ? <span className="mono team-page__key">{phoneScope}</span> : undefined} title={name} />
          <PageBody className="settings-page">
            <PhoneSectionContext value={name}>{phoneSection === 'loading' ? <LoadingState /> : children}</PhoneSectionContext>
          </PageBody>
        </div>
      </PhoneBarContext>
    );
  }
  return (
    <div className="observation-page">
      {header ?? <PageHeader title={title} />}
      <PageBody width="narrow">
        <nav aria-label={navLabel}>
          {groups.map((group, index) => (
            <section key={group.label ?? `group-${index}`} className="more-page__section" aria-label={group.label}>
              {group.label ? <h2>{group.label}</h2> : null}
              <ul className="more-page__list">
                {group.items.map((item) => (
                  <li key={item.id}>
                    <button type="button" className="more-page__row" onClick={() => onSelect(item.id)}>
                      <span className="more-page__name">{item.label}</span>
                      <IcoChevR size={18} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>
      </PageBody>
    </div>
  );
}

export interface SettingsSectionHeaderProps {
  title: ReactNode;
  children?: ReactNode | undefined;
  /** The section's one action (its "New …" button), on the right of the heading. */
  actions?: ReactNode | undefined;
}

/**
 * The heading and one-paragraph intro at the top of a settings section, with
 * the section's own action on the right: it stays in reach however long the
 * section's table grows.
 */
export function SettingsSectionHeader({ title, children, actions }: SettingsSectionHeaderProps) {
  const section = useContext(PhoneSectionContext);
  // "Workflow states — Involute" under a bar that says "Workflow states".
  const saidByBar = section !== null && typeof title === 'string' && title.startsWith(section);
  if (saidByBar && !children && !actions) return null;
  return (
    <div className="settings-section__head">
      <div className="settings-section__heading">
        {saidByBar ? null : <h2 className="settings-section__title">{title}</h2>}
        {children ? <p className="settings-section__sub">{children}</p> : null}
      </div>
      {actions ? <div className="settings-section__actions">{actions}</div> : null}
    </div>
  );
}
