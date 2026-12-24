import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';

import { RATE_LIMIT_DIAGNOSTICS_QUERY, RATE_LIMIT_SETTINGS_UPDATE_MUTATION } from '../board/queries';
import { Field, Select, TextInput } from '../components/controls';
import { DataTable } from '../components/DataTable';
import { Btn } from '../components/Primitives';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { InlineError, LoadingState } from '../components/status';
import { loadErrorMessage } from '../lib/load-errors';
import { NoticeLine, useAttempt, type Notice } from './WorkspaceSettingsTabs';
import type { Refusable } from './settings-queries';
import { useT, type Translate } from '../i18n';

/**
 * Settings → Rate limits (INV-2406): the limits the server holds each browser
 * session and token to, which an administrator can change without a restart,
 * and who used the allowance over the last minutes, by operation. A session
 * the server refused used to learn only that its save failed.
 */

interface OperationUsage {
  name: string;
  accepted: number;
  refused: number;
}

interface IdentityUsage {
  kind: 'SESSION' | 'TOKEN' | 'ADDRESS';
  label: string | null;
  keyPrefix: string;
  accepted: number;
  refused: number;
  lastRefusedAt: string | null;
  remaining: number;
  operations: OperationUsage[];
}

export interface RateLimitDiagnostics {
  enabled: boolean;
  burst: number;
  refillPerMinute: number;
  defaultBurst: number;
  defaultRefillPerMinute: number;
  savedBurst: number | null;
  savedRefillPerMinute: number | null;
  windowMinutes: number;
  maxWindowMinutes: number;
  since: string;
  timeline: Array<{ at: string; accepted: number; refused: number }>;
  identities: IdentityUsage[];
}

const WINDOWS = [5, 15, 60];

const KIND_KEYS: Record<IdentityUsage['kind'], 'admin.rateLimits.kindSession' | 'admin.rateLimits.kindToken' | 'admin.rateLimits.kindAddress'> = {
  SESSION: 'admin.rateLimits.kindSession',
  TOKEN: 'admin.rateLimits.kindToken',
  ADDRESS: 'admin.rateLimits.kindAddress',
};

function identityName(identity: IdentityUsage, t: Translate): string {
  const who = identity.label ?? t(KIND_KEYS[identity.kind]);
  return identity.keyPrefix ? `${who} · ${identity.keyPrefix}` : who;
}

function formatTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function AdminRateLimitsTab() {
  const t = useT();
  const [minutes, setMinutes] = useState(15);
  const { data, loading, error, refetch } = useQuery<{ rateLimitDiagnostics: RateLimitDiagnostics }, { minutes: number }>(RATE_LIMIT_DIAGNOSTICS_QUERY, {
    variables: { minutes },
    fetchPolicy: 'network-only',
  });
  const diagnostics = data?.rateLimitDiagnostics;

  return (
    <section aria-label={t('settings.tab.rateLimits')}>
      <SettingsSectionHeader title={t('settings.tab.rateLimits')}>
        {t('admin.rateLimits.intro')}
      </SettingsSectionHeader>
      {error ? <InlineError>{loadErrorMessage(error, t('admin.rateLimits.loadError', { message: error.message }))}</InlineError> : null}
      {!diagnostics && loading ? <LoadingState>{t('admin.rateLimits.loading')}</LoadingState> : null}
      {diagnostics ? (
        <>
          <LimitsForm key={`${diagnostics.savedBurst}-${diagnostics.savedRefillPerMinute}`} diagnostics={diagnostics} onSaved={() => void refetch()} />
          <Usage diagnostics={diagnostics} minutes={minutes} onMinutes={setMinutes} onRefresh={() => void refetch()} />
        </>
      ) : null}
    </section>
  );
}

function parseLimit(text: string): number | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : Number(trimmed);
}

function LimitsForm({ diagnostics, onSaved }: { diagnostics: RateLimitDiagnostics; onSaved: () => void }) {
  const t = useT();
  const attempt = useAttempt();
  const [runUpdate] = useMutation<{ rateLimitSettingsUpdate: Refusable<object> }>(RATE_LIMIT_SETTINGS_UPDATE_MUTATION);
  const [notice, setNotice] = useState<Notice>(null);
  const [burst, setBurst] = useState(diagnostics.savedBurst?.toString() ?? '');
  const [refill, setRefill] = useState(diagnostics.savedRefillPerMinute?.toString() ?? '');

  function save() {
    void attempt(
      () => runUpdate({ variables: { input: { burst: parseLimit(burst), refillPerMinute: parseLimit(refill) } } }),
      (d) => d.rateLimitSettingsUpdate,
      t('admin.rateLimits.savedNotice'),
      setNotice,
    ).then((ok) => { if (ok) onSaved(); });
  }

  return (
    <div className="form-stack">
      {!diagnostics.enabled ? (
        <p role="status">{t('admin.rateLimits.off')}</p>
      ) : null}
      <p>
        {t('admin.rateLimits.inForce', { burst: diagnostics.burst, refill: diagnostics.refillPerMinute })}
      </p>
      <NoticeLine notice={notice} />
      <Field label={t('admin.rateLimits.burst')} hint={t('admin.rateLimits.burstHint', { default: diagnostics.defaultBurst })}>
        <TextInput aria-label={t('admin.rateLimits.burstAria')} inputMode="numeric" placeholder={String(diagnostics.defaultBurst)} value={burst} onChange={(e) => setBurst(e.target.value)} />
      </Field>
      <Field label={t('admin.rateLimits.refill')} hint={t('admin.rateLimits.refillHint', { default: diagnostics.defaultRefillPerMinute })}>
        <TextInput aria-label={t('admin.rateLimits.refillAria')} inputMode="numeric" placeholder={String(diagnostics.defaultRefillPerMinute)} value={refill} onChange={(e) => setRefill(e.target.value)} />
      </Field>
      <div>
        <Btn variant="accent" size="md" onClick={save}>{t('admin.rateLimits.save')}</Btn>
      </div>
    </div>
  );
}

function Usage({ diagnostics, minutes, onMinutes, onRefresh }: { diagnostics: RateLimitDiagnostics; minutes: number; onMinutes: (value: number) => void; onRefresh: () => void }) {
  const t = useT();
  const accepted = diagnostics.timeline.reduce((sum, minute) => sum + minute.accepted, 0);
  const refused = diagnostics.timeline.reduce((sum, minute) => sum + minute.refused, 0);
  const peak = Math.max(1, ...diagnostics.timeline.map((minute) => minute.accepted + minute.refused));

  return (
    <div className="form-stack rate-limits__usage">
      <SettingsSectionHeader title={t('admin.rateLimits.recent')}>
        {t('admin.rateLimits.recentHint', { minutes: diagnostics.maxWindowMinutes })}
      </SettingsSectionHeader>
      <div className="rate-limits__toolbar">
        <Field label={t('admin.rateLimits.period')}>
          <Select aria-label={t('admin.rateLimits.periodAria')} value={String(minutes)} onChange={(e) => onMinutes(Number(e.target.value))}>
            {WINDOWS.map((value) => (
              <option key={value} value={value}>{t('admin.rateLimits.lastMinutes', { minutes: value })}</option>
            ))}
          </Select>
        </Field>
        <Btn variant="subtle" size="md" onClick={onRefresh}>{t('admin.rateLimits.refresh')}</Btn>
      </div>
      <p role="status">{t('admin.rateLimits.summary', { accepted, refused, time: formatTime(diagnostics.since) })}</p>
      <svg className="rate-limits__timeline" role="img" aria-label={t('admin.rateLimits.chartLabel')} viewBox={`0 0 ${diagnostics.timeline.length * 10} 100`} preserveAspectRatio="none">
        {diagnostics.timeline.map((minute, index) => {
          const total = minute.accepted + minute.refused;
          const height = (total / peak) * 100;
          const refusedHeight = total > 0 ? (minute.refused / total) * height : 0;
          return (
            <g key={minute.at}>
              <title>{t('admin.rateLimits.chartPoint', { time: formatTime(minute.at), accepted: minute.accepted, refused: minute.refused })}</title>
              <rect className="rate-limits__bar" x={index * 10 + 1} width={8} y={100 - height} height={height - refusedHeight} />
              {refusedHeight > 0 ? <rect className="rate-limits__bar-refused" x={index * 10 + 1} width={8} y={100 - refusedHeight} height={refusedHeight} /> : null}
            </g>
          );
        })}
      </svg>
      <DataTable
        label={t('admin.rateLimits.tableLabel')}
        rows={diagnostics.identities}
        rowKey={(identity) => `${identity.kind}:${identity.keyPrefix}:${identity.label ?? ''}`}
        empty={t('admin.rateLimits.noRequests')}
        columns={[
          { key: 'who', header: t('admin.rateLimits.who'), width: 'minmax(0, 2fr)', render: (identity) => identityName(identity, t) },
          { key: 'accepted', header: t('admin.rateLimits.accepted'), align: 'end', render: (identity) => identity.accepted },
          { key: 'refused', header: t('admin.rateLimits.refused'), align: 'end', render: (identity) => (identity.refused > 0 ? <strong>{identity.refused}</strong> : 0) },
          { key: 'remaining', header: t('admin.rateLimits.leftNow'), align: 'end', render: (identity) => identity.remaining },
          {
            key: 'operations',
            header: t('admin.rateLimits.mostRequests'),
            width: 'minmax(0, 3fr)',
            render: (identity) =>
              identity.operations
                .slice(0, 3)
                .map((operation) => t('admin.rateLimits.operation', { operation: operation.name, total: operation.accepted + operation.refused })
                  + (operation.refused ? t('admin.rateLimits.operationRefused', { count: operation.refused }) : ''))
                .join(', '),
          },
        ]}
      />
    </div>
  );
}
