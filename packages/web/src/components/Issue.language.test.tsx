import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ContractAmendmentSummary } from '../board/types';
import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { StatusUndoToast } from '../undo/StatusUndoToast';
import { recordCommentGesture, resetStatusUndo } from '../undo/status-undo';
import { ClaimControl } from './ClaimControl';
import { ContractAmendmentPanel } from './ContractAmendmentPanel';
import { ContractSection } from './ContractSection';
import { WorkSchedulePanel } from './WorkSchedulePanel';

// INV-3480: the issue page and drawer read in English or 简体中文. Every other
// test runs in English; these follow a person who reads Chinese.

afterEach(() => {
  cleanup();
  resetStatusUndo();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

beforeEach(() => {
  setLocale('zh-CN');
});

describe('the claim control in Chinese', () => {
  const claim = {
    executionId: 'worker-session-a',
    leaseUntil: '2026-09-27T12:00:00.000Z',
    actor: { id: 'agent-1', name: 'Bot', email: null },
  };

  it('says who holds the work and offers release in Chinese', () => {
    const { rerender } = render(
      <MockedProvider mocks={[]}>
        <ClaimControl workId="work-1" claim={claim} />
      </MockedProvider>,
    );
    expect(screen.getByText(/已认领，直到/)).toBeInTheDocument();
    expect(screen.getByText(/执行 worker-session-a/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '释放认领' }));
    expect(screen.getByLabelText('为什么要释放这个认领')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('为什么要释放？智能体及其经办人会看到。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '释放' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '取消' })).toBeInTheDocument();

    rerender(
      <MockedProvider mocks={[]}>
        <ClaimControl workId="work-1" claim={null} />
      </MockedProvider>,
    );
    expect(screen.getByText('未认领')).toBeInTheDocument();
  });
});

describe('the contract section in Chinese', () => {
  const values = {
    outcome: '完成时成立',
    scope: null,
    constraints: null,
    acceptance: '',
    verification: null,
  };

  it('names every field, the missing acceptance note and the editor in Chinese', () => {
    render(<ContractSection
        workId="issue-1" values={values} committed saving={false} onSave={vi.fn().mockResolvedValue(undefined)} />);
    const region = screen.getByRole('region', { name: '合同' });

    expect(within(region).getByRole('heading', { name: '合同' })).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: '添加验收' })).toBeInTheDocument();
    expect(within(region).getByRole('status')).toHaveTextContent('还没有验收标准');
    for (const label of ['结果', '范围', '约束', '验收', '验证']) {
      expect(within(region).getByText(label)).toBeInTheDocument();
    }

    fireEvent.click(within(region).getByRole('button', { name: '添加验收' }));
    expect(within(region).getByRole('button', { name: '保存合同' })).toBeInTheDocument();
    expect(within(region).getByLabelText('合同字段：验收')).toBeInTheDocument();
    expect(within(region).getByPlaceholderText('评审者如何判断它已完成')).toBeInTheDocument();
    expect(within(region).getByText(/智能体不能修改已承诺的合同/)).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: '取消' })).toBeInTheDocument();
  });

  it('refuses to clear acceptance on committed work, in Chinese', () => {
    render(
      <ContractSection
        workId="issue-1"
        values={{ ...values, acceptance: '完成时成立' }}
        committed
        saving={false}
        onSave={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    const region = screen.getByRole('region', { name: '合同' });
    fireEvent.click(within(region).getByRole('button', { name: '编辑合同' }));
    fireEvent.change(within(region).getByLabelText('合同字段：验收'), { target: { value: '' } });
    fireEvent.click(within(region).getByRole('button', { name: '保存合同' }));
    expect(within(region).getByRole('alert')).toHaveTextContent('已承诺的工作需要验收标准。');
  });

  it('reads a proposed contract change in Chinese', () => {
    const amendment: ContractAmendmentSummary = {
      id: 'amend-1',
      reason: '规则更新了',
      stale: false,
      proposedByClaimant: true,
      createdAt: '2026-09-29T05:00:00.000Z',
      proposedBy: { id: 'agent-1', name: 'Claude Code', email: null },
      changes: [{ field: 'acceptance', before: '旧标准', after: null }],
    };
    render(<ContractAmendmentPanel amendment={amendment} onAccept={vi.fn().mockResolvedValue(null)} onReject={vi.fn().mockResolvedValue(null)} />);
    expect(screen.getByRole('region', { name: '提议的合同修改' })).toBeInTheDocument();
    expect(screen.getByText('Claude Code 提议修改这份合同')).toBeInTheDocument();
    expect(screen.getByText(/持有这项工作上的认领/)).toBeInTheDocument();
    expect(screen.getByLabelText('当前验收')).toHaveTextContent('旧标准');
    expect(screen.getByLabelText('提议的验收')).toHaveTextContent('—（已清空）');
    expect(screen.getByRole('button', { name: '批准修改' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '拒绝…' })).toBeInTheDocument();
  });
});

describe('the work schedule panel in Chinese', () => {
  const schedule = {
    id: 's1',
    cron: '0 9 * * 1-5',
    timezone: 'Asia/Shanghai',
    active: true,
    nextRunAt: '2026-11-05T01:00:00.000Z',
    lastFiredAt: null,
    round: 2,
    missedRounds: 1,
    agent: { id: 'a1', name: 'Claude Code', handle: 'claude-code' },
  };

  it('names the clock, runs, rounds and next run in Chinese', () => {
    render(
      <MockedProvider mocks={[]}>
        <WorkSchedulePanel workId="w1" schedule={schedule} canEdit onChanged={() => {}} />
      </MockedProvider>,
    );
    expect(screen.getByText('时钟')).toBeInTheDocument();
    expect(screen.getByText('运行者')).toBeInTheDocument();
    expect(screen.getByText('轮次')).toBeInTheDocument();
    expect(screen.getByText('下次')).toBeInTheDocument();
    expect(screen.getByText('@claude-code')).toBeInTheDocument();
    expect(screen.getByText(/已触发 2 次/)).toBeInTheDocument();
    expect(screen.getByText(/连续 1 次没有运行/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '编辑计划' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '暂停' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除计划' })).toBeInTheDocument();
  });

  it('names the schedule form in Chinese', () => {
    render(
      <MockedProvider mocks={[]}>
        <WorkSchedulePanel workId="w1" schedule={null} canEdit onChanged={() => {}} />
      </MockedProvider>,
    );
    expect(screen.getByText(/没有计划。这个条目只运行一次/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '添加计划' }));
    expect(screen.getByLabelText('Cron 表达式')).toBeInTheDocument();
    expect(screen.getByLabelText('时区')).toBeInTheDocument();
    expect(screen.getByLabelText('智能体')).toBeInTheDocument();
    expect(screen.getByText('例如 "0 9 * * 1-5" — 工作日 09:00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存计划' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消' })).toBeInTheDocument();
  });
});

describe('the undo toast in Chinese', () => {
  it('shows the Chinese message and the Chinese action button', () => {
    resetStatusUndo();
    recordCommentGesture([
      { commentId: 'c1', issueId: 'issue-1', issueIdentifier: 'INV-1', body: 'hi', parentCommentId: null, phase: 'deleted' },
    ]);
    render(<StatusUndoToast />);
    const toast = screen.getByTestId('status-undo-toast');
    expect(toast).toHaveTextContent('在 INV-1：已删除 1 条评论');
    expect(screen.getByRole('button', { name: '撤销' })).toBeInTheDocument();
  });
});
