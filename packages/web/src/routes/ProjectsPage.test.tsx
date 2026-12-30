import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BOARD_PAGE_QUERY,
  ISSUE_UPDATE_MUTATION,
  PROJECT_ISSUES_QUERY,
  PROJECT_MIGRATION_FREEZE_SET_MUTATION,
} from '../board/queries';
import { ProjectsPage } from './ProjectsPage';
import { onAPhone } from '../test/phone-screen';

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

describe('Projects on a phone (INV-1385)', () => {
  onAPhone();
  const Address = () => <output data-testid="address">{useLocation().search}</output>;

  it('opens a project over the list, with its actions in a sheet, and Back closes it', async () => {
    render(<MemoryRouter initialEntries={['/projects']}><Address /><ProjectsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Core Project/ }));
    const page = screen.getByRole('dialog', { name: 'Core Project' });
    expect(screen.getByTestId('address')).toHaveTextContent('?open=proj-1');
    fireEvent.click(within(page).getByRole('button', { name: 'Project actions' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Project actions' })).getByRole('button', { name: 'Edit' }));
    expect(screen.getByDisplayValue('Core Project')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(page).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Core Project' })).toBeNull());
    expect(screen.getByTestId('address')).toBeEmptyDOMElement();
  });

  it('saves the project the form is about when Back has left its page meanwhile', async () => {
    mutationFor(ISSUE_UPDATE_MUTATION).mockResolvedValue({ data: { issueUpdate: { success: true, message: null } } });
    let back = () => {};
    const Leave = () => { const navigate = useNavigate(); back = () => navigate(-1); return null; };
    render(<MemoryRouter initialEntries={['/projects']}><Address /><Leave /><ProjectsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Core Project/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Project actions' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Project actions' })).getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByDisplayValue('Core Project'), { target: { value: 'Core, renamed' } });
    act(() => back());
    expect(screen.getByTestId('address')).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mutationFor(ISSUE_UPDATE_MUTATION)).toHaveBeenCalledWith(expect.objectContaining({ variables: { id: 'proj-1', input: expect.objectContaining({ title: 'Core, renamed' }) } })));
  });

  it('says so when the address names a project that is gone', async () => {
    render(<MemoryRouter initialEntries={['/projects?open=proj-9']}><Address /><ProjectsPage /></MemoryRouter>);
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'No longer here' })).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('address')).toBeEmptyDOMElement();
  });

  it('gives the focus back to the menu button when a form it opened closes', async () => {
    render(<MemoryRouter initialEntries={['/projects?open=proj-1']}><ProjectsPage /></MemoryRouter>);
    const menu = await screen.findByRole('button', { name: 'Project actions' });
    fireEvent.click(menu);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Project actions' })).getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(menu).toHaveFocus();
  });
});
