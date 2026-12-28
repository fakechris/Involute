import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NotificationRecordItem } from '../board/types';
import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import type { AttentionItemNode, CandidateWork } from '../work/types';
import { AttentionPage } from './AttentionPage';
import { CandidatesPage } from './CandidatesPage';
import { InboxPage } from './InboxPage';
import { InReviewPage } from './InReviewPage';

// INV-3477: In Review, Needs you, Candidates and Activity in Chinese, with the
// words of the vocabulary in docs/design-system.md (§3, rule 12): 接受 / 退回
// for finished work, 承诺 / 拒绝 for candidates.

const SINCE = '2026-10-01T09:00:00.000Z';
type Queue = 'review' | 'attention' | 'candidates' | 'inbox';

let queue: Queue = 'review';
let listed: CandidateWork[] = [];
let attentionNodes: AttentionItemNode[] = [];
let notifications: NotificationRecordItem[] = [];
const refetch = vi.fn().mockResolvedValue(undefined);

function work(id: string, identifier: string, extra: Record<string, unknown> = {}): CandidateWork {
  return {
    acceptance: 'It works.',
    assignee: null,
    commitmentStatus: 'COMMITTED',
    createdAt: SINCE,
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

function attention(kind: AttentionItemNode['kind'], w: CandidateWork): AttentionItemNode {
  return {
    actions: kind === 'WORK_REVIEW' ? ['ACCEPT', 'RETURN'] : ['COMMIT', 'REJECT'],
    group: null,
    groupKey: '',
    id: `${kind}:${w.id}`,
    kind,
    reason: `reason for ${w.identifier}`,
    since: SINCE,
    subjectId: w.id,
    work: w,
  } as AttentionItemNode;
}

function notice(id: string, type: string, payload: Record<string, unknown>): NotificationRecordItem {
  return { actionable: false, createdAt: SINCE, id, payload, readAt: null, resolvedAt: null, type, work: null } as NotificationRecordItem;
}

vi.mock('@apollo/client/react', () => ({
  useApolloClient: () => ({ query: vi.fn().mockResolvedValue({ data: { issuePreviews: [] } }) }),
  useQuery: vi.fn((doc: { definitions: Array<{ name?: { value: string } }> }, options?: { variables?: { id?: string } }) => {
    const base = { loading: false, error: undefined, refetch, fetchMore: vi.fn().mockResolvedValue(undefined) };
    if (queue === 'inbox') {
      return { ...base, data: { notifications: { nodes: notifications }, unreadNotificationCount: notifications.filter((entry) => !entry.readAt).length } };
    }
    const reviewed = attentionNodes.find((entry) => entry.work && entry.work.id === options?.variables?.id)?.work;
    if (queue === 'attention' && reviewed) {
      const name = doc.definitions.find((definition) => definition.name)?.name?.value;
      return {
        ...base,
        data: name === 'FinishedWork'
          ? { issue: { id: reviewed.id, viewerCanWrite: true, openBlockers: [], pullRequests: [], comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } }, deliveryContext: null }
          : { workContext: { work: reviewed, runs: [], evidence: [] } },
      };
    }
    if (queue === 'attention') {
      return {
        ...base,
        data: { attention: { nodes: attentionNodes }, attentionSummary: { byKind: [], total: attentionNodes.length }, handledForYou: [], teams: { nodes: [] } },
      };
    }
    return { ...base, data: { issues: { nodes: listed, pageInfo: { endCursor: null, hasNextPage: false } }, teams: { nodes: [] } } };
  }),
  useMutation: vi.fn(() => [vi.fn(), { loading: false }]),
}));

beforeEach(() => {
  setLocale('zh-CN');
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

describe('In Review in Chinese', () => {
  it('names the page and its decisions 接受 / 退回', () => {
    queue = 'review';
    listed = [work('r1', 'INV-101', { reviewWait: { since: SINCE, waitMs: 4 * 86_400_000, overdue: true } })];
    render(<MemoryRouter><InReviewPage /></MemoryRouter>);

    expect(screen.getByRole('heading', { level: 1, name: '评审中' })).toBeInTheDocument();
    expect(screen.getByText('接受或退回完成的工作。只有人才能把工作移到已完成。')).toBeInTheDocument();
    expect(screen.getByLabelText('评审中筛选查询')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全选可见项' })).toBeInTheDocument();

    const card = screen.getByRole('listitem', { name: 'INV-101 评审中' });
    expect(within(card).getByText('已等待 4 天 · 已超时')).toBeInTheDocument();
    expect(within(card).getByText('修订 3')).toBeInTheDocument();
    expect(within(card).getByText('验收')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '接受' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '退回' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '打开上下文' })).toBeInTheDocument();

    // Selected, the batch bar names the same two decisions.
    fireEvent.click(within(card).getByRole('checkbox', { name: '选择 INV-101' }));
    expect(screen.getByRole('button', { name: '批量接受' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '退回所选' })).toBeInTheDocument();
  });

  it('says so when nothing is in review', () => {
    queue = 'review';
    listed = [];
    render(<MemoryRouter><InReviewPage /></MemoryRouter>);

    expect(screen.getByText('没有评审中的工作')).toBeInTheDocument();
    expect(screen.getByText('智能体完成的运行会先来到这里，直到有人接受或退回。')).toBeInTheDocument();
  });
});

describe('Needs you in Chinese', () => {
  it('groups what waits by kind and offers the decision on the right', () => {
    queue = 'attention';
    attentionNodes = [attention('WORK_REVIEW', work('w1', 'INV-11')), attention('CANDIDATE_COMMIT', work('c1', 'INV-12', { commitmentStatus: 'CANDIDATE' }))];
    render(<MemoryRouter><AttentionPage /></MemoryRouter>);

    expect(screen.getByRole('heading', { level: 1, name: '需要你' })).toBeInTheDocument();
    expect(screen.getByText('2 项等你决定')).toBeInTheDocument();
    expect(screen.getByText('等待评审的完成工作')).toBeInTheDocument();
    expect(screen.getByText('等待承诺或拒绝的候选')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '按类别' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '按工作树' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '等你决定的事项' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '决定' })).toBeInTheDocument();
    // The first item is finished work: the person accepts it or sends it back.
    expect(screen.getByRole('region', { name: '人工评审' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '接受' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '退回…' }));
    expect(screen.getByLabelText('需要改什么？')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '退回到就绪' })).toBeInTheDocument();
  });

  it('says so when nothing waits', () => {
    queue = 'attention';
    attentionNodes = [];
    render(<MemoryRouter><AttentionPage /></MemoryRouter>);

    expect(screen.getByText('没有等你决定的事项')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '动态' })).toBeInTheDocument();
  });
});

describe('Candidates in Chinese', () => {
  it('names the page and its decisions 承诺 / 拒绝, and says a blocker from its code', () => {
    queue = 'candidates';
    listed = [work('c1', 'INV-12', {
      commitmentStatus: 'CANDIDATE',
      parent: null,
      labels: { nodes: [{ id: 'bug', name: 'Bug' }] },
      commitBlockers: [
        { code: 'BUG_PRIORITY', message: 'Committing a bug needs a priority (Urgent, High, Medium or Low): it sets the SLA.' },
        { code: 'MISSING_PARENT', message: 'Committed work requires a parent.' },
        { code: 'PENDING_DELIVERY_CHANGE', message: 'Review the pending delivery change in Candidates before committing this work.' },
      ],
    })];
    render(<MemoryRouter><CandidatesPage /></MemoryRouter>);

    expect(screen.getByRole('heading', { level: 1, name: '候选' })).toBeInTheDocument();
    expect(screen.getByText('智能体提议的工作先放在这里，直到有人承诺它。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '已拒绝' })).toBeInTheDocument();

    const card = screen.getByRole('article', { name: 'INV-12 候选' });
    expect(within(card).getByText('候选')).toBeInTheDocument();
    expect(within(card).getByText('需要上级')).toBeInTheDocument();
    expect(within(card).getByText('上级（承诺前必填）')).toBeInTheDocument();
    expect(within(card).getByText('这个仓库里没有已承诺的项目、里程碑或史诗')).toBeInTheDocument();
    expect(within(card).getByText('负责人')).toBeInTheDocument();
    expect(within(card).getByText('优先级（决定时限）')).toBeInTheDocument();
    expect(within(card).getByText('选择优先级')).toBeInTheDocument();
    expect(within(card).getByText('解决原因')).toBeInTheDocument();
    expect(within(card).getByText('拒绝原因')).toBeInTheDocument();
    // The one blocker the card cannot clear is said from its code, and keeps Commit off.
    expect(within(card).getByText('承诺这项工作之前，请先在候选里处理等待决定的交付变更。')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '承诺' })).toBeDisabled();
    expect(within(card).getByRole('button', { name: '拒绝' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '打开上下文' })).toBeInTheDocument();
  });

  it('says so when nothing is proposed', () => {
    queue = 'candidates';
    listed = [];
    render(<MemoryRouter><CandidatesPage /></MemoryRouter>);

    expect(screen.getByText('没有候选工作')).toBeInTheDocument();
    expect(screen.getByText('智能体在这里提议。看板只显示已承诺的工作。')).toBeInTheDocument();
  });
});

describe('Activity in Chinese', () => {
  it('reads each notification from its facts and keeps an agent\'s own words', () => {
    queue = 'inbox';
    notifications = [
      notice('n1', 'work.claim_expired', { overdueMinutes: 35, closedRuns: 1, returnedToReady: true }),
      notice('n2', 'run.completed', { summary: 'Agent run #42 succeeded' }),
    ];
    render(<MemoryRouter><InboxPage /></MemoryRouter>);

    expect(screen.getByRole('heading', { level: 1, name: '动态' })).toBeInTheDocument();
    expect(screen.getByText('认领在 35 分钟前到期 · 1 个运行被判为失败 · 工作已退回就绪')).toBeInTheDocument();
    expect(screen.getByText('Agent run #42 succeeded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部标为已读' })).toBeInTheDocument();
  });
});
