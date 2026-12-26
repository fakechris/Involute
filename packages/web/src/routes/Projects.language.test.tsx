import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { ProjectsPage } from './ProjectsPage';
import { CyclesPage } from './CyclesPage';

// INV-3481: the projects and cycles pages read in 简体中文. Every other test
// runs in English; this one follows a person who reads Chinese.

const mutations = new Map<unknown, ReturnType<typeof vi.fn>>();
const mutationFor = (doc: unknown) => {
  if (!mutations.has(doc)) mutations.set(doc, vi.fn());
  return mutations.get(doc)!;
};

vi.mock('../components/ProjectSharing', () => ({
  ProjectSharing: () => <div data-testid="project-sharing" />,
}));

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn((doc: unknown) => {
    const docStr = JSON.stringify(doc);
    if (docStr.includes('BoardPage')) {
      return {
        data: {
          users: { nodes: [] },
          teams: {
            nodes: [
              {
                id: 'team-1',
                key: 'INV',
                name: 'Involute',
                viewerCanWrite: true,
                states: { nodes: [{ id: 'st-1', name: 'Ready', type: 'UNSTARTED', position: 0 }] },
                memberships: { nodes: [] },
              },
            ],
          },
        },
        loading: false,
        error: undefined,
      };
    }
    if (docStr.includes('ProjectIssues')) {
      return {
        data: {
          issues: {
            nodes: [
              {
                id: 'proj-1',
                identifier: 'INV-79',
                title: '核心项目',
                description: null,
                priority: 0,
                kind: 'PROJECT',
                repository: 'acme/core',
                repositoryProvider: 'github',
                repositoryHost: null,
                alias: 'COR',
                autoAcceptBugs: false,
                webOrigins: [],
                autonomy: null,
                migrationFrozenAt: null,
                migratedToOrigin: null,
                migratedToRoot: null,
                createdAt: '2026-09-01T00:00:00.000Z',
                updatedAt: '2026-09-01T00:00:00.000Z',
                state: { id: 'st-1', name: 'Ready', type: 'UNSTARTED', position: 0 },
                assignee: null,
                team: { id: 'team-1', key: 'INV', name: 'Involute' },
                children: {
                  nodes: [
                    {
                      id: 'issue-1',
                      identifier: 'INV-80',
                      title: '第一步',
                      kind: 'ISSUE',
                      state: { id: 'st-1', name: 'Ready', type: 'UNSTARTED', position: 0 },
                      assignee: null,
                    },
                  ],
                },
              },
            ],
          },
        },
        loading: false,
        error: undefined,
        refetch: vi.fn(),
      };
    }
    if (docStr.includes('MilestoneIssues')) {
      return {
        data: {
          issues: {
            nodes: [
              {
                id: 'milestone-1',
                identifier: 'INV-10',
                title: 'Beta 发布',
                description: null,
                outcome: null,
                priority: 1,
                kind: 'MILESTONE',
                createdAt: '2026-04-01T10:00:00.000Z',
                updatedAt: '2026-04-01T10:00:00.000Z',
                state: { id: 'state-2', name: 'In Progress', type: 'STARTED', position: 1 },
                assignee: null,
                team: { id: 'team-1', key: 'INV', name: 'Involute' },
                viewerCanWrite: true,
                children: { nodes: [] },
              },
            ],
          },
        },
        loading: false,
        error: undefined,
        refetch: vi.fn(),
      };
    }
    if (docStr.includes('GraphProjects')) {
      return { data: { projectSummary: { totalCount: 1, projects: [{ repository: 'acme/app', name: 'App', identifier: 'INV-1', totalCount: 3 }] } }, loading: false };
    }
    if (docStr.includes('PlacementOptions')) {
      return { data: { projects: { nodes: [] }, milestones: { nodes: [] }, epics: { nodes: [] } }, loading: false };
    }
    return { data: { cycles: { nodes: [] } }, loading: false, error: undefined, refetch: vi.fn() };
  }),
  useMutation: vi.fn((doc: unknown) => [mutationFor(doc), { loading: false }]),
}));

afterEach(() => {
  cleanup();
  mutations.clear();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

beforeEach(() => {
  setLocale('zh-CN');
});

describe('项目页的中文', () => {
  it('用中文说出页面标题、按钮与进度', () => {
    render(
      <MemoryRouter initialEntries={['/projects']}>
        <ProjectsPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { level: 1, name: '项目' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建项目' })).toBeInTheDocument();
    expect(screen.getByText('看板 →')).toBeInTheDocument();
    expect(screen.getByText('图谱 →')).toBeInTheDocument();
    // The progress bar counts work in the language the app shows.
    expect(screen.getByText('已完成 0%')).toBeInTheDocument();
    expect(screen.getByText('直属工作 0/1')).toBeInTheDocument();
    expect(screen.getByText('1 就绪')).toBeInTheDocument();
  });

  it('用中文说出里程碑页的标题与分区', () => {
    render(
      <MemoryRouter initialEntries={['/cycles']}>
        <CyclesPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { level: 1, name: '里程碑' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建里程碑' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '进行中' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '工作上下文' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '配置' })).toBeInTheDocument();
  });
});
