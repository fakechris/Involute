import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { readStoredBacklogViewState, writeStoredBacklogViewState } from '../backlog/views';
import { boardQueryResult } from '../test/app-test-helpers';
import { BacklogPage } from './BacklogPage';

const team = boardQueryResult.teams.nodes[0]!;
const ready = team.states.nodes.find((state) => state.name === 'Ready')!;

function page(selectedTeam: typeof team | null) {
  const props = {
    issues: [],
    labels: [],
    users: [],
    selectedTeam,
    onSelectIssue: vi.fn(),
    focusedIssueId: null,
    selectedIds: [],
    setSelectedIds: vi.fn(),
    onVisibleIssuesChange: vi.fn(),
    workFilterState: { filters: {}, setFilter: vi.fn(), clearFilters: vi.fn() },
    onApplyScope: vi.fn(),
    loading: !selectedTeam,
  } as unknown as ComponentProps<typeof BacklogPage>;
  return <MemoryRouter><BacklogPage {...props} /></MemoryRouter>;
}

describe('BacklogPage before its team has loaded', () => {
  beforeEach(() => {
    writeStoredBacklogViewState(team.key, { ...readStoredBacklogViewState(null), stateIds: [ready.id] });
  });

  it('puts back the filters the person left on', () => {
    const { rerender } = render(page(null));
    rerender(page(team));
    expect(screen.getByRole('button', { name: 'Remove State: Ready' })).toBeInTheDocument();
  });

  it('keeps the filters cleared when Clear was pressed first', () => {
    const { rerender } = render(page(null));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    rerender(page(team));
    expect(screen.queryByRole('button', { name: 'Remove State: Ready' })).not.toBeInTheDocument();
    expect(readStoredBacklogViewState(team.key).stateIds).toEqual([]);
  });

  it('keeps a search typed first, next to the filters left on', () => {
    const { rerender } = render(page(null));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'login' } });
    rerender(page(team));
    expect(screen.getByRole('searchbox')).toHaveValue('login');
    expect(screen.getByRole('button', { name: 'Remove State: Ready' })).toBeInTheDocument();
  });
});
