import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import type { LabelSummary, TeamSummary, UserSummary } from '../board/types';
import { kindLabel, priorityLabel, stateLabel, useT, workTypeLabel } from '../i18n';
import { placementProjectKey, projectPlacement, type CreatePlacement, type PlaceableProject, type PlacementSource } from '../work/placement';
import type { CreatableKind } from './BoardCreateIssueDialog';
import { Checkbox, Field, TextArea } from './controls';
import { applicableValues, DialogFields, missingRequiredFields, useApplicableFields, type FieldValues } from './DialogFields';
import { DialogShell } from './DialogShell';
import { RestoredDraftNote } from './DraftNote';
import { IcoChevR, IcoProject } from './Icons';
import { assigneeChoices, personName, priorityChoices, stateChoices, typeLabels } from './phone-choices';
import { OptionSheet, type SheetChoice } from './PhoneSheet';
import { projectLevelKey, usePlacementOptions } from './PlacementPicker';
import { Avatar, Btn, PriorityIcon } from './Primitives';
import { RichTextEditor, type TextChange } from './RichTextEditor';
import { LoadingState, QueryErrorState } from './status';
import { StatusIcon } from './StatusIcon';
import { WorkReferenceText } from './WorkReference';

/** What a phone also chooses while creating; a computer sets it on the issue. Absent is the default. */
export interface CreateProperties {
  stateId?: string;
  priority?: number;
  assigneeId?: string;
  /** A Type label (Feature, Research…); an epic or a decision has none. */
  typeId?: string;
}

interface PhoneCreateProps {
  title: string;
  description: string;
  kind: CreatableKind;
  properties: CreateProperties;
  attributes: FieldValues;
  team: TeamSummary | null;
  teams: TeamSummary[];
  users: UserSummary[];
  viewerId: string | null;
  labels: LabelSummary[];
  projects: Array<PlaceableProject & { name: string }>;
  placement: CreatePlacement | null;
  placementSource: PlacementSource | null;
  createMore: boolean;
  saving: boolean;
  error: string | null;
  /** The page holds text left from the last time it was open. */
  restored: boolean;
  onStartEmpty: () => void;
  onTitle: (title: string) => void;
  onDescription: (change: TextChange) => void;
  onKind: (kind: CreatableKind) => void;
  onProperties: (properties: CreateProperties) => void;
  onAttributes: (values: FieldValues) => void;
  onTeam: (teamKey: string) => void;
  onPlacement: (placement: CreatePlacement | null) => void;
  onCreateMore: (value: boolean) => void;
  /** A bug is reported with its steps and priority, on a page of its own (INV-1132). */
  onReportBug: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
}

type Open = 'team' | 'project' | 'location' | 'state' | 'priority' | 'assignee' | 'type';

/** The states an issue can start in: one that is canceled needs a reason, and there is nothing to cancel yet. */
const startStates = (team: TeamSummary | null) => (team?.states.nodes ?? []).filter((state) => state.type !== 'CANCELED');

/** The state it starts in: the chosen one while the team has it, else the backlog. */
export function startState(team: TeamSummary | null, stateId: string | undefined) {
  const states = startStates(team);
  return states.find((state) => state.id === stateId) ?? states.find((state) => state.type === 'BACKLOG') ?? states[0];
}

/**
 * Creating an issue on a phone (INV-1385): the whole screen, with the title and
 * the description on top, every property a line that opens a sheet, and one
 * button at the bottom that says what is still missing when it is pressed.
 */
export function PhoneCreate(props: PhoneCreateProps) {
  const { title, description, kind, properties, attributes, team, teams, users, viewerId, labels, projects, placement, createMore, saving, error, onAttributes } = props;
  const t = useT();
  const [open, setOpen] = useState<Open | null>(null);
  // Said once the button was pressed, and gone as soon as it is there.
  const [asked, setAsked] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const locations = usePlacementOptions({ projects, value: placement, onChange: props.onPlacement, kind });
  const states = startStates(team);
  const state = startState(team, properties.stateId);
  const assignee = users.find((user) => user.id === properties.assigneeId);
  const types = typeLabels(labels);
  const type = types.find((label) => label.id === properties.typeId);
  const location = locations.containers.find((option) => option.id === placement?.parentId);

  const { definitions, loading: fieldsLoading } = useApplicableFields(team?.id, placement?.parentId, kind, type ? type.name.trim().toLowerCase() : null);
  // A change of type or place can drop a field: forget its value so it is not sent.
  useEffect(() => {
    if (fieldsLoading) return;
    const kept = applicableValues(definitions, attributes);
    if (Object.keys(kept).length !== Object.keys(attributes).length) onAttributes(kept);
  }, [definitions, fieldsLoading, attributes, onAttributes]);

  // Ready to type when it opens, and for the next one when one is created.
  useEffect(() => {
    if (!saving) titleRef.current?.focus();
  }, [saving]);

  const needed = [
    title.trim() ? null : t('board.create.titleLabel'),
    placement ? null : kindLabel('PROJECT'),
    ...missingRequiredFields(definitions, applicableValues(definitions, attributes)),
  ].filter((name): name is string => name !== null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (needed.length > 0) {
      setAsked(true);
      if (!title.trim()) titleRef.current?.focus();
      return;
    }
    setAsked(false);
    props.onSubmit(event);
  }

  const row = (name: Open, label: ReactNode, value: string, icon?: ReactNode, chosen = true) => (
    <li key={name}>
      <button type="button" className="phone-create__row" aria-haspopup="dialog" disabled={saving} onClick={() => setOpen(name)}>
        <span className="phone-create__name">{label}</span>
        <span className={chosen ? 'phone-create__value' : 'phone-create__value phone-create__value--none'}>
          {icon ? <span className="phone-sheet__icon" aria-hidden="true">{icon}</span> : null}
          <span>{value}</span>
        </span>
        <IcoChevR size={16} />
      </button>
    </li>
  );
  const set = (patch: CreateProperties) => props.onProperties({ ...properties, ...patch });
  const without = (key: keyof CreateProperties) => {
    const { [key]: _dropped, ...rest } = properties;
    return rest;
  };
  const chooseType = (next: CreatableKind, typeId?: string) => {
    if (next !== kind) props.onKind(next);
    props.onProperties(typeId ? { ...properties, typeId } : without('typeId'));
  };
  const typeChoices: SheetChoice[] = [
    { key: 'none', label: t('board.workFilter.noType'), chosen: kind === 'ISSUE' && !type, onPick: () => chooseType('ISSUE') },
    { key: 'bug', label: t('board.create.bugOption'), chosen: false, onPick: props.onReportBug },
    // An incident is reported from More, with its times.
    ...types.filter((label) => !['bug', 'incident'].includes(label.name.trim().toLowerCase())).map((label) => ({
      key: label.id, label: workTypeLabel(label.name), chosen: kind === 'ISSUE' && label.id === type?.id, onPick: () => chooseType('ISSUE', label.id),
    })),
    // Under an issue there are only issues.
    ...(placement?.parentLabel ? [] : ['EPIC', 'DECISION'] as const).map((other) => ({ key: other, label: kindLabel(other), chosen: kind === other, onPick: () => chooseType(other) })),
  ];
  const close = () => setOpen(null);
  const { project } = locations;

  return (
    <>
      <DialogShell
        variant="side"
        className="phone-create"
        title={t('board.create.title')}
        ariaLabel={t('board.create.drawerLabel')}
        backdropLabel={t('board.create.backdropLabel')}
        onClose={props.onClose}
        onSubmit={submit}
        footer={(
          <>
            {error || (asked && needed.length > 0) ? (
              <p className="phone-create__say" role="alert">{error ?? t('common.form.stillNeeded', { fields: needed.join(t('common.form.separator')) })}</p>
            ) : null}
            <Btn type="submit" variant="accent" size="md" disabled={saving} loading={saving}>{t('board.create.title')}</Btn>
          </>
        )}
      >
        {props.restored ? <RestoredDraftNote onStartEmpty={props.onStartEmpty} /> : null}
        {placement?.parentLabel ? <p className="phone-create__parent"><WorkReferenceText text={placement.parentLabel} /></p> : null}
        <Field label={t('board.create.titleLabel')} htmlFor="phone-create-title">
          <TextArea
            ref={titleRef}
            id="phone-create-title"
            className="phone-create__title"
            aria-label={t('board.create.titleInput')}
            rows={2}
            value={title}
            disabled={saving}
            enterKeyHint="next"
            onChange={(event) => props.onTitle(event.target.value.replace(/\n/g, ' '))}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              document.getElementById('phone-create-description')?.focus();
            }}
          />
        </Field>
        <div className="field">
          <label className="field__label" htmlFor="phone-create-description">{t('board.create.description')}</label>
          <RichTextEditor
            id="phone-create-description"
            ariaLabel={t('board.create.descriptionInput')}
            placeholder={t('board.create.descriptionPlaceholder')}
            value={description}
            disabled={saving}
            onChange={props.onDescription}
            hideSubmit
          />
        </div>

        <ul className="phone-create__rows" aria-label={t('issue.field.properties')}>
          {teams.length > 1 ? row('team', t('board.create.team'), team?.name ?? '') : null}
          {row(
            'project',
            <>{kindLabel('PROJECT')}{props.placementSource === 'last' ? <small>{t('placement.lastUsed')}</small> : null}</>,
            project?.name ?? placement?.repository ?? t('placement.chooseProject'),
            placement ? <IcoProject size={16} /> : null,
            Boolean(placement),
          )}
          {project && !placement?.parentLabel ? row('location', t('placement.location'), location?.title ?? t(projectLevelKey(kind))) : null}
          {row('state', t('issue.field.status'), state ? stateLabel(state) : '', state ? <StatusIcon stateName={state.name} stateType={state.type} size={18} /> : null)}
          {row('priority', t('misc.structure.priority'), priorityLabel(properties.priority ?? 0), properties.priority ? <PriorityIcon level={properties.priority} size={16} /> : null)}
          {row('assignee', t('assignee.label'), assignee ? personName(assignee) : t('assignee.unassigned'), assignee ? <Avatar user={{ name: personName(assignee) }} size={24} /> : null)}
          {row('type', t('issue.phone.type'), kind !== 'ISSUE' ? kindLabel(kind) : type ? workTypeLabel(type.name) : t('board.workFilter.noType'))}
        </ul>

        <DialogFields definitions={definitions} values={attributes} onChange={onAttributes} disabled={saving} />
        <Checkbox label={t('board.create.createMore')} checked={createMore} disabled={saving} onChange={(event) => props.onCreateMore(event.target.checked)} />
      </DialogShell>

      {open === 'team' ? (
        <OptionSheet title={t('board.create.team')} onClose={close} choices={teams.map((option) => ({ key: option.id, label: option.name, chosen: option.id === team?.id, onPick: () => props.onTeam(option.key) }))} />
      ) : null}
      {open === 'project' ? (
        <OptionSheet
          title={kindLabel('PROJECT')}
          onClose={close}
          empty={<Link to="/projects">{t('placement.createProject')}</Link>}
          choices={locations.placeable.map((option) => ({
            key: placementProjectKey(option),
            label: option.name,
            icon: <IcoProject size={18} />,
            chosen: option === project,
            // The project it is in already: its parent or milestone stays.
            onPick: () => { if (option !== project) props.onPlacement(projectPlacement(option)); },
          }))}
        />
      ) : null}
      {open === 'location' && project?.identifier ? (
        <OptionSheet
          title={t('placement.location')}
          eyebrow={project.name}
          onClose={close}
          note={locations.error ? <QueryErrorState title={t('board.create.locationsFailed')} onRetry={() => locations.refetch()} /> : locations.loading ? <LoadingState /> : null}
          choices={[
            { key: 'project', label: t(projectLevelKey(kind)), chosen: !location, onPick: () => props.onPlacement(projectPlacement(project)) },
            ...locations.containers.map((option) => ({
              key: option.id,
              label: `${option.kind === 'EPIC' ? t('placement.epicPrefix') : ''}${option.title}`,
              chosen: option === location,
              onPick: () => props.onPlacement(locations.at(option.id)),
            })),
          ]}
        />
      ) : null}
      {open === 'state' ? <OptionSheet title={t('issue.field.status')} onClose={close} choices={stateChoices(states, state?.id ?? null, (stateId) => set({ stateId }))} /> : null}
      {open === 'priority' ? <OptionSheet title={t('misc.structure.priority')} onClose={close} choices={priorityChoices(properties.priority ?? 0, (priority) => set({ priority }))} /> : null}
      {open === 'assignee' ? (
        <OptionSheet title={t('assignee.label')} onClose={close} choices={assigneeChoices(t, users, viewerId, assignee?.id ?? null, (id) => props.onProperties(id ? { ...properties, assigneeId: id } : without('assigneeId')))} />
      ) : null}
      {open === 'type' ? <OptionSheet title={t('issue.phone.type')} onClose={close} choices={typeChoices} /> : null}
    </>
  );
}
