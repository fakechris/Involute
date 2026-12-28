import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@apollo/client/react';

import { readStoredTeamKey } from '../board/utils';
import { kindLabel, priorityLabel, useT } from '../i18n';
import { GRAPH_PROJECTS_QUERY } from '../work/queries';
import type { GraphProjectsQueryData, WorkKind } from '../work/types';
import { placementProjects, type CreatePlacement } from '../work/placement';
import type { BugReproducibility, IssueSeverity } from '../board/types';
import { severityOptions } from '../board/severity';
import { reproducibilityOptions } from '../board/reproducibility';
import { PlacementPicker } from './PlacementPicker';
import { Select } from './controls';

export interface StructureUpdate {
  parentId?: string | null;
  repository?: string | null;
  /** Its sub-issues change repository with it: a tree has one repository, or none. */
  cascadeRepository?: boolean;
  priority?: number;
  severity?: IssueSeverity | null;
  reproducibility?: BugReproducibility | null;
  foundInSha?: string | null;
  kind?: WorkKind;
}

interface StructuredWork {
  id: string;
  kind?: WorkKind | null;
  priority: number;
  severity?: IssueSeverity | null;
  reproducibility?: BugReproducibility | null;
  foundInSha?: string | null;
  labels?: { nodes: Array<{ name: string }> } | null;
  repository?: string | null;
  workProject?: { identifier: string } | null;
  team?: { key: string } | null;
  parent?: { id: string; identifier: string; title: string; kind?: WorkKind | null } | null;
}

/** The priorities a work item can have, in the order the app shows them. */
const PRIORITIES = [0, 1, 2, 3, 4];

const FOUND_IN_SHA = /^(sha-)?[0-9a-f]{7,40}$/i;

const KINDS: WorkKind[] = ['ISSUE', 'EPIC', 'MILESTONE', 'DECISION'];

/** Where the work sits now, in the picker's terms: its project for "No milestone". */
export function currentPlacement(work: StructuredWork): CreatePlacement | null {
  if (!work.parent) return null;
  // A project without a repository (INV-1918) is known by its identifier.
  if (!work.repository) {
    if (work.parent.kind === 'PROJECT') return { repository: '', parentId: work.parent.identifier, project: work.parent.identifier };
    return work.workProject ? { repository: '', parentId: work.parent.id, project: work.workProject.identifier } : null;
  }
  if (work.parent.kind === 'PROJECT') return { repository: work.repository, parentId: work.parent.identifier };
  // The label of the parent is built in the component, so it can be read in the app's language.
  return { repository: work.repository, parentId: work.parent.id };
}

/**
 * Structure of committed work a person can change (INV-791): where it sits
 * (project, then No milestone / milestone / epic), its priority, its severity
 * (impact, apart from priority — INV-1115), for a bug how often it reproduces
 * (INV-1122) and the deploy SHA it was found in (INV-1121), and its kind.
 * Refusals — an illegal parent, a kind the hierarchy does not allow — come back
 * from the server with the reason, shown by the caller.
 */
export function WorkStructureEditor({
  work,
  disabled,
  onUpdate,
}: {
  work: StructuredWork;
  disabled?: boolean;
  onUpdate: (update: StructureUpdate) => void;
}) {
  // Work moves within its own team, whichever team the shell shows.
  const teamKey = work.team?.key ?? readStoredTeamKey();
  const t = useT();
  const { data } = useQuery<GraphProjectsQueryData>(GRAPH_PROJECTS_QUERY, {
    variables: teamKey ? { teamFilter: { key: { eq: teamKey } } } : {},
  });
  const projects = useMemo(() => placementProjects(data?.projectSummary), [data?.projectSummary]);
  const placement = useMemo(() => currentPlacement(work), [work]);
  // Labelled, so a finished milestone or a parent issue is still shown as the current place.
  const parent = work.parent;
  let value = placement;
  if (placement && parent && parent.kind !== 'PROJECT') {
    const label = !parent.kind || parent.kind === 'ISSUE'
      ? t('misc.structure.subIssueOf', { identifier: parent.identifier, title: parent.title })
      : t('misc.structure.inParent', { identifier: parent.identifier, title: parent.title });
    value = { ...placement, parentLabel: label };
  }
  const kind = work.kind ?? 'ISSUE';
  // A bug, or anything already marked: how often it reproduces (INV-1122).
  const isBug = (work.labels?.nodes ?? []).some((label) => label.name.trim().toLowerCase() === 'bug');
  const showReproducibility = Boolean(work.reproducibility) || isBug;
  // INV-1121: the deploy it was found in, saved when the field is left.
  const showFoundIn = Boolean(work.foundInSha) || isBug;
  const [foundIn, setFoundIn] = useState(work.foundInSha ?? '');
  useEffect(() => setFoundIn(work.foundInSha ?? ''), [work.foundInSha]);
  const foundInValid = !foundIn.trim() || FOUND_IN_SHA.test(foundIn.trim());
  function saveFoundIn() {
    const next = foundIn.trim();
    if (!foundInValid || next === (work.foundInSha ?? '')) return;
    onUpdate({ foundInSha: next || null });
  }

  return (
    <div className="work-structure">
      {kind !== 'PROJECT' ? (
        <PlacementPicker
          projects={projects}
          value={value}
          source={null}
          kind={kind}
          excludeId={work.id}
          autoCorrect={false}
          disabled={Boolean(disabled)}
          onChange={(next) => {
            if (!next || next.parentId === value?.parentId) return;
            const repository = next.repository || null;
            onUpdate({ parentId: next.parentId, ...(repository !== (work.repository || null) ? { repository, cascadeRepository: true } : {}) });
          }}
        />
      ) : null}
      <label className="field-stack">
        <span>{t('misc.structure.priority')}</span>
        <Select
          aria-label={t('misc.structure.priorityAria')}
          value={work.priority}
          disabled={disabled}
          onChange={(event) => onUpdate({ priority: Number(event.target.value) })}
        >
          {PRIORITIES.map((option) => (
            <option key={option} value={option}>
              {priorityLabel(option)}
            </option>
          ))}
        </Select>
      </label>
      {kind !== 'PROJECT' ? (
        <label className="field-stack">
          <span>{t('misc.structure.severity')}</span>
          <Select
            aria-label={t('misc.structure.severityAria')}
            title={t('misc.structure.severityTitle')}
            value={work.severity ?? ''}
            disabled={disabled}
            onChange={(event) => onUpdate({ severity: (event.target.value || null) as IssueSeverity | null })}
          >
            <option value="">{t('severity.none')}</option>
            {severityOptions().map((option) => (
              <option key={option.value} value={option.value} title={option.description}>
                {option.label}
              </option>
            ))}
          </Select>
        </label>
      ) : null}
      {kind !== 'PROJECT' && showReproducibility ? (
        <label className="field-stack">
          <span>{t('misc.structure.reproduces')}</span>
          <Select
            aria-label={t('misc.structure.reproducibilityAria')}
            title={t('misc.structure.reproducibilityTitle')}
            value={work.reproducibility ?? ''}
            disabled={disabled}
            onChange={(event) => onUpdate({ reproducibility: (event.target.value || null) as BugReproducibility | null })}
          >
            <option value="">{t('misc.structure.reproducibilityUnknown')}</option>
            {reproducibilityOptions().map((option) => (
              <option key={option.value} value={option.value} title={option.description}>
                {option.label}
              </option>
            ))}
          </Select>
        </label>
      ) : null}
      {kind !== 'PROJECT' && showFoundIn ? (
        <label className="field-stack">
          <span>{t('misc.structure.foundIn')}</span>
          <input
            aria-label={t('misc.structure.foundInAria')}
            title={t('misc.structure.foundInTitle')}
            value={foundIn}
            placeholder={t('misc.structure.foundInPlaceholder')}
            spellCheck={false}
            disabled={disabled}
            aria-invalid={!foundInValid}
            onChange={(event) => setFoundIn(event.target.value)}
            onBlur={saveFoundIn}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveFoundIn(); } }}
          />
          {!foundInValid ? <span className="field__error" role="alert">{t('misc.structure.foundInError')}</span> : null}
        </label>
      ) : null}
      {kind !== 'PROJECT' ? (
        <label className="field-stack">
          <span>{t('misc.structure.kind')}</span>
          <Select
            aria-label={t('misc.structure.kindAria')}
            value={kind}
            disabled={disabled}
            onChange={(event) => onUpdate({ kind: event.target.value as WorkKind })}
          >
            {KINDS.map((option) => (
              <option key={option} value={option}>
                {kindLabel(option)}
              </option>
            ))}
          </Select>
        </label>
      ) : null}
    </div>
  );
}
