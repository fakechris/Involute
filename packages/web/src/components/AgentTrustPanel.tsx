import { useMutation } from '@apollo/client/react';
import { useState } from 'react';

import { AGENT_TRUST_SET_MUTATION } from '../board/queries';
import { Message, useT } from '../i18n';
import { Btn } from './Primitives';
import { Field, Select, TextInput } from './controls';
import { Badge } from './status';

// INV-1490 (docs/autonomy-policy.md §2.4, §7): an agent's trust level is a
// clamp on the project's autonomy. A person promotes or demotes it with a
// reason, next to the last 30 days' numbers; the server suggests, never raises.

export type AgentTrustLevel = 'OBSERVE' | 'L1' | 'L2' | 'L3';

export interface AgentTrustView {
  level: AgentTrustLevel;
  descriptionEn: string;
  descriptionZh: string;
  reason: string | null;
  updatedAt: string | null;
  setBy: { id: string; name: string | null; handle: string | null } | null;
  allowed: { claimWork: boolean; fileBugs: boolean; autoCommit: boolean; autoAccept: boolean; delegate: boolean };
  metrics: { windowDays: number; deliveries: number; bugsFiled: number; falseReports: number; falseReportRate: number | null; reopens: number; overrides: number; overridesLastWeek: number };
  suggestedLevel: AgentTrustLevel | null;
  warning: string | null;
}

const LEVELS: AgentTrustLevel[] = ['OBSERVE', 'L1', 'L2', 'L3'];
const ALLOWED_KEYS: Array<[keyof AgentTrustView['allowed'], 'admin.trust.allowedClaimWork' | 'admin.trust.allowedFileBugs' | 'admin.trust.allowedAutoCommit' | 'admin.trust.allowedAutoAccept' | 'admin.trust.allowedDelegate']> = [
  ['claimWork', 'admin.trust.allowedClaimWork'],
  ['fileBugs', 'admin.trust.allowedFileBugs'],
  ['autoCommit', 'admin.trust.allowedAutoCommit'],
  ['autoAccept', 'admin.trust.allowedAutoAccept'],
  ['delegate', 'admin.trust.allowedDelegate'],
];

export function AgentTrustPanel({ actorId, trust, canManage, onChanged }: { actorId: string; trust: AgentTrustView; canManage: boolean; onChanged: () => void }) {
  const [runSet] = useMutation<{ agentTrustSet: { success: boolean; message?: string | null } }, { input: { actorId: string; level: AgentTrustLevel; reason: string } }>(AGENT_TRUST_SET_MUTATION);
  const [level, setLevel] = useState<AgentTrustLevel>(trust.level);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const t = useT();
  const current = LEVELS.indexOf(trust.level);
  const chosen = LEVELS.indexOf(level);
  const metrics = trust.metrics;
  const levelLabel = (value: AgentTrustLevel) => (value === 'OBSERVE' ? t('admin.trust.observe') : value);

  async function apply() {
    setNotice(null);
    const result = await runSet({ variables: { input: { actorId, level, reason } } });
    const payload = result.data?.agentTrustSet;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.trust.notChanged') });
      return;
    }
    setNotice({ ok: true, text: t('admin.trust.changed', { level: levelLabel(level) }) });
    setReason('');
    onChanged();
  }

  return (
    <section className="issue-panel__section" aria-label={t('admin.trust.levelLabel')}>
      <h2 className="issue-panel__label">
        {t('admin.trust.levelLabel')} <Badge tone={trust.level === 'OBSERVE' ? 'neutral' : 'accent'}>{levelLabel(trust.level)}</Badge>
      </h2>
      <p className="agent-directory__meta">{trust.descriptionEn}</p>
      <p className="agent-directory__meta" lang="zh">{trust.descriptionZh}</p>
      {trust.reason ? (
        <p className="agent-directory__meta">
          <Message
            id="admin.trust.setBy"
            values={{
              date: trust.updatedAt ? new Date(trust.updatedAt).toLocaleDateString() : '',
              by: trust.setBy ? <span>{t('admin.trust.by', { name: trust.setBy.name ?? trust.setBy.handle ?? trust.setBy.id })}</span> : null,
              reason: trust.reason,
            }}
          />
        </p>
      ) : null}
      <ul className="agent-trust__allowed" aria-label={t('admin.trust.allowedTo')}>
        {ALLOWED_KEYS.map(([key, messageKey]) => (
          <li key={key} className={trust.allowed[key] ? '' : 'agent-trust__allowed--off'}>{trust.allowed[key] ? '✓' : '—'} {t(messageKey)}</li>
        ))}
      </ul>
      <div className="agent-directory__counts" aria-label={t('admin.trust.window', { days: metrics.windowDays })}>
        <span>{t('admin.trust.deliveries', { count: metrics.deliveries })}</span>
        <span>{t('admin.trust.bugsFiled', { count: metrics.bugsFiled })}</span>
        <span>
          {t('admin.trust.falseReports', { count: metrics.falseReports })}
          {metrics.falseReportRate !== null ? t('admin.trust.falseReportRate', { rate: metrics.falseReportRate }) : ''}
        </span>
        <span>{t('admin.trust.reopens', { count: metrics.reopens })}</span>
        <span>{t('admin.trust.overrides', { count: metrics.overrides })}</span>
      </div>
      {trust.warning ? <p role="alert" className="agent-directory__meta">{trust.warning}</p> : null}
      {trust.suggestedLevel ? (
        <p role="status" className="agent-directory__meta">
          {t('admin.trust.suggested', { level: levelLabel(trust.suggestedLevel), days: metrics.windowDays, deliveries: metrics.deliveries })}
        </p>
      ) : null}
      {canManage ? (
        <div className="form-stack">
          <Field label={t('admin.trust.setLevel')} layout="aside" hint={t('admin.trust.setLevelHint')}>
            <Select aria-label={t('admin.trust.levelAria')} size="sm" value={level} onChange={(e) => setLevel(e.target.value as AgentTrustLevel)}>
              {LEVELS.map((option) => <option key={option} value={option}>{levelLabel(option)}</option>)}
            </Select>
          </Field>
          {chosen !== current ? (
            <div className="inline-form">
              <TextInput aria-label={t('admin.trust.reasonAria')} size="sm" value={reason} placeholder={t('admin.trust.reasonPlaceholder')} onChange={(e) => setReason(e.target.value)} />
              <Btn size="sm" variant={chosen > current ? 'accent' : 'danger'} disabled={!reason.trim()} onClick={() => void apply()}>
                {chosen > current ? t('admin.trust.promote', { level: levelLabel(level) }) : t('admin.trust.demote', { level: levelLabel(level) })}
              </Btn>
            </div>
          ) : null}
          {notice ? <p role={notice.ok ? 'status' : 'alert'} className="agent-directory__meta">{notice.text}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
