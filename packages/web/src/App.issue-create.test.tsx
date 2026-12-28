import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  apolloMocks,
  boardQueryResult,
  renderApp,
  type IssueCreateMutationData,
  type IssueSummary,
} from './test/app-test-helpers';
import { getDefaultBoardViewState, writeStoredBoardViewState } from './board/views';
import type { PlacementOptionsQueryData } from './work/types';

const placementData: PlacementOptionsQueryData = {
  projects: { nodes: [{ id: 'project-79', identifier: 'INV-79', title: 'fakechris/Involute', kind: 'PROJECT' }] },
  milestones: {
    nodes: [
      { id: 'milestone-80', identifier: 'INV-80', title: 'M1 Kernel', kind: 'MILESTONE', state: { type: 'STARTED' } },
      { id: 'milestone-81', identifier: 'INV-81', title: 'M0 Done', kind: 'MILESTONE', state: { type: 'COMPLETED' } },
    ],
  },
  epics: { nodes: [{ id: 'epic-82', identifier: 'INV-82', title: 'Search epic', kind: 'EPIC', state: { type: 'UNSTARTED' } }] },
};

function placedState() {
  return {
    data: {
      ...boardQueryResult,
      projectSummary: {
        totalCount: 3,
        noRepositoryCount: 0,
        projects: [
          { repository: 'fakechris/Involute', name: 'Involute', identifier: 'INV-79', totalCount: 3 },
          { repository: 'fakechris/no-project', name: 'fakechris/no-project', identifier: null, totalCount: 1 },
        ],
      },
    },
    loading: false,
    placementData,
  };
}

function mockCreate(id = 'issue-3') {
  const createIssue = vi.fn().mockResolvedValue({
    data: {
      issueCreate: {
        success: true,
        message: null,
        issue: {
          id,
          identifier: 'INV-3',
          revision: 1,
          title: 'Created issue',
          description: 'Created description',
          priority: 0,
          createdAt: '2026-04-02T13:00:00.000Z',
          updatedAt: '2026-04-02T13:00:00.000Z',
          state: { id: 'state-backlog', name: 'Backlog', type: 'BACKLOG' as const, position: 0 },
          team: { id: 'team-1', key: 'INV' },
          labels: { nodes: [] },
          assignee: null,
          children: { nodes: [] },
          parent: null,
          comments: { nodes: [] },
        },
      },
    } satisfies IssueCreateMutationData,
  });
  apolloMocks.useMutation.mockImplementation((document) => {
    const source =
      typeof document === 'string'
        ? document
        : 'loc' in document && document.loc?.source.body
          ? document.loc.source.body
          : String(document);
    return source.includes('mutation IssueCreate') ? [createIssue] : [vi.fn()];
  });
  return createIssue;
}

/** The list view's per-group inline composer, for the Backlog group. */
async function openInlineCreate() {
  writeStoredBoardViewState('INV', { ...getDefaultBoardViewState(), viewMode: 'list' });
  renderApp(placedState(), ['/?team=INV']);
  const create = await screen.findAllByTitle('Create issue in this group');
  fireEvent.click(create[0]!);
  return screen.findByPlaceholderText(/Issue title — creating in/);
}

describe('App issue creation', () => {
  beforeEach(() => {
    window.localStorage.removeItem('involute.createPlacement.INV');
    window.localStorage.removeItem('involute.board.viewState.INV');
  });

  it('shows a newly created SON issue on the Sonata board even when the initial workspace dataset exceeds 200 items', async () => {
    const invIssues = Array.from({ length: 200 }, (_, index) => ({
      id: `inv-issue-${index + 1}`,
      identifier: `INV-${index + 1}`,
      revision: 1,
      title: `Involute issue ${index + 1}`,
      description: `INV issue ${index + 1}`,
      priority: 0,
      createdAt: `2026-04-02T10:${String(index % 60).padStart(2, '0')}:00.000Z`,
      updatedAt: `2026-04-02T10:${String(index % 60).padStart(2, '0')}:00.000Z`,
      state: { id: 'state-backlog', name: 'Backlog', type: 'BACKLOG' as const, position: 0 },
      team: { id: 'team-1', key: 'INV' },
      labels: { nodes: [] },
      assignee: null,
      children: { nodes: [] },
      parent: null,
      comments: { nodes: [] },
    })) satisfies IssueSummary[];

    const sonIssue = {
      id: 'son-issue-425',
      identifier: 'SON-425',
      revision: 1,
      title: 'Newest Sonata issue',
      description: 'Recently created in SON',
      priority: 0,
      createdAt: '2026-04-03T09:00:00.000Z',
      updatedAt: '2026-04-03T09:00:00.000Z',
      state: { id: 'son-backlog', name: 'Backlog', type: 'BACKLOG' as const, position: 0 },
      team: { id: 'team-2', key: 'SON' },
      labels: { nodes: [] },
      assignee: null,
      children: { nodes: [] },
      parent: null,
      comments: { nodes: [] },
    } satisfies IssueSummary;

    renderApp(
      {
        data: {
          ...boardQueryResult,
          issues: {
            nodes: [...invIssues, sonIssue],
            pageInfo: boardQueryResult.issues.pageInfo,
          },
        },
        loading: false,
      },
      ['/'],
    );

    fireEvent.change(await screen.findByLabelText('Select team', {}, { timeout: 3000 }), {
      target: { value: 'SON' },
    });

    expect(await within(screen.getByTestId('column-Backlog')).findByText('SON-425')).toBeInTheDocument();
    expect(screen.getByText('Newest Sonata issue')).toBeInTheDocument();
  });

  // INV-1132
  it('switches to Report bug with what was typed when Bug is chosen, and takes screenshots in the description', async () => {
    renderApp(placedState(), ['/']);
    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    fireEvent.change(within(dialog).getByLabelText('Issue title'), { target: { value: 'Save button overlaps' } });
    fireEvent.change(within(dialog).getByLabelText('Issue description'), { target: { value: 'See the board header' } });
    // The description is the comment editor: paste, drop or attach images.
    expect(within(dialog).getByTitle('Attach file')).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('Work type'), { target: { value: 'BUG' } });
    const bug = await screen.findByRole('dialog', { name: 'Report bug drawer' });
    expect(screen.queryByRole('dialog', { name: 'Create issue drawer' })).not.toBeInTheDocument();
    expect((within(bug).getAllByRole('textbox')[0] as HTMLInputElement).value).toBe('Save button overlaps');
    expect(within(bug).getByDisplayValue('See the board header')).toBeInTheDocument();
  });

  it('creates an issue where the person puts it and shows it in the backlog column', async () => {
    const createIssue = mockCreate();
    renderApp(placedState(), ['/']);

    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    fireEvent.change(within(dialog).getByLabelText('Issue title'), { target: { value: 'Created issue' } });
    fireEvent.change(within(dialog).getByLabelText('Issue description'), { target: { value: 'Created description' } });

    // No context and nothing remembered: it has to be placed first.
    const submit = within(dialog).getByRole('button', { name: 'Create issue' });
    expect(submit).toBeDisabled();
    expect(within(dialog).getByText('Choose where it belongs')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Location')).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText('Project'), { target: { value: 'fakechris/Involute' } });
    const location = within(dialog).getByLabelText('Location') as HTMLSelectElement;
    expect(location.value).toBe('INV-79');
    expect(within(location).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'No milestone',
      'INV-80 — M1 Kernel',
      'Epic · INV-82 — Search epic',
    ]);
    fireEvent.change(location, { target: { value: 'milestone-80' } });
    fireEvent.click(submit);

    await waitFor(() =>
      expect(createIssue).toHaveBeenCalledWith({
        variables: {
          input: { teamId: 'team-1', title: 'Created issue', parentId: 'milestone-80', description: 'Created description' },
        },
      }),
    );
    const backlogColumn = screen.getByTestId('column-Backlog');
    expect(await within(backlogColumn).findByText('INV-3')).toBeInTheDocument();
    expect(within(backlogColumn).getByText('Created issue')).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem('involute.createPlacement.INV') ?? 'null')).toEqual({
      repository: 'fakechris/Involute',
      parentId: 'milestone-80',
    });
  });

  it('does not admit a local creation into a server-filtered IQL result', async () => {
    window.localStorage.setItem('involute.createPlacement.INV', JSON.stringify({ repository: 'fakechris/Involute', parentId: 'milestone-80' }));
    mockCreate('local-creation');
    renderApp(placedState(), ['/']);
    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    fireEvent.change(within(dialog).getByLabelText('Issue title'), { target: { value: 'Created issue' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create issue' }));
    expect(await screen.findByTestId('issue-card-local-creation')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close issue detail drawer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search board issues' }), { target: { value: 'kind:PROJECT' } });
    await waitFor(() => expect(screen.queryByTestId('issue-card-local-creation')).not.toBeInTheDocument());
    // The board asks once typing pauses (INV-2488), so the IQL options follow then.
    await waitFor(() => expect(apolloMocks.useMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      refetchQueries: ['BoardPage'], awaitRefetchQueries: true,
    })));
  });

  it('starts from the last placement, marked "Last used", and submits with Cmd+Enter', async () => {
    window.localStorage.setItem('involute.createPlacement.INV', JSON.stringify({ repository: 'fakechris/Involute', parentId: 'milestone-80' }));
    const createIssue = mockCreate();
    renderApp(placedState(), ['/']);

    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    expect((within(dialog).getByLabelText('Project') as HTMLSelectElement).value).toBe('fakechris/Involute');
    expect((within(dialog).getByLabelText('Location') as HTMLSelectElement).value).toBe('milestone-80');
    expect(within(dialog).getByText(/Last used/)).toBeInTheDocument();

    const title = within(dialog).getByLabelText('Issue title');
    fireEvent.change(title, { target: { value: 'Keyboard issue' } });
    fireEvent.keyDown(title, { key: 'Enter', metaKey: true });
    await waitFor(() =>
      expect(createIssue).toHaveBeenCalledWith({
        variables: { input: { teamId: 'team-1', title: 'Keyboard issue', parentId: 'milestone-80' } },
      }),
    );
  });

  it('prefers the board project filter over the last placement, and drops a finished remembered milestone', async () => {
    window.localStorage.setItem('involute.createPlacement.INV', JSON.stringify({ repository: 'fakechris/Involute', parentId: 'milestone-81' }));
    renderApp(placedState(), ['/']);
    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    const remembered = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    // INV-81 is done, so it is not offered; the picker falls back to No milestone.
    await waitFor(() => expect((within(remembered).getByLabelText('Location') as HTMLSelectElement).value).toBe('INV-79'));
  });

  it('starts at No milestone of the project the board is filtered to', async () => {
    window.localStorage.setItem('involute.createPlacement.INV', JSON.stringify({ repository: 'fakechris/lumenbox', parentId: 'INV-96' }));
    renderApp(placedState(), ['/?project=fakechris/Involute']);
    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    expect((within(dialog).getByLabelText('Project') as HTMLSelectElement).value).toBe('fakechris/Involute');
    expect((within(dialog).getByLabelText('Location') as HTMLSelectElement).value).toBe('INV-79');
    expect(within(dialog).queryByText(/Last used/)).not.toBeInTheDocument();
  });

  it('keeps the dialog open with "Create more" and shows why the server refused', async () => {
    const createIssue = mockCreate();
    createIssue.mockResolvedValueOnce({ data: { issueCreate: { success: false, message: 'Parent issue not found.', issue: null } } });
    renderApp(placedState(), ['/?project=fakechris/Involute']);
    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    fireEvent.click(within(dialog).getByLabelText('Create more'));

    fireEvent.change(within(dialog).getByLabelText('Issue title'), { target: { value: 'First try' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create issue' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Parent issue not found.');
    expect(within(dialog).getByLabelText('Issue title')).toHaveValue('First try');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Create issue' }));
    await waitFor(() => expect(createIssue).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(dialog).getByLabelText('Issue title')).toHaveValue(''));
    expect(screen.getByRole('dialog', { name: 'Create issue drawer' })).toBeInTheDocument();
    expect((within(dialog).getByLabelText('Location') as HTMLSelectElement).value).toBe('INV-79');
  });

  it('brings back what was typed when the dialog was closed by accident', async () => {
    renderApp(placedState(), ['/?project=fakechris/Involute']);
    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    let dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    fireEvent.change(within(dialog).getByLabelText('Issue title'), { target: { value: 'Half written' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close create issue drawer' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create issue drawer' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Create issue' }));
    dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    expect(within(dialog).getByLabelText('Issue title')).toHaveValue('Half written');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start empty' }));
    expect(within(dialog).getByLabelText('Issue title')).toHaveValue('');
  });

  it('puts the title back in the inline field when the server refuses it', async () => {
    window.localStorage.setItem('involute.createPlacement.INV', JSON.stringify({ repository: 'fakechris/Involute', parentId: 'milestone-81' }));
    const createIssue = mockCreate();
    createIssue.mockResolvedValueOnce({ data: { issueCreate: { success: false, message: 'Parent issue not found.', issue: null } } });
    const input = await openInlineCreate();
    fireEvent.change(input, { target: { value: 'Inline issue' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByText('Parent issue not found.')).toBeInTheDocument();
    await waitFor(() => expect(input).toHaveValue('Inline issue'));
  });

  it('creates inline at project level rather than in a remembered milestone', async () => {
    window.localStorage.setItem('involute.createPlacement.INV', JSON.stringify({ repository: 'fakechris/Involute', parentId: 'milestone-81' }));
    const createIssue = mockCreate();
    const input = await openInlineCreate();
    fireEvent.change(input, { target: { value: 'Inline issue' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(createIssue).toHaveBeenCalledTimes(1));
    expect(createIssue.mock.calls[0]![0].variables.input).toMatchObject({ title: 'Inline issue', parentId: 'INV-79' });
  });

  it('finishes an unplaced inline create in the dialog', async () => {
    const createIssue = mockCreate();
    const input = await openInlineCreate();
    fireEvent.change(input, { target: { value: 'Needs a home' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    expect(within(dialog).getByLabelText('Issue title')).toHaveValue('Needs a home');
    expect(createIssue).not.toHaveBeenCalled();
  });

  it('creates a decision directly in the project, starting from the decision outline (INV-791)', async () => {
    const createIssue = mockCreate();
    renderApp(placedState(), ['/?project=fakechris/Involute']);
    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    fireEvent.change(within(dialog).getByLabelText('Work type'), { target: { value: 'DECISION' } });
    expect((within(dialog).getByLabelText('Issue description') as HTMLTextAreaElement).value).toContain('### 2. 决策内容与依据');
    const location = within(dialog).getByLabelText('Location') as HTMLSelectElement;
    expect(within(location).getAllByRole('option').map((option) => option.textContent)).toEqual(['Directly in the project']);
    fireEvent.change(within(dialog).getByLabelText('Issue title'), { target: { value: '不做：自动同步定价页' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create issue' }));
    await waitFor(() => expect(createIssue).toHaveBeenCalledTimes(1));
    expect(createIssue.mock.calls[0]![0].variables.input).toMatchObject({ title: '不做：自动同步定价页', kind: 'DECISION', parentId: 'INV-79' });
  });

  it('creates an issue in a project with no repository, at No milestone or a milestone of it (INV-1918)', async () => {
    const createIssue = mockCreate();
    renderApp(
      {
        data: {
          ...boardQueryResult,
          projectSummary: {
            totalCount: 0,
            noRepositoryCount: 1,
            projects: [],
            projectsWithoutRepository: [{ identifier: 'INV-5', name: 'E2E Demo Project' }],
          },
        },
        loading: false,
        placementData,
      },
      ['/'],
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    expect(within(dialog).queryByRole('note')).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Issue title'), { target: { value: 'Loose issue' } });
    const project = within(dialog).getByLabelText('Project') as HTMLSelectElement;
    expect(within(project).getByRole('option', { name: 'E2E Demo Project' })).toBeInTheDocument();
    fireEvent.change(project, { target: { value: 'project:INV-5' } });

    const location = within(dialog).getByLabelText('Location') as HTMLSelectElement;
    expect(location).toBeEnabled();
    expect(location.value).toBe('INV-5');
    const places = within(location).getAllByRole('option').map((option) => option.textContent);
    expect(places[0]).toBe('No milestone');
    expect(places.length).toBeGreaterThan(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create issue' }));

    await waitFor(() =>
      expect(createIssue).toHaveBeenCalledWith({
        variables: { input: { teamId: 'team-1', title: 'Loose issue', parentId: 'INV-5' } },
      }),
    );
    expect(JSON.parse(window.localStorage.getItem('involute.createPlacement.INV') ?? 'null')).toEqual({
      repository: '',
      parentId: 'INV-5',
      project: 'INV-5',
    });
  });

  it('asks for a project first when the team has none', async () => {
    renderApp({ data: boardQueryResult, loading: false }, ['/']);
    fireEvent.click(await screen.findByRole('button', { name: 'Create issue' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create issue drawer' });
    expect(within(dialog).getByRole('note')).toHaveTextContent('New work goes under a project.');
    expect(within(dialog).getByRole('button', { name: 'Create issue' })).toBeDisabled();
  });
});
