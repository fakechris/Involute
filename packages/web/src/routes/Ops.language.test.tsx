import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { BugsPage } from './BugsPage';
import { HygienePage } from './HygienePage';
import { IncidentsPage } from './IncidentsPage';
import { OpsPage } from './OpsPage';

/**
 * INV-3481: the ops, work-health, bug and incident pages read in Chinese.
 * Every other test runs in English; this one follows a person who reads
 * 简体中文.
 */

const { dataByOperation } = vi.hoisted(() => ({
  dataByOperation: {
    OpsOverview: {
      opsOverview: {
        watermarks: [{ key: 'github_sync_acme/app', repository: 'acme/app', watermark: '2026-09-20T00:00:00.000Z', updatedAt: '2026-09-27T00:00:00.000Z' }],
        syncDeadLetters: [{ id: 'dl-1', repository: 'acme/app', itemRef: 'pr#20', error: 'deadlock', attempts: 3, lastFailedAt: '2026-09-27T00:00:00.000Z' }],
        inbound: {
          counts: [{ status: 'DEAD', count: 1 }],
          oldestPendingAt: null,
          dead: [{ id: 'in-1', deliveryId: 'd-1', eventType: 'push', repository: 'acme/app', attempts: 4, lastErrorCode: 'E_X', receivedAt: '2026-09-27T00:00:00.000Z', replayable: true }],
        },
        outboxFailures: [{ id: 'o-1', type: 'work.committed', attempts: 5, lastError: 'HTTP 500', createdAt: '2026-09-27T00:00:00.000Z', deadLetteredAt: null }],
        webhooks: [{ id: 'w-1', label: 'CI', url: 'https://hooks.example.com/ci', teamId: null, eventTypes: [], filterQuery: null, actorId: null, actorHandle: null, enabled: false, consecutiveFailures: 10, createdAt: '2026-09-01T00:00:00.000Z' }],
        audits: [{ id: 'a-1', action: 'inbound-replayed', subject: 'acme/app push d-0', reason: 'upstream fixed', createdAt: '2026-09-27T00:00:00.000Z', byActor: { id: 'u', name: 'Chris' } }],
      },
    },
    ImportBatches: {
      importBatches: [
        {
          id: 'batch-1',
          sourceType: 'INVOLUTE_BUNDLE',
          sourceOrigin: 'https://source.example.com',
          targetTeamId: 'team-1',
          targetTeamKey: 'YSH',
          targetParentId: null,
          status: 'APPLIED',
          summary: { counts: { issuesCreated: 3 } },
          createdAt: '2026-09-27T00:00:00.000Z',
          completedAt: '2026-09-27T00:01:00.000Z',
          rolledBackAt: null,
        },
      ],
    },
    WorkHygiene: {
      workHygiene: {
        unplacedCount: 1,
        unplaced: [],
        unlinkedMentionCount: 1,
        unlinkedMentions: [],
        dependencyWithoutBlocksCount: 1,
        dependencyWithoutBlocks: [],
        researchWithoutDownstreamCount: 1,
        researchWithoutDownstream: [],
        researchClosableCount: 1,
        researchClosable: [],
        researchWithoutAttachmentCount: 1,
        researchWithoutAttachment: [],
        reviewWithoutDeliveryLinksCount: 1,
        reviewWithoutDeliveryLinks: [],
        incidentsWithoutDownstreamCount: 1,
        incidentsWithoutDownstream: [],
        incidentsWithoutPostmortemCount: 1,
        incidentsWithoutPostmortem: [],
        overdueFollowUpCount: 1,
        overdueFollowUps: [],
      },
    },
    BugsPage: {
      bugSummary: {
        openCount: 3,
        closedCount: 2,
        byPriority: [{ priority: 1, count: 1 }],
        byRepository: [{ repository: 'fakechris/Involute', openCount: 2, openCountClosed: 0, closedCount: 2 }],
        byTypeLabel: [{ label: 'ui', count: 2 }],
        unclaimedOpenCount: 2,
        oldestOpenAgeDays: 12.4,
        avgOpenAgeDays: 6.1,
        createdPerWeek: [{ weekStart: '2026-07-20', count: 1 }],
        mostDuplicated: [],
        metrics: {
          regression: {
            windowDays: 30,
            deliveredCount: 4,
            regressedCount: 1,
            regressionCount: 2,
            regressionRate: 0.25,
            byProject: [],
            byMilestone: [],
          },
          triageHoursP50: 3.5,
          triageHoursP90: 70,
          triagedCount: 4,
          untriagedCount: 2,
          slaMetCount: 3,
          slaBreachedClosedCount: 1,
          slaMetRate: 0.75,
          atRiskOpenCount: 1,
          breachedOpen: [],
          bySource: [{ source: 'HUMAN_REPORT', count: 3 }],
          byResolution: [],
          unplacedOpenCount: 1,
          closedEverCount: 8,
          reopenedCount: 2,
          reopenRate: 0.25,
          autoAcceptedCount: 4,
          reopenedAfterAutoAcceptCount: 1,
          reopenedAfterAutoAcceptRate: 0.25,
        },
      },
      issues: { nodes: [], pageInfo: { endCursor: null, hasNextPage: false } },
      teams: {
        nodes: [{ id: 'team-1', key: 'INV', viewerCanWrite: true, states: { nodes: [] } }],
      },
      issueLabels: { nodes: [] },
    },
    IncidentsPage: {
      incidentSummary: {
        openCount: 1,
        resolvedCount: 2,
        excludedCount: 0,
        mttrHours: 3,
        mttrSampleCount: 2,
        mttmHours: 1.5,
        mttmSampleCount: 2,
        bySeverity: [{ severity: 'SEV1', openCount: 0, resolvedCount: 1 }],
        byRepository: [],
        byProject: [],
        followUps: { total: 3, completed: 1, declined: 1, overdue: 1, overdueOpen: 1, completionRate: 0.5 },
        incidents: [],
      },
    },
    ServerBuild: { serverBuild: { buildSha: 'abcdef1234567890' } },
    GraphProjects: { projectSummary: { totalCount: 0, noRepositoryCount: 0, projects: [] } },
  } as Record<string, unknown>,
}));

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn((doc: unknown) => {
    const name = (doc as { definitions?: Array<{ name?: { value?: string } }> } | undefined)?.definitions?.[0]?.name?.value ?? '';
    return { data: dataByOperation[name], loading: false, error: undefined, refetch: vi.fn() };
  }),
  useLazyQuery: vi.fn(() => [vi.fn(), { data: undefined, loading: false, error: undefined }]),
  useMutation: vi.fn(() => [vi.fn(), { loading: false }]),
}));

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

beforeEach(() => {
  setLocale('zh-CN');
});

describe('运维与工作健康度页面（INV-3481）', () => {
  it('运维页用中文说出每个分区', () => {
    render(<MemoryRouter><OpsPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: '运维' })).toBeInTheDocument();
    expect(screen.getByLabelText('同步水位线')).toHaveTextContent('acme/app');
    expect(screen.getByLabelText('入站计数')).toHaveTextContent('dead 1');
    expect(screen.getByLabelText('发件箱失败')).toHaveTextContent('HTTP 500');
    expect(screen.getByLabelText('运维审计')).toHaveTextContent('upstream fixed');
    expect(screen.getByText('同步失败的 PR')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '清除并重试' })).toBeInTheDocument();
    expect(screen.getByLabelText('导入批次')).toHaveTextContent('https://source.example.com');
    expect(screen.getByRole('button', { name: '回滚批次' })).toBeInTheDocument();
  });

  it('运维页用中文问清原因', () => {
    render(<MemoryRouter><OpsPage /></MemoryRouter>);
    expect(screen.getByRole('button', { name: '清除并重试' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清除并重试' }));
    expect(screen.getByLabelText('原因：清除并重试')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('原因（会记在运维审计里）')).toBeInTheDocument();
  });

  it('工作健康度页用中文列出每个数字', () => {
    render(<MemoryRouter><HygienePage /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: '工作健康度' })).toBeInTheDocument();
    const summary = screen.getByLabelText('概览');
    expect(summary).toHaveTextContent('不在任何项目树里');
    expect(summary).toHaveTextContent('依赖没有记为阻塞关系');
    expect(summary).toHaveTextContent('事故没有后续事项');
    expect(screen.getByRole('heading', { name: '不在任何项目树里（1）' })).toBeInTheDocument();
  });
});

describe('缺陷与事故页面（INV-3481）', () => {
  it('缺陷页用中文说明统计与分诊', () => {
    render(<MemoryRouter><BugsPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: '缺陷' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '举报缺陷' })).toBeInTheDocument();
    const stats = screen.getByLabelText('缺陷统计');
    expect(stats).toHaveTextContent('未关闭');
    expect(stats).toHaveTextContent('未认领');
    expect(screen.getByLabelText('分诊与时限（SLA）')).toHaveTextContent('等待分诊的候选');
  });

  it('事故页用中文说明指标', () => {
    render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 1, name: '事故' })).toBeInTheDocument();
    const stats = screen.getByLabelText('事故统计');
    expect(stats).toHaveTextContent('进行中');
    expect(stats).toHaveTextContent('已解决');
    expect(stats).toHaveTextContent('平均缓解时长（MTTM）');
    const followUps = screen.getByLabelText('后续事项');
    expect(followUps).toHaveTextContent('已完成的后续事项（2 项中的 1 项）');
    expect(followUps).toHaveTextContent('已逾期且仍未关闭');
  });
});
