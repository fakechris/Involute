/**
 * Type: Incident impact timestamps on the issue page (INV-1125): when the
 * impact began, was noticed, stopped and was fixed, plus how long the impact
 * lasted. The server keeps them in order and refuses anything else with a
 * message; a missing mitigation counts as the resolution time.
 */
import { TextInput } from './controls';
import { useT } from '../i18n';
import type { PlainMessageKey } from '../i18n';
import { formatImpactDuration, impactSummary, type IncidentTimeField, type IncidentTimes } from './incident-times-summary';

export { formatImpactDuration, impactSummary };
export type { IncidentTimeField, IncidentTimes };

const FIELDS: Array<{ field: IncidentTimeField; label: PlainMessageKey; clearable: boolean }> = [
  { field: 'impactStartedAt', label: 'bugs.incidentTimes.impactStarted', clearable: false },
  { field: 'detectedAt', label: 'bugs.incidentTimes.detected', clearable: false },
  { field: 'mitigatedAt', label: 'bugs.incidentTimes.mitigated', clearable: true },
  { field: 'resolvedAt', label: 'bugs.incidentTimes.resolved', clearable: true },
];

/** ISO → the value a datetime-local input shows, in the viewer's time zone. */
function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function IncidentTimesPanel({
  work,
  disabled,
  onUpdate,
  now,
}: {
  work: IncidentTimes & { createdAt?: string };
  disabled?: boolean;
  onUpdate: (update: IncidentTimes) => void;
  now?: Date;
}) {
  const t = useT();
  const summary = impactSummary(work, now);
  return (
    <div className="incident-times" aria-label={t('bugs.incidentTimes.label')}>
      {summary ? <div className="incident-times__summary">{summary}</div> : null}
      {FIELDS.map(({ field, label, clearable }) => (
        <label key={field} className="incident-times__row">
          <span className="incident-times__label">{t(label)}</span>
          <TextInput
            type="datetime-local"
            size="sm"
            aria-label={t(label)}
            className="control-grow"
            disabled={disabled}
            value={toLocalInput(work[field])}
            onChange={(event) => {
              const value = event.target.value;
              if (!value) {
                if (clearable && work[field]) onUpdate({ [field]: null });
                return;
              }
              const date = new Date(value);
              if (!Number.isNaN(date.getTime())) onUpdate({ [field]: date.toISOString() });
            }}
          />
        </label>
      ))}
    </div>
  );
}
