import { useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';

import type { BoardIssueGroup, Html5BoardDragPayload, IssueSummary } from '../board/types';
import { parseHtml5BoardDragPayload } from '../board/utils';
import { IssueCard } from './IssueCard';
import { InlineCreate } from './InlineCreate';
import { IcoPlus, IcoProject } from './Icons';
import { useT } from '../i18n';
import { PriorityIcon } from './Primitives';

interface KanbanViewProps {
  groups: BoardIssueGroup[];
  focusedIssueId: string | null;
  selectedIssueIds: string[];
  onSelectIssue: (issue: IssueSummary) => void;
  onToggleIssueSelection: (issue: IssueSummary) => void;
  onInlineCreate: (title: string, groupMeta?: BoardIssueGroup['meta']) => void | Promise<boolean>;
  onNativeDropIssue?: ((payload: Html5BoardDragPayload, targetStateId: string) => void) | undefined;
  onNativeDropPriority?: ((payload: Html5BoardDragPayload, priority: number) => void) | undefined;
  onNativeDragStart?: ((payload: Html5BoardDragPayload) => void) | undefined;
  onNativeDragEnd?: (() => void) | undefined;
  onFilterProject?: ((projectKey: string) => void) | undefined;
}

function KanbanColumn({
  group,
  focusedIssueId,
  selectedIssueIds,
  onSelectIssue,
  onToggleIssueSelection,
  onInlineCreate,
  onNativeDropIssue,
  onNativeDropPriority,
  onNativeDragStart,
  onNativeDragEnd,
  onFilterProject,
}: {
  group: BoardIssueGroup;
  focusedIssueId: string | null;
  selectedIssueIds: string[];
  onSelectIssue: (issue: IssueSummary) => void;
  onToggleIssueSelection: (issue: IssueSummary) => void;
  onInlineCreate: (title: string) => void | Promise<boolean>;
  onNativeDropIssue?: ((payload: Html5BoardDragPayload, targetStateId: string) => void) | undefined;
  onNativeDropPriority?: ((payload: Html5BoardDragPayload, priority: number) => void) | undefined;
  onNativeDragStart?: ((payload: Html5BoardDragPayload) => void) | undefined;
  onNativeDragEnd?: (() => void) | undefined;
  onFilterProject?: ((projectKey: string) => void) | undefined;
}) {
  const t = useT();
  const [isCreating, setIsCreating] = useState(false);
  const droppableId = group.meta?.stateId ?? group.id;

  const { isOver, setNodeRef } = useDroppable({
    id: droppableId,
    data: {
      stateId: group.meta?.stateId ?? null,
      // Priority groups (INV-791): dropping here sets the priority.
      priority: group.meta?.priority ?? null,
      title: group.label,
      type: 'column',
    },
  });

  return (
    <section
      className={`kanban-column${isOver ? ' kanban-column--active' : ''}`}
      aria-label={t('board.column.label', { title: group.label })}
    >
      <div className="kanban-column-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
          {group.meta?.priority !== undefined && (
            <PriorityIcon level={group.meta.priority} size={12} />
          )}
          {group.meta?.repository !== undefined && (
            <span style={{ color: 'var(--accent)', display: 'inline-flex', flexShrink: 0 }}>
              <IcoProject size={13} />
            </span>
          )}
          <span style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {group.label}
          </span>
          <span className="mono" style={{ fontSize: 13, color: 'var(--fg-dim)', flexShrink: 0 }}>
            {group.issues.length}
          </span>
        </div>
        <button
          type="button"
          className="kanban-column-add"
          onClick={() => setIsCreating(true)}
          title={t('board.group.create')}
        >
          <IcoPlus size={12} />
        </button>
      </div>

      <SortableContext
        items={group.issues.map((issue) => issue.id)}
        strategy={verticalListSortingStrategy}
      >
        <div
          ref={setNodeRef}
          className="kanban-column-body"
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes('application/x-involute-issue')) {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
            }
          }}
          onDrop={(event) => {
            const payload = parseHtml5BoardDragPayload(
              event.dataTransfer.getData('application/x-involute-issue'),
            );
            if (!payload) return;
            if (group.meta?.priority !== undefined && onNativeDropPriority) {
              event.preventDefault();
              onNativeDropPriority(payload, group.meta.priority);
              return;
            }
            if (!group.meta?.stateId) return;
            event.preventDefault();
            onNativeDropIssue?.(payload, group.meta.stateId);
          }}
        >
          {isCreating && (
            <div className="kanban-card" style={{ padding: 0 }}>
              <InlineCreate
                contextLabel={group.label}
                onSubmit={(title) => onInlineCreate(title)}
                onCancel={() => setIsCreating(false)}
              />
            </div>
          )}
          {group.issues.map((issue) => (
            <IssueCard
              key={issue.id}
              issue={issue}
              isFocused={focusedIssueId === issue.id}
              isSelected={selectedIssueIds.includes(issue.id)}
              onSelect={onSelectIssue}
              onToggleSelected={onToggleIssueSelection}
              {...(onFilterProject ? { onFilterProject } : {})}
              {...(onNativeDragStart ? { onNativeDragStart } : {})}
              {...(onNativeDragEnd ? { onNativeDragEnd } : {})}
            />
          ))}
          {group.issues.length === 0 && !isCreating && (
            <p className="board-column__empty">{t('board.group.empty')}</p>
          )}
        </div>
      </SortableContext>
    </section>
  );
}

export function KanbanView({
  groups,
  focusedIssueId,
  selectedIssueIds,
  onSelectIssue,
  onToggleIssueSelection,
  onInlineCreate,
  onNativeDropIssue,
  onNativeDropPriority,
  onNativeDragStart,
  onNativeDragEnd,
  onFilterProject,
}: KanbanViewProps) {
  return (
    <div className="kanban-container">
      {groups.map((group) => (
        <KanbanColumn
          key={group.id}
          group={group}
          focusedIssueId={focusedIssueId}
          selectedIssueIds={selectedIssueIds}
          onSelectIssue={onSelectIssue}
          onToggleIssueSelection={onToggleIssueSelection}
          onInlineCreate={(title) => onInlineCreate(title, group.meta)}
          onNativeDropIssue={onNativeDropIssue}
          onNativeDropPriority={onNativeDropPriority}
          onNativeDragStart={onNativeDragStart}
          onNativeDragEnd={onNativeDragEnd}
          {...(onFilterProject ? { onFilterProject } : {})}
        />
      ))}
    </div>
  );
}
