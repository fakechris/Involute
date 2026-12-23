import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BOARD_PAGE_QUERY,
  PROJECT_ISSUES_QUERY,
  PROJECT_MIGRATION_FREEZE_SET_MUTATION,
} from '../board/queries';
import { ProjectsPage } from './ProjectsPage';

const mutations = new Map<unknown, ReturnType<typeof vi.fn>>();
const mutationFor = (doc: unknown) => {
  if (!mutations.has(doc)) mutations.set(doc, vi.fn());
  return mutations.get(doc)!;
};

vi.mock('../components/ProjectSharing', () => ({
  ProjectSharing: () => <div data-testid="project-sharing" />,
}));

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn((doc: unknown) => {
    if (doc === BOARD_PAGE_QUERY) {
      return {
        data: {
          users: { nodes: [] },
          teams: {
            nodes: [
              {
                id: 'team-1',
                key: 'INV',
                name: 'Involute',
                states: { nodes: [{ id: 'st-1', name: 'Ready', type: 'UNSTARTED', position: 0 }] },
                memberships: { nodes: [] },
              },
            ],
          },
        },
        loading: false,
        error: undefined,
      };
    }
    if (doc === PROJECT_ISSUES_QUERY) {
      return {
        data: {
          issues: {
            nodes: [
              {
                id: 'proj-1',
                identifier: 'INV-79',
                title: 'Core Project',
                description: null,
                priority: 0,
                kind: 'PROJECT',
                repository: 'acme/core',
                repositoryProvider: 'github',
                repositoryHost: null,
                alias: 'COR',
                autoAcceptBugs: false,
                webOrigins: [],
                autonomy: null,
                migrationFrozenAt: null,
                migratedToOrigin: null,
                migratedToRoot: null,
                createdAt: '2026-09-01T00:00:00.000Z',
                updatedAt: '2026-09-01T00:00:00.000Z',
                state: { id: 'st-1', name: 'Ready', type: 'UNSTARTED', position: 0 },
                assignee: null,
                team: { id: 'team-1', key: 'INV', name: 'Involute' },
                children: { nodes: [] },
              },
            ],
          },
        },
        loading: false,
        error: undefined,
        refetch: vi.fn(),
      };
    }
    return { data: undefined, loading: false, error: undefined, refetch: vi.fn() };
  }),
  useMutation: vi.fn((doc: unknown) => [mutationFor(doc), { loading: false }]),
}));

afterEach(() => cleanup());
beforeEach(() => {
  mutations.clear();
});

describe('ProjectsPage migration freeze control', () => {
  it('freezes a project for cutover via ProjectMigrationFreezeSet', async () => {
    mutationFor(PROJECT_MIGRATION_FREEZE_SET_MUTATION).mockResolvedValue({
      data: { projectMigrationFreezeSet: { success: true, message: 'Project frozen for cutover.' } },
    });

    render(
      <MemoryRouter initialEntries={['/projects']}>
        <ProjectsPage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByText('Core Project'));
    fireEvent.change(await screen.findByLabelText('Target instance URL'), {
      target: { value: 'https://internal.example.com' },
    });
    fireEvent.change(screen.getByLabelText('Target root identifier'), {
      target: { value: 'YSH-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Freeze for cutover' }));

    await waitFor(() =>
      expect(mutationFor(PROJECT_MIGRATION_FREEZE_SET_MUTATION)).toHaveBeenCalledWith({
        variables: {
          projectId: 'proj-1',
          frozen: true,
          migratedToOrigin: 'https://internal.example.com',
          migratedToRoot: 'YSH-1',
        },
      }),
    );
  });
});
