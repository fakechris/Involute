import { describe, expect, it } from 'vitest';

import { applyBoardViewState, getDefaultBoardViewState, groupIssuesBy, groupableFields } from './views';
import type { FieldDefinitionSummary, IssueSummary, WorkflowStateSummary } from './types';

function makeState(id: string, name: string, type: WorkflowStateSummary['type'] = 'UNSTARTED'): WorkflowStateSummary {
  return { id, name, type, position: 0 };
}

function makeIssue(
  id: string,
  repository: string | null,
  title = 'Issue',
  overrides: Partial<IssueSummary> = {},
): IssueSummary {
  return {
    id,
    identifier: `INV-${id}`,
    revision: 1,
    title,
    priority: 0,
    repository,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    state: makeState('state-1', 'Ready'),
    team: { id: 'team-1', key: 'INV' },
    labels: { nodes: [] },
    assignee: null,
    children: { nodes: [] },
    comments: { nodes: [] },
    ...overrides,
  };
}

describe('groupIssuesBy', () => {
  it('groups issues by project/repository in alphabetical order', () => {
    const issues = [
      makeIssue('1', 'fakechris/lumen-cut'),
      makeIssue('2', 'fakechris/QuantHarvest'),
      makeIssue('3', 'fakechris/Involute'),
      makeIssue('4', 'fakechris/QuantHarvest'),
    ];

    const groups = groupIssuesBy(issues, 'project', null, [], []);

    expect(groups.map((g) => g.label)).toEqual(['Involute', 'lumen-cut', 'QuantHarvest']);
    expect(groups.map((g) => g.meta?.repository)).toEqual([
      'fakechris/Involute',
      'fakechris/lumen-cut',
      'fakechris/QuantHarvest',
    ]);
    expect(groups[2]?.issues.map((i) => i.id)).toEqual(['2', '4']);
  });

  it('puts issues without a repository into a No Project group at the end', () => {
    const issues = [
      makeIssue('1', 'fakechris/Involute'),
      makeIssue('2', null),
      makeIssue('3', '   '),
    ];

    const groups = groupIssuesBy(issues, 'project', null, [], []);

    expect(groups.map((g) => g.label)).toEqual(['Involute', 'No Project']);
    expect(groups[1]?.id).toBe('project-none');
    expect(groups[1]?.meta?.repository).toBeNull();
    expect(groups[1]?.issues.map((i) => i.id)).toEqual(['2', '3']);
  });

  it('groups and filters work in a project without a repository by that project (INV-1918)', () => {
    const loyalty = { identifier: 'INV-5', title: 'Loyalty programme', repository: null };
    const issues = [
      makeIssue('1', 'fakechris/Involute'),
      { ...makeIssue('2', null), workProject: loyalty },
      makeIssue('3', null),
    ];

    const groups = groupIssuesBy(issues, 'project', null, [], []);
    expect(groups.map((g) => [g.label, g.issues.map((i) => i.id)])).toEqual([['Involute', ['1']], ['Loyalty programme', ['2']], ['No Project', ['3']]]);
    // Creating in the group goes into that project.
    expect(groups[1]?.meta).toEqual({ repository: null, project: 'INV-5' });

    expect(applyBoardViewState(issues, { ...getDefaultBoardViewState(), projectKey: 'INV-5' }, []).map((i) => i.id)).toEqual(['2']);
  });

  it('handles empty issues list cleanly when grouping by project', () => {
    const groups = groupIssuesBy([], 'project', null, [], []);
    expect(groups).toEqual([]);
  });
});

describe('board sorting', () => {
  it('defaults to updatedAt descending so the most recently active issues come first', () => {
    const state = getDefaultBoardViewState();
    expect(state.sortField).toBe('updatedAt');
    expect(state.sortDirection).toBe('desc');

    const issues = [
      makeIssue('1', null, 'Stale', { updatedAt: '2026-01-01T00:00:00Z' }),
      makeIssue('2', null, 'Fresh', { updatedAt: '2026-09-01T00:00:00Z' }),
    ];

    const sorted = applyBoardViewState(issues, state, []);
    expect(sorted.map((i) => i.id)).toEqual(['2', '1']);
  });

  it('sorts by priority with urgent first and no-priority sinking, ties broken by identifier', () => {
    const state = { ...getDefaultBoardViewState(), sortField: 'priority' as const, sortDirection: 'asc' as const };
    const issues = [
      makeIssue('30', null, 'No priority'),
      makeIssue('10', null, 'Low', { priority: 4 }),
      makeIssue('20', null, 'Urgent B', { priority: 1 }),
      makeIssue('5', null, 'Urgent A', { priority: 1 }),
    ];

    const sorted = applyBoardViewState(issues, state, []);
    expect(sorted.map((i) => i.identifier)).toEqual(['INV-5', 'INV-20', 'INV-10', 'INV-30']);
  });

  it('keeps a stable identifier order when updatedAt values tie', () => {
    const state = getDefaultBoardViewState(); // desc direction flips the tiebreak too
    const issues = [
      makeIssue('3', null, 'A'),
      makeIssue('20', null, 'B'),
    ];

    const sorted = applyBoardViewState(issues, state, []);
    expect(sorted.map((i) => i.identifier)).toEqual(['INV-20', 'INV-3']);

    const ascending = applyBoardViewState(issues, { ...state, sortDirection: 'asc' }, []);
    expect(ascending.map((i) => i.identifier)).toEqual(['INV-3', 'INV-20']);
  });
});

describe('query by issue number (INV-608)', () => {
  const issues = [
    makeIssue('6', null, 'Six'),
    makeIssue('60', null, 'Sixty'),
    makeIssue('602', null, 'Mobile nav drawer'),
    makeIssue('1602', null, 'Unrelated'),
    makeIssue('7', null, 'Mentions 602 in the title'),
  ];

  it('treats an all-digit query as a prefix on the identifier number, ignoring titles', () => {
    const state = { ...getDefaultBoardViewState(), query: '60' };
    expect(applyBoardViewState(issues, state, []).map((i) => i.identifier).sort()).toEqual(['INV-60', 'INV-602']);

    const exact = { ...getDefaultBoardViewState(), query: '602' };
    expect(applyBoardViewState(issues, exact, []).map((i) => i.identifier)).toEqual(['INV-602']);
  });

  it('leaves a text query to the server and keeps what it matched (INV-1470)', () => {
    const state = { ...getDefaultBoardViewState(), query: 'mentions 602' };
    // The board list carries no descriptions any more, so a second client-side
    // search would drop the issues the server matched on their text. The
    // server searches the same fields (identifier, title, description, parent,
    // project, repository) and the board keeps its answer.
    expect(applyBoardViewState(issues, state, []).map((i) => i.identifier).sort()).toEqual(
      ['INV-6', 'INV-60', 'INV-602', 'INV-1602', 'INV-7'].sort(),
    );
  });

  it('leaves the repository match to the server too (INV-1430, INV-1470)', () => {
    const issues = [
      makeIssue('38', 'baoli/meituan_analyse', '账户初始化状态不可见'),
      makeIssue('39', 'fakechris/Involute', 'Unrelated'),
    ];

    const state = { ...getDefaultBoardViewState(), query: 'meituan' };
    // The repository is one of the fields the server searches (see
    // issue-filter.test.ts); the board does not search it again.
    expect(applyBoardViewState(issues, state, []).map((i) => i.id).sort()).toEqual(['38', '39']);
  });
});

describe('grouping by a field (INV-1505)', () => {
  const risk: FieldDefinitionSummary = { key: 'risk', label: 'Risk', type: 'ENUM', required: false, searchable: true, options: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }] };
  const flag: FieldDefinitionSummary = { key: 'flag', label: 'Flag', type: 'BOOLEAN', required: false, searchable: true, options: [] };
  const owner: FieldDefinitionSummary = { key: 'owner', label: 'Owner', type: 'USER_REF', required: false, searchable: true, options: [] };
  const note: FieldDefinitionSummary = { key: 'note', label: 'Note', type: 'TEXT', required: false, searchable: true, options: [] };
  const hidden: FieldDefinitionSummary = { ...risk, key: 'hidden', searchable: false };

  it('offers only searchable list, yes / no and person fields', () => {
    expect(groupableFields([risk, flag, owner, note, hidden]).map((field) => field.key)).toEqual(['risk', 'flag', 'owner']);
  });

  it('groups by option order, then the items without a value', () => {
    const issues = [makeIssue('1', null, 'A', { attributes: { risk: 'high' } }), makeIssue('2', null, 'B', { attributes: { risk: 'low' } }), makeIssue('3', null, 'C')];
    const groups = groupIssuesBy(issues, 'attr:risk', null, [], [], [risk]);
    expect(groups.map((group) => [group.label, group.issues.map((issue) => issue.title)])).toEqual([['Low', ['B']], ['High', ['A']], ['No Risk', ['C']]]);
  });

  it('groups yes / no and people by name', () => {
    const issues = [makeIssue('1', null, 'A', { attributes: { flag: true, owner: 'u1' } }), makeIssue('2', null, 'B', { attributes: { flag: false } })];
    expect(groupIssuesBy(issues, 'attr:flag', null, [], [], [flag]).map((group) => [group.label, group.issues.length])).toEqual([['Yes', 1], ['No', 1]]);
    const users = [{ id: 'u1', name: 'Ada', email: 'ada@example.com' }] as never;
    expect(groupIssuesBy(issues, 'attr:owner', null, users, [], [owner]).map((group) => [group.label, group.issues.length])).toEqual([['Ada', 1], ['No Owner', 1]]);
  });
});
