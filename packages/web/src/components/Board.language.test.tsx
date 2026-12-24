import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { IssueSummary, UserSummary } from '../board/types';

const useSortableSpy = vi.hoisted(() => vi.fn());

vi.mock('@dnd-kit/sortable', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/sortable')>('@dnd-kit/sortable');

  return {
    ...actual,
    useSortable: useSortableSpy.mockImplementation(() => ({
      attributes: {},
      listeners: {},
      setNodeRef: vi.fn(),
      transform: null,
      transition: null,
      isDragging: false,
    })),
  };
});

import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { ActorBadge } from './ActorBadge';
import { BoardLoadMoreNotice } from './BoardLoadMoreNotice';
import { BugSlaBadge } from './BugSlaBadge';
import { ResolutionSelect } from './CloseReasonDialog';
import { IcoPrio } from './Icons';
import { IssueCard } from './IssueCard';
import { ProjectFilterCombobox } from './ProjectFilterCombobox';
import { BulkActionBar, QueryErrorState } from './status';
import { WorkFilterBar } from './WorkFilterBar';

// INV-3479: the board reads in English or 简体中文. Every other test runs in
// English; these follow a person who reads Chinese.

// A choice is kept in storage and read again: forget it with the rest.
afterEach(() => {
  cleanup();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

const makeIssue = (overrides: Partial<IssueSummary> = {}): IssueSummary => ({
  id: 'issue-1',
  identifier: 'INV-1',
  revision: 1,
  title: 'Test issue',
  description: 'Test description',
  priority: 2,
  createdAt: '2026-04-02T10:00:00.000Z',
  updatedAt: '2026-04-02T10:00:00.000Z',
  state: { id: 'state-progress', name: 'In Progress', type: 'STARTED', position: 2 },
  team: { id: 'team-1', key: 'INV' },
  labels: { nodes: [{ id: 'label-bug', name: 'bug' }] },
  assignee: null,
  children: { nodes: [] },
  parent: null,
  comments: { nodes: [] },
  ...overrides,
});

describe('the board in Chinese', () => {
  it('names the filters and what they filter by', () => {
    setLocale('zh-CN');
    render(<WorkFilterBar filters={{ type: '', kind: '', priority: '', owner: '', q: '' }} setFilter={vi.fn()} clearFilters={vi.fn()} />);

    const type = screen.getByLabelText('按类型筛选');
    expect(within(type).getByRole('option', { name: '缺陷' })).toBeInTheDocument();
    expect(within(type).getByRole('option', { name: '无类型' })).toBeInTheDocument();
    const kind = screen.getByLabelText('按种类筛选');
    expect(within(kind).getAllByRole('option').map((option) => option.textContent)).toEqual(['全部种类', '工单', '史诗', '里程碑', '决策', '项目']);
    const priority = screen.getByLabelText('按优先级筛选');
    expect(within(priority).getAllByRole('option').map((option) => option.textContent)).toEqual(['任意优先级', '紧急', '高', '中', '低', '无优先级']);
    const owner = screen.getByLabelText('按经办人筛选');
    expect(within(owner).getAllByRole('option').map((option) => option.textContent)).toEqual(['任意经办人', '我的', '无经办人']);
    expect(screen.getByPlaceholderText('搜索标题或描述')).toBeInTheDocument();
  });

  it('names a card\'s priority, kind and assignee, and keeps the identifier', () => {
    setLocale('zh-CN');
    render(<IssueCard issue={makeIssue({ kind: 'PROJECT', openBlockers: [] })} />);

    const open = screen.getByRole('button', { name: '打开 INV-1' });
    expect(within(open).getByLabelText('优先级 高')).toHaveAttribute('title', '优先级：高');
    expect(within(open).getByText('项目')).toBeInTheDocument();
    expect(within(open).getByText('无经办人')).toBeInTheDocument();
  });

  it('names a blocked card and the time limit of a bug', () => {
    setLocale('zh-CN');
    render(<IssueCard issue={makeIssue({ openBlockers: [{ id: 'issue-636', identifier: 'INV-636', title: 'Observation contract' }] })} />);
    expect(screen.getByTestId('issue-blocked-issue-1')).toHaveTextContent('被阻塞');

    cleanup();
    render(<BugSlaBadge sla={{ status: 'ON_TRACK', remainingMs: 5 * 3_600_000, dueAt: null, budgetHours: 24 }} />);
    expect(screen.getByLabelText('时限剩余 5 小时')).toHaveAttribute('title', '时限剩余 5 小时（预算 24 小时）');
  });

  it('offers the reasons for closing work and a way to retry a failed list', () => {
    setLocale('zh-CN');
    const { container } = render(<ResolutionSelect value="" onChange={vi.fn()} ariaLabel="解决原因" />);
    const select = container.querySelector('select')!;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual(['选择原因…', '不做', '无效（不是真实问题）', '重复', '无法复现', '已过时', '已在别处完成']);

    cleanup();
    render(<QueryErrorState title="看板未能加载" onRetry={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('请求失败。请重试以重新加载这个列表。');
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('says how much of a board is shown, and offers the rest', () => {
    setLocale('zh-CN');
    render(<BoardLoadMoreNotice errorMessage={null} hasMoreIssues isLoadingMoreIssues={false} loadedCount={10} totalCount={30} scope="project" onLoadMore={vi.fn()} />);
    expect(screen.getByText('只显示这个项目里 30 条工单中的前 10 条。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '加载更多工单' })).toBeInTheDocument();
  });

  it('says whose agent wrote, and when it was last seen', () => {
    setLocale('zh-CN');
    const agent: UserSummary = {
      id: 'agent-1',
      name: '张三的助手',
      email: 'assistant@agents.involute.local',
      handle: 'zhang-assistant',
      actorKind: 'AGENT',
      runtime: 'codex',
      presence: 'away',
      lastSeenAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      owner: { id: 'user-1', name: '张三', handle: 'zhangsan' },
    };
    const { container } = render(<ActorBadge actor={agent} />);
    expect(container).toHaveTextContent('归属 张三');
    expect(container).toHaveTextContent('上次活跃于 3 小时前');

    cleanup();
    render(<ActorBadge actor={null} />);
    expect(screen.getByText('未知作者')).toBeInTheDocument();
  });

  it('counts what is selected and names the bulk buttons, unless the page names them', () => {
    setLocale('zh-CN');
    render(
      <BulkActionBar count={3} onSelectAll={vi.fn()} onClear={vi.fn()}>
        <span>移到…</span>
      </BulkActionBar>,
    );
    const bar = screen.getByRole('region', { name: '批量操作' });
    expect(within(bar).getByText('已选 3 项')).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: '全选' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: '清除' })).toBeInTheDocument();

    cleanup();
    render(<BulkActionBar count={1} onClear={vi.fn()} clearLabel="Clear selection (2)" />);
    expect(screen.getByText('已选 1 项')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear selection (2)' })).toBeInTheDocument();
  });

  it('keeps the bulk bar\'s English as it was, and reads again after a switch', () => {
    render(<BulkActionBar count={3} onSelectAll={vi.fn()} onClear={vi.fn()} />);
    const bar = screen.getByRole('region', { name: 'Bulk actions' });
    expect(within(bar).getByText('3 selected')).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Select all' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Clear' })).toBeInTheDocument();

    act(() => setLocale('zh-CN'));
    expect(screen.getByRole('region', { name: '批量操作' })).toBeInTheDocument();
    expect(screen.getByText('已选 3 项')).toBeInTheDocument();
  });

  it('names a priority icon and the project filter\'s search box', () => {
    setLocale('zh-CN');
    const { container } = render(<IcoPrio level={3} />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-label', '中');

    cleanup();
    render(<ProjectFilterCombobox projects={[]} selectedProjectKey={null} onSelectProject={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '按项目筛选' }));
    expect(screen.getByPlaceholderText('筛选项目…')).toBeInTheDocument();
  });

  it('reads again in the other language when the person switches', () => {
    render(<IssueCard issue={makeIssue({ openBlockers: [] })} />);
    expect(screen.getByRole('button', { name: 'Open INV-1' })).toBeInTheDocument();

    act(() => setLocale('zh-CN'));
    expect(screen.getByRole('button', { name: '打开 INV-1' })).toBeInTheDocument();

    act(() => setLocale('en'));
    expect(screen.getByRole('button', { name: 'Open INV-1' })).toBeInTheDocument();
  });
});
