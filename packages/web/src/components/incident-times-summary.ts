/**
 * Type: Incident impact timestamps (INV-1125): the wording of the summary
 * lives in the message catalogs. This module runs outside a component — it
 * cannot read `useT()` — so it uses the module-level `t`, the way
 * `lib/load-errors.ts` does.
 */
import { t } from '../i18n';

export type IncidentTimeField = 'impactStartedAt' | 'detectedAt' | 'mitigatedAt' | 'resolvedAt';

export type IncidentTimes = Partial<Record<IncidentTimeField, string | null>>;

/** "3h 5m", "2d 4h", "45m". */
export function formatImpactDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${rest}m`;
  return `${rest}m`;
}

/** How long the impact lasted (or has lasted so far), from impact start. */
export function impactSummary(times: IncidentTimes & { createdAt?: string }, now: Date = new Date()): string | null {
  const startText = times.impactStartedAt ?? times.detectedAt ?? times.createdAt;
  if (!startText) return null;
  const start = new Date(startText).getTime();
  if (times.resolvedAt) {
    const duration = formatImpactDuration(new Date(times.resolvedAt).getTime() - start);
    if (!times.mitigatedAt) return t('bugs.incidentTimes.impactResolved', { duration });
    return t('bugs.incidentTimes.impactResolvedMitigated', {
      duration,
      mitigated: formatImpactDuration(new Date(times.mitigatedAt).getTime() - start),
    });
  }
  if (times.mitigatedAt) {
    return t('bugs.incidentTimes.mitigatedNotResolved', { mitigated: formatImpactDuration(new Date(times.mitigatedAt).getTime() - start) });
  }
  return t('bugs.incidentTimes.impactOngoing', { duration: formatImpactDuration(now.getTime() - start) });
}
