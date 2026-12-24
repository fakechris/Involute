import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';

import type { Html5BoardDragPayload, IssueSummary } from '../board/types';
import { parseHtml5BoardDragPayload } from '../board/utils';
import { Message, useT } from '../i18n';
import { IssueCard } from './IssueCard';

interface ColumnProps {
  title: string;
  stateId: string;
  issues: IssueSummary[];
  focusedIssueId?: string | null;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onSelectIssue?: (issue: IssueSummary) => void;
  onToggleIssueSelection?: (issue: IssueSummary) => void;
  selectedIssueIds?: string[];
  onNativeDropIssue?: (payload: Html5BoardDragPayload, targetStateId: string) => void;
  onNativeDragStart?: (payload: Html5BoardDragPayload) => void;
  onNativeDragEnd?: () => void;
  onFilterProject?: ((projectKey: string) => void) | undefined;
  /** Items of this state the board has not loaded yet (INV-1516); counted in the header and offered below. */
  unloadedCount?: number | undefined;
  loadingMore?: boolean | undefined;
  onLoadMore?: (() => void) | undefined;
}

export function Column({
  title,
  stateId,
  issues,
  focusedIssueId,
  collapsed = false,
  onToggleCollapse,
  onSelectIssue,
  onToggleIssueSelection,
  selectedIssueIds = [],
  onNativeDropIssue,
  onNativeDragStart,
  onNativeDragEnd,
  onFilterProject,
  unloadedCount = 0,
  loadingMore = false,
  onLoadMore,
}: ColumnProps) {
  const total = issues.length + unloadedCount;
  const t = useT();
  const countTitle = unloadedCount > 0 ? t('board.column.countTitle', { loaded: issues.length, more: unloadedCount }) : undefined;
  const { isOver, setNodeRef } = useDroppable({
    id: stateId,
    data: {
      stateId,
      title,
      type: 'column',
    },
  });

  function getIssueCardNativeDragProps() {
    return {
      ...(onNativeDragStart ? { onNativeDragStart } : {}),
      ...(onNativeDragEnd ? { onNativeDragEnd } : {}),
    };
  }

  const classNames = [
    'board-column',
    isOver ? 'board-column--active' : '',
    collapsed ? 'board-column--collapsed' : '',
  ].filter(Boolean).join(' ');

  return (
    <section
      className={classNames}
      aria-label={collapsed ? t('board.column.collapsedLabel', { title }) : t('board.column.label', { title })}
      data-testid={`board-column-${stateId}`}
      data-state-id={stateId}
      onClick={collapsed ? onToggleCollapse : undefined}
    >
      <div className="board-column__header">
        <h2>{title}</h2>
        <span className="board-column__count" title={countTitle}>{total}</span>
        {onToggleCollapse ? (
          <button
            type="button"
            className="board-column__collapse-toggle"
            onClick={(event) => {
              event.stopPropagation();
              onToggleCollapse();
            }}
            aria-expanded={!collapsed}
            aria-label={t(collapsed ? 'board.column.expandNamed' : 'board.column.collapseNamed', { title })}
            title={t(collapsed ? 'board.column.expand' : 'board.column.collapse')}
          >
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M2 4L6 8L10 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" transform={collapsed ? 'rotate(90 6 6)' : 'rotate(-90 6 6)'} />
            </svg>
          </button>
        ) : null}
      </div>

      {collapsed ? null : <SortableContext items={issues.map((issue) => issue.id)} strategy={verticalListSortingStrategy}>
        <div
          ref={setNodeRef}
          className="board-column__body"
          data-testid={`column-${title}`}
          data-droppable-state-id={stateId}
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

            if (!payload) {
              return;
            }

            event.preventDefault();
            onNativeDropIssue?.(payload, stateId);
          }}
        >
          {issues.length > 0 ? (
            issues.map((issue) =>
              onSelectIssue ? (
                <IssueCard
                  key={issue.id}
                  issue={issue}
                  isFocused={focusedIssueId === issue.id}
                  isSelected={selectedIssueIds.includes(issue.id)}
                  onSelect={onSelectIssue}
                  {...(onFilterProject ? { onFilterProject } : {})}
                  {...(onToggleIssueSelection ? { onToggleSelected: onToggleIssueSelection } : {})}
                  {...getIssueCardNativeDragProps()}
                />
              ) : (
                <IssueCard
                  key={issue.id}
                  issue={issue}
                  isFocused={focusedIssueId === issue.id}
                  isSelected={selectedIssueIds.includes(issue.id)}
                  {...(onFilterProject ? { onFilterProject } : {})}
                  {...(onToggleIssueSelection ? { onToggleSelected: onToggleIssueSelection } : {})}
                  {...getIssueCardNativeDragProps()}
                />
              ),
            )
          ) : unloadedCount > 0 ? null : (
            <p className="board-column__empty"><Message id="board.column.empty" values={{ title }} /></p>
          )}
          {unloadedCount > 0 ? (
            <div className="board-column__unloaded" role="note" aria-label={t('board.column.notLoaded', { title })}>
              <span>{t('board.column.moreNotLoaded', { count: unloadedCount })}</span>
              {onLoadMore ? (
                <button type="button" className="board-column__load-more" disabled={loadingMore} onClick={onLoadMore}>
                  {loadingMore ? t('common.loading') : t('board.loadMore')}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </SortableContext>}
    </section>
  );
}
