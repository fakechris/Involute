import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NeedsYouNavLink } from '../components/NeedsYouNavLink';
import { setLocale } from '../i18n';
import { ASK_AGAIN } from '../lib/newest-answer';
import { getStatusUndoSnapshot, resetStatusUndo } from '../undo/status-undo';
import { AttentionPage, formatWait, groupHeading, orderPack, packSummary, suggestedDecisions } from './AttentionPage';
import type { AttentionItemNode, CandidateWork } from '../work/types';
import { onAPhone } from '../test/phone-screen';

const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function work(id: string, identifier: string, extra: Partial<CandidateWork> = {}): CandidateWork {
  return {
    acceptance: 'It works.',
    assignee: { actorKind: 'HUMAN', email: 'owner@test', id: 'user-1', name: 'Owner' },
    commitmentStatus: 'COMMITTED',
    createdAt: ago(HOUR),
    id,
    identifier,
    kind: 'ISSUE',
    labels: { nodes: [] },
    parent: { id: 'milestone-1', identifier: 'INV-1', kind: 'MILESTONE', title: 'Milestone' },
    priority: 0,
    repository: 'fakechris/Involute',
    revision: 3,
    state: { id: 'state-review', name: 'In Review', position: 3, type: 'REVIEW' },
    team: { id: 'team-1', key: 'INV' },
    title: `Title of ${identifier}`,
    ...extra,
  } as CandidateWork;
}

function node(kind: AttentionItemNode['kind'], subjectId: string, w: CandidateWork | null, since: string, extra: Partial<AttentionItemNode> = {}): AttentionItemNode {
  return {
    reversibleReviewRevision: kind === 'WORK_REVIEW' ? w?.revision ?? null : null,
    actions: kind === 'WORK_REVIEW' ? ['ACCEPT', 'RETURN'] : kind === 'CANDIDATE_COMMIT' ? ['COMMIT', 'REJECT'] : kind === 'CONTRACT_AMENDMENT' ? ['ACCEPT', 'REJECT'] : ['REPLY'],
    group: { id: 'milestone-1', identifier: 'INV-1', kind: 'MILESTONE', title: 'Milestone' },
    groupKey: 'milestone-1',
    id: `${kind}:${subjectId}`,
    kind,
    reason: `reason for ${subjectId}`,
    since,
    subjectId,
    work: w,
    ...extra,
  };
}

let nodes: AttentionItemNode[] = [];
let handled: Array<Record<string, unknown>> = [];
let total = 0;
/** What Apollo says of the queue's own request, when it is not simply there. */
let request: { error?: unknown; networkStatus?: number } = {};
/** A queue longer than one page: what the first request gives, kept between renders as Apollo keeps it. */
let firstPage: unknown = null;
const fetchMore = vi.fn();
let lookupFails = false;
const lookAgain = vi.fn().mockResolvedValue(undefined);
const mockRefetch = vi.fn().mockResolvedValue(undefined);
const mutations: Record<string, ReturnType<typeof vi.fn>> = {};
function mutation(name: string) {
  mutations[name] ??= vi.fn();
  return mutations[name]!;
}

function operationName(doc: { definitions: Array<{ name?: { value: string } }> }): string {
  return doc.definitions.find((definition) => definition.name)?.name?.value ?? '';
}

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn((doc: { definitions: Array<{ name?: { value: string } }> }, options?: { variables?: { id?: string; question?: boolean } }) => {
    const name = operationName(doc);
    if (name === 'AttentionPage' && firstPage) return { data: firstPage, error: undefined, loading: false, refetch: mockRefetch, fetchMore, ...request };
    if (name === 'AttentionPage') {
      return {
        data: {
          handledForYou: handled,
          attention: { nodes, pageInfo: { endCursor: null, hasNextPage: false } },
          attentionSummary: { byKind: [], total: nodes.length },
          teams: {
            nodes: [{
              id: 'team-1',
              key: 'INV',
              memberships: { nodes: [{ id: 'm1', user: { actorKind: 'HUMAN', email: 'owner@test', id: 'user-1', name: 'Owner' } }] },
              states: { nodes: [{ id: 'state-ready', name: 'Ready', type: 'UNSTARTED' }, { id: 'state-review', name: 'In Review', type: 'REVIEW' }] },
            }],
          },
        },
        error: undefined,
        loading: false,
        refetch: mockRefetch,
      };
    }
    if (name === 'DecidedWork') {
      if (options?.variables?.question && options.variables.id === 'q-old') return {
        data: { attentionQuestion: { work: { id: 'w-amend', identifier: 'INV-30', title: 'Dispatch', state: { name: 'Ready' }, assignee: null },
          body: 'Which route?', replies: [{ id: 'c-old', body: 'Use the ferry.' }] } }, loading: false,
      };
      if (lookupFails) return { data: undefined, error: new Error('offline'), loading: false, refetch: lookAgain };
      return { data: { issue: ['INV-99', 'w-99'].includes(options?.variables?.id ?? '') ? { id: 'w-99', identifier: 'INV-99', title: 'Shipped', state: { id: 's', name: 'Done', type: 'COMPLETED' }, assignee: null } : null }, loading: false };
    }
    if (name === 'AttentionSummary') return { data: { attentionSummary: { total } }, loading: false };
    if (name === 'FinishedWork') {
      return {
        data: {
          issue: { id: options!.variables!.id, viewerCanWrite: true, openBlockers: [], pullRequests: [], comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } },
          deliveryContext: null,
        },
        loading: false,
        refetch: vi.fn().mockResolvedValue(undefined),
        fetchMore: vi.fn().mockResolvedValue(undefined),
      };
    }
    const reviewed = name === 'WorkContextPage' ? nodes.find((entry) => entry.kind === 'WORK_REVIEW' && entry.work?.id === options?.variables?.id)?.work : null;
    if (reviewed) {
      return { data: { workContext: { work: reviewed, runs: [], evidence: [] } }, loading: false, refetch: vi.fn().mockResolvedValue(undefined) };
    }
    if (name === 'WorkContextPage') {
      return {
        data: {
          workContext: {
            ancestors: [],
            audits: [],
            blockedBy: [],
            blocks: [],
            claim: null,
            evidence: [],
            reviewDecisions: [],
            runs: [],
            work: {
              ...work('w-amend', 'INV-30'),
              agentRequests: [],
              pendingContractAmendment: {
                changes: [{ after: 'new rule', before: 'old rule', field: 'acceptance' }],
                createdAt: ago(HOUR),
                id: 'amend-1',
                proposedBy: { email: 'mia@agents', id: 'agent-1', name: 'Mia' },
                proposedByClaimant: false,
                reason: 'The rule changed.',
                stale: false,
              },
            },
          },
        },
        loading: false,
        refetch: vi.fn().mockResolvedValue(undefined),
      };
    }
    return { data: undefined, loading: false, refetch: vi.fn() };
  }),
  useMutation: vi.fn((doc: { definitions: Array<{ name?: { value: string } }> }) => [mutation(operationName(doc)), { loading: false }]),
}));

vi.mock('../lib/session', () => ({
  fetchSessionState: vi.fn().mockResolvedValue({ authenticated: true, authMode: 'session', googleOAuthConfigured: false, viewer: { email: 'owner@test', globalRole: 'ADMIN', id: 'user-1', name: 'Owner' } }),
}));

function renderPage() {
  return render(<MemoryRouter><AttentionPage /></MemoryRouter>);
}

function Address() {
  const location = useLocation();
  return <output data-testid="address">{decodeURIComponent(location.pathname)}</output>;
}

function openAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Address />
      <Routes><Route path="/todo/:ref?" element={<AttentionPage />} /></Routes>
    </MemoryRouter>,
  );
}
const address = () => screen.getByTestId('address').textContent;

function narrowScreen(matches: boolean) {
  window.matchMedia = ((query: string) => ({ matches, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
}

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
  });
}

afterEach(() => cleanup());

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(mutations)) delete mutations[key];
  window.sessionStorage.clear();
  mutation('WorkReview').mockResolvedValue({ data: { workReview: { decision: { decision: 'ACCEPTED', id: 'd1' }, issue: { id: 'w-review', identifier: 'INV-20', revision: 4 }, success: true } } });
  mutation('WorkCommit').mockResolvedValue({ data: { workCommit: { issue: { id: 'x', identifier: 'x', revision: 2 }, success: true } } });
  nodes = [
    node('WORK_REVIEW', 'w-review', work('w-review', 'INV-20'), ago(30 * HOUR)),
    node('CONTRACT_AMENDMENT', 'amend-1', work('w-amend', 'INV-30'), ago(2 * HOUR)),
    node('CANDIDATE_COMMIT', 'c-1', work('c-1', 'INV-41', { commitmentStatus: 'CANDIDATE', revision: 1 }), ago(5 * HOUR)),
    node('CANDIDATE_COMMIT', 'c-2', work('c-2', 'INV-42', { commitmentStatus: 'CANDIDATE', revision: 1 }), ago(4 * HOUR)),
    node('CANDIDATE_COMMIT', 'c-3', work('c-3', 'INV-43', { commitmentStatus: 'CANDIDATE', revision: 1 }), ago(3 * HOUR)),
  ];
});

describe('Needs you (INV-1092)', () => {
  it('resets only the decision pane when J/K selects another item (INV-2105)', async () => {
    renderPage();
    const list = screen.getByRole('region', { name: 'Waiting on your decision' });
    const decision = screen.getByRole('region', { name: 'Decision' });
    const next = within(list).getByText('Title of INV-20').closest('[data-list-key-id]')!;
    const reveal = vi.fn();
    Object.defineProperty(next, 'scrollIntoView', { value: reveal });
    list.scrollTop = 70;
    decision.scrollTop = 180;

    press('j');

    expect(within(decision).getByRole('article', { name: 'Review INV-20' })).toBeInTheDocument();
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest' });
    expect(decision.scrollTop).toBe(0);
    expect(list.scrollTop).toBe(70);

    decision.scrollTop = 240;
    press('k');

    expect(within(decision).getByRole('article', { name: 'Contract change on INV-30' })).toBeInTheDocument();
    expect(decision.scrollTop).toBe(0);
    expect(list.scrollTop).toBe(70);
    await waitFor(() => expect(within(decision).getByText('The rule changed.')).toBeInTheDocument());
  });

  it('lists decisions by kind with counts, the oldest wait and their group, and opens the first one', () => {
    renderPage();
    expect(screen.getByText('5 waiting on your decision')).toBeInTheDocument();
    // Contract changes come before finished work, then candidates.
    const sections = screen.getAllByRole('region').filter((region) => region.className.includes('attention-section'));
    expect(sections.map((section) => section.getAttribute('aria-label'))).toEqual(['Contract changes to approve', 'Finished work to review', 'Candidates to commit or decline']);
    const candidates = screen.getByRole('region', { name: 'Candidates to commit or decline' });
    expect(within(candidates).getByText('3')).toBeInTheDocument();
    expect(within(candidates).getByText('oldest 5h')).toBeInTheDocument();
    const group = candidates.querySelector('.attention-group__label');
    expect(group?.querySelector('.mono')).toHaveTextContent('INV-1');
    expect(group).toHaveAccessibleName(/^Collapse Milestone INV-1 /);
    expect(group?.querySelector('.attention-group__name')).toHaveTextContent('Milestone');
    // The first item's decision is open on the right: the contract change, with its diff and buttons.
    const decision = screen.getByLabelText('Decision');
    expect(within(decision).getByText('The rule changed.')).toBeInTheDocument();
    expect(within(decision).getByRole('button', { name: /Approve change/ })).toBeInTheDocument();
  });

  it('renders a milestone, epic or project group as a collapsible parent container with nested child items (INV-1302)', () => {
    const milestoneTitle = '长任务闭环——人批准后 agent 被叫醒、持续执行到交付、退回能回到执行者、人验收到 Done';
    const epicTitle = '人类操作面补齐：服务端已有、但人在 UI 里无法完成的操作全部给出入口，并用守卫测试防止再次出现';
    nodes = [
      node('WORK_REVIEW', 'w-989', work('w-989', 'INV-20'), ago(HOUR), {
        group: { id: 'ms-989', identifier: 'INV-989', kind: 'MILESTONE', title: milestoneTitle },
        groupKey: 'ms-989',
      }),
      node('WORK_REVIEW', 'w-788', work('w-788', 'INV-21'), ago(2 * HOUR), {
        group: { id: 'epic-788', identifier: 'INV-788', kind: 'EPIC', title: epicTitle },
        groupKey: 'epic-788',
      }),
    ];
    renderPage();
    const labels = [...document.querySelectorAll<HTMLButtonElement>('button.attention-group__header.attention-group__label')];
    const milestone = labels.find((label) => label.textContent?.includes('INV-989'));
    const epic = labels.find((label) => label.textContent?.includes('INV-788'));
    expect(milestone).toHaveAttribute('aria-expanded', 'true');
    expect(milestone).toHaveAccessibleName(`Collapse Milestone INV-989 ${milestoneTitle}`);
    expect(milestone?.querySelector('.attention-group__name')).toHaveTextContent(milestoneTitle);
    expect(milestone?.querySelector('.attention-group__count')).toHaveTextContent('1 item');
    expect(epic).toHaveAttribute('aria-expanded', 'true');
    expect(epic).toHaveAccessibleName(`Collapse Epic INV-788 ${epicTitle}`);
    expect(epic?.querySelector('.attention-group__name')).toHaveTextContent(epicTitle);
    expect(epic?.closest('.attention-group')).toHaveClass('attention-group--parent');
    expect(epic?.closest('.attention-group')?.querySelector('ul.attention-group__children li.list-row')).toHaveTextContent('INV-21');
    expect(groupHeading({ identifier: 'INV-989', kind: 'MILESTONE', title: milestoneTitle }).kind).toBe('MILESTONE');

    // Collapsing the Epic parent hides its child issue row and shifts focus to the remaining open group's child.
    fireEvent.click(epic!);
    expect(epic).toHaveAttribute('aria-expanded', 'false');
    expect(epic?.closest('.attention-group')).toHaveClass('attention-group--collapsed');
    const list = within(screen.getByLabelText('Waiting on your decision'));
    expect(list.queryByText('INV-21')).toBeNull();
    expect(list.getByText('INV-20').closest('li')).toHaveAttribute('aria-current', 'true');

    // Clicking the parent header again expands its child issue rows back.
    fireEvent.click(epic!);
    expect(epic).toHaveAttribute('aria-expanded', 'true');
    expect(list.getByText('INV-21')).toBeInTheDocument();
  });

  it('shows what an observed level would have done as a grey chip, and nothing when the server sends none (INV-1489)', () => {
    nodes = [
      node('CANDIDATE_COMMIT', 'w-1', work('w-1', 'INV-11'), '2026-10-09T10:00:00.000Z', { wouldBeAutomatic: 'Automatic at autonomy level 1: type bug, priority 2' }),
      node('CANDIDATE_COMMIT', 'w-2', work('w-2', 'INV-12'), '2026-10-09T11:00:00.000Z', { wouldBeAutomatic: null }),
    ];
    total = 2;
    render(<MemoryRouter><AttentionPage /></MemoryRouter>);
    expect(screen.getByText('Automatic at autonomy level 1: type bug, priority 2')).toBeInTheDocument();
    expect(screen.getAllByText(/Automatic at autonomy level/)).toHaveLength(1);
  });

  it('lists Handled for you with why, returns an auto-committed item to candidates and an auto-accepted amendment to the person (INV-1491)', async () => {
    nodes = [node('CANDIDATE_COMMIT', 'w-9', work('w-9', 'INV-19'), ago(HOUR))];
    total = 1;
    handled = [
      { id: 'a1', gate: 'candidate_commit', reason: 'policy.auto_decision: candidate_commit by team policy v2 (L1) — matched: type bug, priority 2', at: ago(HOUR), policyVersion: 2, amendmentId: null, undone: false, reversible: true, work: { id: 'w-20', identifier: 'INV-20', title: 'Auto one', revision: 3, team: { id: 'team-1' } } },
      { id: 'a2', gate: 'contract_amendment', reason: 'policy.auto_decision: contract_amendment by team policy v2 (L1) — matched: amendment_fields verification', at: ago(2 * HOUR), policyVersion: 2, amendmentId: 'amend-9', undone: false, reversible: true, work: { id: 'w-21', identifier: 'INV-21', title: 'Auto two', revision: 1, team: { id: 'team-1' } } },
      { id: 'a3', gate: 'candidate_commit', reason: 'policy.auto_decision: candidate_commit by team policy v1 (L1)', at: ago(3 * HOUR), policyVersion: 1, amendmentId: null, undone: true, reversible: false, work: { id: 'w-22', identifier: 'INV-22', title: 'Auto three', revision: 2, team: { id: 'team-1' } } },
      { id: 'a4', gate: 'review_accept', reason: 'policy.auto_decision: review_accept by team policy v2 (L2) — matched: auto_accept_grade CLEAR, pr_merged true, checks green; GitHub confirms PR #40 merged; 2 CI check(s) green.', at: ago(4 * HOUR), policyVersion: 2, amendmentId: null, undone: false, reversible: true, work: { id: 'w-23', identifier: 'INV-23', title: 'Auto four', revision: 5, team: { id: 'team-1' } } },
    ];
    mutation('WorkUncommit').mockResolvedValue({ data: { workUncommit: { success: true, message: null } } });
    mutation('ContractAmendmentReopen').mockResolvedValue({ data: { contractAmendmentReopen: { success: true, message: null } } });
    mutation('IssueUpdate').mockResolvedValue({ data: { issueUpdate: { success: true, message: null } } });
    renderPage();
    const group = screen.getByRole('group', { name: 'Handled for you' });
    expect(within(group).getByText(/Handled for you \(4\)/)).toBeInTheDocument();
    expect(within(group).getByText(/Why: candidate_commit by team policy v2/)).toBeInTheDocument();
    expect(within(group).getByText('Undone')).toBeInTheDocument();
    fireEvent.click(within(group).getByRole('button', { name: 'Return to candidates' }));
    await waitFor(() => expect(mutation('WorkUncommit')).toHaveBeenCalledWith({ variables: { id: 'w-20', expectedRevision: 3 } }));
    expect(await within(group).findByText(/counted as an override/)).toBeInTheDocument();
    fireEvent.click(within(group).getByRole('button', { name: 'Undo and decide again' }));
    fireEvent.change(within(group).getByLabelText('Reason for undoing the change on INV-21'), { target: { value: 'read it first' } });
    fireEvent.click(within(group).getByRole('button', { name: 'Undo change' }));
    await waitFor(() => expect(mutation('ContractAmendmentReopen')).toHaveBeenCalledWith({ variables: { input: { amendmentId: 'amend-9', reason: 'read it first' } } }));
    // An auto-acceptance (INV-1492) goes back to Review with the team's Review state, as the issue page does.
    fireEvent.click(within(group).getByRole('button', { name: 'Move back to In Review' }));
    await waitFor(() => expect(mutation('IssueUpdate')).toHaveBeenCalledWith({ variables: { id: 'w-23', input: { stateId: 'state-review', expectedRevision: 5 } } }));
    handled = [];
  });

  it('keeps a long Needs you title inside the list row (INV-1301, INV-1312)', () => {
    const longTitle = '长任务闭环——人批准后 agent 被叫醒、持续执行到交付、退回能回到执行者、人验收到 Done';
    nodes = [node('WORK_REVIEW', 'w-long', work('w-long', 'INV-989', { title: longTitle }), ago(HOUR))];
    renderPage();
    const title = document.querySelector('.list-row__main');
    expect(title).toHaveTextContent(`INV-989 ${longTitle}`);
    expect(title?.querySelector('.list-row__title')).toHaveAttribute('title', longTitle);
  });

  it('renders the decision panel description and acceptance as markdown (INV-1315)', () => {
    nodes = [
      node('WORK_REVIEW', 'w-md', work('w-md', 'INV-60', {
        acceptance: '- [x] 测试通过\n- [ ] 人验收',
        description: '### 1. 目标与架构定位\n说明。\n\n### 3. 验收标准与验证方案\n1. web test exit 0',
      }), ago(HOUR)),
    ];
    renderPage();
    const decision = screen.getByLabelText('Decision');
    expect(within(decision).getByRole('heading', { name: '1. 目标与架构定位' })).toBeInTheDocument();
    expect(within(decision).getByText('web test exit 0').closest('ol')).not.toBeNull();
    expect(within(decision).getAllByRole('checkbox', { name: /done/i })).toHaveLength(2);
    expect(decision.textContent).not.toContain('###');
  });

  it('J moves to finished work; A accepts it in one press, and the item stays with its result until you move on (INV-1092)', async () => {
    renderPage();
    press('j');
    const decision = screen.getByLabelText('Decision');
    expect(within(decision).getByRole('region', { name: 'Human review' })).toBeInTheDocument();

    mutation('WorkReview').mockImplementation(async () => {
      nodes = nodes.filter((entry) => entry.subjectId !== 'w-review');
      return { data: { workReview: { decision: null, issue: { id: 'w-review', identifier: 'INV-20', revision: 4 }, success: true, undoStateId: 'state-review' } } };
    });
    press('a');
    await waitFor(() => expect(mutations.WorkReview).toHaveBeenCalledWith({ variables: { id: 'w-review', input: { decision: 'ACCEPTED', expectedRevision: 3, maxComments: 0 } } }));
    expect(await within(decision).findByText('Accepted. INV-20 is Done.')).toBeInTheDocument();
    expect(mockRefetch).toHaveBeenCalled();

    // The queue still shows it, marked, but no longer counts it or lets a batch take it.
    const list = within(screen.getByLabelText('Waiting on your decision'));
    const row = list.getByText('INV-20').closest('li')!;
    expect(within(row).getByText('Accepted')).toBeInTheDocument();
    expect(within(row).getByLabelText('Select INV-20')).toBeDisabled();
    expect(screen.getByText('4 waiting on your decision')).toBeInTheDocument();

    // A second A does not decide the same work twice.
    press('a');
    expect(mutations.WorkReview).toHaveBeenCalledTimes(1);

    fireEvent.click(within(decision).getByRole('button', { name: /Next: INV-41/ }));
    expect(list.queryByText('INV-20')).toBeNull();
    expect(list.getByText('INV-41').closest('li')).toHaveAttribute('aria-current', 'true');
  });

  it('leaves work decided on its own out of a batch it was selected for (INV-1092)', async () => {
    renderPage();
    fireEvent.click(screen.getByLabelText('Select INV-20'));
    fireEvent.click(screen.getByLabelText('Select INV-41'));
    press('j');
    press('a');
    expect(await screen.findByText('Accepted. INV-20 is Done.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Commit 1' }));
    await waitFor(() => expect(mutations.WorkCommit).toHaveBeenCalledTimes(1));
    expect(mutations.WorkReview).toHaveBeenCalledTimes(1);
  });

  it('returns finished work only with a reason (INV-2123, INV-1092)', async () => {
    renderPage();
    press('j');
    const review = within(screen.getByLabelText('Decision')).getByRole('region', { name: 'Human review' });
    expect(within(review).queryByRole('button', { name: 'Reject' })).toBeNull();
    press('r');
    const reason = within(review).getByLabelText('What should change?');
    expect(reason).toHaveFocus();
    fireEvent.click(within(review).getByRole('button', { name: 'Return to Ready' }));
    expect(within(review).getByText('Write the reason first.')).toBeInTheDocument();
    expect(mutations.WorkReview).not.toHaveBeenCalled();

    fireEvent.change(reason, { target: { value: 'The empty state is missing.' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Return to Ready' }));
    await waitFor(() => expect(mutations.WorkReview).toHaveBeenCalledWith({ variables: { id: 'w-review', input: { decision: 'REJECTED', expectedRevision: 3, maxComments: 0, reason: 'The empty state is missing.' } } }));
    expect(await within(review).findByText(/Your reason: The empty state is missing\.$/)).toBeInTheDocument();
  });

  it('A on a candidate commits it in one press, with its result and Undo in place (INV-1092)', async () => {
    renderPage();
    press('j');
    press('j');
    expect(within(screen.getByLabelText('Decision')).getByLabelText('INV-41 candidate')).toBeInTheDocument();
    press('a');
    await waitFor(() => expect(mutations.WorkCommit).toHaveBeenCalledTimes(1));
    expect(mutations.WorkCommit!.mock.calls[0]![0].variables.id).toBe('c-1');
    const decision = within(screen.getByLabelText('Decision'));
    expect(await decision.findByText('INV-41 is committed.')).toBeInTheDocument();
    expect(decision.getByRole('button', { name: /Undo/ })).toBeInTheDocument();
    expect(within(screen.getByLabelText('Waiting on your decision')).getByText('Committed')).toBeInTheDocument();
  });

  it('approves a contract change only on the second press of A, wherever the first came from (INV-1092)', async () => {
    mutation('ContractAmendmentAccept').mockResolvedValue({ data: { contractAmendmentAccept: { success: true, message: null } } });
    renderPage();
    press('a');
    const decision = within(screen.getByLabelText('Decision'));
    expect(decision.getByText('You cannot undo this. Press again to confirm.')).toBeInTheDocument();
    expect(mutations.ContractAmendmentAccept).not.toHaveBeenCalled();
    // Holding the key down is still the first press.
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a', repeat: true })); });
    expect(mutations.ContractAmendmentAccept).not.toHaveBeenCalled();
    // Looking at another item takes the first press back.
    press('j');
    press('k');
    press('a');
    expect(mutations.ContractAmendmentAccept).not.toHaveBeenCalled();
    press('a');
    await waitFor(() => expect(mutations.ContractAmendmentAccept).toHaveBeenCalledWith({ variables: { input: { amendmentId: 'amend-1' } } }));
    expect(await decision.findByText('The change is approved, and the contract now says it.')).toBeInTheDocument();
    // The work is newer now that the contract changed; that is no undo.
    nodes = nodes.map((entry) => (entry.kind === 'CONTRACT_AMENDMENT' ? { ...entry, work: { ...entry.work!, revision: 9 } } : entry));
    fireEvent.click(screen.getByLabelText('Select INV-41'));
    expect(decision.getByText('The change is approved, and the contract now says it.')).toBeInTheDocument();
    expect(decision.queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('words a late refusal in the language of the moment', async () => {
    let fail: (reason: unknown) => void = () => undefined;
    mutation('ContractAmendmentAccept').mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
    renderPage();
    press('a');
    press('a');
    press('j');
    await act(async () => fail(new TypeError('Failed to fetch')));
    const said = document.querySelector('.attention-notice')!.textContent!;
    expect(said).toContain('INV-30: ');
    try {
      act(() => setLocale('zh-CN'));
      const now = document.querySelector('.attention-notice')!.textContent!;
      expect(now).toContain('INV-30');
      expect(now).not.toBe(said);
    } finally {
      act(() => setLocale('en'));
    }
  });

  it('says which decision was refused when the answer comes after moving on', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mutation('ContractAmendmentAccept').mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    renderPage();
    press('a');
    press('a');
    press('j');
    await act(async () => answer({ data: { contractAmendmentAccept: { success: false, message: 'The contract was edited.' } } }));
    const decision = within(screen.getByLabelText('Decision'));
    expect(decision.getByRole('status')).toHaveTextContent('INV-30: The contract was edited.');
    expect(decision.getByRole('article', { name: 'Review INV-20' })).toBeInTheDocument();
    press('j');
    expect(decision.queryByText(/The contract was edited/)).toBeNull();
  });

  it('keeps the result on screen when an earlier decision comes through late', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mutation('ContractAmendmentAccept').mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    renderPage();
    press('a');
    press('a');
    press('j');
    press('a');
    expect(await screen.findByText('Accepted. INV-20 is Done.')).toBeInTheDocument();
    await act(async () => answer({ data: { contractAmendmentAccept: { success: true, message: null } } }));
    expect(screen.getByText('Accepted. INV-20 is Done.')).toBeInTheDocument();
  });

  it('keeps delivery packages, unknown reviews and contract changes out of one-press batches', () => {
    nodes = [
      node('WORK_REVIEW', 'pkg', work('pkg', 'INV-71'), ago(HOUR), { reversibleReviewRevision: null }),
      node('WORK_REVIEW', 'unknown', work('unknown', 'INV-72'), ago(HOUR), { reversibleReviewRevision: null }),
      node('WORK_REVIEW', 'changed', work('changed', 'INV-74'), ago(HOUR), { reversibleReviewRevision: 2 }),
      node('CONTRACT_AMENDMENT', 'amend', work('change', 'INV-73'), ago(HOUR)),
    ];
    renderPage();
    for (const id of ['INV-71', 'INV-72', 'INV-73', 'INV-74']) fireEvent.click(screen.getByLabelText(`Select ${id}`));
    expect(screen.getByText('Decide 4 of these one at a time.')).toBeInTheDocument();
    expect(mutations.WorkReview).not.toHaveBeenCalled();
    expect(mutations.ContractAmendmentAccept).not.toHaveBeenCalled();
  });

  it('does not combine a commitment and a review in one action', () => {
    renderPage();
    for (const id of ['INV-20', 'INV-41']) fireEvent.click(screen.getByLabelText(`Select ${id}`));
    expect(screen.getByText('Select one kind of decision at a time.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Accept|Commit).* 2$/ })).toBeNull();
  });

  it('undoes a batch accepted in one press with one undo', async () => {
    resetStatusUndo();
    nodes = [
      node('WORK_REVIEW', 'w-1', work('w-1', 'INV-20'), ago(2 * HOUR)),
      node('WORK_REVIEW', 'w-2', work('w-2', 'INV-21'), ago(HOUR)),
      node('WORK_REVIEW', 'pkg', work('pkg', 'INV-71'), ago(HOUR), { reversibleReviewRevision: null }),
    ];
    mutation('WorkReview').mockImplementation(async ({ variables }: { variables: { id: string } }) => ({
      data: { workReview: { success: true, issue: { id: variables.id, identifier: variables.id === 'w-1' ? 'INV-20' : 'INV-21', revision: 3 }, decision: null, undoStateId: 'state-review' } },
    }));
    renderPage();
    for (const id of ['INV-20', 'INV-21', 'INV-71']) fireEvent.click(screen.getByLabelText(`Select ${id}`));
    fireEvent.click(screen.getByRole('button', { name: /^Accept.* 2$/ }));
    await waitFor(() => expect(getStatusUndoSnapshot().undo).toHaveLength(1));
    expect(mutations.WorkReview).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Select INV-71')).toBeChecked();
    expect(getStatusUndoSnapshot().undo[0]).toMatchObject({ decisions: [{ identifier: 'INV-20' }, { identifier: 'INV-21' }] });
    resetStatusUndo();
  });

  it('commits a batch and reports each refusal by item', async () => {
    mutation('WorkCommit')
      .mockResolvedValueOnce({ data: { workCommit: { issue: { id: 'c-1', identifier: 'INV-41', revision: 2 }, success: true } } })
      .mockResolvedValueOnce({ data: { workCommit: { issue: null, message: 'Committing needs acceptance criteria.', success: false } } })
      .mockResolvedValueOnce({ data: { workCommit: { issue: { id: 'c-3', identifier: 'INV-43', revision: 2 }, success: true } } });
    renderPage();
    for (const id of ['INV-41', 'INV-42', 'INV-43']) fireEvent.click(screen.getByLabelText(`Select ${id}`));
    fireEvent.click(screen.getByRole('button', { name: 'Commit 3' }));

    await waitFor(() => expect(mutations.WorkCommit).toHaveBeenCalledTimes(3));
    const results = await screen.findByRole('status', { name: 'Batch results' });
    expect(within(results).getByText('Committing needs acceptance criteria.')).toBeInTheDocument();
    expect(within(results).getAllByText('done')).toHaveLength(2);
    // Whoever decides from the queue keeps the existing human owner.
    expect(mutations.WorkCommit!.mock.calls[0]![0].variables.input).toEqual({ assigneeId: 'user-1', expectedRevision: 1 });
  });

  it('never batches a decision that needs a reason or a stale contract change', async () => {
    nodes = [
      node('AGENT_REQUEST', 'req-1', work('w-ask', 'INV-50'), ago(HOUR)),
      node('CONTRACT_AMENDMENT', 'amend-stale', work('w-stale', 'INV-51'), ago(HOUR), { actions: ['REJECT'] }),
    ];
    renderPage();
    fireEvent.click(screen.getByLabelText('Select INV-50'));
    expect(screen.getByText('Decide 1 of these one at a time.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Accept|Commit|Approve).* 1$/ })).toBeNull();

    fireEvent.click(screen.getByLabelText('Select INV-51'));
    expect(screen.getByText('Decide 2 of these one at a time.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Accept|Commit|Approve).* 1$/ })).toBeNull();
    expect(mutations.ContractAmendmentAccept).not.toHaveBeenCalled();
  });

  it('after a decision the next item takes the focus, not the top of the list', () => {
    const view = renderPage();
    press('j');
    press('j');
    press('j');
    const list = () => within(screen.getByLabelText('Waiting on your decision'));
    expect(list().getByText('INV-42').closest('li')).toHaveAttribute('aria-current', 'true');
    nodes = nodes.filter((entry) => entry.subjectId !== 'c-2');
    view.rerender(<MemoryRouter><AttentionPage /></MemoryRouter>);
    expect(list().getByText('INV-43').closest('li')).toHaveAttribute('aria-current', 'true');
  });

  it('says nothing is waiting and points to Activity when the list is empty', () => {
    nodes = [];
    renderPage();
    expect(screen.getByText('Nothing is waiting on your decision')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Activity' })).toHaveAttribute('href', '/inbox');
  });

  it('formats waits in minutes, hours and days', () => {
    const now = Date.parse('2026-10-10T12:00:00Z');
    expect(formatWait('2026-10-10T11:59:30Z', now)).toBe('1m');
    expect(formatWait('2026-10-10T09:00:00Z', now)).toBe('3h');
    expect(formatWait('2026-10-07T12:00:00Z', now)).toBe('3d');
  });
});

describe('Every decision has its own address (INV-1092)', () => {
  const before = window.matchMedia;
  afterEach(() => { window.matchMedia = before; firstPage = null; lookupFails = false; request = {}; });
  const decision = () => within(screen.getByLabelText('Decision'));
  const current = () => document.querySelector('[aria-current="true"]')?.getAttribute('data-list-key-id');

  it('opens the decision an address names, and writes the address as J and K move', () => {
    openAt('/todo/w-review');
    expect(decision().getByRole('article', { name: 'Review INV-20' })).toBeInTheDocument();
    expect(current()).toBe('WORK_REVIEW:w-review');
    press('j');
    expect(address()).toBe('/todo/INV-41');
    press('k');
    expect(address()).toBe('/todo/INV-20');
  });

  it('leaves the list its own address until someone moves', () => {
    openAt('/todo');
    expect(address()).toBe('/todo');
    expect(current()).toBe('CONTRACT_AMENDMENT:amend-1');
    fireEvent.click(screen.getByText('Title of INV-42'));
    expect(address()).toBe('/todo/INV-42');
  });

  it('follows the queue when the decision it named is made', async () => {
    const shown = openAt('/todo/INV-42');
    nodes = nodes.filter((entry) => entry.subjectId !== 'c-2');
    shown.rerender(
      <MemoryRouter initialEntries={['/todo/INV-42']}>
        <Address />
        <Routes><Route path="/todo/:ref?" element={<AttentionPage />} /></Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(address()).toBe('/todo/INV-43'));
  });

  it('keeps an answered question on its own discussion even with another decision on that work', () => {
    openAt('/todo/AGENT_REQUEST%3Aq-old');
    expect(document.querySelector('.attention-gone')).toHaveTextContent('Which route?');
    expect(screen.getByText('Use the ferry.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the issue' })).toHaveAttribute('href', '/issue/w-amend');
    expect(current()).toBeUndefined();
    press('a');
    expect(mutations.WorkReview).not.toHaveBeenCalled();
    expect(mutations.WorkCommit).not.toHaveBeenCalled();
  });

  it('says where the work stands when nothing waits there, and decides nothing else instead', () => {
    openAt('/todo/INV-99');
    expect(document.querySelector('.attention-gone')).toHaveTextContent('INV-99 is not waiting on your decision');
    expect(screen.getByText('Shipped is in Done.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the issue' })).toHaveAttribute('href', '/issue/w-99');
    expect(screen.getByRole('link', { name: 'All runs and history' })).toHaveAttribute('href', '/work/w-99');
    expect(current()).toBeUndefined();
    press('a');
    expect(mutations.WorkReview).not.toHaveBeenCalled();
    expect(mutations.WorkCommit).not.toHaveBeenCalled();
    press('j');
    expect(address()).toBe('/todo/INV-30');
  });

  it('names no work for an address nobody knows', () => {
    nodes = [];
    openAt('/todo/NOPE-1');
    expect(screen.getByText('This is not waiting on your decision')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See what waits on you' })).toBeNull();
  });

  it('finds a decision past the first page of a long queue, and says when it could not look', async () => {
    const page = (list: AttentionItemNode[], endCursor: string | null) => ({ attention: { nodes: list, pageInfo: { endCursor, hasNextPage: endCursor !== null } } });
    firstPage = { handledForYou: [], attentionSummary: { byKind: [], total: nodes.length }, teams: { nodes: [] }, ...page(nodes.slice(0, 2), 'after-2') };
    const last = node('WORK_REVIEW', 'w-far', work('w-far', 'INV-77'), ago(HOUR));
    fetchMore.mockReset().mockRejectedValueOnce(new Error('offline')).mockImplementation(({ variables }: { variables: { after: string } }) =>
      Promise.resolve({ data: variables.after === 'after-2' ? page(nodes.slice(2), 'after-5') : page([last], null) }));
    openAt('/todo/INV-77');
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await decision().findByRole('article', { name: 'Review INV-77' })).toBeInTheDocument();
    expect(address()).toBe('/todo/INV-77');
    expect(screen.queryByText(/not waiting on your decision/)).toBeNull();
    expect(fetchMore.mock.calls.map(([options]) => options.variables.after)).toEqual(['after-2', 'after-2', 'after-5']);
  });

  const queuePage = (list: AttentionItemNode[], endCursor: string | null) => ({ handledForYou: [], attentionSummary: { byKind: [], total: 300 }, teams: { nodes: [] }, attention: { nodes: list, pageInfo: { endCursor, hasNextPage: endCursor !== null } } });
  const again = (shown: ReturnType<typeof render>, at: string) => shown.rerender(
    <MemoryRouter initialEntries={[at]}>
      <Address />
      <Routes><Route path="/todo/:ref?" element={<AttentionPage />} /></Routes>
    </MemoryRouter>,
  );

  it.each([true, false])('keeps the question address after a cached request disappears (others waiting: %s)', (others) => {
    const at = '/todo/AGENT_REQUEST%3Aq-old';
    firstPage = queuePage([node('AGENT_REQUEST', 'q-old', work('w-amend', 'INV-30'), ago(HOUR)), ...nodes], null);
    request = { networkStatus: 1 };
    const shown = openAt(at);
    firstPage = queuePage(others ? nodes : [], null);
    request = { networkStatus: 7 };
    again(shown, at);
    expect(address()).toBe(decodeURIComponent(at));
    expect(screen.getByText('Use the ferry.')).toBeInTheDocument();
    expect(current()).toBeUndefined();
    if (others) {
      press('j');
      expect(address()).toBe('/todo/INV-30');
    }
  });

  it('opens the decision to make first on a work item, also when it is further down than another one', async () => {
    const both = work('w-both', 'INV-60');
    firstPage = queuePage([node('WORK_REVIEW', 'w-both', both, ago(9 * HOUR))], 'more');
    fetchMore.mockReset().mockResolvedValue({ data: queuePage([node('CONTRACT_AMENDMENT', 'amend-1', both, ago(HOUR))], null) });
    openAt('/todo/INV-60');
    expect(current()).toBeUndefined();
    await waitFor(() => expect(current()).toBe('CONTRACT_AMENDMENT:amend-1'));
    expect(address()).toBe('/todo/INV-60');
  });

  it('does not say that nothing waits when the queue could not be refreshed', () => {
    firstPage = queuePage(nodes, null);
    request = { error: new Error('offline'), networkStatus: 8 };
    mockRefetch.mockClear();
    openAt('/todo/INV-99');
    expect(screen.queryByText(/not waiting on your decision/)).toBeNull();
    expect(screen.getByText('Could not refresh. This list may be out of date.')).toBeInTheDocument();
    fireEvent.click(decision().getByRole('button', { name: 'Retry' }));
    expect(mockRefetch).toHaveBeenCalled();
    cleanup();
    firstPage = queuePage([], null);
    openAt('/todo');
    expect(screen.queryByText('Nothing is waiting on your decision')).toBeNull();
    expect(screen.getByText('Could not load what needs you')).toBeInTheDocument();
    cleanup();
    firstPage = queuePage(nodes, null);
    openAt('/todo/INV-42');
    expect(current()).toBe('CANDIDATE_COMMIT:c-2');
  });

  it('reads the later pages again after a refresh, and does not take the last reading for this one', async () => {
    firstPage = queuePage(nodes.slice(0, 1), 'more');
    const far = node('WORK_REVIEW', 'w-far', work('w-far', 'INV-77'), ago(HOUR));
    let answer: (value: unknown) => void = () => undefined;
    fetchMore.mockReset().mockResolvedValueOnce({ data: queuePage([far], null) }).mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const shown = openAt('/todo/INV-77');
    await waitFor(() => expect(current()).toBe('WORK_REVIEW:w-far'));
    request = { networkStatus: 4 };
    again(shown, '/todo/INV-77');
    expect(current()).toBe('WORK_REVIEW:w-far');
    request = { networkStatus: 7 };
    again(shown, '/todo/INV-77');
    await waitFor(() => expect(fetchMore).toHaveBeenCalledTimes(2));
    const row = () => document.querySelector('[data-list-key-id="WORK_REVIEW:w-far"]');
    expect(row()).not.toBeNull();
    // A request from before the refresh must not answer for the time after it.
    expect(fetchMore.mock.lastCall![0].context).toEqual(ASK_AGAIN);
    await act(async () => answer({ data: queuePage([], null) }));
    expect(row()).toBeNull();
  });

  it('says so when only the later pages could not be refreshed, keeps the decision, and reads them again', async () => {
    firstPage = queuePage(nodes.slice(0, 1), 'more');
    const far = node('WORK_REVIEW', 'w-far', work('w-far', 'INV-77'), ago(HOUR));
    fetchMore.mockReset().mockResolvedValueOnce({ data: queuePage([far], null) }).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ data: queuePage([far], null) });
    const shown = openAt('/todo/INV-77');
    await waitFor(() => expect(current()).toBe('WORK_REVIEW:w-far'));
    for (const networkStatus of [4, 7]) {
      request = { networkStatus };
      again(shown, '/todo/INV-77');
    }
    expect(await screen.findByText('Could not refresh. This list may be out of date.')).toBeInTheDocument();
    expect(current()).toBe('WORK_REVIEW:w-far');
    fireEvent.click(within(document.querySelector<HTMLElement>('.attention-stale')!).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText('Could not refresh. This list may be out of date.')).toBeNull());
    expect(fetchMore).toHaveBeenCalledTimes(3);
  });

  it('says that nothing waits only once that is known', () => {
    firstPage = queuePage([], null);
    request = { networkStatus: 4 };
    const shown = openAt('/todo');
    expect(screen.queryByText('Nothing is waiting on your decision')).toBeNull();
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    request = { networkStatus: 7 };
    again(shown, '/todo');
    expect(screen.getByText('Nothing is waiting on your decision')).toBeInTheDocument();
  });

  it('reads no further than the first page when the address can only mean what is on it', () => {
    firstPage = { handledForYou: [], attentionSummary: { byKind: [], total: 300 }, teams: { nodes: [] }, attention: { nodes, pageInfo: { endCursor: 'more', hasNextPage: true } } };
    fetchMore.mockReset();
    openAt('/todo/INV-30');
    expect(current()).toBe('CONTRACT_AMENDMENT:amend-1');
    cleanup();
    openAt('/todo/CANDIDATE_COMMIT:c-2');
    expect(current()).toBe('CANDIDATE_COMMIT:c-2');
    expect(fetchMore).not.toHaveBeenCalled();
  });

  it('keeps the work of a review that had an address of its own', () => {
    openAt('/todo/WORK_REVIEW:w-99');
    expect(document.querySelector('.attention-gone')).toHaveTextContent('INV-99 is not waiting on your decision');
    expect(screen.getByRole('link', { name: 'All runs and history' })).toHaveAttribute('href', '/work/w-99');
  });

  it('does not take a failed look-up for an answer', () => {
    lookupFails = true;
    openAt('/todo/INV-99');
    expect(screen.queryByText(/not waiting on your decision/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(lookAgain).toHaveBeenCalled();
  });

  it('leaves Enter to the button it is pressed on', () => {
    narrowScreen(true);
    openAt('/todo/INV-20');
    expect(fireEvent.keyDown(screen.getByRole('button', { name: 'Back to the list' }), { key: 'Enter' })).toBe(true);
    expect(address()).toBe('/todo/INV-20');
  });

  it('on a narrow screen opens a decision before a key can make it, and goes back to the list', () => {
    narrowScreen(true);
    nodes = nodes.filter((entry) => entry.kind === 'WORK_REVIEW');
    openAt('/todo');
    expect(document.querySelector('.attention-layout--open')).toBeNull();
    press('a');
    expect(mutations.WorkReview).not.toHaveBeenCalled();
    expect(address()).toBe('/todo/INV-20');
    expect(document.querySelector('.attention-layout--open')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(address()).toBe('/todo');
    expect(document.querySelector('.attention-layout--open')).toBeNull();
  });
});

describe('Needs you by work tree (INV-1094)', () => {
  beforeEach(() => window.localStorage.clear());

  it('puts each work tree in one pack with a one-line summary, remembers the choice, and collapses or expands the parent pack (INV-1094, INV-1302)', () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'By work tree' }));
    const pack = screen.getByRole('region', { name: 'INV-1 Milestone' });
    expect(within(pack).getByText('1 contract change to approve, 1 finished item to review, 3 candidates to commit or decline')).toBeInTheDocument();
    expect(window.localStorage.getItem('involute.todo.view')).toBe('tree');

    const toggle = within(pack).getByRole('button', { name: 'Collapse INV-1 Milestone' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(within(pack).getByRole('button', { name: 'Expand INV-1 Milestone' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(pack).queryByText('1 contract change to approve, 1 finished item to review, 3 candidates to commit or decline')).toBeNull();

    fireEvent.click(within(pack).getByRole('button', { name: 'Expand INV-1 Milestone' }));
    expect(within(pack).getByText('1 contract change to approve, 1 finished item to review, 3 candidates to commit or decline')).toBeInTheDocument();
  });

  it('leads a pack with what just became ready and marks what waits and what is overdue', () => {
    nodes = [
      node('CANDIDATE_COMMIT', 'c-1', work('c-1', 'INV-41', { commitmentStatus: 'CANDIDATE' }), ago(5 * HOUR), { waitingOn: [{ id: 'c-2', identifier: 'INV-42', title: 'x' }] }),
      node('CANDIDATE_COMMIT', 'c-2', work('c-2', 'INV-42', { commitmentStatus: 'CANDIDATE' }), ago(4 * HOUR)),
      node('CONTRACT_AMENDMENT', 'amend-1', work('w-amend', 'INV-30'), ago(HOUR), { unblocked: true }),
      node('WORK_REVIEW', 'w-review', work('w-review', 'INV-20'), ago(100 * HOUR), { overdue: true }),
    ];
    expect(orderPack(nodes).map((entry) => entry.work?.identifier)).toEqual(['INV-30', 'INV-20', 'INV-42', 'INV-41']);
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'By work tree' }));
    expect(screen.getByText('Waiting on INV-42')).toBeInTheDocument();
    expect(screen.getByText('What blocked it is done')).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
  });

  it('does not offer group approval for contract or delivery changes', () => {
    nodes = [
      node('CONTRACT_AMENDMENT', 'a', work('a', 'INV-72'), ago(HOUR)),
      node('DELIVERY_CHANGE', 'b', work('b', 'INV-73'), ago(HOUR), { actions: ['APPROVE'] }),
    ];
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'By work tree' }));
    expect(screen.queryByRole('button', { name: /Apply the suggested decisions/ })).toBeNull();
  });

  it('offers the pack\'s suggested decisions only after showing the list, and stops at the first refusal', async () => {
    mutation('ContractAmendmentAccept').mockResolvedValue({ data: { contractAmendmentAccept: { success: true } } });
    mutation('WorkCommit')
      .mockResolvedValueOnce({ data: { workCommit: { issue: null, message: 'Choose a parent first.', success: false } } })
      .mockResolvedValue({ data: { workCommit: { issue: { id: 'x', identifier: 'x', revision: 2 }, success: true } } });
    // Review and anything waiting on unfinished work are never in the pack's button.
    expect(suggestedDecisions(nodes).map((entry) => entry.kind)).toEqual(['CANDIDATE_COMMIT', 'CANDIDATE_COMMIT', 'CANDIDATE_COMMIT']);
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'By work tree' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply the suggested decisions (3)' }));
    const confirm = screen.getByRole('dialog', { name: 'Confirm decisions for INV-1 Milestone' });
    expect(within(confirm).getAllByRole('listitem')).toHaveLength(3);
    expect(mutations.ContractAmendmentAccept).not.toHaveBeenCalled();

    fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm 3 decisions' }));
    const results = await screen.findByRole('status', { name: 'Batch results' });
    expect(within(results).getByText('Choose a parent first.')).toBeInTheDocument();
    // The pack runs in its own order (longest wait first): the first commit is refused, the other two are left.
    expect(within(results).getAllByText('Not done: the batch stopped at the refused item above.')).toHaveLength(2);
    expect(mutations.ContractAmendmentAccept).not.toHaveBeenCalled();
    expect(mutations.WorkCommit).toHaveBeenCalledTimes(1);
  });

  it('summarises a pack in section order', () => {
    expect(packSummary([node('OPS', 'o', null, ago(HOUR)), node('CANDIDATE_COMMIT', 'c', null, ago(HOUR)), node('CANDIDATE_COMMIT', 'd', null, ago(HOUR))])).toBe('2 candidates to commit or decline, 1 system problem to check');
  });
});

describe('Needs you lists every kind the server sends (INV-1582, INV-1677)', () => {
  it('shows missed scheduled rounds and broken GitHub connections in their own sections', () => {
    nodes = [
      node('SCHEDULE_MISSED', 's-1', work('w-patrol', 'INV-50'), ago(26 * HOUR), { actions: ['OPEN'], reason: '3 scheduled runs of INV-50 did not start' }),
      node('GITHUB_DISCONNECTED', 'g-1', null, ago(2 * HOUR), { actions: ['OPEN'], reason: 'INV lost its GitHub connection to acme' }),
    ];
    renderPage();
    const sections = screen.getAllByRole('region').filter((region) => region.className.includes('attention-section'));
    expect(sections.map((section) => section.getAttribute('aria-label'))).toEqual(['Scheduled runs that did not start', 'GitHub connections to fix']);
    fireEvent.click(within(screen.getByRole('region', { name: 'GitHub connections to fix' })).getAllByText(/lost its GitHub connection/)[0]!);
    expect(within(screen.getByLabelText('Decision')).getByRole('link', { name: 'Open Settings → GitHub' })).toHaveAttribute('href', '/settings?tab=github');
  });
});

describe('Needs you lists an agent that could not be woken (INV-4028)', () => {
  it('shows it in its own section with a link to Agents', () => {
    nodes = [node('AGENT_UNREACHABLE', 'a-1', null, ago(2 * HOUR), { actions: ['OPEN'], reason: '@mia could not be woken for acme/alpha: 2 wake runs in a row failed' })];
    renderPage();
    const section = screen.getByRole('region', { name: 'Agent sessions that could not be woken' });
    fireEvent.click(within(section).getAllByText(/could not be woken for acme/)[0]!);
    expect(within(screen.getByLabelText('Decision')).getByRole('link', { name: 'Open Agents' })).toHaveAttribute('href', '/agents');
  });
});

describe('Needs you in the sidebar', () => {
  it('shows the count with its label and hides it at zero', () => {
    total = 4;
    const view = render(<MemoryRouter><NeedsYouNavLink authenticated className={() => 'link'} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: /Needs you/ })).toHaveAttribute('href', '/todo');
    expect(screen.getByLabelText('4 waiting on your decision')).toHaveTextContent('4');
    total = 0;
    view.rerender(<MemoryRouter><NeedsYouNavLink authenticated className={() => 'link'} /></MemoryRouter>);
    expect(screen.queryByLabelText(/waiting on your decision/)).toBeNull();
  });
});

describe('Needs you on a phone (INV-1385)', () => {
  onAPhone();

  it('is one plain list by kind: no tree, no boxes to tick, no fold, whatever a computer chose', () => {
    window.localStorage.setItem('involute.todo.view', 'tree');
    nodes = nodes.map((entry) => ({ ...entry, groupKey: 'g1', group: { id: 'g1', identifier: 'INV-1', title: '2.4 release', kind: 'PROJECT' as const } }));
    openAt('/todo');
    const candidates = screen.getByRole('region', { name: 'Candidates to commit or decline' });
    expect(within(candidates).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^(Collapse|Expand)/ })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'By work tree' })).toBeNull();
    // The choice made on a computer is still there for the next visit on one.
    expect(window.localStorage.getItem('involute.todo.view')).toBe('tree');
    window.localStorage.removeItem('involute.todo.view');
  });

  it('opens a decision from its row, and its way back is the list', async () => {
    openAt('/todo');
    const review = screen.getByRole('region', { name: 'Finished work to review' });
    fireEvent.click(within(within(review).getByRole('listitem')).getByRole('button'));
    expect(address()).toBe('/todo/INV-20');
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    await waitFor(() => expect(address()).toBe('/todo'));
  });

  it('leads to Work when nothing waits', () => {
    nodes = [];
    openAt('/todo');
    expect(screen.getByRole('link', { name: 'Open Work' })).toHaveAttribute('href', '/');
  });

  it('ticks nothing from a keyboard either', () => {
    openAt('/todo');
    fireEvent.keyDown(document.body, { key: 'A', shiftKey: true });
    expect(screen.queryByRole('button', { name: /^(Commit|Accept) \d/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Batch decisions' })).toBeNull();
  });
});
