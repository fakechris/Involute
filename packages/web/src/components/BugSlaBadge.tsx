import type { BugSlaSummary, FollowUpDeadlineSummary } from '../board/types';

import { describeFollowUpDeadline, describeSla, followUpTitle, slaTitle } from '../board/sla-text';
import { useLocale } from '../i18n';

export { describeFollowUpDeadline, describeSla, formatSlaDuration } from '../board/sla-text';

/**
 * A committed bug's SLA (INV-750): time left, paused in Review, or breached.
 * Hidden once met unless `showMet` (the detail view keeps the record).
 */
export function BugSlaBadge({ sla, showMet = false }: { sla: BugSlaSummary | null | undefined; showMet?: boolean }) {
  // The words come from the catalog, so the badge follows the language.
  useLocale();
  if (!sla || (sla.status === 'MET' && !showMet)) return null;
  const label = describeSla(sla);
  return (
    <span
      className={`bug-sla bug-sla--${sla.status.toLowerCase().replace('_', '-')}`}
      title={slaTitle(sla, label)}
      aria-label={label}
    >
      {label}
    </span>
  );
}

/**
 * An incident follow-up's deadline (INV-1127): the same clock as the bug SLA,
 * a longer budget. Hidden once met or declined unless `showMet`.
 */
export function FollowUpDeadlineBadge({ deadline, showMet = false }: { deadline: FollowUpDeadlineSummary | null | undefined; showMet?: boolean }) {
  useLocale();
  if (!deadline || ((deadline.status === 'MET' || deadline.status === 'DECLINED') && !showMet)) return null;
  const label = describeFollowUpDeadline(deadline);
  return (
    <span
      className={`bug-sla bug-sla--${deadline.status.toLowerCase().replace('_', '-')}`}
      title={followUpTitle(deadline, label)}
      aria-label={label}
    >
      {label}
    </span>
  );
}
