import { useMutation } from '@apollo/client/react';
import { useState } from 'react';

import type { WorkScheduleSummary } from '../board/types';
import { useT } from '../i18n';
import { WORK_SCHEDULE_CLEAR_MUTATION, WORK_SCHEDULE_SET_MUTATION } from '../work/queries';
import { Btn } from './Primitives';
import { Field, TextInput } from './controls';

/**
 * The schedule on an item (INV-1582): rounds of work on a clock, run by one
 * agent. A person sets it here — five cron fields, a time zone, the agent —
 * pauses it, and removes it. What it has done so far (rounds fired, rounds
 * missed, the next one) reads next to the form; each round is a run on the
 * work page.
 */

const DEFAULT_ZONE = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
})();

type Refusable<T> = { success: boolean; message?: string | null } & T;

export function WorkSchedulePanel({
  workId,
  schedule,
  canEdit,
  onChanged,
}: {
  workId: string;
  schedule: WorkScheduleSummary | null | undefined;
  /** Whether the viewer may change it: a person with write access. */
  canEdit: boolean;
  onChanged: () => void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [cron, setCron] = useState(schedule?.cron ?? '0 9 * * 1-5');
  const [timezone, setTimezone] = useState(schedule?.timezone ?? DEFAULT_ZONE);
  const [agent, setAgent] = useState(schedule?.agent.handle ? `@${schedule.agent.handle}` : schedule?.agent.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [runSet] = useMutation<{ workScheduleSet: Refusable<{ schedule: WorkScheduleSummary | null }> }, { input: { workId: string; cron: string; timezone: string; agent: string; active?: boolean } }>(WORK_SCHEDULE_SET_MUTATION);
  const [runClear] = useMutation<{ workScheduleClear: Refusable<{ cleared: boolean }> }, { workId: string }>(WORK_SCHEDULE_CLEAR_MUTATION);

  async function save(active?: boolean) {
    setSaving(true);
    setError(null);
    try {
      const result = await runSet({ variables: { input: { workId, cron: cron.trim(), timezone: timezone.trim(), agent: agent.trim(), ...(active === undefined ? {} : { active }) } } });
      const payload = result.data?.workScheduleSet;
      if (!payload?.success) {
        setError(payload?.message ?? t('issue.schedule.saveFailed'));
        return;
      }
      setEditing(false);
      onChanged();
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!window.confirm(t('issue.schedule.removeConfirm'))) return;
    setSaving(true);
    setError(null);
    try {
      const result = await runClear({ variables: { workId } });
      const payload = result.data?.workScheduleClear;
      if (!payload?.success) {
        setError(payload?.message ?? t('issue.schedule.removeFailed'));
        return;
      }
      onChanged();
    } finally {
      setSaving(false);
    }
  }

  const when = (value: string | null) => (value ? new Date(value).toLocaleString() : '—');

  return (
    <div className="work-schedule" data-testid="work-schedule">
      {schedule ? (
        <dl className="work-schedule__facts">
          <dt>{t('issue.schedule.clock')}</dt>
          <dd className="mono">{schedule.cron} · {schedule.timezone}{schedule.active ? '' : t('issue.schedule.pausedSuffix')}</dd>
          <dt>{t('issue.schedule.runsBy')}</dt>
          <dd>{schedule.agent.handle ? `@${schedule.agent.handle}` : schedule.agent.name ?? schedule.agent.id}</dd>
          <dt>{t('issue.schedule.rounds')}</dt>
          <dd>
            {t('issue.schedule.roundFired', { count: schedule.round })}
            {schedule.missedRounds > 0 ? <span className="work-schedule__missed">{t('issue.schedule.missedRounds', { count: schedule.missedRounds })}</span> : null}
          </dd>
          <dt>{t('issue.schedule.next')}</dt>
          <dd>{schedule.active ? when(schedule.nextRunAt) : t('issue.schedule.paused')}</dd>
        </dl>
      ) : (
        <p className="work-schedule__none">{t('issue.schedule.none')}</p>
      )}
      {canEdit && !editing ? (
        <div className="work-schedule__actions">
          <Btn size="sm" variant="subtle" onClick={() => setEditing(true)}>{schedule ? t('issue.schedule.edit') : t('issue.schedule.add')}</Btn>
          {schedule ? <Btn size="sm" variant="subtle" onClick={() => void save(!schedule.active)} disabled={saving}>{schedule.active ? t('issue.schedule.pause') : t('issue.schedule.resume')}</Btn> : null}
          {schedule ? <Btn size="sm" variant="danger" onClick={() => void remove()} disabled={saving}>{t('issue.schedule.remove')}</Btn> : null}
        </div>
      ) : null}
      {canEdit && editing ? (
        <form
          className="work-schedule__form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Field label={t('issue.schedule.cronLabel')} hint={t('issue.schedule.cronHint')}>
            <TextInput value={cron} onChange={(event) => setCron(event.target.value)} aria-label={t('issue.schedule.cronAria')} />
          </Field>
          <Field label={t('issue.schedule.timezone')}>
            <TextInput value={timezone} onChange={(event) => setTimezone(event.target.value)} aria-label={t('issue.schedule.timezone')} />
          </Field>
          <Field label={t('common.agent')} hint={t('issue.schedule.agentHint')}>
            <TextInput value={agent} onChange={(event) => setAgent(event.target.value)} aria-label={t('common.agent')} />
          </Field>
          {error ? <p className="work-schedule__error" role="alert">{error}</p> : null}
          <div className="work-schedule__actions">
            <Btn size="sm" variant="accent" type="submit" disabled={saving || !cron.trim() || !timezone.trim() || !agent.trim()}>{t('issue.schedule.save')}</Btn>
            <Btn size="sm" variant="subtle" type="button" onClick={() => { setEditing(false); setError(null); }}>{t('common.cancel')}</Btn>
          </div>
        </form>
      ) : null}
      {!editing && error ? <p className="work-schedule__error" role="alert">{error}</p> : null}
    </div>
  );
}
