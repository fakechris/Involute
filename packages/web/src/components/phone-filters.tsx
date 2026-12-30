import { useMemo, useState, type ReactNode } from 'react';

import { readStoredTeamKey } from '../board/utils';
import { useT } from '../i18n';
import { TextInput } from './controls';
import { DialogShell } from './DialogShell';
import { IcoChevD, IcoFilter, IcoProject } from './Icons';
import { OPTIONS_TO_SEARCH, OverScreen, SheetOption } from './PhoneSheet';
import { Btn } from './Primitives';
import type { AvailableProject, ProjectFilterExtraOption } from './ProjectFilterCombobox';
import { pickPinnedProjects, projectMatches, readProjectRecents, recordProjectRecent, shortProjectName } from './project-recents';

/**
 * How a phone narrows a list (INV-1385): a few chips above it, each of which
 * opens a sheet from the bottom, in place of rows of pills and selects.
 */

export function PhoneChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="phone-chip" aria-pressed={on} onClick={onClick}>{children}</button>;
}

/** One group of a filter sheet, several of which can be on. */
export function ChipGroup<T extends string | number>({ title, options, chosen, onChange }: { title: string; options: ReadonlyArray<{ value: T; label: string }>; chosen: readonly T[]; onChange: (chosen: T[]) => void }) {
  return (
    <section className="phone-sheet__group" role="group" aria-label={title}>
      <h3>{title}</h3>
      <div className="phone-sheet__chips">
        {options.map(({ value, label }) => (
          <PhoneChip key={value} on={chosen.includes(value)} onClick={() => onChange(chosen.includes(value) ? chosen.filter((entry) => entry !== value) : [...chosen, value])}>{label}</PhoneChip>
        ))}
      </div>
    </section>
  );
}

/** One group of a filter sheet, one of which is on: pressing it again takes it off (`''`). */
export function ChoiceGroup<T extends string>({ title, options, value, onChange }: { title: string; options: ReadonlyArray<{ value: T; label: string }>; value: T | ''; onChange: (value: T | '') => void }) {
  return <ChipGroup title={title} options={options} chosen={value ? [value] : []} onChange={(chosen) => onChange(chosen.find((entry) => entry !== value) ?? '')} />;
}

/** "Filter 2": the chip, and the sheet with what it holds. What is picked applies at once. */
export function FilterSheetChip({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        className={`phone-chip${count > 0 ? ' phone-chip--on' : ''}`}
        aria-haspopup="dialog"
        aria-label={count > 0 ? t('board.phone.filterOn', { count }) : undefined}
        onClick={() => setOpen(true)}
      >
        <IcoFilter size={16} />
        {t('board.page.filter')}{count > 0 ? ` ${count}` : ''}
      </button>
      {open ? (
        <OverScreen><DialogShell
          variant="sheet"
          title={t('board.page.filter')}
          onClose={close}
          footer={(
            <>
              <Btn variant="subtle" size="md" disabled={count === 0} onClick={onClear}>{t('common.clear')}</Btn>
              <Btn variant="accent" size="md" onClick={close}>{t('board.phone.showResults')}</Btn>
            </>
          )}
        >
          {children}
        </DialogShell></OverScreen>
      ) : null}
    </>
  );
}

/** Every project, the ones used last (or with the most work) first. */
export function ProjectSheet({ projects, projectKey, total, extras = [], onPick, onClose }: {
  projects: readonly AvailableProject[];
  projectKey: string | null;
  /** Beside "All projects"; left out when the page does not know it. */
  total?: number | undefined;
  /** Scopes that are not projects, e.g. "No repository". */
  extras?: ReadonlyArray<ProjectFilterExtraOption> | undefined;
  onPick: (project: AvailableProject | ProjectFilterExtraOption | null) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [search, setSearch] = useState('');
  const team = readStoredTeamKey();
  // The ones used last (or with the most work) first, then the rest by name.
  const ordered = useMemo(() => {
    const pinned = pickPinnedProjects(projects, readProjectRecents(team));
    return [...pinned, ...projects.filter((project) => !pinned.includes(project))];
  }, [projects, team]);
  const needle = search.trim().toLowerCase();
  const shown = needle
    ? ordered.filter((project) => [project.name, project.identifier, project.title ?? ''].some((text) => text.toLowerCase().includes(needle)))
    : ordered;
  const extraChosen = extras.some((option) => option.key === projectKey);

  return (
    <DialogShell variant="sheet" title={t('board.phone.pickProject')} onClose={onClose}>
      {projects.length >= OPTIONS_TO_SEARCH ? (
        <TextInput
          type="search"
          aria-label={t('board.projectFilter.placeholder')}
          placeholder={t('board.projectFilter.placeholder')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      ) : null}
      <ul className="phone-sheet__options">
        {needle ? null : (
          <>
            <li><SheetOption chosen={!projectKey} count={total} onClick={() => onPick(null)}>{t('board.projectFilter.allProjectsLower')}</SheetOption></li>
            {extras.map((option) => (
              <li key={option.key}>
                <SheetOption chosen={option.key === projectKey} count={option.count} onClick={() => onPick(option)}>{option.labelKey ? t(option.labelKey) : option.label}</SheetOption>
              </li>
            ))}
          </>
        )}
        {shown.map((project) => (
          <li key={project.key}>
            <SheetOption
              icon={<IcoProject size={18} />}
              chosen={!extraChosen && projectMatches(project, projectKey)}
              count={project.issueCount}
              onClick={() => { recordProjectRecent(team, project.key); onPick(project); }}
            >
              {project.name}
            </SheetOption>
          </li>
        ))}
        {shown.length === 0 && (needle || projects.length === 0) ? <li className="phone-sheet__none">{t('board.projectFilter.noMatch')}</li> : null}
      </ul>
    </DialogShell>
  );
}

/** The project a list is about: a chip with its name, which opens the project sheet. */
export function PhoneProjectFilter({ projects, projectKey, total, extras, onPick }: Omit<Parameters<typeof ProjectSheet>[0], 'onClose'>) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const extra = extras?.find((option) => option.key === projectKey);
  const project = projectKey && !extra ? projects.find((candidate) => projectMatches(candidate, projectKey)) : undefined;
  const name = extra ? (extra.labelKey ? t(extra.labelKey) : extra.label ?? '') : projectKey ? shortProjectName(project?.name ?? projectKey) : null;
  return (
    <>
      <button type="button" className={`phone-chip${name ? ' phone-chip--on' : ''}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="phone-chip__name">{name ?? t('board.projectFilter.allProjectsLower')}</span>
        <IcoChevD size={16} />
      </button>
      {open ? (
        <OverScreen>
          <ProjectSheet projects={projects} projectKey={projectKey} total={total} extras={extras} onPick={(picked) => { setOpen(false); onPick(picked); }} onClose={() => setOpen(false)} />
        </OverScreen>
      ) : null}
    </>
  );
}
