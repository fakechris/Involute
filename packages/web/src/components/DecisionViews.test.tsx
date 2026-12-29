import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '../i18n';
import type { SessionViewer } from '../lib/session';
import { getStatusUndoSnapshot, resetStatusUndo } from '../undo/status-undo';
import type { AttentionItemNode } from '../work/types';
import { CandidateDecision } from './CandidateDecision';
import { ContractChangeDecision } from './ContractChangeDecision';
import { sendDecisionKey, type DecisionOutcome } from './DecisionFrame';
import { QuestionDecision } from './QuestionDecision';

/** Candidates, contract changes and questions, each decided on one page (INV-1092). */

const AT = '2026-10-01T09:00:00.000Z';
const viewer = { id: 'me', name: 'Lin', email: 'lin@test', globalRole: 'ADMIN' } as SessionViewer;
const lin = { id: 'me', actorKind: 'HUMAN', name: 'Lin', email: 'lin@test' };
const wei = { id: 'wei', actorKind: 'HUMAN', name: 'Wei', email: 'wei@test' };
const juniper = { id: 'juniper', actorKind: 'AGENT', name: 'Juniper', handle: 'juniper', email: 'juniper@test' };
const states = [{ id: 's-ready', name: 'Ready', type: 'UNSTARTED' }];

let work: Record<string, unknown>;
let bundle: Record<string, unknown>;
let issue: Record<string, unknown> | null;
let previews: { data?: unknown; error?: Error; loading?: boolean };
type Run = ReturnType<typeof vi.fn<(options: unknown) => Promise<unknown>>>;
let runs: Record<string, Run>;
const refetch = vi.fn();
const fetchMore = vi.fn();
const refresh = vi.fn();
const onDecided = vi.fn();
const onNext = vi.fn();
const onRefused = vi.fn();
type Doc = { definitions: Array<{ name?: { value: string } }> };
const nameOf = (doc: Doc) => doc.definitions.find((entry) => entry.name)?.name?.value ?? '';

vi.mock('@apollo/client/react', () => ({
  useApolloClient: () => ({ query: vi.fn().mockResolvedValue({ data: { issuePreviews: [] } }) }),
  useQuery: (doc: Doc, options?: { skip?: boolean }) => (nameOf(doc) === 'WorkPreviews' ? { loading: false, refetch, data: undefined, ...(options?.skip ? {} : previews) } : {
    loading: false,
    refetch,
    fetchMore,
    data: options?.skip ? undefined : nameOf(doc) === 'WorkContextPage' ? { workContext: bundle } : nameOf(doc) === 'FinishedWork' ? { issue, deliveryContext: null } : undefined,
  }),
  useMutation: (doc: Doc) => [(options: unknown) => (runs[nameOf(doc)] ??= vi.fn())(options), { loading: false }],
}));

const lastOutcome = () => onDecided.mock.lastCall![0] as DecisionOutcome;
const bar = () => within(screen.getByRole('region', { name: 'Your decision' }));
const press = (name: string | RegExp) => fireEvent.click(bar().getByRole('button', { name }));
const answers = (name: string, field: string, payload: Record<string, unknown> = {}) => {
  runs[name] = vi.fn().mockResolvedValue({ data: { [field]: { success: true, message: null, ...payload } } });
  return runs[name];
};
const itemOf = (kind: AttentionItemNode['kind'], subjectId: string, actions: string[]) =>
  ({ id: `${kind}:${subjectId}`, kind, since: AT, subjectId, reason: 'Why it waits', actions, groupKey: '', group: null, work }) as unknown as AttentionItemNode;
const shared = (item: AttentionItemNode, outcome: DecisionOutcome | null) => ({ item, viewer, outcome, nextLabel: 'INV-8', onDecided, onNext, onRefused, refresh });

function shows(make: (outcome: DecisionOutcome | null) => React.ReactNode) {
  const shown = render(<MemoryRouter>{make(null)}</MemoryRouter>);
  return {
    result: () => shown.rerender(<MemoryRouter>{make(lastOutcome())}</MemoryRouter>),
    takenBack: () => shown.rerender(<MemoryRouter>{make(null)}</MemoryRouter>),
    /** The queue was read again. */
    fresh: () => { bundle = { ...bundle, work: { ...(bundle.work as object), ...work } }; shown.rerender(<MemoryRouter>{make(null)}</MemoryRouter>); },
  };
}

afterEach(() => cleanup());
beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  resetStatusUndo();
  refetch.mockResolvedValue(undefined);
  fetchMore.mockReset().mockResolvedValue(undefined);
  refresh.mockResolvedValue(undefined);
  runs = {};
  work = {
    id: 'w-1', identifier: 'INV-7', title: 'Filter by postcode', kind: 'ISSUE', acceptance: 'Typing 1010 lists only Vienna.', description: 'Couriers ask for it.',
    outcome: '', scope: 'Only the list', constraints: '', verification: '', revision: 3, repository: 'northwind/app', viewerCanWrite: true, priority: 0,
    labels: { nodes: [] }, parent: { id: 'm', identifier: 'INV-1', kind: 'MILESTONE', title: 'Milestone' }, assignee: null, team: { id: 't', key: 'INV' }, state: { id: 's', name: 'Backlog', type: 'BACKLOG' },
  };
  previews = { data: { issuePreviews: [{ id: 'w-5', reference: 'INV-5', identifier: 'INV-5', title: 'Postcode search', stateName: 'Ready', stateType: 'UNSTARTED' }] } };
  bundle = { work: { ...work, pendingContractAmendment: null, agentRequests: [] }, runs: [], evidence: [] };
  issue = { id: 'w-1', viewerCanWrite: true, openBlockers: [], pullRequests: [], comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } };
});

describe('A candidate', () => {
  const open = () => {
    const item = () => itemOf('CANDIDATE_COMMIT', 'w-1', ['COMMIT', 'REJECT']);
    return shows((outcome) => <CandidateDecision {...shared(item(), outcome)} humans={[lin, wei] as never} states={states} />);
  };

  it('is committed in one press once it has an owner, and offers Undo', async () => {
    const commit = answers('WorkCommit', 'workCommit', { issue: { id: 'w-1', identifier: 'INV-7', revision: 4 } });
    const page = open();
    expect(screen.getByText('Candidate: should this be done?')).toBeInTheDocument();
    expect(screen.getByText('Typing 1010 lists only Vienna.')).toBeInTheDocument();
    press(/Commit/);
    expect(bar().getByText('Choose an owner first: a person answers for committed work.')).toBeInTheDocument();
    expect(commit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Owner for INV-7')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Owner for INV-7'), { target: { value: 'wei' } });
    press(/Commit/);
    await waitFor(() => expect(commit).toHaveBeenCalledWith({ variables: { id: 'w-1', input: { expectedRevision: 3, acceptance: 'Typing 1010 lists only Vienna.', assigneeId: 'wei' } } }));
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    page.result();
    expect(bar().getByText('INV-7 is committed.')).toBeInTheDocument();
    expect(bar().getByText('Assignee: Wei')).toBeInTheDocument();
    expect(bar().getByRole('button', { name: /Undo/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Owner for INV-7')).toBeNull();
  });

  it('asks for the acceptance where it is written, and commits what was typed', async () => {
    Object.assign(work, { acceptance: '', assignee: lin });
    const commit = answers('WorkCommit', 'workCommit', { issue: { id: 'w-1', identifier: 'INV-7', revision: 4 } });
    const page = open();
    press(/Commit/);
    expect(bar().getByText('Write the acceptance first: how will you know it is done?')).toBeInTheDocument();
    expect(screen.getByLabelText('Acceptance for INV-7')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Acceptance for INV-7'), { target: { value: 'It lists Vienna.' } });
    press(/Commit/);
    await waitFor(() => expect(commit).toHaveBeenCalledWith({ variables: { id: 'w-1', input: { expectedRevision: 3, acceptance: 'It lists Vienna.', assigneeId: 'me' } } }));
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    page.result();
    expect(screen.getByText('It lists Vienna.')).toBeInTheDocument();
    // An undo gives the proposal its old text back; what was typed is kept, to commit again.
    page.takenBack();
    expect(screen.getByText('It lists Vienna.')).toBeInTheDocument();
    press(/Commit/);
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(2));
  });

  it('is declined with a reason that is optional, unless it is a bug', async () => {
    const reject = answers('WorkReject', 'workReject', { issue: { id: 'w-1', identifier: 'INV-7', revision: 4 } });
    Object.assign(work, { labels: { nodes: [{ id: 'l', name: 'Bug' }] } });
    const page = open();
    expect(screen.getByText('Candidate bug: should this be fixed?')).toBeInTheDocument();
    press(/Decline…/);
    press('Decline');
    expect(reject).not.toHaveBeenCalled();
    fireEvent.change(bar().getByLabelText('Why not?'), { target: { value: 'WONT_DO' } });
    press('Decline');
    expect(bar().getByText('Write the reason first.')).toBeInTheDocument();
    fireEvent.change(bar().getByLabelText('Your reason'), { target: { value: 'Too rare.' } });
    press('Decline');
    await waitFor(() => expect(reject).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    page.result();
    expect(bar().getByText('Your reason: Too rare.')).toBeInTheDocument();
    expect(bar().getByRole('button', { name: /Undo/ })).toBeInTheDocument();
    page.takenBack();
    press(/Decline…/);
    expect(bar().getByLabelText('Your reason')).toHaveValue('Too rare.');
  });

  it('is closed as a duplicate only on the second press, because that stands', async () => {
    const link = answers('CloseAsDuplicate', 'workLink', { link: { id: 'l', type: 'DUPLICATE_OF', from: { id: 'w-1', revision: 4, commitmentStatus: 'REJECTED' }, to: { id: 'w-5', identifier: 'INV-5' } } });
    const page = open();
    press(/Decline…/);
    fireEvent.change(bar().getByLabelText('Why not?'), { target: { value: 'DUPLICATE' } });
    fireEvent.change(bar().getByLabelText('Duplicate of (optional)'), { target: { value: 'INV-5' } });
    expect(bar().getByText('It closes and is linked to that item. You cannot undo this.')).toBeInTheDocument();
    expect(bar().getByText('INV-5 · Postcode search · Ready')).toBeInTheDocument();
    press('Close as duplicate');
    expect(link).not.toHaveBeenCalled();
    expect(bar().getByText('Press again to close INV-7 as a duplicate of INV-5, “Postcode search”. You cannot undo this.')).toBeInTheDocument();
    press('Close as duplicate');
    await waitFor(() => expect(link).toHaveBeenCalledWith({ variables: { fromId: 'w-1', toId: 'w-5', expectedRevision: 3 } }));
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    page.result();
    expect(bar().getByText('INV-7 is closed as a duplicate of INV-5.')).toBeInTheDocument();
    expect(bar().queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('is declined, with Undo, when an agent had linked the duplicate already and nothing closed yet', async () => {
    answers('CloseAsDuplicate', 'workLink', { link: { id: 'l', type: 'DUPLICATE_OF', from: { id: 'w-1', revision: 3, commitmentStatus: 'CANDIDATE' }, to: { id: 'w-5', identifier: 'INV-5' } } });
    const reject = answers('WorkReject', 'workReject', { issue: { id: 'w-1', identifier: 'INV-7', revision: 6 } });
    const page = open();
    press(/Decline…/);
    fireEvent.change(bar().getByLabelText('Why not?'), { target: { value: 'DUPLICATE' } });
    fireEvent.change(bar().getByLabelText('Duplicate of (optional)'), { target: { value: 'INV-5' } });
    press('Close as duplicate');
    press('Close as duplicate');
    await waitFor(() => expect(reject).toHaveBeenCalledWith({ variables: { id: 'w-1', input: { expectedRevision: 3, resolution: 'DUPLICATE', reason: 'Duplicate of INV-5' } } }));
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    page.result();
    expect(bar().getByRole('button', { name: /Undo/ })).toBeInTheDocument();
  });

  it('is closed as a duplicate of nothing the page could not name', async () => {
    const link = answers('CloseAsDuplicate', 'workLink');
    open();
    press(/Decline…/);
    fireEvent.change(bar().getByLabelText('Why not?'), { target: { value: 'DUPLICATE' } });
    const type = (value: string) => fireEvent.change(bar().getByLabelText('Duplicate of (optional)'), { target: { value } });
    const twice = () => { press('Close as duplicate'); press('Close as duplicate'); };
    type('INV-55');
    twice();
    expect(bar().getAllByText('No item you can open has that identifier.')[0]).toBeInTheDocument();
    expect(bar().getByLabelText('Duplicate of (optional)')).toHaveFocus();
    previews = { error: new Error('offline') };
    type('INV-5');
    twice();
    expect(bar().getAllByText(/That item could not be looked up/)[0]).toBeInTheDocument();
    previews = { data: { issuePreviews: [{ id: 'w-1', reference: 'INV-7', identifier: 'INV-7', title: 'Filter by postcode', stateName: 'Backlog', stateType: 'BACKLOG' }] } };
    type('inv-7');
    twice();
    expect(bar().getAllByText('That is this candidate itself.')[0]).toBeInTheDocument();
    expect(link).not.toHaveBeenCalled();
  });

  it('does not say it closed when someone had committed it meanwhile', async () => {
    answers('CloseAsDuplicate', 'workLink', { link: { id: 'l', type: 'DUPLICATE_OF', from: { id: 'w-1', revision: 4, commitmentStatus: 'COMMITTED' }, to: { id: 'w-5', identifier: 'INV-5' } } });
    open();
    press(/Decline…/);
    fireEvent.change(bar().getByLabelText('Why not?'), { target: { value: 'DUPLICATE' } });
    fireEvent.change(bar().getByLabelText('Duplicate of (optional)'), { target: { value: 'INV-5' } });
    press('Close as duplicate');
    press('Close as duplicate');
    expect(await bar().findByRole('alert')).toBeInTheDocument();
    expect(onDecided).not.toHaveBeenCalled();
  });

  it('opens text that was written elsewhere and not sent, and commits only what is on the page', async () => {
    Object.assign(work, { assignee: lin, constraints: 'Keep the old list.' });
    window.sessionStorage.setItem('involute.draft.proposal:w-1', JSON.stringify({ scope: '', constraints: 'Half a sen', replaces: { scope: 'Only the list', constraints: 'Keep the old list.' } }));
    const commit = answers('WorkCommit', 'workCommit', { issue: { id: 'w-1', identifier: 'INV-7', revision: 4 } });
    open();
    expect(screen.getByText(/You wrote this earlier and did not send it: Scope, Constraints/)).toBeInTheDocument();
    expect(screen.getByLabelText('Scope for INV-7')).toHaveValue('');
    expect(screen.getByLabelText('Constraints for INV-7')).toHaveValue('Half a sen');
    // What an emptied field would remove is on the page too.
    expect(within(screen.getAllByRole('group', { name: 'The proposal says:' })[0]!).getByText('Only the list')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Drop my text' })[0]!);
    expect(screen.queryByLabelText('Scope for INV-7')).toBeNull();
    expect(screen.getByText('Only the list')).toBeInTheDocument();
    // Typing the proposal's own text back does not close the field under the cursor.
    fireEvent.change(screen.getByLabelText('Constraints for INV-7'), { target: { value: 'Keep the old list.' } });
    fireEvent.change(screen.getByLabelText('Constraints for INV-7'), { target: { value: 'Keep both lists.' } });
    press(/Commit/);
    await waitFor(() => expect(commit).toHaveBeenCalledWith({ variables: { id: 'w-1', input: { expectedRevision: 3, acceptance: 'Typing 1010 lists only Vienna.', assigneeId: 'me', constraints: 'Keep both lists.' } } }));
  });

  it('puts the cursor in what was just opened, so typed letters are not taken for shortcuts', () => {
    open();
    act(() => sendDecisionKey('CANDIDATE_COMMIT:w-1', 'other'));
    expect(bar().getByLabelText('Why not?')).toHaveFocus();
    press('Cancel');
    press(/Snooze…/);
    expect(bar().getByRole('button', { name: '7 days' })).toHaveFocus();
    press('Cancel');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Acceptance for INV-7')).toHaveFocus();
    // Editing a text that is there already is no complaint.
    expect(bar().queryByText(/Write the acceptance first/)).toBeNull();
    // Asking again puts the cursor back, and later work on the page leaves it alone.
    press(/Commit/);
    screen.getByLabelText('Comment on this work').focus();
    press(/Commit/);
    expect(screen.getByLabelText('Owner for INV-7')).toHaveFocus();
    screen.getByLabelText('Comment on this work').focus();
    fireEvent.change(screen.getByLabelText('Comment on this work'), { target: { value: 'One more' } });
    expect(screen.getByLabelText('Comment on this work')).toHaveFocus();
  });

  it('is snoozed for a week with H, which can be undone', async () => {
    const snooze = answers('IssueSnooze', 'issueUpdate', { issue: { id: 'w-1', revision: 4, snoozedUntil: '2026-10-08T09:00:00.000Z' } });
    const page = open();
    sendDecisionKey('CANDIDATE_COMMIT:w-1', 'snooze');
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    expect(snooze).toHaveBeenCalledTimes(1);
    page.result();
    expect(bar().getByText(/^INV-7 is snoozed until /)).toBeInTheDocument();
    expect(getStatusUndoSnapshot().undo).toHaveLength(1);
  });

  it('sends only the fields the person changed, whatever an agent has written since', async () => {
    const field = (key: string, label: string) => ({ key, label, description: null, type: 'TEXT', required: false, searchable: false, defaultValue: null, options: [] });
    Object.assign(work, { assignee: lin, fieldDefinitions: [field('area', 'Area'), field('risk', 'Risk')], attributes: { area: 'Old area', risk: 'Low' } });
    const commit = answers('WorkCommit', 'workCommit', { issue: { id: 'w-1', identifier: 'INV-7', revision: 6 } });
    const page = open();
    fireEvent.change(screen.getByLabelText('Risk'), { target: { value: 'High' } });
    fireEvent.blur(screen.getByLabelText('Risk'));
    // An agent replaces one value, adds another and sets a priority while the page is open.
    work = { ...work, revision: 5, attributes: { area: 'New area', risk: 'Low', source: 'survey' } };
    page.fresh();
    expect(screen.getByLabelText('Area')).toHaveValue('New area');
    // Passing through a field is no change to it.
    fireEvent.focus(screen.getByLabelText('Area'));
    fireEvent.blur(screen.getByLabelText('Area'));
    press(/Commit/);
    await waitFor(() => expect(commit).toHaveBeenCalledWith({ variables: { id: 'w-1', input: { expectedRevision: 5, acceptance: 'Typing 1010 lists only Vienna.', assigneeId: 'me', attributes: { risk: 'High' } } } }));
  });

  it('sends nothing for a field that was put back to what it was', async () => {
    Object.assign(work, { assignee: lin, fieldDefinitions: [{ key: 'area', label: 'Area', description: null, type: 'TEXT', required: false, searchable: false, defaultValue: null, options: [] }], attributes: { area: 'Old area' } });
    const commit = answers('WorkCommit', 'workCommit', { issue: { id: 'w-1', identifier: 'INV-7', revision: 6 } });
    const page = open();
    for (const value of ['Mine', 'Old area']) {
      fireEvent.change(screen.getByLabelText('Area'), { target: { value } });
      fireEvent.blur(screen.getByLabelText('Area'));
    }
    work = { ...work, revision: 5, attributes: { area: 'New area' } };
    page.fresh();
    expect(screen.getByLabelText('Area')).toHaveValue('New area');
    press(/Commit/);
    await waitFor(() => expect(commit).toHaveBeenCalledWith({ variables: { id: 'w-1', input: { expectedRevision: 5, acceptance: 'Typing 1010 lists only Vienna.', assigneeId: 'me' } } }));
  });

  it('commits with the owner and priority it has now, unless the person chose others', async () => {
    Object.assign(work, { assignee: lin, labels: { nodes: [{ id: 'l', name: 'bug' }] }, priority: 2 });
    const commit = answers('WorkCommit', 'workCommit', { issue: { id: 'w-1', identifier: 'INV-7', revision: 6 } });
    const page = open();
    work = { ...work, revision: 5, assignee: wei, priority: 1 };
    page.fresh();
    press(/Commit/);
    await waitFor(() => expect(commit).toHaveBeenCalledWith({ variables: { id: 'w-1', input: expect.objectContaining({ expectedRevision: 5, assigneeId: 'wei', priority: 1 }) } }));
  });

  it('says why it cannot be committed when nothing here can fix that', () => {
    Object.assign(work, { assignee: lin, commitBlockers: [{ code: 'PARENT_NOT_COMMITTED', message: 'Its parent is not committed.' }] });
    open();
    expect(within(screen.getByRole('list', { name: 'Read before you decide' })).getAllByRole('listitem')).toHaveLength(1);
    expect(bar().getByRole('button', { name: /Commit/ })).toBeDisabled();
    expect(bar().getByRole('button', { name: /Decline/ })).toBeEnabled();
  });

  it('keeps what was typed when the server refuses, and lets a reader only read', async () => {
    Object.assign(work, { assignee: lin });
    runs.WorkCommit = vi.fn().mockResolvedValue({ data: { workCommit: { success: false, message: 'Changed since you opened it.', issue: null } } });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Acceptance for INV-7'), { target: { value: 'Mine' } });
    press(/Commit/);
    expect(await bar().findByRole('alert')).toBeInTheDocument();
    expect(onDecided).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Acceptance for INV-7')).toHaveValue('Mine');
    cleanup();
    work.viewerCanWrite = false;
    open();
    expect(bar().queryByRole('button')).toBeNull();
  });
});

describe('A contract change', () => {
  const change = { id: 'a-1', createdAt: AT, reason: 'Two couriers share a code.', stale: false, proposedByClaimant: true, proposedBy: juniper, changes: [{ field: 'acceptance', before: 'One code', after: 'Many codes' }] };
  const open = (actions = ['ACCEPT', 'REJECT']) => {
    const item = itemOf('CONTRACT_AMENDMENT', 'a-1', actions);
    return shows((outcome) => <ContractChangeDecision {...shared(item, outcome)} />);
  };
  beforeEach(() => { (bundle.work as Record<string, unknown>).pendingContractAmendment = change; });

  it('shows both texts and the reason, and is approved on the second press', async () => {
    const accept = answers('ContractAmendmentAccept', 'contractAmendmentAccept');
    const page = open();
    expect(screen.getByText('Juniper wants to change the contract')).toBeInTheDocument();
    expect(screen.getByText('One code')).toBeInTheDocument();
    expect(screen.getByText('Many codes')).toBeInTheDocument();
    expect(screen.getByText('Two couriers share a code.')).toBeInTheDocument();
    press(/Approve/);
    expect(accept).not.toHaveBeenCalled();
    press(/Approve/);
    await waitFor(() => expect(accept).toHaveBeenCalledWith({ variables: { input: { amendmentId: 'a-1' } } }));
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    // The server no longer lists the change; the page still shows what was approved.
    (bundle.work as Record<string, unknown>).pendingContractAmendment = null;
    page.result();
    expect(screen.getByText('Many codes')).toBeInTheDocument();
    expect(bar().getByText('You cannot undo this decision.')).toBeInTheDocument();
    expect(bar().queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('is declined with a reason and a second press; a change to the reason starts over', async () => {
    const reject = answers('ContractAmendmentReject', 'contractAmendmentReject');
    open();
    press(/Decline/);
    press('Decline change');
    expect(bar().getByText('Write the reason first.')).toBeInTheDocument();
    const why = bar().getByLabelText('Why not? The proposer reads this.');
    fireEvent.change(why, { target: { value: 'Not now' } });
    press('Decline change');
    fireEvent.change(why, { target: { value: 'Not this month' } });
    press('Decline change');
    expect(reject).not.toHaveBeenCalled();
    press('Decline change');
    await waitFor(() => expect(reject).toHaveBeenCalledWith({ variables: { input: { amendmentId: 'a-1', note: 'Not this month' } } }));
  });

  it('is not decided by a key that is held down', () => {
    const reject = answers('ContractAmendmentReject', 'contractAmendmentReject');
    open();
    press(/Decline/);
    const why = bar().getByLabelText('Why not? The proposer reads this.');
    fireEvent.change(why, { target: { value: 'Not now' } });
    fireEvent.keyDown(why, { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(why, { key: 'Enter', ctrlKey: true, repeat: true });
    expect(reject).not.toHaveBeenCalled();
    // The browser presses a button again for every repeat it is not told to skip.
    expect(fireEvent.keyDown(bar().getByRole('button', { name: 'Decline change' }), { key: 'Enter', repeat: true })).toBe(false);
  });

  it('can only be declined once the contract has moved on', () => {
    Object.assign(bundle.work as object, { pendingContractAmendment: { ...change, stale: true }, acceptance: 'One code per street' });
    open(['REJECT']);
    // Beside the proposal stands what the contract says now, not what it said when this was proposed.
    expect(screen.getByText('One code per street')).toBeInTheDocument();
    expect(screen.queryByText('One code')).toBeNull();
    expect(bar().getByRole('button', { name: /Approve/ })).toBeDisabled();
    expect(bar().getByRole('button', { name: /Decline/ })).toBeEnabled();
  });

  it('shows the text as it is written, so a link to another address is seen to change', () => {
    (bundle.work as Record<string, unknown>).pendingContractAmendment = { ...change, changes: [{ field: 'scope', before: '[the policy](https://a.test/strict)', after: '[the policy](https://a.test/none)' }] };
    open();
    expect(screen.getByRole('group', { name: 'Scope now' })).toHaveTextContent('[the policy](https://a.test/strict)');
    expect(screen.getByRole('group', { name: 'Scope proposed' })).toHaveTextContent('[the policy](https://a.test/none)');
  });

  it('shows no other change under this one’s name', () => {
    (bundle.work as Record<string, unknown>).pendingContractAmendment = { ...change, id: 'a-2' };
    open();
    expect(screen.getByText('This change is no longer waiting for a decision.')).toBeInTheDocument();
    expect(screen.queryByText('Many codes')).toBeNull();
    expect(bar().getByRole('button', { name: /Approve/ })).toBeDisabled();
  });
});

describe('A question', () => {
  const request = { id: 'q-1', body: 'Which couriers first?', state: 'submitted', requestedByActor: juniper, targetActor: lin, answeredCommentId: null };
  const open = (kind: 'AGENT_REQUEST' | 'DECISION_REQUESTED' = 'AGENT_REQUEST', actions = ['ANSWER'], subject = 'q-1', reason = 'Why it waits') => {
    const item = { ...itemOf(kind, subject, actions), reason };
    return shows((outcome) => <QuestionDecision {...shared(item, outcome)} />);
  };
  beforeEach(() => { (bundle.work as Record<string, unknown>).agentRequests = [request]; });

  it('is answered under it, once there are words to send', async () => {
    const answer = answers('AgentRequestAnswer', 'agentRequestAnswer');
    const page = open();
    expect(screen.getByText('Juniper asks you')).toBeInTheDocument();
    expect(screen.getByText('Which couriers first?')).toBeInTheDocument();
    expect(bar().getByText('You cannot take back an answer once it is sent.')).toBeInTheDocument();
    press('Send answer');
    expect(bar().getByText('Write your answer first.')).toBeInTheDocument();
    expect(bar().getByLabelText('Your answer')).toHaveFocus();
    fireEvent.change(bar().getByLabelText('Your answer'), { target: { value: 'The two in Vienna.' } });
    fireEvent.keyDown(bar().getByLabelText('Your answer'), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(answer).toHaveBeenCalledWith({ variables: { input: { requestId: 'q-1', body: 'The two in Vienna.', state: 'completed' } } }));
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    page.result();
    expect(bar().getByText('Your answer went to Juniper.')).toBeInTheDocument();
    expect(bar().queryByRole('button', { name: /Undo/ })).toBeNull();
    expect(bar().getByRole('button', { name: /Next: INV-8/ })).toHaveFocus();
  });

  it('can be asked back', async () => {
    const answer = answers('AgentRequestAnswer', 'agentRequestAnswer');
    open();
    fireEvent.change(bar().getByLabelText('Your answer'), { target: { value: 'Which month?' } });
    press('Ask this back');
    await waitFor(() => expect(answer).toHaveBeenCalledWith({ variables: { input: { requestId: 'q-1', body: 'Which month?', state: 'input-required' } } }));
  });

  it('that came back shows what was asked first, and the reply goes to the same request', async () => {
    const reply = answers('AgentRequestReply', 'agentRequestReply');
    (bundle.work as Record<string, unknown>).agentRequests = [{ ...request, requestedByActor: lin, targetActor: juniper, state: 'input-required', body: 'Please pick two.', answeredCommentId: 'c-1' }];
    issue!.comments = { nodes: [{ id: 'c-1', body: 'By distance or by age?', createdAt: AT, user: juniper, mentions: [] }], pageInfo: { hasNextPage: false, endCursor: null } };
    open('AGENT_REQUEST', ['REPLY']);
    expect(screen.getByText('Juniper asked you something back')).toBeInTheDocument();
    expect(screen.getAllByText('By distance or by age?').length).toBeGreaterThan(0);
    expect(within(screen.getByRole('region', { name: 'What you asked' })).getByText('Please pick two.')).toBeInTheDocument();
    expect(bar().queryByRole('button', { name: 'Ask this back' })).toBeNull();
    fireEvent.change(bar().getByLabelText('Your answer'), { target: { value: 'By age.' } });
    press('Send answer');
    await waitFor(() => expect(reply).toHaveBeenCalledWith({ variables: { requestId: 'q-1', body: 'By age.' } }));
  });

  it('that came back waits for the comment that asks it, and says when that could not be read', async () => {
    (bundle.work as Record<string, unknown>).agentRequests = [{ ...request, requestedByActor: lin, targetActor: juniper, state: 'input-required', body: 'Please pick two.', answeredCommentId: 'c-200' }];
    issue!.comments = { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'c-100' } };
    fetchMore.mockRejectedValue(new Error('offline'));
    open('AGENT_REQUEST', ['REPLY']);
    expect(bar().getByRole('button', { name: 'Send answer' })).toBeDisabled();
    expect(screen.queryByText('Why it waits')).toBeNull();
    expect(await screen.findByText('Could not load everything on this page.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fetchMore).toHaveBeenCalledTimes(2));
  });

  it('from a run is answered with a comment that names its agent', async () => {
    const comment = answers('CommentCreate', 'commentCreate');
    bundle.runs = [{ id: 'r-1', status: 'NEEDS_DECISION', summary: 'Postcode or city?', startedAt: AT, endedAt: AT, actor: juniper }];
    open('DECISION_REQUESTED', ['RESPOND'], 'r-1', 'An agent asked for a decision: Postcode or city?');
    expect(screen.getByText('Postcode or city?')).toBeInTheDocument();
    fireEvent.change(bar().getByLabelText('Your answer'), { target: { value: 'City.' } });
    press('Send answer');
    await waitFor(() => expect(comment).toHaveBeenCalledWith({ variables: { input: { issueId: 'w-1', body: '@juniper City.' } } }));
  });

  it('from a run stays the one it asked, whatever the run reported later', () => {
    bundle.runs = [{ id: 'r-1', status: 'RUNNING', summary: 'Tests are running.', startedAt: AT, endedAt: null, actor: juniper }];
    open('DECISION_REQUESTED', ['RESPOND'], 'r-1', 'An agent asked for a decision: Postcode or city?');
    expect(screen.getByText('Postcode or city?')).toBeInTheDocument();
    expect(screen.queryByText('Tests are running.')).toBeNull();
  });

  it('takes no words before it is known who they go to', () => {
    bundle = null as never;
    issue = null;
    open('DECISION_REQUESTED', ['RESPOND'], 'r-1');
    expect(bar().getByLabelText('Your answer')).toBeDisabled();
  });

  it('keeps the answer when it could not be sent', async () => {
    runs.AgentRequestAnswer = vi.fn().mockRejectedValue(new Error('offline'));
    open();
    fireEvent.change(bar().getByLabelText('Your answer'), { target: { value: 'The two in Vienna.' } });
    press('Send answer');
    expect(await bar().findByRole('alert')).toBeInTheDocument();
    expect(bar().getByLabelText('Your answer')).toHaveValue('The two in Vienna.');
    expect(onDecided).not.toHaveBeenCalled();
  });

  it('says why it was not sent in the language chosen afterwards', async () => {
    runs.AgentRequestAnswer = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    open();
    fireEvent.change(bar().getByLabelText('Your answer'), { target: { value: 'The two in Vienna.' } });
    press('Send answer');
    const said = (await bar().findByRole('alert')).textContent;
    try {
      act(() => setLocale('zh-CN'));
      expect(screen.getByRole('alert').textContent).not.toBe(said);
    } finally {
      act(() => setLocale('en'));
    }
  });

  it('keeps an answer written after coming back while the first is still being sent', async () => {
    let arrive: (value: unknown) => void = () => undefined;
    runs.AgentRequestAnswer = vi.fn(() => new Promise((resolve) => { arrive = resolve; }));
    open();
    fireEvent.change(bar().getByLabelText('Your answer'), { target: { value: 'First thought.' } });
    press('Send answer');
    cleanup();
    open();
    fireEvent.change(bar().getByLabelText('Your answer'), { target: { value: 'Second thought.' } });
    await act(async () => arrive({ data: { agentRequestAnswer: { success: true, message: null } } }));
    cleanup();
    open();
    expect(bar().getByLabelText('Your answer')).toHaveValue('Second thought.');
  });

  it('is not told as unsent when only reading the page again failed', async () => {
    answers('AgentRequestAnswer', 'agentRequestAnswer');
    refresh.mockRejectedValue(new TypeError('Failed to fetch'));
    refetch.mockRejectedValue(new DOMException('aborted', 'AbortError'));
    const page = open();
    fireEvent.change(bar().getByLabelText('Your answer'), { target: { value: 'The two in Vienna.' } });
    press('Send answer');
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    page.result();
    await act(async () => { await Promise.resolve(); });
    expect(refetch).toHaveBeenCalled();
    expect(bar().queryByRole('alert')).toBeNull();
    expect(onRefused).not.toHaveBeenCalled();
  });
});
