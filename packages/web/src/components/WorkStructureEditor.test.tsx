import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { currentPlacement, WorkStructureEditor } from './WorkStructureEditor';

type StructuredWork = Parameters<typeof WorkStructureEditor>[0]['work'];

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn((document: { loc?: { source?: { body?: string } } }, options?: { skip?: boolean; variables?: { repository?: string; under?: string } }) => {
    const body = document.loc?.source?.body ?? '';
    if (body.includes('query GraphProjects')) {
      return {
        data: {
          projectSummary: {
            totalCount: 2,
            projects: [
              { repository: 'acme/app', name: 'App', identifier: 'INV-10', totalCount: 3 },
              { repository: 'acme/other', name: 'Other', identifier: 'INV-20', totalCount: 1 },
            ],
            projectsWithoutRepository: [{ identifier: 'INV-30', name: 'Loyalty', totalCount: 4 }],
          },
        },
        loading: false,
      };
    }
    if (body.includes('query PlacementOptions') && !options?.skip) {
      const repo = options?.variables?.repository;
      if (options?.variables?.under === 'INV-30') {
        return {
          data: { projects: { nodes: [] }, milestones: { nodes: [{ id: 'm-30', identifier: 'INV-31', title: 'Points', kind: 'MILESTONE', state: { type: 'STARTED' } }] }, epics: { nodes: [] } },
          loading: false,
        };
      }
      return {
        data: {
          projects: { nodes: [] },
          milestones: {
            nodes: repo === 'acme/app'
              ? [
                  { id: 'm-1', identifier: 'INV-11', title: 'M1', kind: 'MILESTONE', state: { type: 'STARTED' } },
                  { id: 'm-done', identifier: 'INV-12', title: 'Old', kind: 'MILESTONE', state: { type: 'COMPLETED' } },
                ]
              : [],
          },
          epics: { nodes: repo === 'acme/app' ? [{ id: 'e-1', identifier: 'INV-13', title: 'Search', kind: 'EPIC', state: { type: 'UNSTARTED' } }] : [] },
        },
        loading: false,
      };
    }
    return { data: undefined, loading: false };
  }),
}));

afterEach(() => cleanup());

const issue: StructuredWork = {
  id: 'w-1',
  kind: 'ISSUE',
  priority: 0,
  repository: 'acme/app',
  parent: { id: 'p-10', identifier: 'INV-10', title: 'acme/app', kind: 'PROJECT' },
};

function renderEditor(work: StructuredWork = issue) {
  const onUpdate = vi.fn();
  render(
    <MemoryRouter>
      <WorkStructureEditor work={work} onUpdate={onUpdate} />
    </MemoryRouter>,
  );
  return onUpdate;
}

describe('structure editing of committed work (INV-791)', () => {
  it('moves the work to a milestone, and across projects with its repository', () => {
    const onUpdate = renderEditor();
    const location = screen.getByLabelText('Location') as HTMLSelectElement;
    expect(location.value).toBe('INV-10');
    expect(within(location).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'No milestone',
      'INV-11 — M1',
      'Epic · INV-13 — Search',
    ]);
    fireEvent.change(location, { target: { value: 'm-1' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ parentId: 'm-1' });
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'acme/other' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ parentId: 'INV-20', repository: 'acme/other', cascadeRepository: true });
  });

  it('moves the work into a project without a repository, and out of one of its milestones (INV-1918)', () => {
    const onUpdate = renderEditor();
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'project:INV-30' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ parentId: 'INV-30', repository: null, cascadeRepository: true });
    cleanup();

    const back = renderEditor({ ...issue, repository: null, workProject: { identifier: 'INV-30' }, parent: { id: 'm-30', identifier: 'INV-31', title: 'Points', kind: 'MILESTONE' } });
    expect((screen.getByLabelText('Project') as HTMLSelectElement).value).toBe('project:INV-30');
    const location = screen.getByLabelText('Location') as HTMLSelectElement;
    expect(location.selectedOptions[0]?.textContent).toBe('In INV-31 — Points');
    fireEvent.change(location, { target: { value: 'INV-30' } });
    // Inside the same project nothing but the place changes.
    expect(back).toHaveBeenLastCalledWith({ parentId: 'INV-30' });
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'acme/app' } });
    expect(back).toHaveBeenLastCalledWith({ parentId: 'INV-10', repository: 'acme/app', cascadeRepository: true });
  });

  it('changes priority and kind', () => {
    const onUpdate = renderEditor();
    fireEvent.change(screen.getByLabelText('Issue priority'), { target: { value: '2' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ priority: 2 });
    fireEvent.change(screen.getByLabelText('Issue kind'), { target: { value: 'EPIC' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ kind: 'EPIC' });
  });

  it('sets and clears severity, apart from priority (INV-1115)', () => {
    const onUpdate = renderEditor({ ...issue, severity: 'SEV2' });
    const severity = screen.getByLabelText('Issue severity') as HTMLSelectElement;
    expect(severity.value).toBe('SEV2');
    expect(within(severity).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'No severity',
      'SEV1 Critical',
      'SEV2 Major',
      'SEV3 Minor',
    ]);
    fireEvent.change(severity, { target: { value: 'SEV1' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ severity: 'SEV1' });
    fireEvent.change(severity, { target: { value: '' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ severity: null });
  });

  it('sets and clears reproducibility on a bug only (INV-1122)', () => {
    renderEditor(issue);
    expect(screen.queryByLabelText('Bug reproducibility')).toBeNull();
    cleanup();

    const onUpdate = renderEditor({ ...issue, labels: { nodes: [{ name: 'Bug' }] } });
    const reproducibility = screen.getByLabelText('Bug reproducibility') as HTMLSelectElement;
    expect(reproducibility.value).toBe('');
    expect(within(reproducibility).getAllByRole('option').map((option) => option.textContent)).toEqual(['Not known', 'Always', 'Sometimes', 'Once']);
    fireEvent.change(reproducibility, { target: { value: 'ONCE' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ reproducibility: 'ONCE' });
    fireEvent.change(reproducibility, { target: { value: '' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ reproducibility: null });
  });

  it('edits the found-in deploy SHA of a bug on leaving the field (INV-1121)', () => {
    renderEditor(issue);
    expect(screen.queryByLabelText('Found in deploy SHA')).toBeNull();
    cleanup();

    const onUpdate = renderEditor({ ...issue, foundInSha: '1234567', labels: { nodes: [{ name: 'Bug' }] } });
    const input = screen.getByLabelText('Found in deploy SHA') as HTMLInputElement;
    expect(input.value).toBe('1234567');
    fireEvent.change(input, { target: { value: 'nope' } });
    fireEvent.blur(input);
    expect(screen.getByRole('alert')).toHaveTextContent('7 to 40 hex');
    expect(onUpdate).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'abcdef0123' } });
    fireEvent.blur(input);
    expect(onUpdate).toHaveBeenLastCalledWith({ foundInSha: 'abcdef0123' });
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onUpdate).toHaveBeenLastCalledWith({ foundInSha: null });
  });

  it('offers only legal parents for the kind', () => {
    renderEditor({ ...issue, kind: 'EPIC' });
    expect(within(screen.getByLabelText('Location')).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'No milestone',
      'INV-11 — M1',
    ]);
    cleanup();
    renderEditor({ ...issue, kind: 'DECISION' });
    expect(within(screen.getByLabelText('Location')).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Directly in the project',
    ]);
  });

  it('shows a finished milestone as the current place and never moves the work by itself', () => {
    const onUpdate = renderEditor({ ...issue, parent: { id: 'm-done', identifier: 'INV-12', title: 'Old', kind: 'MILESTONE' } });
    const location = screen.getByLabelText('Location') as HTMLSelectElement;
    expect(location.value).toBe('m-done');
    expect(location.selectedOptions[0]?.textContent).toBe('In INV-12 — Old');
    expect(onUpdate).not.toHaveBeenCalled();
  });
});

describe('currentPlacement for a project without a repository (INV-1918)', () => {
  it('shows work directly under such a project as No milestone, and deeper work by the project above it', () => {
    const base = { id: 'w1', identifier: 'INV-4', title: 'Loose issue', kind: 'ISSUE', repository: null } as unknown as Parameters<typeof currentPlacement>[0];
    expect(currentPlacement({ ...base, parent: { id: 'p1', identifier: 'INV-3', title: 'Loose', kind: 'PROJECT' } } as typeof base)).toEqual({ repository: '', parentId: 'INV-3', project: 'INV-3' });
    expect(currentPlacement({ ...base, workProject: { identifier: 'INV-3' }, parent: { id: 'm1', identifier: 'INV-9', title: 'M', kind: 'MILESTONE' } } as typeof base)).toEqual({ repository: '', parentId: 'm1', project: 'INV-3' });
    expect(currentPlacement({ ...base, parent: { id: 'm1', identifier: 'INV-9', title: 'M', kind: 'MILESTONE' } } as typeof base)).toBeNull();
    expect(currentPlacement({ ...base, parent: null } as typeof base)).toBeNull();
  });
});
