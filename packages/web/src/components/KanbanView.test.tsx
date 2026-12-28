import { DndContext } from '@dnd-kit/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BoardIssueGroup } from '../board/types';
import { KanbanView } from './KanbanView';

afterEach(() => cleanup());

const payload = JSON.stringify({ issueId: 'issue-1', stateId: 'state-ready' });

function dropOn(region: HTMLElement) {
  const body = region.querySelector('.kanban-column-body')!;
  fireEvent.drop(body, {
    dataTransfer: {
      types: ['application/x-involute-issue'],
      getData: (type: string) => (type === 'application/x-involute-issue' ? payload : ''),
    },
  });
}

describe('dropping a card on a group (INV-791)', () => {
  it.each<BoardIssueGroup>([
    { id: 'priority-2', label: 'High', issues: [], meta: { priority: 2 } },
    { id: 'assignee-user-2', label: 'Ben', issues: [], meta: { assigneeId: 'user-2' } },
    { id: 'project-APP-1', label: 'Mobile', issues: [], meta: { repository: null, project: 'APP-1' } },
  ])('says which group the card landed on: $label', (group) => {
    const onDrop = vi.fn();
    render(
      <DndContext>
        <KanbanView
          groups={[group]}
          focusedIssueId={null}
          selectedIssueIds={[]}
          onSelectIssue={vi.fn()}
          onToggleIssueSelection={vi.fn()}
          onInlineCreate={vi.fn()}
          onNativeDropGroup={onDrop}
        />
      </DndContext>,
    );
    dropOn(screen.getByRole('region', { name: `${group.label} column` }));
    expect(onDrop).toHaveBeenCalledWith({ issueId: 'issue-1', stateId: 'state-ready' }, group);
  });
});
