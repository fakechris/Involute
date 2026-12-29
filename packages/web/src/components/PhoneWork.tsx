import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import type { IssueSummary, UserSummary, WorkflowStateSummary } from '../board/types';
import { severityLabel } from '../board/severity';
import { readStoredTeamKey } from '../board/utils';
import { formatNumber, kindLabel, priorityLabel, stateLabel, useT, workTypeLabel } from '../i18n';
import { PRIORITY_LEVELS } from '../work/work-filters';
import { TextInput } from './controls';
import { DialogShell } from './DialogShell';
import { IcoCheck, IcoChevD, IcoFilter, IcoProject } from './Icons';
import { PageBody, PageHeader } from './layout';
import { useIssueHref } from './list';
import { Avatar, Btn, PriorityIcon } from './Primitives';
import { ProjectBadge, projectShortName } from './ProjectBadge';
import type { AvailableProject } from './ProjectFilterCombobox';
import { pickPinnedProjects, projectMatches, readProjectRecents, recordProjectRecent } from './project-recents';
import { EmptyState, LoadingState } from './status';
import { StatusIcon } from './StatusIcon';

/** From this many projects on, the sheet that picks one can be searched. */
const PROJECTS_TO_SEARCH = 9;

export interface PhoneWorkStatus {
  state: WorkflowStateSummary;
  /** How many issues it has under the filter, loaded or not. */
  count: number;
}

export interface PhoneWorkProps {
  /** Shown before the project's name when the person has several teams. */
  teamKey?: string | undefined;
  loading: boolean;
  /** A new filter's answer is on its way; what is shown belongs to the last one. */
  busy: boolean;
  /** Said in place of the list: there is no team yet. */
  empty?: ReactNode | undefined;
  notices?: ReactNode | undefined;

  projects: readonly AvailableProject[];
  projectKey: string | null;
  projectTotal: number;
  onProject: (projectKey: string | null) => void;

  mine: boolean;
  onMine: () => void;
  bugs: boolean;
  onBugs: () => void;
  priorities: readonly number[];
  onPriorities: (levels: number[]) => void;
  /** User ids, and `unassigned`. */
  assignees: readonly string[];
  onAssignees: (ids: string[]) => void;
  /** Clears what the filter sheet holds; "Assigned to me" stays. */
  onClearChosen: () => void;
  users: readonly UserSummary[];
  /** Filters a phone has no control for, set by a link, a saved view or a computer: shown, and removable. */
  otherFilters?: ReactNode | undefined;
  filtered: boolean;
  onClear: () => void;

  statuses: readonly PhoneWorkStatus[];
  statusId: string | null;
  onStatus: (stateId: string) => void;
  /** The chosen status's issues, in the order they are shown. */
  issues: readonly IssueSummary[];
  unloaded: number;
  loadingMore: boolean;
  onLoadMore: () => void;
  onOpen: (issue: IssueSummary) => void;
  /** Absent when the person may only read this team. */
  onChangeStatus?: ((issue: IssueSummary, stateId: string) => void) | undefined;
}

type Sheet = { kind: 'project' } | { kind: 'filter' } | { kind: 'status'; issue: IssueSummary };

/** Urgent first, none last; the same priority keeps the board's order. */
export function byPriority(left: { priority: number }, right: { priority: number }): number {
  return (left.priority || Infinity) - (right.priority || Infinity) || 0;
}

/**
 * The Work page of a phone (INV-1385): one status at a time, in place of the
 * columns of the board, the backlog table and My Issues. What changes the list
 * (project, filter, status) opens from the bottom of the screen.
 */
export function PhoneWork(props: PhoneWorkProps) {
  const { teamKey, loading, busy, empty, notices, projects, projectKey, mine, bugs, priorities, assignees, statuses, statusId, issues, unloaded } = props;
  const t = useT();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const close = () => setSheet(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  // Another status starts at its top, and its name is in view on the strip.
  const shownStatus = useRef(statusId);
  useEffect(() => {
    barRef.current?.querySelector('[data-current]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    if (shownStatus.current !== statusId) barRef.current?.closest('.page-body')?.scrollTo?.({ top: 0 });
    shownStatus.current = statusId;
  }, [statusId, loading]);

  // An issue whose status changed leaves the list, and took the focus with it.
  const hadSheet = useRef(false);
  useEffect(() => {
    if (hadSheet.current && !sheet && document.activeElement === document.body) listRef.current?.focus({ preventScroll: true });
    hadSheet.current = Boolean(sheet);
  }, [sheet]);

  const projectName = (key: string) => {
    if (key === '__none__') return t('common.empty.noRepository');
    const project = projects.find((candidate) => projectMatches(candidate, key));
    // Only a repository has an owner to leave out; a project without one goes by its title.
    return project && project.name !== project.key ? project.name : projectShortName(key);
  };
  const chosenFilters = priorities.length + (mine ? 0 : assignees.length);
  const total = statuses.reduce((sum, status) => sum + status.count, 0);
  const current = statuses.find((status) => status.state.id === statusId)?.state;

  return (
    <>
      <PageHeader
        crumbs={teamKey ? <span className="mono page-header__crumb-key">{teamKey}</span> : undefined}
        title={(
          <button type="button" className="phone-work__project" aria-haspopup="dialog" onClick={() => setSheet({ kind: 'project' })}>
            <span>{projectKey ? projectName(projectKey) : t('board.projectFilter.allProjectsLower')}</span>
            <IcoChevD size={18} />
          </button>
        )}
      />
      {notices}
      <PageBody width="full" padding="none">
        {loading ? <LoadingState>{t('board.page.loading')}</LoadingState> : empty ?? (
          <>
            <div className="phone-work__bar" ref={barRef}>
              <div className="phone-work__chips" role="group" aria-label={t('board.workFilter.group')}>
                <button
                  type="button"
                  className={`phone-chip${chosenFilters > 0 ? ' phone-chip--on' : ''}`}
                  aria-haspopup="dialog"
                  aria-label={chosenFilters > 0 ? t('board.phone.filterOn', { count: chosenFilters }) : undefined}
                  onClick={() => setSheet({ kind: 'filter' })}
                >
                  <IcoFilter size={16} />
                  {t('board.page.filter')}{chosenFilters > 0 ? ` ${chosenFilters}` : ''}
                </button>
                <Chip on={mine} onClick={props.onMine}>{t('board.phone.mine')}</Chip>
                <Chip on={bugs} onClick={props.onBugs}>{t('board.phone.bugs')}</Chip>
                {props.otherFilters}
                {props.filtered ? <button type="button" className="phone-chip phone-chip--plain" onClick={props.onClear}>{t('common.clear')}</button> : null}
              </div>
              <div className="phone-work__statuses" role="group" aria-label={t('board.sort.status')}>
                {statuses.map(({ state, count }) => (
                  <button
                    key={state.id}
                    type="button"
                    className="phone-work__tab"
                    aria-pressed={state.id === statusId}
                    data-current={state.id === statusId ? '' : undefined}
                    data-state-id={state.id}
                    onClick={() => props.onStatus(state.id)}
                  >
                    {stateLabel(state)} <span className="phone-work__count">{formatNumber(count)}</span>
                  </button>
                ))}
              </div>
            </div>
            <ul className="phone-work__list" ref={listRef} tabIndex={-1} aria-label={current ? stateLabel(current) : undefined} aria-busy={busy || undefined}>
              {issues.map((issue) => (
                <PhoneWorkRow
                  key={issue.id}
                  issue={issue}
                  showProject={!projectKey}
                  onOpen={() => props.onOpen(issue)}
                  onStatus={props.onChangeStatus ? () => setSheet({ kind: 'status', issue }) : undefined}
                />
              ))}
            </ul>
            {issues.length === 0 && unloaded === 0 ? (
              <EmptyState
                title={t('board.phone.emptyTitle')}
                body={props.filtered ? t('board.phone.emptyFiltered') : undefined}
                action={props.filtered ? <Btn variant="subtle" onClick={props.onClear}>{t('common.clear')}</Btn> : undefined}
              />
            ) : null}
            {unloaded > 0 ? (
              <div className="phone-work__more" role="note">
                <span>{t('board.column.moreNotLoaded', { count: unloaded })}</span>
                <Btn variant="subtle" disabled={props.loadingMore} onClick={props.onLoadMore}>{props.loadingMore ? t('common.loading') : t('board.loadMore')}</Btn>
              </div>
            ) : null}
          </>
        )}
      </PageBody>

      {sheet?.kind === 'project' ? (
        <ProjectSheet
          projects={projects}
          projectKey={projectKey}
          total={props.projectTotal}
          onPick={(key) => { props.onProject(key); close(); }}
          onClose={close}
        />
      ) : null}
      {sheet?.kind === 'filter' ? (
        <DialogShell
          variant="sheet"
          title={t('board.page.filter')}
          onClose={close}
          footer={(
            <>
              <Btn variant="subtle" size="md" disabled={chosenFilters === 0} onClick={props.onClearChosen}>{t('common.clear')}</Btn>
              <Btn variant="accent" size="md" onClick={close}>{t.plural('board.phone.show', total)}</Btn>
            </>
          )}
        >
          <ChipGroup
            title={t('board.sort.priority')}
            options={PRIORITY_LEVELS.map((level) => ({ value: level, label: priorityLabel(level) }))}
            chosen={priorities}
            onChange={props.onPriorities}
          />
          <ChipGroup
            title={t('assignee.label')}
            options={[
              ...props.users.map((user) => ({ value: user.id, label: user.name ?? user.email ?? user.id })),
              { value: 'unassigned', label: t('assignee.unassigned') },
            ]}
            chosen={assignees}
            onChange={props.onAssignees}
          />
        </DialogShell>
      ) : null}
      {sheet?.kind === 'status' ? (
        <DialogShell variant="sheet" title={t('board.quickPicker.state')} eyebrow={<><span className="mono">{sheet.issue.identifier}</span> {sheet.issue.title}</>} onClose={close}>
          <ul className="phone-sheet__options">
            {statuses.map(({ state }) => (
              <li key={state.id}>
                <SheetOption
                  icon={<StatusIcon stateName={state.name} stateType={state.type} size={18} />}
                  chosen={state.id === sheet.issue.state.id}
                  onClick={() => { close(); props.onChangeStatus?.(sheet.issue, state.id); }}
                >
                  {stateLabel(state)}
                </SheetOption>
              </li>
            ))}
          </ul>
        </DialogShell>
      ) : null}
    </>
  );
}

function PhoneWorkRow({ issue, showProject, onOpen, onStatus }: { issue: IssueSummary; showProject: boolean; onOpen: () => void; onStatus?: (() => void) | undefined }) {
  const t = useT();
  const status = <StatusIcon stateName={issue.state.name} stateType={issue.state.type} size={20} />;
  const issueHref = useIssueHref();
  // A plain tap opens the drawer; a new tab and the browser's own menu get the issue's page.
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpen();
  };
  const isBug = issue.labels.nodes.some((label) => label.name.toLowerCase() === 'bug');
  const blockers = issue.openBlockers ?? [];
  return (
    <li className="phone-work__row" data-issue-identifier={issue.identifier}>
      {onStatus ? (
        <button
          type="button"
          className="phone-work__status"
          aria-haspopup="dialog"
          aria-label={t('board.phone.changeStatus', { status: stateLabel(issue.state), identifier: issue.identifier })}
          onClick={onStatus}
        >
          {status}
        </button>
      ) : <span className="phone-work__status">{status}</span>}
      <Link className="phone-work__open" to={issueHref(issue, 'page')} onClick={open}>
        <span className="phone-work__text">
          <span className="phone-work__title">{issue.title}</span>
          <span className="phone-work__meta">
            {issue.priority > 0 ? (
              <span className="phone-work__priority" role="img" aria-label={t('board.card.priorityLabel', { priority: priorityLabel(issue.priority) })}><PriorityIcon level={issue.priority} size={16} /></span>
            ) : null}
            <span className="mono">{issue.identifier}</span>
            {issue.kind && issue.kind !== 'ISSUE' ? <span>{kindLabel(issue.kind)}</span> : null}
            {showProject ? <ProjectBadge repository={issue.repository} name={issue.workProject?.title} className="phone-work__project-name" /> : null}
            {isBug ? <span className="phone-work__alert">{workTypeLabel('bug')}{issue.severity ? ` ${severityLabel(issue.severity)}` : ''}</span> : null}
            {blockers.length > 0 ? <span className="phone-work__alert">{t('board.card.blocked')}</span> : null}
          </span>
        </span>
        {issue.assignee ? (
          <span role="img" aria-label={issue.assignee.name ?? issue.assignee.email ?? undefined}><Avatar user={{ name: issue.assignee.name ?? issue.assignee.email ?? undefined }} size={32} /></span>
        ) : null}
      </Link>
    </li>
  );
}

function ProjectSheet({ projects, projectKey, total, onPick, onClose }: Pick<PhoneWorkProps, 'projects' | 'projectKey'> & { total: number; onPick: (key: string | null) => void; onClose: () => void }) {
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

  return (
    <DialogShell variant="sheet" title={t('board.phone.pickProject')} onClose={onClose}>
      {projects.length >= PROJECTS_TO_SEARCH ? (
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
          <li><SheetOption chosen={!projectKey} count={total} onClick={() => onPick(null)}>{t('board.projectFilter.allProjectsLower')}</SheetOption></li>
        )}
        {shown.map((project) => (
          <li key={project.key}>
            <SheetOption
              icon={<IcoProject size={18} />}
              chosen={projectMatches(project, projectKey)}
              count={project.issueCount}
              onClick={() => { recordProjectRecent(team, project.key); onPick(project.key); }}
            >
              {project.name}
            </SheetOption>
          </li>
        ))}
        {shown.length === 0 ? <li className="phone-sheet__none">{t('board.projectFilter.noMatch')}</li> : null}
      </ul>
    </DialogShell>
  );
}

function SheetOption({ icon, chosen, count, onClick, children }: { icon?: ReactNode; chosen: boolean; count?: number; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="phone-sheet__option" aria-pressed={chosen} onClick={onClick}>
      {icon}
      <span className="phone-sheet__name">{children}</span>
      {count === undefined ? null : <span className="phone-sheet__count">{formatNumber(count)}</span>}
      {chosen ? <IcoCheck size={18} /> : null}
    </button>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="phone-chip" aria-pressed={on} onClick={onClick}>{children}</button>;
}

function ChipGroup<T extends string | number>({ title, options, chosen, onChange }: { title: string; options: ReadonlyArray<{ value: T; label: string }>; chosen: readonly T[]; onChange: (chosen: T[]) => void }) {
  return (
    <section className="phone-sheet__group" role="group" aria-label={title}>
      <h3>{title}</h3>
      <div className="phone-sheet__chips">
        {options.map(({ value, label }) => (
          <Chip key={value} on={chosen.includes(value)} onClick={() => onChange(chosen.includes(value) ? chosen.filter((entry) => entry !== value) : [...chosen, value])}>{label}</Chip>
        ))}
      </div>
    </section>
  );
}
