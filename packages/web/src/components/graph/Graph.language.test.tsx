import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../../i18n';
import { buildOutline, type GraphEdge, type GraphNode } from '../../work/graph-model';
import { GraphOutline } from './GraphOutline';
import { NeighbourhoodMap } from './NeighbourhoodMap';
import { RollupCard } from './IssueNeighbourhood';

// INV-3481: the graph reads in 简体中文. Every other test runs in English;
// this one follows a person who reads Chinese.

function node(id: string, extra: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    identifier: id.toUpperCase(),
    title: `Work ${id}`,
    kind: 'ISSUE',
    commitmentStatus: 'COMMITTED',
    stateName: 'Ready',
    stateType: 'UNSTARTED',
    assigneeName: null,
    external: false,
    ...extra,
  };
}

function contains(from: string, to: string): GraphEdge {
  return { id: `c-${from}-${to}`, type: 'CONTAINS', fromId: from, toId: to };
}

function blocks(from: string, to: string): GraphEdge {
  return { id: `b-${from}-${to}`, type: 'BLOCKS', fromId: from, toId: to };
}

const nodes = [
  node('project', { kind: 'PROJECT' }),
  node('milestone', { kind: 'MILESTONE' }),
  node('focus'),
  node('sibling'),
  node('child'),
  node('direct'),
  node('blocker'),
];

const edges = [
  contains('project', 'milestone'),
  contains('project', 'direct'),
  contains('milestone', 'focus'),
  contains('milestone', 'sibling'),
  contains('focus', 'child'),
  blocks('blocker', 'focus'),
];

vi.mock('@apollo/client/react', () => {
  const client = {
    query: (options: { variables: { identifiers: string[] } }) =>
      Promise.resolve({
        data: {
          issuePreviews: options.variables.identifiers.map((reference) => ({
            id: reference.toLowerCase(),
            reference,
            identifier: reference,
            title: `Work ${reference.toLowerCase()}`,
            stateName: 'In Review',
            stateType: 'REVIEW',
            commitmentStatus: 'COMMITTED',
            priority: 0,
            kind: 'ISSUE',
            repository: 'fakechris/Involute',
            teamKey: 'INV',
            typeLabel: 'Feature',
            excerpt: 'What it delivers.',
            updatedAt: '2026-11-01T00:00:00.000Z',
          })),
        },
      }),
  };
  return { useApolloClient: () => client };
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

beforeEach(() => {
  setLocale('zh-CN');
});

describe('图谱的中文', () => {
  it('用中文说出大纲的层级、阻塞与无里程碑分组', () => {
    const outline = buildOutline(nodes, edges, 'project');
    render(<GraphOutline outline={outline} edges={edges} byId={new Map(nodes.map((n) => [n.id, n]))} onOpen={() => {}} />);

    expect(screen.getByRole('tree', { name: '项目大纲' })).toBeInTheDocument();
    // A blocked row says so, in words.
    expect(screen.getByText('被阻塞')).toBeInTheDocument();
    expect(screen.getByTitle(/被 BLOCKER/)).toBeInTheDocument();
    // The project holds its issues directly: they sit under "No milestone".
    expect(screen.getByRole('group', { name: '无里程碑' })).toBeInTheDocument();
    expect(screen.getByText(/无里程碑 · \d+/)).toBeInTheDocument();
  });

  it('用中文说出邻域图的图例', () => {
    render(<NeighbourhoodMap nodes={nodes} edges={edges} focusId="focus" />);
    expect(screen.getByRole('group', { name: '邻域图' })).toBeInTheDocument();
    expect(screen.getByText('A → B：A 包含 B，或者 A 阻塞 B。')).toBeInTheDocument();
    expect(screen.getByText(/个上级链/)).toBeInTheDocument();
    expect(screen.getByText(/个阻塞它的/)).toBeInTheDocument();
    expect(screen.getByText(/个子工单/)).toBeInTheDocument();
  });

  it('用中文说出上级进度与卡住的条目', () => {
    render(
      <RollupCard
        rollup={{
          id: 'epic',
          identifier: 'INV-681',
          title: '史诗',
          kind: 'EPIC',
          total: 8,
          completed: 3,
          inProgress: 2,
          blocked: 1,
          canceled: 0,
          ratio: 3 / 8,
          label: '3 of 8 done',
        }}
      />,
    );
    expect(screen.getByText('3 / 8 已完成')).toBeInTheDocument();
    expect(screen.getByText('2 个进行中')).toBeInTheDocument();
    expect(screen.getByText('1 个卡住')).toBeInTheDocument();
    expect(screen.getByText(/统计整棵子树中已承诺的条目/)).toBeInTheDocument();
  });
});
