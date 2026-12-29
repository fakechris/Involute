import { useSearchParams } from 'react-router-dom';

import type { AvailableProject, ProjectFilterExtraOption } from '../components/ProjectFilterCombobox';
import type { WorkFilters } from '../components/WorkFilterBar';
import { priorityLevels } from '../work/work-filters';

/**
 * Client-side counterparts of the WorkFilterBar / project filter (INV-1314),
 * for pages that already hold their whole list (My Issues, Bugs, Incidents)
 * rather than asking the server with IQL. `project` is the repository, as on
 * /candidates and /in-review, or the identifier of a project that has none
 * (INV-1918); `__none__` means "no repository".
 */

const TYPES = ['bug', 'feature', 'improvement', 'research'];

/** The combobox item for work with no repository (`project=__none__`). */
export const NO_REPOSITORY_OPTIONS: ReadonlyArray<ProjectFilterExtraOption> = [{ key: '__none__', labelKey: 'common.empty.noRepository' }];

export interface FilterableWork {
  title: string;
  description?: string | null | undefined;
  kind?: string | undefined;
  priority?: number | undefined;
  repository?: string | null | undefined;
  labelNames?: string[] | undefined;
  /** null when unassigned; undefined when the page does not know the owner. */
  assigneeId?: string | null | undefined;
}

export function matchesProject(repository: string | null | undefined, project: string, workProject?: { identifier: string } | null): boolean {
  if (!project) return true;
  if (project === '__none__') return !repository;
  return (repository || workProject?.identifier || '').toLowerCase() === project.toLowerCase();
}

/** Filters a page cannot evaluate (no owner, no priority on the row) are skipped, not failed. */
export function matchesWorkFilters(item: FilterableWork, filters: WorkFilters, viewerId: string | null): boolean {
  if (filters.type) {
    const labels = (item.labelNames ?? []).map((name) => name.toLowerCase());
    if (filters.type === 'untyped' ? labels.some((name) => TYPES.includes(name)) : !labels.includes(filters.type)) return false;
  }
  if (filters.kind && (item.kind ?? 'ISSUE') !== filters.kind) return false;
  if (filters.priority && item.priority !== undefined && !priorityLevels(filters.priority).includes(item.priority)) return false;
  if (filters.owner && item.assigneeId !== undefined) {
    if (filters.owner === 'none' && item.assigneeId !== null) return false;
    if (filters.owner === 'me' && (item.assigneeId === null || (viewerId !== null && item.assigneeId !== viewerId))) return false;
  }
  if (filters.q) {
    const text = `${item.title} ${item.description ?? ''}`.toLowerCase();
    if (!filters.q.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word))) return false;
  }
  return true;
}

/** The `project` URL parameter (a repository) and its setter. */
export function useProjectParam(): [string, (project: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const project = params.get('project') ?? '';
  function setProject(next: string | null) {
    setParams((previous) => {
      const updated = new URLSearchParams(previous);
      if (next) updated.set('project', next);
      else updated.delete('project');
      return updated;
    });
  }
  return [project, setProject];
}

/** A project without a repository, as a filter entry: known by its name, addressed by its identifier (INV-1918). */
function unboundProject(identifier: string, name: string, issueCount: number): AvailableProject {
  return { id: identifier, identifier, name, title: name, key: identifier, issueCount };
}

/** Projects for the combobox from counts per repository, or per project without one, largest first. */
export function projectsFromCounts(
  rows: ReadonlyArray<{ repository: string | null | undefined; project?: { identifier: string; title: string } | null | undefined; count: number }>,
): AvailableProject[] {
  const projects = new Map<string, AvailableProject>();
  for (const { repository, project, count } of rows) {
    const key = repository || project?.identifier;
    if (!key) continue;
    const known = projects.get(key);
    if (known) known.issueCount += count;
    else if (repository) {
      projects.set(key, {
        id: repository,
        identifier: repository.includes('/') ? repository.split('/')[1]! : repository,
        name: repository,
        key: repository,
        title: repository,
        issueCount: count,
      });
    } else if (project) projects.set(key, unboundProject(project.identifier, project.title, count));
  }
  return [...projects.values()].sort((a, b) => b.issueCount - a.issueCount || a.name.localeCompare(b.name));
}

/** Every project of the summary for the combobox: those with a repository, then those without one. */
export function projectsFromSummary(
  summary: {
    projects?: ReadonlyArray<{ repository: string; name: string; identifier: string | null; totalCount: number }> | null;
    projectsWithoutRepository?: ReadonlyArray<{ identifier: string; name: string; totalCount?: number }> | null;
  } | null | undefined,
): AvailableProject[] {
  return [
    ...(summary?.projects ?? []).map((project) => ({
      id: project.identifier ?? project.repository,
      identifier: project.identifier ?? project.repository,
      name: project.repository,
      title: project.name || project.repository,
      key: project.repository,
      issueCount: project.totalCount,
    })),
    ...(summary?.projectsWithoutRepository ?? []).map((project) => unboundProject(project.identifier, project.name, project.totalCount ?? 0)),
  ];
}
