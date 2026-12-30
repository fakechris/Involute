import { useEffect } from 'react';
import { useQuery } from '@apollo/client/react';
import { Link } from 'react-router-dom';

import { PLACEMENT_OPTIONS_QUERY } from '../work/queries';
import type { PlacementOptionsQueryData, WorkKind } from '../work/types';
import {
  findPlacementProject,
  placementProjectKey,
  projectPlacement,
  type CreatePlacement,
  type PlaceableProject,
  type PlacementSource,
} from '../work/placement';
import { Message, kindLabel, useT } from '../i18n';
import { Select } from './controls';

interface PlacementPickerProps {
  projects: Array<PlaceableProject & { name: string }>;
  value: CreatePlacement | null;
  source: PlacementSource | null;
  disabled?: boolean;
  onChange: (placement: CreatePlacement | null) => void;
  /** What is being placed; only legal parents are offered (INV-791). Defaults to ISSUE. */
  kind?: WorkKind;
  /** The item being moved, which cannot contain itself. */
  excludeId?: string;
  /**
   * Creating: a remembered location that is gone falls back to No milestone.
   * Editing passes false — the current parent is shown as it is, never moved.
   */
  autoCorrect?: boolean;
}

// Legal CONTAINS parents below the project (norm v1, INV-718).
const CONTAINER_KINDS: Record<WorkKind, ReadonlySet<string>> = {
  ISSUE: new Set(['MILESTONE', 'EPIC']),
  EPIC: new Set(['MILESTONE']),
  MILESTONE: new Set(),
  DECISION: new Set(),
  PROJECT: new Set(),
};

const FINISHED = new Set(['COMPLETED', 'CANCELED']);

/**
 * The locations open inside the chosen project, and what stands for the project
 * itself. While it is used, a remembered location that is gone is let go of.
 */
export function usePlacementOptions({ projects, value, onChange, kind = 'ISSUE', excludeId, autoCorrect = true }: Pick<PlacementPickerProps, 'projects' | 'value' | 'onChange' | 'kind' | 'excludeId' | 'autoCorrect'>) {
  const placeable = projects.filter((project) => project.identifier);
  const repository = value?.repository ?? '';
  const project = findPlacementProject(placeable, value);
  // A project without a repository (INV-1918) is asked for by the hierarchy instead.
  const under = repository ? undefined : (value?.project ?? project?.identifier ?? undefined);
  const { data, loading, error, refetch } = useQuery<PlacementOptionsQueryData, { repository?: string; under?: string }>(PLACEMENT_OPTIONS_QUERY, {
    variables: under ? { under } : { repository },
    skip: !repository && !under,
  });
  const containers = [...(data?.milestones?.nodes ?? []), ...(data?.epics?.nodes ?? [])].filter(
    (option) =>
      !FINISHED.has(option.state?.type ?? '') &&
      CONTAINER_KINDS[kind].has(option.kind) &&
      option.id !== excludeId &&
      // A labelled current parent is already listed once.
      !(value?.parentLabel && option.id === value.parentId),
  );
  // A remembered milestone may have been finished or removed since.
  const knownLocation =
    !value || value.parentLabel || value.parentId === project?.identifier || containers.some((option) => option.id === value.parentId);
  const stale = autoCorrect && Boolean(data) && !loading && !knownLocation && Boolean(project?.identifier);
  useEffect(() => {
    if (stale && project?.identifier) onChange({ repository, parentId: project.identifier, ...(under ? { project: under } : {}) });
  }, [stale, project?.identifier, repository, under, onChange]);

  return {
    placeable, project, containers, loading, error: data ? undefined : error, refetch,
    /** The placement for a location in this project. */
    at: (parentId: string): CreatePlacement => ({ repository, parentId, ...(under ? { project: under } : {}) }),
  };
}

/** What stands for "directly under the project": only issues and epics can go under a milestone. */
export const projectLevelKey = (kind: WorkKind) => (kind === 'ISSUE' || kind === 'EPIC' ? 'placement.noMilestone' as const : 'placement.directlyInProject' as const);

/**
 * Where new work goes (INV-744), in two steps as in Linear: the project, then
 * the location inside it — "No milestone" first, then its open milestones and
 * epics. Changing the project starts again at "No milestone".
 */
export function PlacementPicker({
  projects,
  value,
  source,
  disabled,
  onChange,
  kind = 'ISSUE',
  excludeId,
  autoCorrect = true,
}: PlacementPickerProps) {
  const t = useT();
  const { placeable, project, containers, at } = usePlacementOptions({ projects, value, onChange, kind, ...(excludeId ? { excludeId } : {}), autoCorrect });
  const repository = value?.repository ?? '';

  if (placeable.length === 0) {
    return (
      <p className="placement-picker__empty" role="note">
        <Message id="placement.empty" values={{ link: <Link to="/projects">{t('placement.createProject')}</Link> }} />
      </p>
    );
  }

  return (
    <div className="placement-picker" role="group" aria-label={t('placement.group')}>
      <label className="field-stack">
        <span>
          {kindLabel('PROJECT')}
          {source === 'last' ? <span className="placement-picker__hint">{t('placement.lastUsed')}</span> : null}
        </span>
        <Select
          aria-label={kindLabel('PROJECT')}
          value={project ? placementProjectKey(project) : repository}
          disabled={disabled}
          onChange={(event) =>
            onChange(projectPlacement(placeable.find((candidate) => placementProjectKey(candidate) === event.target.value)))
          }
        >
          <option value="">{t('placement.chooseProject')}</option>
          {placeable.map((candidate) => (
            <option key={placementProjectKey(candidate)} value={placementProjectKey(candidate)}>
              {candidate.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="field-stack">
        <span>{t('placement.location')}</span>
        <Select
          aria-label={t('placement.location')}
          value={value?.parentId ?? ''}
          disabled={disabled || (!repository && !project)}
          onChange={(event) => onChange(at(event.target.value))}
        >
          {!repository && !project ? <option value="">{t('placement.chooseProjectFirst')}</option> : null}
          {value?.parentLabel ? <option value={value.parentId}>{value.parentLabel}</option> : null}
          {project?.identifier ? (
            <option value={project.identifier}>{t(projectLevelKey(kind))}</option>
          ) : null}
          {containers.map((option) => (
            <option key={option.id} value={option.id}>
              {option.kind === 'EPIC' ? t('placement.epicPrefix') : ''}
              {option.identifier} — {option.title}
            </option>
          ))}
        </Select>
      </label>
    </div>
  );
}
