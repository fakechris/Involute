import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionViewer } from '../lib/session';
import { getStatusUndoSnapshot, recordDecisionGesture, resetStatusUndo } from '../undo/status-undo';
import type { AttentionItemNode } from '../work/types';
import { sendDecisionKey, type DecisionOutcome } from './DecisionFrame';
import { FinishedWorkReview } from './FinishedWorkReview';

const AT = '2026-10-01T09:00:00.000Z';
const viewer = { id: 'me', name: 'Lin', email: 'lin@test', globalRole: 'ADMIN' } as SessionViewer;
const agent = { id: 'agent', actorKind: 'AGENT', name: 'Juniper', email: 'juniper@test' };

const listed = {
  id: 'w-1',
  identifier: 'INV-7',
  title: 'Speed up the order list',
  acceptance: '1. Opens in one second\n2. Search still works',
  description: 'The list is slow.',
  revision: 3,
  repository: 'northwind/app',
  viewerCanWrite: true,
  assignee: { id: 'me', actorKind: 'HUMAN', name: 'Lin', email: 'lin@test' },
  team: { id: 't', key: 'INV' },
};
const item = { id: 'WORK_REVIEW:w-1', kind: 'WORK_REVIEW', since: AT, subjectId: 'w-1', reason: '', actions: ['ACCEPT', 'RETURN'], groupKey: '', group: null, work: listed } as unknown as AttentionItemNode;
const run = { id: 'r-1', status: 'COMPLETED', summary: 'It opens in 0.6 seconds.', startedAt: AT, endedAt: AT, actor: agent, contractRevision: 'c1', commitSha: 'abc', followups: { identifiers: [], noneReason: 'nothing open' } };

let bundle: Record<string, unknown>;
let issue: Record<string, unknown>;
let grant: { revision: number } | null;
let loadError: Error | undefined;
const refetch = vi.fn();
const fetchMore = vi.fn();
const runReview = vi.fn();
const createComment = vi.fn();
const nameOf = (doc: { definitions: Array<{ name?: { value: string } }> }) => doc.definitions.find((entry) => entry.name)?.name?.value;

vi.mock('@apollo/client/react', () => ({
  useApolloClient: () => ({ query: vi.fn().mockResolvedValue({ data: { issuePreviews: [] } }) }),
  useQuery: (doc: Parameters<typeof nameOf>[0]) => ({
    loading: false,
    error: loadError,
    refetch,
    fetchMore,
    data: loadError ? undefined : nameOf(doc) === 'WorkContextPage' ? { workContext: bundle } : nameOf(doc) === 'FinishedWork' ? { issue, deliveryContext: { grant } } : undefined,
  }),
  useMutation: (doc: Parameters<typeof nameOf>[0]) => [nameOf(doc) === 'WorkReview' ? runReview : createComment, { loading: false }],
}));

const accepted = { data: { workReview: { success: true, message: null, undoStateId: 's-review', decision: null, issue: { id: 'w-1', identifier: 'INV-7', revision: 4 } } } };
const onDecided = vi.fn();
const onNext = vi.fn();
const refresh = vi.fn().mockResolvedValue(undefined);

function view(outcome: DecisionOutcome | null = null, nextLabel: string | null = 'INV-8') {
  return <MemoryRouter><FinishedWorkReview item={item} viewer={viewer} outcome={outcome} nextLabel={nextLabel} onDecided={onDecided} onNext={onNext} refresh={refresh} /></MemoryRouter>;
}
const bar = () => within(screen.getByRole('region', { name: 'Human review' }));
const lastOutcome = () => onDecided.mock.lastCall![0] as DecisionOutcome;
const press = (name: string | RegExp) => fireEvent.click(bar().getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  resetStatusUndo();
  refetch.mockResolvedValue(undefined);
  fetchMore.mockResolvedValue(undefined);
  runReview.mockResolvedValue(accepted);
  createComment.mockResolvedValue({ data: { commentCreate: { success: true, message: null } } });
  loadError = undefined;
  grant = null;
  bundle = { work: { ...listed, contractDigest: 'c1', pendingContractAmendment: null }, runs: [run], evidence: [] };
  issue = { id: 'w-1', viewerCanWrite: true, openBlockers: [], pullRequests: [], comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } };
});
afterEach(cleanup);

describe('Finished work on one page (INV-1092)', () => {
  it('shows what was asked, the report, the evidence and the comments', () => {
    issue.comments = { nodes: [{ id: 'c1', body: 'Looks close.', createdAt: AT, user: { id: 'dana', name: 'Dana', email: 'dana@test' }, mentions: [] }] };
    bundle.evidence = [{ id: 'e1', kind: 'TEST', url: 'https://ci.test/1', summary: '212 tests passed', createdAt: AT, runId: 'r-1', retractedAt: null, verifications: [] }];
    render(view());
    expect(screen.getByRole('heading', { level: 2, name: 'Speed up the order list' })).toBeInTheDocument();
    expect(screen.getByText('It opens in 0.6 seconds.')).toBeInTheDocument();
    expect(screen.getByText('Opens in one second')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '212 tests passed' })).toHaveAttribute('href', 'https://ci.test/1');
    expect(screen.getByText('Looks close.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All runs and history' })).toHaveAttribute('href', '/work/w-1');
    expect(screen.queryByRole('list', { name: 'Read before you decide' })).toBeNull();
  });

  it('lists what stands in the way before the report', () => {
    issue.openBlockers = [{ id: 'b', identifier: 'INV-9', title: 'Postcode rules' }];
    issue.pullRequests = [{ repository: 'northwind/app', number: 212, url: 'https://github.com/northwind/app/pull/212', title: 'Faster list', state: 'OPEN', mergeSha: null, updatedAt: null }];
    issue.comments = { nodes: [{ id: 'c1', body: '@lin which one?', createdAt: AT, user: { id: 'dana', name: 'Dana', email: null }, mentions: [{ id: 'm', actor: { id: 'me' } }] }] };
    bundle.work = { ...listed, contractDigest: 'c2', pendingContractAmendment: { id: 'a' } };
    bundle.evidence = [{ id: 'e1', kind: 'TEST', url: 'https://ci.test/1', summary: 'Tests', createdAt: AT, runId: null, retractedAt: null, verifications: [{ id: 'v', status: 'FAILED', summary: 'red', createdAt: AT }] }];
    render(view());
    const said = within(screen.getByRole('list', { name: 'Read before you decide' })).getAllByRole('listitem').map((entry) => entry.textContent);
    expect(said).toEqual([
      'Dana mentioned you in the comments and has no answer yet.',
      expect.stringMatching(/^Blocked by .*INV-9.*, which is not finished: Postcode rules$/),
      'Pull request #212 is not merged.',
      'A change to the contract waits for a decision. Decide it before this work.',
      'The contract changed after this report was written.',
      '1 piece of evidence failed its check.',
    ]);
  });

  it('lists a pull request once, though opening and merging each leave evidence', () => {
    const url = 'https://github.com/northwind/app/pull/212';
    issue.pullRequests = [{ repository: 'northwind/app', number: 212, url, title: 'Faster list', state: 'MERGED', mergeSha: 'abc', updatedAt: null }];
    bundle.evidence = [
      { id: 'e2', kind: 'PR', url, summary: 'GitHub PR #212: Faster list (Merged in abc)', createdAt: '2026-10-01T10:00:00.000Z', runId: null, retractedAt: null, verifications: [] },
      { id: 'e1', kind: 'PR', url, summary: 'GitHub PR #212: Faster list', createdAt: AT, runId: null, retractedAt: null, verifications: [] },
    ];
    render(view());
    expect(screen.getAllByRole('link', { name: '#212 Faster list' })).toHaveLength(1);
  });

  it('folds a long report, says so beside the buttons, and opens it in place', () => {
    bundle.runs = [{ ...run, summary: `${Array.from({ length: 12 }, (_, index) => `- Point ${index}`).join('\n')}\n\n## What I left out\n\n${Array.from({ length: 9 }, (_, index) => `- Left ${index}`).join('\n')}` }];
    render(view());
    expect(bar().getByText('Part of the report is still folded.')).toBeInTheDocument();
    expect(screen.queryByText('Left 3')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the rest: What I left out' }));
    expect(screen.getByText('Left 3')).toBeInTheDocument();
    expect(bar().queryByText('Part of the report is still folded.')).toBeNull();
  });

  it('sends the lines that are not met with the reason', async () => {
    render(view());
    press(/Return…/);
    press('Search still works');
    fireEvent.change(bar().getByLabelText('What should change?'), { target: { value: 'Old orders are gone.' } });
    fireEvent.keyDown(bar().getByLabelText('What should change?'), { key: 'Enter', ctrlKey: true });
    const reason = 'Not met:\n- Search still works\n\nOld orders are gone.';
    await waitFor(() => expect(runReview).toHaveBeenCalledWith({ variables: { id: 'w-1', input: { decision: 'REJECTED', expectedRevision: 3, maxComments: 0, reason } } }));
    await waitFor(() => expect(onDecided).toHaveBeenCalledWith(expect.objectContaining({ badge: 'attention.item.returned', revision: 4, final: false })));
    expect(getStatusUndoSnapshot().undo).toHaveLength(1);
  });

  it('keeps the reason when the server refuses, across a reload too', async () => {
    runReview.mockResolvedValue({ data: { workReview: { success: false, message: 'Changed since you opened it.', issue: null, decision: null, undoStateId: null } } });
    const shown = render(view());
    press(/Return…/);
    fireEvent.change(bar().getByLabelText('What should change?'), { target: { value: 'Keep my words' } });
    press('Return to Ready');
    expect(await bar().findByRole('alert')).toBeInTheDocument();
    expect(onDecided).not.toHaveBeenCalled();
    expect(bar().getByLabelText('What should change?')).toHaveValue('Keep my words');
    press('Show the latest version');
    await waitFor(() => expect(bar().queryByRole('alert')).toBeNull());
    expect(refetch).toHaveBeenCalled();
    shown.unmount();
    render(view());
    expect(bar().getByLabelText('What should change?')).toHaveValue('Keep my words');
  });

  it('asks twice before deciding a delivery package, and says it stands', async () => {
    grant = { revision: 1 };
    runReview.mockResolvedValue({ data: { workReview: { ...accepted.data.workReview, undoStateId: null } } });
    render(view());
    press(/Accept/);
    expect(bar().getByText('You cannot undo this. Press again to confirm.')).toBeInTheDocument();
    expect(runReview).not.toHaveBeenCalled();
    press(/Accept/);
    await waitFor(() => expect(onDecided).toHaveBeenCalledWith(expect.objectContaining({ final: true, undoId: null })));
    const outcome = lastOutcome();
    cleanup();
    render(view(outcome));
    expect(bar().getByText(/You cannot undo this decision\./)).toBeInTheDocument();
    expect(bar().queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  const gesture = (id: string) => recordDecisionGesture([{ issueId: id, identifier: id, decision: 'ACCEPTED', phase: 'decided', revision: 4, reviewStateId: 's-review' }], { quiet: true });

  it('shows the result with Undo and the next item in focus, and Finish on the last one', async () => {
    const shown = render(view());
    press(/Accept/);
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    const outcome = lastOutcome();
    shown.rerender(view(outcome));
    expect(bar().getByText('Accepted. INV-7 is Done.')).toBeInTheDocument();
    expect(bar().getByText('Juniper is told.')).toBeInTheDocument();
    expect(bar().getByRole('button', { name: /Undo/ })).toBeInTheDocument();
    expect(bar().getByRole('button', { name: /Next: INV-8/ })).toHaveFocus();
    shown.rerender(view(outcome, null));
    press(/Finish/);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('takes Undo away once something else was done, so it never takes back other work', async () => {
    const shown = render(view());
    press(/Accept/);
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    shown.rerender(view(lastOutcome()));
    expect(bar().getByRole('button', { name: /Undo/ })).toBeInTheDocument();
    act(() => { gesture('w-2'); });
    expect(bar().queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('keeps what is typed while a comment is being sent', async () => {
    let done: (value: unknown) => void = () => undefined;
    createComment.mockReturnValue(new Promise((resolve) => { done = resolve; }));
    render(view());
    const box = screen.getByLabelText('Comment on this work');
    fireEvent.change(box, { target: { value: 'First' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    fireEvent.change(box, { target: { value: 'Second' } });
    await act(async () => done({ data: { commentCreate: { success: true, message: null } } }));
    expect(box).toHaveValue('Second');
  });

  it('blocks both decisions through a failed page and reveals the unanswered 101st comment after retry', async () => {
    const user = { id: 'dana', name: 'Dana', email: null };
    const nodes = Array.from({ length: 100 }, (_, n) => ({ id: String(n), body: 'Progress', createdAt: AT, user, mentions: [] }));
    issue.comments = { nodes, pageInfo: { hasNextPage: true, endCursor: 'page-one' } };
    fetchMore.mockRejectedValueOnce(new Error('offline'));
    const shown = render(view());
    expect(bar().getByRole('button', { name: /Accept/ })).toBeDisabled();
    expect(bar().getByRole('button', { name: /Return…/ })).toBeDisabled();
    act(() => sendDecisionKey(item.id, 'main'));
    expect(await screen.findByText('Could not load everything on this page.')).toBeInTheDocument();
    press(/Accept/);
    act(() => sendDecisionKey(item.id, 'other'));
    expect(runReview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fetchMore).toHaveBeenCalledTimes(2));
    expect(bar().getByRole('button', { name: /Accept/ })).toBeDisabled();
    const last = { id: '101', body: '@Lin check the report', createdAt: '2026-10-01T10:00:00.000Z', user, mentions: [{ id: 'm', actor: { id: 'me' } }] };
    issue = fetchMore.mock.calls[1]![0].updateQuery({ issue }, {
      fetchMoreResult: { issue: { ...issue, comments: { nodes: [last], pageInfo: { hasNextPage: false, endCursor: null } } } },
    }).issue;
    shown.rerender(view());
    expect(screen.getByText(/Dana mentioned you/)).toBeInTheDocument();
    press(/Accept/);
    await waitFor(() => expect(runReview).toHaveBeenCalledTimes(1));
  });

  it('offers a retry instead of deciding when the next comment cursor is missing', async () => {
    issue.comments = { nodes: [], pageInfo: { hasNextPage: true, endCursor: null } };
    render(view());
    expect(bar().getByRole('button', { name: /Accept/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(fetchMore).not.toHaveBeenCalled();
  });

  it('reads every page of comments before saying that someone waits for an answer', () => {
    const asked = { id: 'c1', body: '@lin which one?', createdAt: AT, user: { id: 'dana', name: 'Dana', email: null }, mentions: [{ id: 'm', actor: { id: 'me' } }] };
    issue.comments = { nodes: [asked], pageInfo: { hasNextPage: true, endCursor: 'cursor-1' } };
    render(view());
    expect(screen.queryByText(/mentioned you/)).toBeNull();
    expect(screen.getByText(/Not all comments are loaded/)).toBeInTheDocument();
    expect(fetchMore).toHaveBeenCalledWith(expect.objectContaining({ variables: { after: 'cursor-1' } }));
    const { updateQuery } = fetchMore.mock.calls[0]![0] as { updateQuery: (previous: unknown, more: unknown) => { issue: { comments: { nodes: Array<{ id: string }>; pageInfo: { hasNextPage: boolean } } } } };
    const answer = { ...asked, id: 'c2', user: { id: 'me', name: 'Lin', email: null }, mentions: [] };
    const merged = updateQuery({ issue, deliveryContext: null }, { fetchMoreResult: { issue: { ...issue, comments: { nodes: [asked, answer], pageInfo: { hasNextPage: false, endCursor: null } } } } });
    expect(merged.issue.comments.nodes.map((comment) => comment.id)).toEqual(['c1', 'c2']);
    expect(merged.issue.comments.pageInfo.hasNextPage).toBe(false);
  });

  it('posts a comment and leaves the work where it is', async () => {
    render(view());
    const box = screen.getByLabelText('Comment on this work');
    fireEvent.change(box, { target: { value: ' Which build? ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(createComment).toHaveBeenCalledWith({ variables: { input: { issueId: 'w-1', body: 'Which build?' } } }));
    await waitFor(() => expect(box).toHaveValue(''));
    expect(runReview).not.toHaveBeenCalled();
  });

  it('keeps Enter on its own buttons away from the queue, which would open another page', () => {
    const outside = vi.fn();
    window.addEventListener('keydown', outside);
    render(view());
    fireEvent.keyDown(bar().getByRole('button', { name: /Accept/ }), { key: 'Enter' });
    expect(outside).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outside);
  });

  it('lets someone who can only read see everything but decide nothing', () => {
    issue.viewerCanWrite = false;
    render(view());
    expect(screen.getByText('It opens in 0.6 seconds.')).toBeInTheDocument();
    expect(bar().queryByRole('button')).toBeNull();
    expect(bar().getByRole('note')).toBeInTheDocument();
    expect(screen.queryByLabelText('Comment on this work')).toBeNull();
  });

  it('decides nothing until the report could be loaded, and offers another try', () => {
    loadError = new Error('offline');
    render(view());
    expect(screen.getByText('Could not load everything on this page.')).toBeInTheDocument();
    expect(bar().getByRole('button', { name: /Accept/ })).toBeDisabled();
    expect(bar().getByRole('button', { name: /Return/ })).toBeDisabled();
    expect(bar().getByText('You can decide once everything is loaded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Try again|Retry/ }));
    expect(refetch).toHaveBeenCalledTimes(2);
  });
});
