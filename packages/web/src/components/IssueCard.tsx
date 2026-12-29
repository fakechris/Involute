import { useRef } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import type { Html5BoardDragPayload, IssueSummary } from '../board/types';
import { createHtml5BoardDragPayload, isTouchPointer } from '../board/utils';
import { BugSlaBadge, FollowUpDeadlineBadge } from './BugSlaBadge';
import { PullRequestBadge } from './PullRequestLinks';
import { ReviewDeliveryIcons, reviewDeliveryMissing } from './ReviewDeliveryIcons';
import { ProjectBadge } from './ProjectBadge';
import { PriorityIcon } from './Primitives';
import { StatusIcon } from './StatusIcon';
import { severityLabel } from '../board/severity';
import { formatTime, kindBadgeLabel, priorityLabel, useT } from '../i18n';

interface IssueCardProps {
  issue: IssueSummary;
  isFocused?: boolean;
  isSelected?: boolean;
  onSelect?: (issue: IssueSummary) => void;
  onToggleSelected?: (issue: IssueSummary) => void;
  sortable?: boolean;
  onNativeDragStart?: (payload: Html5BoardDragPayload, groupId?: string) => void;
  /** The group this card is shown in, when the board is not grouped by state: a drop on it means that group. */
  groupId?: string | undefined;
  onNativeDragEnd?: () => void;
  onFilterProject?: ((projectKey: string) => void) | undefined;
}

function getInitials(name: string | null | undefined): string {
  if (!name) {
    return '?';
  }

  return name
    .split(/\s+/)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2);
}

function getLabelClassName(labelName: string): string {
  const normalized = labelName.toLowerCase();

  if (normalized.includes('bug') || normalized.includes('blocked')) {
    return 'issue-card__label issue-card__label--danger';
  }

  if (normalized.includes('feature') || normalized.includes('improvement')) {
    return 'issue-card__label issue-card__label--accent';
  }

  return 'issue-card__label issue-card__label--neutral';
}

export function IssueCard({
  issue,
  isFocused = false,
  isSelected = false,
  onSelect,
  onToggleSelected,
  sortable = true,
  groupId,
  onNativeDragEnd,
  onNativeDragStart,
  onFilterProject,
}: IssueCardProps) {
  const t = useT();
  const suppressNextSelectRef = useRef(false);
  const touchedRef = useRef(false);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: issue.id,
    data: {
      issue,
      type: 'issue-card',
      stateId: issue.state.id,
      groupId,
    },
    disabled: !sortable,
  });

  const openBlockers = issue.openBlockers ?? [];
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`issue-card${isDragging ? ' issue-card--dragging' : ''}${isSelected ? ' issue-card--selected' : ''}${isFocused ? ' issue-card--focused' : ''}${reviewDeliveryMissing(issue.reviewDelivery) ? ' issue-card--review-missing' : ''}`}
      aria-label={`${issue.identifier} ${issue.title}`}
      data-testid={`issue-card-${issue.id}`}
      data-issue-id={issue.id}
      data-issue-identifier={issue.identifier}
      data-state-name={issue.state.name}
      data-focused={isFocused ? 'true' : 'false'}
      data-selected={isSelected ? 'true' : 'false'}
      data-sortable={sortable ? 'true' : 'false'}
      draggable={sortable}
      onPointerDownCapture={(event) => {
        touchedRef.current = isTouchPointer(event.pointerType);
      }}
      onDragStart={(event) => {
        // Holding a card also starts the phone's own drag, which would cancel the board's.
        if (touchedRef.current) {
          event.preventDefault();
          return;
        }

        const payload: Html5BoardDragPayload = {
          issueId: issue.id,
          stateId: issue.state.id,
        };

        suppressNextSelectRef.current = true;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(
          'application/x-involute-issue',
          createHtml5BoardDragPayload(payload.issueId, payload.stateId),
        );
        event.dataTransfer.setData('text/plain', issue.id);
        onNativeDragStart?.(payload, groupId);
      }}
      onDragEnd={() => {
        window.setTimeout(() => {
          suppressNextSelectRef.current = false;
        }, 0);
        onNativeDragEnd?.();
      }}
      {...(sortable ? attributes : {})}
      {...(sortable ? listeners : {})}
      >
      {onToggleSelected ? (
        <label
          className="issue-card__selection"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <input
            type="checkbox"
            aria-label={t('board.card.select', { identifier: issue.identifier })}
            checked={isSelected}
            onChange={() => onToggleSelected(issue)}
          />
        </label>
      ) : null}
      {sortable ? (
        <span
          className="issue-card__drag-handle"
          aria-hidden="true"
          data-testid={`issue-drag-surface-${issue.identifier}`}
        >
          ⋮⋮
        </span>
      ) : null}
      <button
        type="button"
        className="issue-card__button"
        onClick={() => {
          if (suppressNextSelectRef.current) {
            suppressNextSelectRef.current = false;
            return;
          }

          onSelect?.(issue);
        }}
        aria-label={t('common.openIdentifier', { identifier: issue.identifier })}
      >
        <div className="issue-card__header">
          <span className="issue-card__identifier">
            <StatusIcon stateName={issue.state.name} size={12} />
            {issue.priority > 0 ? (
              <span title={t('board.card.priorityNamed', { priority: priorityLabel(issue.priority) })} aria-label={t('board.card.priorityLabel', { priority: priorityLabel(issue.priority) })}>
                <PriorityIcon level={issue.priority} size={12} />
              </span>
            ) : null}
            {issue.identifier}
          </span>
          <div className="issue-card__header-tags">
            {issue.severity ? (
              <span
                className={`issue-card__severity issue-card__severity--${issue.severity.toLowerCase()}`}
                title={t('board.card.severityNamed', { severity: severityLabel(issue.severity) })}
                data-testid={`issue-severity-${issue.id}`}
              >
                {issue.severity}
              </span>
            ) : null}
            {openBlockers.length > 0 ? (
              <span
                className="issue-card__blocked-badge"
                title={t('board.card.blockedBy', { blockers: openBlockers.map((blocker) => `${blocker.identifier} ${blocker.title}`).join(', ') })}
                data-testid={`issue-blocked-${issue.id}`}
              >
                {t('board.card.blocked')}{openBlockers.length > 1 ? ` · ${openBlockers.length}` : ''}
              </span>
            ) : null}
            <PullRequestBadge pullRequests={issue.pullRequests} />
            <ReviewDeliveryIcons delivery={issue.reviewDelivery} />
            <BugSlaBadge sla={issue.bugSla} />
            <FollowUpDeadlineBadge deadline={issue.followUpDeadline} />
            <ProjectBadge
              repository={issue.repository}
              name={issue.workProject?.title}
              projectKey={issue.workProject?.identifier}
              onSelect={onFilterProject}
              className="issue-card__repo-badge"
              data-testid={`issue-repo-${issue.id}`}
            />
            {issue.kind && issue.kind !== 'ISSUE' ? (
              <span
                style={{
                  fontSize: 'max(10.5px, var(--text-min))',
                  fontWeight: 600,
                  letterSpacing: '0.04em',
                  padding: '1px 5px',
                  borderRadius: 'var(--r-1)',
                  background: issue.kind === 'PROJECT' ? 'var(--accent-weak)' : 'var(--bg-hover)',
                  color: issue.kind === 'PROJECT' ? 'var(--accent)' : 'var(--fg-dim)',
                  border: `1px solid ${issue.kind === 'PROJECT' ? 'var(--accent-border)' : 'var(--border)'}`,
                  textTransform: 'uppercase',
                }}
              >
                {kindBadgeLabel(issue.kind)}
              </span>
            ) : null}
          </div>
        </div>

        <h3 className="issue-card__title">{issue.title}</h3>

        <div className="issue-card__labels">
          {issue.labels.nodes.slice(0, 2).map((label) => (
            <span key={label.id} className={getLabelClassName(label.name)}>
              {label.name}
            </span>
          ))}
          {issue.labels.nodes.length > 2 ? (
            <span
              className="issue-card__label issue-card__label--neutral"
              title={issue.labels.nodes
                .slice(2)
                .map((label) => label.name)
                .join(', ')}
            >
              +{issue.labels.nodes.length - 2}
            </span>
          ) : null}
        </div>

        <div className="issue-card__footer">
          {issue.claim ? (
            <span
              className="issue-card__claim-badge"
              title={t('board.card.claimedTitle', { actor: issue.claim.actor.name ?? t('common.agent'), until: formatTime(issue.claim.leaseUntil) })}
            >
              🤖 {issue.claim.actor.name ?? t('common.agent')}
            </span>
          ) : null}
          <div className="issue-card__assignee-group">
            {issue.assignee ? (
              <div className="issue-card__avatar" aria-hidden="true">
                {getInitials(issue.assignee.name)}
              </div>
            ) : null}
            <span className="issue-card__assignee">{issue.assignee?.name ?? (issue.claim ? '' : t('assignee.unassigned'))}</span>
          </div>
        </div>
      </button>
    </article>
  );
}
