import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IssueSummary } from './board/types';
import { readDraft, writeDraft } from './lib/drafts';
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

const states = boardQueryResult.teams.nodes[0]!.states.nodes;
const state = (id: string) => states.find((candidate) => candidate.id === id)!;
const shown: IssueSummary = {
  ...getIssue('issue-1'),
  title: 'Refund goes to the wrong card',
  description: 'It shows after a **second** payment.',
  acceptance: '1. The refund goes back to the card that paid.\n2. The receipt names it.',
  outcome: 'Refunds are right.',
  commitmentStatus: 'COMMITTED',
  state: state('state-progress'),
  team: { ...getIssue('issue-1').team, states: { nodes: states } },
  priority: 2,
  children: { nodes: [
    { id: 'child-1', identifier: 'INV-41', title: 'Read every payment', state: state('state-done') },
    { id: 'child-2', identifier: 'INV-42', title: 'Show each share', state: state('state-ready') },
  ] },
  comments: { nodes: [{ id: 'comment-1', body: 'Seen twice today', createdAt: '2026-04-02T10:30:00.000Z', user: { id: 'user-1', name: 'Admin', email: 'admin@involute.local' } }] },
};
const data = { ...boardQueryResult, issues: { ...boardQueryResult.issues, nodes: [shown, ...boardQueryResult.issues.nodes.filter((issue) => issue.id !== 'issue-1')] } };

/** Every mutation of the page, by its name; the update answers with the issue as the input left it. */
function mutations(patch: { refuse?: string } = {}) {
  const update = vi.fn(async ({ variables: { input } }: { variables: { id: string; input: Record<string, unknown> } }) => ({ data: { issueUpdate: patch.refuse
    ? { success: false, message: patch.refuse, issue: null }
    : { success: true, message: null, issue: { ...shown, ...input, ...(input.stateId ? { state: state(input.stateId as string) } : {}), revision: 2 } } } }));
  const comment = vi.fn(async ({ variables: { input } }: { variables: { input: { body: string } } }) => ({ data: { commentCreate: { success: true, comment: { id: 'comment-2', body: input.body, createdAt: '2026-04-02T11:00:00.000Z', user: { id: 'user-1', name: 'Admin', email: 'admin@involute.local' } } } } }));
  apolloMocks.useMutation.mockImplementation((document: unknown) => {
    const source = getDocumentSource(document);
    if (source.includes('mutation IssueUpdate')) return [update];
    if (source.includes('mutation CommentCreate')) return [comment];
    return [vi.fn(), {}];
  });
  return { update, comment };
}

const open = async (path = '/issue/INV-1') => {
  renderApp({ data, loading: false, issuePageData: { issue: shown } }, [path]);
  await screen.findByRole('heading', { name: shown.title });
};
const property = (name: string) => within(screen.getByRole('group', { name: 'Properties' })).getByRole('button', { name: new RegExp(`^${name}:`) });

describe('the issue page of a phone (INV-1385)', () => {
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

  it('is one page: what it is, what must be true, and the comments', async () => {
    mutations();
    await open();
    expect(property('Status')).toHaveTextContent('In Progress');
    expect(property('Priority')).toHaveTextContent('High');
    expect(screen.getByText('second').tagName).toBe('STRONG');
    expect(screen.getByText('The receipt names it.').closest('ol')?.children).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Sub-issues 1 of 2 done' })).toBeInTheDocument();
    expect(screen.getByText('Seen twice today')).toBeInTheDocument();
    // One bar: back, the number and the menu. No search, and nothing to type a title in by accident.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^INV-1$/);
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Issue title' })).not.toBeInTheDocument();
  });

  it('opens what is read less often on demand', async () => {
    mutations();
    await open();
    expect(screen.queryByText('Refunds are right.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'The rest of the contract' }));
    expect(screen.getByText('Refunds are right.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Issue cycle' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More properties' }));
    expect(screen.getByRole('combobox', { name: 'Issue cycle' })).toBeInTheDocument();
  });

  it('changes a property from a sheet', async () => {
    const { update } = mutations();
    await open();
    fireEvent.click(property('Status'));
    const sheet = screen.getByRole('dialog', { name: 'Status' });
    expect(within(sheet).getByRole('button', { name: /In Progress/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(sheet).getByRole('button', { name: /Ready/ }));
    await waitFor(() => expect(property('Status')).toHaveTextContent('Ready'));
    expect(update).toHaveBeenCalledWith({ variables: { id: 'issue-1', input: { stateId: 'state-ready', expectedRevision: shown.revision } } });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(property('Priority'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Priority' })).getByRole('button', { name: /Urgent/ }));
    await waitFor(() => expect(update).toHaveBeenLastCalledWith({ variables: { id: 'issue-1', input: { priority: 1, expectedRevision: 2 } } }));
  });

  it('saves the title and the description in one go, and keeps them when that is refused', async () => {
    const { update } = mutations({ refuse: 'Someone changed this issue first.' });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit title and description' }));
    const form = screen.getByRole('dialog', { name: 'Edit title and description' });
    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: '' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(within(form).getByText('Write a title first.')).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: 'Refund the right card' } });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Issue description' }), { target: { value: 'Every time.' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(await within(form).findByText('Someone changed this issue first.')).toBeInTheDocument();
    expect(update).toHaveBeenCalledWith({ variables: { id: 'issue-1', input: { title: 'Refund the right card', description: 'Every time.', expectedRevision: shown.revision } } });

    // Closed without saving: the page shows what is saved, and says there is more.
    fireEvent.click(within(form).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('heading', { name: shown.title })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByLabelText('Title')).toHaveValue('Refund the right card');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  it('edits the contract in a form of its own, with the draft that was left', async () => {
    const { update } = mutations();
    writeDraft('contract:issue-1', { scope: { text: 'Cards only', replaces: '' } }, {});
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const form = screen.getByRole('dialog', { name: 'Edit contract' });
    expect(within(form).getByLabelText('Contract Acceptance')).toHaveFocus();
    expect(within(form).getByLabelText('Contract Scope')).toHaveValue('Cards only');
    fireEvent.click(within(form).getByRole('button', { name: 'Save contract' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(update).toHaveBeenCalledWith({ variables: { id: 'issue-1', input: { scope: 'Cards only', expectedRevision: shown.revision } } });
    expect(readDraft('contract:issue-1', null)).toBeNull();
  });

  it('posts a comment from the bottom of the screen', async () => {
    const { comment } = mutations();
    await open();
    const box = screen.getByRole('textbox', { name: 'Comment body' });
    fireEvent.change(box, { target: { value: 'It is the old card' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    expect(await within(screen.getByRole('list', { name: 'Issue comments' })).findByText('It is the old card')).toBeInTheDocument();
    expect(comment).toHaveBeenCalledWith({ variables: { input: { issueId: 'issue-1', body: 'It is the old card' } } });
    await waitFor(() => expect(box).toHaveValue(''));
  });

  it('can only be read by a Viewer', async () => {
    mutations();
    renderApp({ data, loading: false, issuePageData: { issue: { ...shown, viewerCanWrite: false } } }, ['/issue/INV-1']);
    await screen.findByRole('heading', { name: shown.title });
    expect(property('Status')).toBeDisabled();
    expect(screen.queryByRole('textbox', { name: 'Comment body' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const menu = screen.getByRole('dialog', { name: 'INV-1' });
    expect(within(menu).getAllByRole('button').map((button) => button.textContent)).toEqual(['', 'Close', 'Copy link', 'Work context']);
  });

  it('opens over the list, and what it saves shows in the list', async () => {
    mutations();
    renderApp({ data, loading: false, issuePageData: { issue: shown } }, ['/?issue=INV-1']);
    const over = await screen.findByRole('dialog', { name: 'Issue detail drawer' });
    fireEvent.click(await within(over).findByRole('button', { name: /^Status:/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Status' })).getByRole('button', { name: /Ready/ }));
    await waitFor(() => expect(within(over).getByRole('button', { name: /^Status:/ })).toHaveTextContent('Ready'));
    fireEvent.click(within(over).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Issue detail drawer' })).not.toBeInTheDocument());
    fireEvent.click(within(screen.getByRole('group', { name: 'Status' })).getByRole('button', { name: /^Ready/ }));
    expect(screen.getByRole('button', { name: 'Change status: Ready, INV-1' })).toBeInTheDocument();
  });

  it('goes back when Undo takes back the creation of the open issue', async () => {
    mutations();
    renderApp({ data, loading: false, issuePageData: { issue: shown } }, ['/?issue=INV-1']);
    const over = await screen.findByRole('dialog', { name: 'Issue detail drawer' });
    await within(over).findByRole('button', { name: /^Status:/ });
    act(() => {
      window.dispatchEvent(new CustomEvent('involute:issue-undo-applied', { detail: { issues: [], issueIds: [shown.id], deletedIds: [shown.id] } }));
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Issue detail drawer' })).not.toBeInTheDocument());
  });

  it('is not on a computer', async () => {
    mutations();
    screenIs(false);
    renderApp({ data, loading: false, issuePageData: { issue: shown } }, ['/issue/INV-1']);
    expect(await screen.findByRole('textbox', { name: 'Issue title' })).toHaveValue(shown.title);
    expect(screen.queryByRole('group', { name: 'Properties' })).not.toBeInTheDocument();
  });
});
