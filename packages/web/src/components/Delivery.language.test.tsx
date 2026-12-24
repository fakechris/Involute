import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { CoverageHints } from './CoverageHints';
import { DeliveryChangeQueue, DeliveryPanel } from './DeliveryPanel';
import { EvidenceAttachForm } from './EvidenceAttachForm';
import { EvidenceVerificationStatus, RetractEvidence } from './ReviewEvidence';
import { ExecutorPanel } from './ExecutorPanel';
import { IncidentTimesPanel } from './IncidentTimesPanel';
import { DeliveryPage } from '../routes/DeliveryPage';

/**
 * INV-3481: the delivery surfaces read in Chinese. Every other test runs in
 * English; this one follows a person who reads 简体中文.
 */

const { queryData, executorContext } = vi.hoisted(() => ({
  queryData: {
    DeliveryPanel: {
      deliveryContext: {
        viewerCanWrite: true,
        work: { id: 'root', identifier: 'INV-1', title: '发布包', revision: 1, acceptance: '一条验收标准', repository: 'test/repo' },
        grant: { revision: 1, policyJson: JSON.stringify({ environments: ['production'], units: [{ key: 'unit-1', title: '实施项', paths: ['src'], actions: ['edit'], criteria: [0], dependsOn: [], checks: [] }] }) },
        authorizationValid: true,
        authorizationMessage: '待批准',
        units: [{ issue: { id: 'u-1', identifier: 'INV-2', title: '实施工单', state: { name: 'In Progress' } }, technicalReady: true }],
      },
    },
    DeliveryQueue: {
      deliveryChanges: {
        nodes: [
          {
            id: 'change-1',
            viewerCanDecide: true,
            reason: '收窄实施范围',
            changesJson: JSON.stringify({ contract: { scope: '新的范围' }, mergeSourceIds: [] }),
            beforeJson: JSON.stringify({ contracts: { root: { scope: '旧的范围' } } }),
            work: { id: 'root', identifier: 'INV-1', title: '发布包', revision: 1, acceptance: '一条验收标准', repository: 'test/repo' },
          },
        ],
        pageInfo: { hasNextPage: false, endCursor: null },
      },
    },
    WorkCoverageHints: {
      workCoverageHints: {
        status: 'advice',
        criteria: [{ id: 'c-1', text: '一条验收标准', judgment: 'missing', sources: [], codeFindings: [] }],
      },
    },
    ShellTeams: { teams: { nodes: [{ id: '1', key: 'INV', name: 'Involute', issueCount: 5, viewerCanManage: true, viewerCanWrite: true }] } },
    DeliveryProjects: { projectSummary: { totalCount: 0, noRepositoryCount: 0, projects: [] } },
  } as Record<string, unknown>,
  executorContext: {
    protocolVersion: 1,
    viewerCanWrite: true,
    dispatches: [
      {
        id: 'dispatch',
        workId: 'work',
        revision: 3,
        generation: 1,
        visibleState: 'UNKNOWN',
        executorActorId: 'agent',
        checkpoint: null,
        feedback: null,
        receipts: [],
      },
    ],
  },
}));

const latency = {
  definitionVersion: '1',
  repository: null,
  window: { start: '2026-03-01', end: '2026-03-31' },
  leadTime: { sampleCount: 5, p50Ms: 3_600_000, p90Ms: 7_200_000, emptyReason: null, coverage: { missingCount: 0 } },
  cycleTime: { sampleCount: 5, p50Ms: 3_600_000, p90Ms: 7_200_000, emptyReason: null, coverage: { missingCount: 0 } },
  reviewWait: { sampleCount: 5, p50Ms: 3_600_000, p90Ms: 7_200_000, emptyReason: null, coverage: { missingCount: 0 } },
  coverage: { workCount: 5, noHistoryCount: 0, openEpisodeCount: 2, closedWithoutAcceptanceCount: 0, unknownEpisodeCount: 0 },
  nodes: [],
  pageInfo: { hasNextPage: false, endCursor: null },
};

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn((doc: unknown) => {
    const name = (doc as { definitions?: Array<{ name?: { value?: string } }> } | undefined)?.definitions?.[0]?.name?.value ?? '';
    if (name === 'ExecutorPanel') return { data: { executorContextJson: JSON.stringify(executorContext) }, error: undefined, refetch: vi.fn(), fetchMore: vi.fn(), loading: false };
    return { data: queryData[name], error: undefined, refetch: vi.fn(), fetchMore: vi.fn(), loading: false };
  }),
  useLazyQuery: vi.fn(() => [vi.fn(), { data: undefined, loading: false, error: undefined }]),
  useMutation: vi.fn(() => [vi.fn(), { loading: false }]),
  useApolloClient: vi.fn(() => ({
    query: vi.fn(async ({ query }: { query: { definitions?: Array<{ name?: { value?: string } }> } }) => {
      const name = query.definitions?.[0]?.name?.value ?? '';
      if (name === 'DeliveryMilestoneBurndown') {
        return { data: { milestoneBurndown: { definitionVersion: '1', milestone: { id: 'm', identifier: 'INV-9' }, window: { from: '2026-03-01', to: '2026-03-31', timeZone: 'UTC', start: '2026-03-01', end: '2026-03-31' }, coverage: { status: 'FULL', baseline: '2026-03-01', memberCount: 0, unknownWorkCount: 0, backfilledEventCount: 0, gaps: [] }, emptyReason: 'NO_MEMBERS', points: [] } } };
      }
      if (name === 'BurndownMilestones') return { data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } };
      return { data: { deliveryLatency: latency } };
    }),
  })),
}));

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

beforeEach(() => {
  setLocale('zh-CN');
});

describe('交付界面（INV-3481）', () => {
  it('交付授权面板用中文说出授权与改动', () => {
    render(<MemoryRouter><DeliveryPanel workId="root" /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: '交付授权' })).toBeInTheDocument();
    expect(screen.getByText('仓库：test/repo')).toBeInTheDocument();
    expect(screen.getByText('部署环境：production')).toBeInTheDocument();
    expect(screen.getByText(/持续集成已验证/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提出交付变更' })).toBeInTheDocument();
  });

  it('交付变更队列用中文说明批准方式', () => {
    render(<MemoryRouter><DeliveryChangeQueue /></MemoryRouter>);
    expect(screen.getByText('把业务合同和实施授权一起批准。最终接受仍是另外的人工决定。')).toBeInTheDocument();
  });

  it('外部执行面板用中文说明回执与恢复', () => {
    render(<MemoryRouter><ExecutorPanel workId="work" /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: '外部执行' })).toBeInTheDocument();
    expect(screen.getByText(/回执由执行者上报/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '在已批准的预算内恢复' })).toBeInTheDocument();
  });

  it('证据与覆盖率提示用中文', () => {
    render(<MemoryRouter><EvidenceAttachForm workId="work" /></MemoryRouter>);
    expect(screen.getByRole('button', { name: '附上证据' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '附上证据' }));
    expect(screen.getByLabelText('证据种类')).toBeInTheDocument();
    expect(screen.getByLabelText('证据摘要')).toBeInTheDocument();

    render(<MemoryRouter><CoverageHints workId="work" /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: '证据缺口提示' })).toBeInTheDocument();
    expect(screen.getByText('参考的来源证据')).toBeInTheDocument();
  });

  it('评审前的证据用中文说明是否已验证', () => {
    render(<EvidenceVerificationStatus evidence={{ verifications: [] } as never} />);
    expect(screen.getByText('未验证')).toBeInTheDocument();
    render(<RetractEvidence evidence={{ id: 'e-1', url: 'https://example.test/pr' } as never} onRetracted={vi.fn()} />);
    expect(screen.getByRole('button', { name: '撤回证据 https://example.test/pr' })).toBeInTheDocument();
  });

  it('事故时间点用中文', () => {
    render(<IncidentTimesPanel work={{ impactStartedAt: '2026-10-01T00:00:00.000Z', detectedAt: '2026-10-01T00:00:00.000Z' }} onUpdate={vi.fn()} />);
    expect(screen.getByLabelText('事故时间点')).toBeInTheDocument();
    expect(screen.getByText('影响开始')).toBeInTheDocument();
    expect(screen.getByText('发现时间')).toBeInTheDocument();
  });

  it('交付时延页用中文说明指标', async () => {
    render(<MemoryRouter initialEntries={['/delivery?from=2026-03-01&to=2026-03-31']}><DeliveryPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 1, name: '交付时延' })).toBeInTheDocument();
    const samples = await screen.findByLabelText('已完成样本的时延');
    expect(samples).toHaveTextContent('交付前置时长');
    expect(samples).toHaveTextContent('交付周期时长');
    expect(samples).toHaveTextContent('评审等待时长');
  });
});
