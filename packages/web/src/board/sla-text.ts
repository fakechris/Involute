import type { BugSlaSummary, FollowUpDeadlineSummary } from './types';

import { formatDateTime, formatDuration, t } from '../i18n';

/** "5h", "2d 3h", "40m" — coarse enough to read at a glance. */
export function formatSlaDuration(ms: number): string {
  return formatDuration(ms);
}

/** A committed bug's SLA in a few words (INV-750). */
export function describeSla(sla: BugSlaSummary): string {
  const duration = formatSlaDuration(sla.remainingMs);
  switch (sla.status) {
    case 'BREACHED':
      return t('sla.breached', { duration });
    case 'PAUSED':
      return t('sla.paused', { duration });
    case 'MET':
      return t('sla.met');
    default:
      return t('sla.left', { duration });
  }
}

/** The badge's tooltip: the label, the budget the bug was given, and when it is due. */
export function slaTitle(sla: BugSlaSummary, label: string): string {
  const due = sla.dueAt ? t('sla.due', { date: formatDateTime(sla.dueAt) }) : '';
  return t('sla.title', { label, hours: sla.budgetHours, due });
}

/** An incident follow-up's deadline in a few words (INV-1127). */
export function describeFollowUpDeadline(deadline: FollowUpDeadlineSummary): string {
  const duration = formatSlaDuration(deadline.remainingMs);
  switch (deadline.status) {
    case 'BREACHED':
      return t('followUp.overdue', { duration });
    case 'PAUSED':
      return t('followUp.paused', { duration });
    case 'MET':
      return t('followUp.done');
    case 'DECLINED':
      return t('followUp.declined');
    default:
      return t('followUp.dueIn', { duration });
  }
}

/** The badge's tooltip: the label, the budget, when it is due, and the incidents it follows. */
export function followUpTitle(deadline: FollowUpDeadlineSummary, label: string): string {
  const due = deadline.dueAt ? t('followUp.due', { date: formatDateTime(deadline.dueAt) }) : '';
  const incidents = deadline.incidents?.length
    ? t('followUp.from', { identifiers: deadline.incidents.map((incident) => incident.identifier).join(', ') })
    : '';
  return t('followUp.title', { label, days: Math.round(deadline.budgetHours / 24), due, incidents });
}
