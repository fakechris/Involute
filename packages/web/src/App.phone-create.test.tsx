import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IssueSummary } from './board/types';
import { PHONE_SCREEN } from './lib/phone-screen';
import { apolloMocks, boardQueryResult, getDocumentSource, getIssue, renderApp } from './test/app-test-helpers';
import { resetStatusUndo } from './undo/status-undo';

function screenIs(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === PHONE_SCREEN,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

const REPOSITORY = 'fakechris/lumenbox';
const team = boardQueryResult.teams.nodes[0]!;
const data = {
  ...boardQueryResult,
  issueLabels: { nodes: [{ id: 'label-task', name: 'task' }, { id: 'label-bug', name: 'Bug' }, { id: 'label-feature', name: 'Feature' }, { id: 'label-incident', name: 'Incident' }] },
  issues: { ...boardQueryResult.issues, nodes: boardQueryResult.issues.nodes.map((issue) => ({ ...issue, repository: REPOSITORY })) },
  projectSummary: { totalCount: 3, noRepositoryCount: 0, projects: [{ repository: REPOSITORY, name: 'Lumenbox', identifier: 'INV-96', totalCount: 3 }, { repository: 'fakechris/other', name: 'Other', identifier: 'INV-97', totalCount: 0 }] },
};
const placementData = {
  projects: { nodes: [{ id: 'inv-96', identifier: 'INV-96', title: REPOSITORY, kind: 'PROJECT' as const }] },
  milestones: { nodes: [{ id: 'inv-141', identifier: 'INV-141', title: 'Beta', kind: 'MILESTONE' as const, state: { type: 'STARTED' as const } }] },
  epics: { nodes: [] },
};

/** The create mutation, answering as the server does; `refuse` turns it away. */
function creating(refuse?: string) {
  let made = 0;
  const create = vi.fn(async ({ variables: { input } }: { variables: { input: Record<string, unknown> } }) => {
    if (refuse) return { data: { issueCreate: { success: false, message: refuse, issue: null } } };
    made += 1;
    const issue: IssueSummary = { ...getIssue('issue-1'), id: `new-${made}`, identifier: `INV-9${made}`, title: input.title as string, children: { nodes: [] }, state: team.states.nodes.find((state) => state.id === input.stateId)! };
    return { data: { issueCreate: { success: true, message: null, issue } } };
  });
  apolloMocks.useMutation.mockImplementation((document: unknown) => (getDocumentSource(document).includes('mutation IssueCreate') ? [create] : [vi.fn(), {}]));
  return create;
}

const render = (path = '/', shown: unknown = data) => renderApp({ data: shown as typeof data, loading: false, placementData }, [path]);
const pressCreateTab = async () => fireEvent.click(within(await screen.findByRole('navigation', { name: 'Main pages' })).getByRole('button', { name: 'Create issue' }));
const form = () => screen.findByRole('dialog', { name: 'Create issue drawer' });
const open = async (path?: string) => {
  render(path);
  await pressCreateTab();
  return form();
};
const row = (name: string) => within(screen.getByRole('list', { name: 'Properties' })).getByRole('button', { name: new RegExp(`^${name}`) });
const choose = async (name: string, option: string | RegExp) => {
  fireEvent.click(row(name));
  const sheet = await screen.findByRole('dialog', { name });
  fireEvent.click(within(sheet).getByRole('button', { name: option }));
};
const title = () => screen.getByRole('textbox', { name: 'Issue title' }) as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(title(), { target: { value: text } });
const press = async () => {
  const page = await form();
  await act(async () => fireEvent.click(within(page).getByRole('button', { name: 'Create issue' })));
};

describe('creating an issue on a phone (INV-1385)', () => {
  const before = window.matchMedia;
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetStatusUndo();
    screenIs(true);
  });
  afterEach(() => {
    cleanup();
    window.matchMedia = before;
  });

  it('chooses every property here, saves them in one step and opens the issue', async () => {
    const create = creating();
    await open(`/?project=${encodeURIComponent(REPOSITORY)}`);
    expect(title()).toHaveFocus();
    expect(row('Project')).toHaveTextContent('Lumenbox');
    expect(row('Status')).toHaveTextContent('Backlog');

    type('Refund goes\nto the wrong card');
    fireEvent.change(screen.getByRole('textbox', { name: 'Issue description' }), { target: { value: 'After a second payment.' } });
    await choose('Location', 'Beta');
    await choose('Status', 'Ready');
    await choose('Priority', 'High');
    await choose('Assignee', /Admin/);
    await choose('Type', 'Feature');
    await press();

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0].variables.input).toEqual({
      teamId: team.id,
      title: 'Refund goes to the wrong card',
      description: 'After a second payment.',
      parentId: 'inv-141',
      stateId: 'state-ready',
      priority: 2,
      assigneeId: 'user-1',
      labelIds: ['label-feature'],
    });
    // The issue is open in the form's place.
    expect(await screen.findByRole('dialog', { name: 'Issue detail drawer' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Issue title' })).not.toBeInTheDocument();
  });

  it('says what is missing when Create is pressed, and does not offer a canceled start', async () => {
    const create = creating();
    await open();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await press();
    expect(screen.getByRole('alert')).toHaveTextContent('Still needed: Title, Project');
    expect(title()).toHaveFocus();
    type('Refund');
    expect(screen.getByRole('alert')).toHaveTextContent('Still needed: Project');
    await choose('Project', 'Lumenbox');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(row('Status'));
    expect(within(await screen.findByRole('dialog', { name: 'Status' })).queryByRole('button', { name: 'Canceled' })).not.toBeInTheDocument();
  });

  it('keeps what was started when it is closed, with its place and properties', async () => {
    creating();
    const page = await open();
    type('Half written');
    await choose('Project', 'Other');
    await choose('Priority', 'Low');
    fireEvent.click(within(page).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Issue title' })).not.toBeInTheDocument());

    await pressCreateTab();
    await form();
    expect(title()).toHaveValue('Half written');
    expect(row('Project')).toHaveTextContent('Other');
    expect(row('Priority')).toHaveTextContent('Low');
    type('');
    fireEvent.click(within(await form()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Issue title' })).not.toBeInTheDocument());
    await pressCreateTab();
    await form();
    // The choices alone are kept too.
    expect(row('Project')).toHaveTextContent('Other');
    fireEvent.click(screen.getByRole('button', { name: 'Start empty' }));
    expect(title()).toHaveValue('');
    expect(row('Priority')).toHaveTextContent('No priority');
  });

  it('starts a sub-issue under its parent, whatever a draft says', async () => {
    const create = creating();
    render('/?issue=INV-1');
    fireEvent.click(await screen.findByRole('button', { name: /Add sub-issue/ }));
    const page = await form();
    expect(page).toHaveTextContent('Sub-issue of INV-1 — Backlog item');
    expect(within(page).queryByRole('button', { name: /^Location/ })).not.toBeInTheDocument();
    fireEvent.click(row('Type'));
    const sheet = await screen.findByRole('dialog', { name: 'Type' });
    expect(within(sheet).queryByRole('button', { name: 'Epic' })).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    // Its own project chosen again changes nothing.
    await choose('Project', 'Lumenbox');
    type('Read every payment');
    await press();
    expect(create.mock.calls[0]![0].variables.input).toMatchObject({ parentId: 'issue-1' });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Issue title' })).not.toBeInTheDocument());
  });

  it('creates several: the place and the properties stay, and the title is ready for the next', async () => {
    const create = creating();
    await open(`/?project=${encodeURIComponent(REPOSITORY)}`);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Create more' }));
    await choose('Priority', 'Urgent');
    type('First');
    await press();
    await waitFor(() => expect(title()).toHaveValue(''));
    expect(title()).toHaveFocus();
    type('Second');
    await press();
    expect(create.mock.calls.map(([{ variables: { input } }]) => [input.title, input.parentId, input.priority])).toEqual([['First', 'INV-96', 1], ['Second', 'INV-96', 1]]);
    // What the last one had is no draft of a next one.
    fireEvent.click(within(await form()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Issue title' })).not.toBeInTheDocument());
    await pressCreateTab();
    await form();
    expect(row('Priority')).toHaveTextContent('No priority');
  });

  it('hands a bug over to its own report, and an incident is not offered', async () => {
    creating();
    await open();
    type('Refund is late');
    fireEvent.click(row('Type'));
    const sheet = await screen.findByRole('dialog', { name: 'Type' });
    expect(within(sheet).queryByRole('button', { name: /Incident/ })).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: /^Bug/ }));
    const report = await screen.findByRole('dialog', { name: /Report bug/ });
    expect(within(report).getByRole('textbox', { name: 'Bug title' })).toHaveValue('Refund is late');
    expect(screen.queryByRole('textbox', { name: 'Issue title' })).not.toBeInTheDocument();
  });

  it('gives an epic and a decision no Type label, and a decision its outline', async () => {
    const create = creating();
    await open(`/?project=${encodeURIComponent(REPOSITORY)}`);
    await choose('Type', 'Feature');
    await choose('Type', 'Decision');
    expect((screen.getByRole('textbox', { name: 'Issue description' }) as HTMLTextAreaElement).value).toContain('## ');
    type('Pick a card processor');
    await press();
    const { input } = create.mock.calls[0]![0].variables;
    expect(input).toMatchObject({ kind: 'DECISION' });
    expect(input).not.toHaveProperty('labelIds');
  });

  it('says why the server turned it away, next to the button, and keeps the text', async () => {
    creating('Titles are at most 200 characters.');
    await open(`/?project=${encodeURIComponent(REPOSITORY)}`);
    type('Too long');
    await press();
    expect(await screen.findByRole('alert')).toHaveTextContent('Titles are at most 200 characters.');
    expect(title()).toHaveValue('Too long');
  });

  it('is told to someone who may only read, and does not open', async () => {
    creating();
    render('/more', { ...data, teams: { nodes: [{ ...team, viewerCanWrite: false }] } });
    await pressCreateTab();
    expect((await screen.findAllByText(/You can view this work but not change it/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('textbox', { name: 'Issue title' })).not.toBeInTheDocument();
  });

  it('opens Report bug from More before a team was ever shown', async () => {
    creating();
    render('/more');
    fireEvent.click(within(await screen.findByRole('main', { name: 'More' })).getByRole('link', { name: 'Report bug' }));
    expect(await screen.findByRole('dialog', { name: /Report bug/ })).toBeInTheDocument();
  });

  it('is the dialog of a computer there, also from a phone’s link', async () => {
    screenIs(false);
    creating();
    render('/?create=issue');
    const dialog = await form();
    expect(within(dialog).getByLabelText('Work type')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Properties' })).not.toBeInTheDocument();
  });
});
