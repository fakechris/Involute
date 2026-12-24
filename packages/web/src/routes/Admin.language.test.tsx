import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AGENT_OWNER_CANDIDATES_QUERY } from '../board/queries';
import { ActorSuccessorControl } from '../components/ActorSuccessorControl';
import { AgentLifecycleActions } from '../components/AgentLifecycleActions';
import { AgentTrustPanel, type AgentTrustView } from '../components/AgentTrustPanel';
import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { ViewsPage } from './ViewsPage';

// INV-3481: the administration, team settings and agent pages read in 简体中文.
// Every other test runs in English; these follow a person who reads Chinese.

const mocks = [
  {
    request: { query: AGENT_OWNER_CANDIDATES_QUERY },
    result: { data: { users: { nodes: [] } } },
  },
];

const TRUST: AgentTrustView = {
  level: 'L1',
  descriptionEn: 'English description of L1.',
  descriptionZh: 'L1 的中文说明。',
  reason: 'reviewed by a person',
  updatedAt: '2026-10-01T00:00:00.000Z',
  setBy: { id: 'a-1', name: 'Ada', handle: null },
  allowed: { claimWork: true, fileBugs: false, autoCommit: false, autoAccept: false, delegate: false },
  metrics: { windowDays: 30, deliveries: 4, bugsFiled: 1, falseReports: 0, falseReportRate: null, reopens: 0, overrides: 2, overridesLastWeek: 0 },
  suggestedLevel: 'L2',
  warning: null,
};

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

beforeEach(() => {
  setLocale('zh-CN');
});

describe('the agent trust panel in Chinese', () => {
  it('names the level, what is allowed and the numbers in Chinese', () => {
    render(
      <MockedProvider mocks={mocks}>
        <AgentTrustPanel actorId="a-1" trust={TRUST} canManage onChanged={() => {}} />
      </MockedProvider>,
    );
    const panel = screen.getByRole('region', { name: '信任等级' });
    expect(within(panel).getByRole('heading', { name: /信任等级/ })).toBeInTheDocument();
    const allowed = within(panel).getByRole('list', { name: '允许' });
    expect(within(allowed).getByText(/认领工作/)).toBeInTheDocument();
    expect(within(allowed).getByText(/提交缺陷/)).toBeInTheDocument();
    expect(within(panel).getByLabelText('最近 30 天')).toHaveTextContent('交付 4');
    expect(within(panel).getByLabelText('最近 30 天')).toHaveTextContent('人工干预 2');
    expect(within(panel).getByText('建议：L2——连续 30 天没有异常，共 4 次交付。')).toBeInTheDocument();
    expect(within(panel).getByLabelText('信任等级')).toBeInTheDocument();
    fireEvent.change(within(panel).getByLabelText('信任等级'), { target: { value: 'L2' } });
    expect(within(panel).getByLabelText('信任变更的原因')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: '提升到 L2' })).toBeInTheDocument();
  });
});

describe('the agent lifecycle controls in Chinese', () => {
  it('names the actions and asks for a reason in Chinese', () => {
    render(
      <MockedProvider mocks={mocks}>
        <AgentLifecycleActions actor={{ id: 'a-1', deactivatedAt: null, owner: null }} onChanged={() => {}} />
      </MockedProvider>,
    );
    const section = screen.getByRole('region', { name: '生命周期' });
    expect(within(section).getByText('管理')).toBeInTheDocument();
    fireEvent.click(within(section).getByRole('button', { name: '停用' }));
    expect(within(section).getByLabelText('停用的原因')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: '确认停用' })).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: '取消' })).toBeInTheDocument();
  });
});

describe('the successor control in Chinese', () => {
  it('names the successor and the empty choice in Chinese', () => {
    render(
      <MockedProvider mocks={mocks}>
        <ActorSuccessorControl actor={{ id: 'a-1' }} onChanged={() => {}} />
      </MockedProvider>,
    );
    expect(screen.getByText('接手人')).toBeInTheDocument();
    expect(screen.getByLabelText('接手人')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '未指定' })).toBeInTheDocument();
  });
});

describe('the saved views page in Chinese', () => {
  it('names the page, the empty state and the new-view form in Chinese', () => {
    render(
      <MockedProvider mocks={mocks}>
        <MemoryRouter>
          <ViewsPage />
        </MemoryRouter>
      </MockedProvider>,
    );
    expect(screen.getByRole('heading', { name: '视图' })).toBeInTheDocument();
    expect(screen.getByText('没有保存的视图')).toBeInTheDocument();
    expect(screen.getByText('在看板或待办页面保存一个筛选条件，就能创建可复用的视图。保存的视图会出现在这里。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '新建视图' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('名称')).toBeInTheDocument();
    expect(screen.getByLabelText('类型')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '看板' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '待办' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '创建' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消' })).toBeInTheDocument();
  });
});
