import { ApolloClient, ApolloLink, InMemoryCache, Observable } from '@apollo/client';
import { ApolloProvider } from '@apollo/client/react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newestAnswerLink } from '../lib/newest-answer';
import { CommitUndoHost } from '../undo/CommitUndoHost';
import { DecisionUndoHost } from '../undo/DecisionUndoHost';
import { LinkUndoHost } from '../undo/LinkUndoHost';
import { recordLinkGesture, redoStatusGesture, resetStatusUndo, undoStatusGesture } from '../undo/status-undo';
import { AttentionPage } from './AttentionPage';

/**
 * What goes wrong between two answers from the server (INV-1092). The page runs
 * here on the real client and cache: a mocked query cannot answer late, answer
 * twice with one reply, or put one answer's revision over another's text.
 */
vi.mock('../lib/session', async (original) => ({
  ...(await original<object>()),
  fetchSessionState: vi.fn().mockResolvedValue({ authenticated: true, viewer: { email: 'o@test', globalRole: 'USER', id: 'u1', name: 'Owner' } }),
}));

type Reply = Record<string, unknown>;
type Variables = Record<string, any>;

const since = '2026-01-01T00:00:00.000Z';
const owner = { __typename: 'User', id: 'u1', name: 'Owner', email: 'o@test', handle: null, actorKind: 'HUMAN' };
const agent = { __typename: 'User', id: 'a1', name: 'Mia', email: null, handle: 'mia', actorKind: 'AGENT' };

function work(id: string, identifier: string, extra: Reply = {}): Reply {
  return {
    __typename: 'Issue', id, identifier, title: `Title ${identifier}`, description: '', commitmentStatus: 'CANDIDATE', hasPendingDeliveryChange: false, commitBlockers: [], attributes: {}, fieldDefinitions: [],
    kind: 'ISSUE', revision: 1, outcome: '', scope: 'As written', constraints: '', acceptance: 'It works.', verification: '', repository: 'a/b', snoozedUntil: null, source: null, priority: 0,
    labels: { __typename: 'LabelConnection', nodes: [] }, createdAt: since, parent: { __typename: 'Issue', id: 'm1', identifier: 'INV-1', title: 'M', kind: 'MILESTONE' }, dependencyHints: [], viewerCanWrite: true, attachments: [],
    team: { __typename: 'Team', id: 't1', key: 'INV', name: 'T' }, assignee: owner, proposedByActor: null, state: { __typename: 'WorkflowState', id: 's1', name: 'Backlog', type: 'BACKLOG', position: 0 }, ...extra,
  };
}

function item(kind: string, about: Reply, actions: string[], subjectId = about.id as string): Reply {
  return {
    __typename: 'AttentionItem', id: `${kind}:${subjectId}`, kind, subjectId, actions, reason: 'Waits', since, groupKey: 'm1', group: { __typename: 'Issue', id: 'm1', identifier: 'INV-1', title: 'M', kind: 'MILESTONE' },
    overdue: false, unblocked: false, wouldBeAutomatic: null, waitingOn: [], reversibleReviewRevision: null, work: about,
  };
}
const candidate = (about: Reply) => item('CANDIDATE_COMMIT', about, ['COMMIT', 'REJECT']);
const finished = (about: Reply) => ({ ...item('WORK_REVIEW', { commitmentStatus: 'COMMITTED', ...about }, ['ACCEPT', 'RETURN']), reversibleReviewRevision: about.revision });

const report = (summary: string): Reply => ({
  __typename: 'WorkRun', executionId: null, executionRevokedAt: null, id: `r-${summary}`, publicId: `p-${summary}`, actorId: 'a1', claimId: null, baseRevision: 1, status: 'COMPLETED', phase: null, summary, actor: agent, externalUrl: null,
  startedAt: since, endedAt: since, lastActivityAt: null, staleNotifiedAt: null, presence: null, followups: null, scheduleRound: null, repository: null, commitSha: null, noCommitReason: null, pullRequestNumber: null, contractRevision: null,
});

let queue: Reply[] = [];
let runs: Reply[] = [];
let requests: Reply[] = [];
let offline: Set<string>;
let sent: Array<{ name: string; variables: Variables }> = [];
let answers: Record<string, (variables: Variables) => Reply>;
/** Requests that are held back until the test lets them through, in the order they were made. */
let holding: string | null = null;
let held: Array<() => void> = [];

/** How many items the server hands out at a time. */
let pageSize = 200;
const page = (v: Variables) => {
  const from = v.after ? queue.findIndex((entry) => entry.id === v.after) + 1 : 0;
  const nodes = queue.slice(from, from + pageSize);
  return {
  attentionSummary: { __typename: 'AttentionSummary', total: queue.length, byKind: [] },
  handledForYou: [],
  attention: { __typename: 'AttentionConnection', nodes, pageInfo: { __typename: 'PageInfo', hasNextPage: from + pageSize < queue.length, endCursor: nodes.at(-1)?.id ?? null } },
  teams: {
    __typename: 'TeamConnection',
    nodes: [{ __typename: 'Team', id: 't1', key: 'INV', states: { __typename: 'WorkflowStateConnection', nodes: [] }, memberships: { __typename: 'MembershipConnection', nodes: [{ __typename: 'Membership', id: 'mm', user: owner }] } }],
  },
  };
};
const waiting = (id: string) => queue.find((entry) => (entry.work as Reply).id === id)!.work as Reply;

const ok = (field: string, issue: Reply | null, more: Reply = {}) => ({ [field]: { __typename: 'Payload', success: true, message: null, ...(issue ? { issue: { __typename: 'Issue', ...issue } } : {}), ...more } });

const server = new ApolloLink((operation) => new Observable((observer) => {
  const name = operation.operationName!;
  sent.push({ name, variables: operation.variables });
  let gone = false;
  // The server reads at once; its answer may take its time.
  const answer = offline.has(name) || !answers[name] ? null : structuredClone(answers[name](operation.variables));
  const arrive = () => {
    if (gone) return;
    if (!answer) { observer.error(new TypeError(`Failed to fetch ${name}`)); return; }
    observer.next({ data: answer });
    observer.complete();
  };
  if (holding === name) held.push(arrive);
  else setTimeout(arrive, 1);
  return () => { gone = true; };
}));

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
const letThrough = async (index: number) => { await act(async () => { held[index]!(); }); await settle(); };
const press = async (key: string, init: KeyboardEventInit = {}) => { fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init }); await settle(); };
const inputs = (name: string) => sent.filter((entry) => entry.name === name).map((entry) => entry.variables);
const rows = () => [...document.querySelectorAll('[data-list-key-id]')].map((row) => /INV-\d+/.exec(row.textContent ?? '')?.[0]);
const next = async () => { fireEvent.click(pane().getByRole('button', { name: /^(Next|Done)/ })); await settle(); };
const pane = () => within(document.getElementById('attention-decision')!);

let client: ApolloClient;
/** The same list asked for by something else on the page. */
const refreshed = async () => { await act(async () => { await client.refetchQueries({ include: ['AttentionPage'] }).catch(() => undefined); }); await settle(); };

async function open(path = '/todo', kept?: ApolloClient) {
  client = kept ?? new ApolloClient({ cache: new InMemoryCache(), link: newestAnswerLink().concat(server), defaultOptions: { watchQuery: { fetchPolicy: 'cache-and-network', nextFetchPolicy: 'cache-first' } } });
  render(
    <ApolloProvider client={client}>
      <CommitUndoHost /><DecisionUndoHost /><LinkUndoHost />
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/todo/:ref?" element={<AttentionPage />} /><Route path="*" element={<p>elsewhere</p>} /></Routes>
      </MemoryRouter>
    </ApolloProvider>,
  );
  await settle();
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetStatusUndo();
  [queue, runs, requests, sent, held, holding, offline, pageSize] = [[], [], [], [], [], null, new Set(), 200];
  answers = {
    AttentionPage: page,
    FinishedWork: (v) => ({ issue: { __typename: 'Issue', id: v.id, viewerCanWrite: true, openBlockers: [], pullRequests: [], comments: { __typename: 'CommentConnection', nodes: [], pageInfo: { __typename: 'PageInfo', hasNextPage: false, endCursor: null } } }, deliveryContext: null }),
    WorkContextPage: (v) => ({
      workContext: {
        __typename: 'WorkContext',
        work: { ...waiting(v.id), deliveryRootId: null, agentRequests: requests, pendingContractAmendment: null, repositoryProvider: null, repositoryHost: null, contractDigest: null },
        ancestors: [], blockedBy: [], blocks: [], claim: null, runs, evidence: [], reviewDecisions: [], audits: [],
      },
    }),
    WorkTriageSuggestions: () => ({ workTriageSuggestions: { __typename: 'Triage', status: 'none', degraded: false, observationId: null, suggestions: [] } }),
  };
});
afterEach(cleanup);

/** Commit and its undo as the server does them: the queue and the revision move with each. */
function commits(about: Reply) {
  let revision = about.revision as number;
  const rest = () => queue.filter((entry) => (entry.work as Reply).id !== about.id);
  const wrong = (v: Variables) => v.input.expectedRevision !== revision;
  answers.WorkCommit = (v) => {
    if (wrong(v)) return { workCommit: { __typename: 'Payload', success: false, message: 'Someone changed it.', issue: null } };
    revision += 1;
    queue = rest();
    return ok('workCommit', { id: about.id, identifier: about.identifier, revision, commitmentStatus: 'COMMITTED' });
  };
  answers.WorkUncommit = () => {
    revision += 1;
    queue = [candidate({ ...about, revision }), ...rest()];
    return ok('workUncommit', { id: about.id, identifier: about.identifier, revision, commitmentStatus: 'CANDIDATE' });
  };
}

/** An agent asks the person something about this work. */
function asks(about: Reply): Reply {
  requests = [{ __typename: 'AgentRequest', id: 'q1', state: 'SUBMITTED', presence: null, deadlineAt: null, hopCount: 0, handoff: null, rootRequestId: 'q1', handedOffFromId: null, failureReason: null, answeredCommentId: null, body: 'Which one?', requestedByActor: agent, targetActor: owner }];
  answers.AgentRequestAnswer = () => { queue = queue.filter((entry) => entry.subjectId !== 'q1'); return ok('agentRequestAnswer', null); };
  return item('AGENT_REQUEST', about, ['ANSWER'], 'q1');
}
async function answer() {
  fireEvent.change(pane().getByLabelText('Your answer'), { target: { value: 'The second.' } });
  fireEvent.click(pane().getByRole('button', { name: /^Send/ }));
  await settle();
}

describe('Deciding before the list has come back', () => {
  it('shows an item again that was undone while the list was still loading', async () => {
    const about = work('w1', 'INV-20');
    queue = [candidate(about), candidate(work('w2', 'INV-21'))];
    commits(about);
    await open();
    holding = 'AttentionPage';
    await press('a');
    expect(pane().getByText('INV-20 is committed.')).toBeInTheDocument();
    await press('z');
    expect(held).toHaveLength(2);
    // The one asked for before the undo arrives last, and says nothing any more.
    await letThrough(1);
    await letThrough(0);
    expect(rows()).toEqual(['INV-20', 'INV-21']);
    expect(pane().getByRole('button', { name: /Commit/ })).toBeEnabled();
  });

  it('sends the newest version when an item is decided, undone and decided again at once', async () => {
    const about = work('w1', 'INV-20');
    queue = [candidate(about), candidate(work('w2', 'INV-21'))];
    commits(about);
    await open();
    for (const key of ['a', 'z', 'a']) await press(key);
    expect(inputs('WorkCommit').map((v) => v.input.expectedRevision)).toEqual([1, 3]);
    await next();
    expect(rows()).toEqual(['INV-21']);
  });

  it('does not offer a question again that was answered while the list was still loading', async () => {
    const about = work('w1', 'INV-20');
    queue = [asks(about), candidate(work('w2', 'INV-21'))];
    await open();
    fireEvent.click(document.querySelector('[data-list-key-id="AGENT_REQUEST:q1"]')!);
    await settle();
    holding = 'AttentionPage';
    await answer();
    await next();
    expect(rows()).toEqual(['INV-21']);
    expect(pane().getByRole('heading', { name: 'Title INV-21' })).toBeInTheDocument();
    // Asked again under the same address: the fresh list has the say.
    queue = [item('AGENT_REQUEST', about, ['ANSWER'], 'q1'), ...queue];
    holding = null;
    await refreshed();
    expect(rows()).toHaveLength(2);
  });

  it('keeps a decided item out of the list when the list could not be refreshed, and brings the list back with Retry', async () => {
    const about = work('w1', 'INV-20');
    queue = [candidate(about), candidate(work('w2', 'INV-21')), candidate(work('w3', 'INV-22'))];
    commits(about);
    await open();
    offline.add('AttentionPage');
    await press('a');
    await next();
    expect(rows()).toEqual(['INV-21', 'INV-22']);
    expect(screen.getByText('Could not refresh. This list may be out of date.')).toBeInTheDocument();
    offline.clear();
    queue = [candidate({ ...about, revision: 5 }), ...queue];
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await settle();
    expect(rows()).toEqual(['INV-20', 'INV-21', 'INV-22']);
  });

  it('does not bring back an item from a later page while that page is still loading', async () => {
    const about = work('w9', 'INV-29');
    pageSize = 2;
    queue = [candidate(work('w1', 'INV-20')), candidate(work('w2', 'INV-21')), candidate(work('w3', 'INV-22')), asks(about)];
    await open('/todo/INV-29');
    expect(rows()).toContain('INV-29');
    holding = 'AttentionPage';
    await answer();
    await next();
    expect(rows()).toEqual(['INV-20', 'INV-21', 'INV-22']);
    // The first page is here, and the one that had the question is still being read.
    await letThrough(0);
    expect(held).toHaveLength(2);
    expect(rows()).toEqual(['INV-20', 'INV-21', 'INV-22']);
    await letThrough(1);
    expect(rows()).toEqual(['INV-20', 'INV-21', 'INV-22']);
  });

  it('keeps the first of a batch out when a list from before it arrives in between', async () => {
    queue = [finished(work('w1', 'INV-20')), finished(work('w2', 'INV-21')), finished(work('w3', 'INV-22'))];
    answers.WorkReview = (v) => { const issue = { ...waiting(v.id), revision: 2 }; queue = queue.filter((entry) => (entry.work as Reply).id !== v.id); return { workReview: { __typename: 'Payload', success: true, message: null, undoStateId: 's1', commentId: null, issue } }; };
    await open();
    fireEvent.click(screen.getAllByRole('checkbox')[0]!);
    fireEvent.click(screen.getAllByRole('checkbox')[1]!);
    holding = 'AttentionPage';
    void client.refetchQueries({ include: ['AttentionPage'] });
    holding = 'WorkReview';
    fireEvent.click(screen.getByRole('button', { name: 'Accept 2' }));
    await settle();
    await letThrough(1);
    expect(rows()).toEqual(['INV-21', 'INV-22']);
    await letThrough(0);
    expect(rows()).toEqual(['INV-21', 'INV-22']);
    await letThrough(2);
    expect(rows()).toEqual(['INV-22']);
  });
});

describe('A list kept from the last visit', () => {
  const again = async () => {
    const kept = client;
    cleanup();
    await open('/todo', kept);
  };

  it('has no question any more that was answered just before the person left', async () => {
    queue = [asks(work('w1', 'INV-20')), candidate(work('w2', 'INV-21'))];
    await open();
    fireEvent.click(document.querySelector('[data-list-key-id="AGENT_REQUEST:q1"]')!);
    await settle();
    holding = 'AttentionPage';
    await answer();
    await again();
    expect(rows()).toEqual(['INV-21']);
  });

  it('keeps the keys when an item in it was gone before the page opened', async () => {
    runs = [report('Done.')];
    queue = [finished(work('w1', 'INV-20')), finished(work('w2', 'INV-21'))];
    await open();
    queue = queue.slice(1);
    await again();
    expect(rows()).toEqual(['INV-21']);
    expect(screen.queryByText(/no longer waits for you/)).toBeNull();
  });

  it('holds the keys back all the same once the person has begun to type', async () => {
    runs = [report('Done.')];
    queue = [finished(work('w1', 'INV-20')), finished(work('w2', 'INV-21'))];
    await open();
    holding = 'AttentionPage';
    await again();
    await press('r');
    fireEvent.keyDown(pane().getByLabelText('What should change?'), { key: 'm' });
    holding = null;
    queue = queue.slice(1);
    await refreshed();
    await press('a');
    expect(screen.getByText(/INV-20 no longer waits for you/)).toBeInTheDocument();
    expect(inputs('WorkReview')).toEqual([]);
  });
});

describe('A report that an agent replaces while it is open', () => {
  beforeEach(() => {
    runs = [report('The first report.')];
    queue = [finished(work('w1', 'INV-20', { revision: 4 }))];
    answers.WorkReview = (v) => ({ workReview: { __typename: 'Payload', success: true, message: null, undoStateId: 's1', commentId: null, issue: { ...waiting('w1'), revision: v.input.expectedRevision + 1 } } });
  });
  function replaced() {
    runs = [report('The second report.'), ...runs];
    queue = [finished(work('w1', 'INV-20', { revision: 6 }))];
  }

  it('cannot be accepted by its old text: the new one is read first, and the page says so', async () => {
    await open();
    expect(pane().getByText('The first report.')).toBeInTheDocument();
    replaced();
    holding = 'WorkContextPage';
    await refreshed();
    await press('a');
    expect(pane().getByRole('button', { name: /Accept/ })).toBeDisabled();
    expect(inputs('WorkReview')).toEqual([]);
    await letThrough(0);
    expect(pane().getByText('The second report.')).toBeInTheDocument();
    expect(pane().getByText('This report arrived while the page was open and takes the place of the one you opened.')).toBeInTheDocument();
    await press('a');
    expect(inputs('WorkReview')).toEqual([{ id: 'w1', input: { decision: 'ACCEPTED', expectedRevision: 6, maxComments: 0 } }]);
  });

  it('stays closed to a decision while the new report cannot be loaded', async () => {
    await open();
    replaced();
    offline.add('WorkContextPage');
    await refreshed();
    expect(pane().getByRole('button', { name: /Accept/ })).toBeDisabled();
    expect(pane().getByText('You can decide once everything is loaded.')).toBeInTheDocument();
    offline.clear();
    fireEvent.click(pane().getByRole('button', { name: 'Retry' }));
    await settle();
    expect(pane().getByText('The second report.')).toBeInTheDocument();
    expect(pane().getByRole('button', { name: /Accept/ })).toBeEnabled();
  });

  it('asks again for the second press of a final decision', async () => {
    const around = answers.FinishedWork!;
    answers.FinishedWork = (v) => ({ ...around(v), deliveryContext: { __typename: 'DeliveryContext', grant: { __typename: 'DeliveryGrant', revision: 1 } } });
    await open();
    await press('a');
    expect(pane().getByText('You cannot undo this. Press again to confirm.')).toBeInTheDocument();
    replaced();
    await refreshed();
    await press('a');
    expect(inputs('WorkReview')).toEqual([]);
    await press('a');
    expect(inputs('WorkReview')).toHaveLength(1);
  });

  it('is not accepted in a batch that was ticked before', async () => {
    await open();
    await press('x');
    replaced();
    await refreshed();
    const accept = async () => { fireEvent.click(screen.getByRole('button', { name: 'Accept 1' })); await settle(); };
    await accept();
    expect(inputs('WorkReview')).toEqual([]);
    expect(screen.getByText(/someone changed this after you opened it/)).toBeInTheDocument();
    // Now it has been said, the next press is for the version on screen.
    await accept();
    expect(inputs('WorkReview').map((v) => v.input.expectedRevision)).toEqual([6]);
  });

  it('is accepted by the version that came with it, whatever the list says meanwhile', async () => {
    await open();
    answers.WorkContextPage = ((read) => (v: Variables) => ({ workContext: { ...(read(v).workContext as Reply), runs: [report('The first report.')], work: { ...((read(v).workContext as Reply).work as Reply), revision: 4 } } }))(answers.WorkContextPage!);
    replaced();
    await refreshed();
    await press('a');
    expect(inputs('WorkReview').every((v) => v.input.expectedRevision === 4)).toBe(true);
  });
});

describe('An item that somebody else decides while it is open', () => {
  const taken = 'INV-20 no longer waits for you, so INV-21 is open now. Click it or press ↑ or ↓ before you use the keys.';
  beforeEach(() => {
    runs = [report('Done.')];
    queue = [finished(work('w1', 'INV-20')), finished(work('w2', 'INV-21')), finished(work('w3', 'INV-22'))];
    answers.WorkReview = (v) => { const issue = { ...waiting(v.id), revision: 2 }; queue = queue.filter((entry) => (entry.work as Reply).id !== v.id); return { workReview: { __typename: 'Payload', success: true, message: null, undoStateId: 's1', commentId: null, issue } }; };
  });

  it('leaves the rest of what was being typed without effect on the next one', async () => {
    await open();
    await press('r');
    const reason = pane().getByLabelText('What should change?');
    fireEvent.keyDown(reason, { key: 'm' });
    queue = queue.slice(1);
    await refreshed();
    expect(pane().getByText(taken)).toBeInTheDocument();
    for (const key of ['m', 'a', 'k', 'e', ' ', 'j', 'a', 'r', 'h', 'x', 'Enter']) await press(key);
    await press('Enter', { metaKey: true });
    expect(pane().getByRole('heading', { name: 'Title INV-21' })).toBeInTheDocument();
    expect(pane().queryByLabelText('What should change?')).toBeNull();
    expect(screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked)).toBe(true);
    expect(inputs('WorkReview')).toEqual([]);
    // An arrow is no letter: it moves, and the keys are back.
    await press('ArrowDown');
    expect(pane().queryByText(taken)).toBeNull();
    await press('a');
    expect(inputs('WorkReview').map((v) => v.id)).toEqual(['w3']);
  });

  it('holds the keys back too where the question shows its discussion once somebody else answered', async () => {
    queue = [asks(work('w9', 'INV-29')), ...queue];
    answers.DecidedWork = () => ({ attentionQuestion: { __typename: 'AttentionQuestion', body: 'Which one?', replies: [], work: { ...work('w9', 'INV-29') } } });
    await open('/todo/AGENT_REQUEST:q1');
    fireEvent.keyDown(pane().getByLabelText('Your answer'), { key: 't' });
    queue = queue.slice(1);
    await refreshed();
    expect(pane().getByText('Original question and discussion')).toBeInTheDocument();
    for (const key of ['a', 'l', 'k', ' ', 'a']) await press(key);
    expect(inputs('WorkReview')).toEqual([]);
    expect(pane().getByText('Original question and discussion')).toBeInTheDocument();
    await press('ArrowDown');
    await press('a');
    expect(inputs('WorkReview').map((v) => v.id)).toEqual(['w1']);
  });

  it('takes A again once the next one is clicked, and J moves on when nothing was being typed', async () => {
    await open();
    queue = queue.slice(1);
    await refreshed();
    await press('a');
    expect(inputs('WorkReview')).toEqual([]);
    // It stays until the press is over: gone sooner, the page would move under the pointer.
    fireEvent.pointerDown(pane().getByRole('heading', { name: 'Title INV-21' }));
    expect(pane().getByText(taken)).toBeInTheDocument();
    fireEvent.pointerUp(pane().getByRole('heading', { name: 'Title INV-21' }));
    fireEvent.click(pane().getByRole('heading', { name: 'Title INV-21' }));
    expect(pane().queryByText(taken)).toBeNull();
    await press('a');
    expect(inputs('WorkReview').map((v) => v.id)).toEqual(['w2']);
    cleanup();
    sent = [];
    queue = [finished(work('w1', 'INV-20')), finished(work('w2', 'INV-21')), finished(work('w3', 'INV-22'))];
    await open();
    queue = queue.slice(1);
    await refreshed();
    await press('j');
    await press('a');
    expect(inputs('WorkReview').map((v) => v.id)).toEqual(['w3']);
  });

  it('does not get in the way of a person who clears the list themselves', async () => {
    await open();
    await press('x');
    fireEvent.click(screen.getByRole('button', { name: 'Accept 1' }));
    await settle();
    expect(rows()).toEqual(['INV-21', 'INV-22']);
    expect(pane().queryByText(taken)).toBeNull();
    await press('a');
    expect(inputs('WorkReview').map((v) => v.id)).toEqual(['w1', 'w2']);
  });
});

describe('An item that leaves by what the person does', () => {
  const says = /no longer waits for you/;

  it('says nothing and keeps the keys when its group is folded', async () => {
    queue = [candidate(work('w1', 'INV-20')), finished(work('w2', 'INV-21'))];
    await open();
    fireEvent.click(screen.getAllByRole('button', { name: /^Collapse/ })[0]!);
    await settle();
    expect(screen.queryByText(says)).toBeNull();
  });

  it('says nothing when the list is quicker than the answer to a decision', async () => {
    runs = [report('Done.')];
    queue = [finished(work('w1', 'INV-20')), finished(work('w2', 'INV-21'))];
    answers.WorkReview = (v) => ({ workReview: { __typename: 'Payload', success: true, message: null, undoStateId: 's1', commentId: null, issue: { ...work(v.id, 'INV-20'), revision: 2 } } });
    await open();
    holding = 'WorkReview';
    await press('a');
    queue = queue.slice(1);
    await refreshed();
    await letThrough(0);
    expect(rows()).toEqual(['INV-21']);
    expect(screen.queryByText(says)).toBeNull();
  });

  it('says nothing when one answer settles two questions, and says it when the other item was somebody else’s doing', async () => {
    const about = work('w1', 'INV-20');
    const both = (second: Reply) => [asks(about), second, finished(work('w3', 'INV-22'))];
    const first = async () => {
      fireEvent.click(document.querySelector('[data-list-key-id="AGENT_REQUEST:q1"]')!);
      await settle();
      holding = 'AttentionPage';
      await answer();
      fireEvent.click(document.querySelector('[data-list-key-id$=":w1"], [data-list-key-id$=":r1"]')!);
      await settle();
      holding = null;
      queue = queue.slice(-1);
      await refreshed();
    };
    queue = both(item('DECISION_REQUESTED', about, ['COMMENT'], 'r1'));
    await open();
    await first();
    expect(screen.queryByText(says)).toBeNull();
    cleanup();
    queue = both(candidate(about));
    await open();
    await first();
    expect(screen.getByText(says)).toBeInTheDocument();
  });

  it('says nothing after a redo', async () => {
    const about = work('w1', 'INV-20');
    queue = [candidate(about), candidate(work('w2', 'INV-21'))];
    commits(about);
    await open();
    await press('a');
    await press('z');
    await act(async () => { await redoStatusGesture(); });
    await settle();
    expect(rows()).toEqual(['INV-21']);
    expect(screen.queryByText(says)).toBeNull();
  });
});

describe('A candidate without a repository', () => {
  it('shows the parent again that a second commit would send', async () => {
    const about = work('w1', 'INV-20', { repository: null, parent: null, commitBlockers: [{ __typename: 'Blocker', code: 'MISSING_PARENT', message: 'x' }] });
    queue = [candidate(about)];
    commits(about);
    answers.GraphProjects = () => ({ projectSummary: { __typename: 'ProjectSummary', totalCount: 1, projectsWithoutRepository: [], projects: [{ __typename: 'Project', repository: 'a/b', name: 'Alpha', identifier: 'INV-5', totalCount: 1 }], noRepositoryCount: 0 } });
    answers.PlacementOptions = () => ({ projects: { __typename: 'C', nodes: [] }, milestones: { __typename: 'C', nodes: [{ __typename: 'Issue', id: 'm9', identifier: 'INV-9', title: 'Mile', kind: 'MILESTONE', state: { __typename: 'WorkflowState', id: 'x', type: 'STARTED' } }] }, epics: { __typename: 'C', nodes: [] } });
    await open();
    fireEvent.change(pane().getByLabelText('Project'), { target: { value: 'a/b' } });
    await settle();
    fireEvent.change(pane().getByLabelText('Location'), { target: { value: 'm9' } });
    await press('a');
    await press('z');
    expect(pane().getByLabelText('Project')).toHaveDisplayValue('Alpha');
    expect(pane().getByLabelText('Location')).toHaveDisplayValue('INV-9 — Mile');
    await press('a');
    expect(inputs('WorkCommit').map((v) => v.input.parentId)).toEqual(['m9', 'm9']);
  });
});

describe('A link between two items', () => {
  it('does not put its newer revision over older text when it is restored', async () => {
    const about = work('w1', 'INV-20');
    queue = [candidate(about)];
    commits(about);
    // The server hands out everything it was asked for, and an agent has edited the proposal meanwhile.
    answers.WorkLink = () => ok('workLink', null, { link: { __typename: 'WorkLink', id: 'l2', type: 'RELATED', from: { __typename: 'Issue', id: 'w1', revision: 7, commitmentStatus: 'CANDIDATE' }, to: { __typename: 'Issue', id: 'w9', identifier: 'INV-9' } } });
    await open();
    await act(async () => {
      recordLinkGesture([{ phase: 'unlinked', linkId: null, fromId: 'w1', toId: 'w9', type: 'RELATED', issueIds: ['w1', 'w9'], summary: 'INV-9' }]);
      await undoStatusGesture();
    });
    await settle();
    expect(inputs('WorkLink')).toHaveLength(1);
    await press('a');
    expect(inputs('WorkCommit')[0]!.input.expectedRevision).toBe(1);
  });
});
