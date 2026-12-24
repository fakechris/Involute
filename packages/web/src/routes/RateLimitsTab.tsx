import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';

import { RATE_LIMIT_DIAGNOSTICS_QUERY, RATE_LIMIT_SETTINGS_UPDATE_MUTATION } from '../board/queries';
import { Field, Select, TextInput } from '../components/controls';
import { DataTable } from '../components/DataTable';
import { Btn } from '../components/Primitives';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { InlineError, LoadingState } from '../components/status';
import { loadErrorMessage } from '../lib/load-errors';
import { NoticeLine, attempt, type Notice } from './WorkspaceSettingsTabs';
import type { Refusable } from './settings-queries';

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

const KIND_NAMES: Record<IdentityUsage['kind'], string> = {
  SESSION: 'Browser session',
  TOKEN: 'Token',
  ADDRESS: 'Not signed in',
};

function identityName(identity: IdentityUsage): string {
  const who = identity.label ?? KIND_NAMES[identity.kind];
  return identity.keyPrefix ? `${who} · ${identity.keyPrefix}` : who;
}

function formatTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function AdminRateLimitsTab() {
  const [minutes, setMinutes] = useState(15);
  const { data, loading, error, refetch } = useQuery<{ rateLimitDiagnostics: RateLimitDiagnostics }, { minutes: number }>(RATE_LIMIT_DIAGNOSTICS_QUERY, {
    variables: { minutes },
    fetchPolicy: 'network-only',
  });
  const diagnostics = data?.rateLimitDiagnostics;

  return (
    <section aria-label="Rate limits">
      <SettingsSectionHeader title="Rate limits">
        Each browser session and each token can send a burst of requests, then gets more requests each minute. The server refuses requests over the limit until the allowance refills.
      </SettingsSectionHeader>
      {error ? <InlineError>{loadErrorMessage(error, `Could not load rate limits: ${error.message}`)}</InlineError> : null}
      {!diagnostics && loading ? <LoadingState>Loading rate limits…</LoadingState> : null}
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
  const [runUpdate] = useMutation<{ rateLimitSettingsUpdate: Refusable<object> }>(RATE_LIMIT_SETTINGS_UPDATE_MUTATION);
  const [notice, setNotice] = useState<Notice>(null);
  const [burst, setBurst] = useState(diagnostics.savedBurst?.toString() ?? '');
  const [refill, setRefill] = useState(diagnostics.savedRefillPerMinute?.toString() ?? '');

  function save() {
    void attempt(
      () => runUpdate({ variables: { input: { burst: parseLimit(burst), refillPerMinute: parseLimit(refill) } } }),
      (d) => d.rateLimitSettingsUpdate,
      'Rate limits saved. They apply to the next request.',
      setNotice,
    ).then((ok) => { if (ok) onSaved(); });
  }

  return (
    <div className="form-stack">
      {!diagnostics.enabled ? (
        <p role="status">Rate limiting is off on this server. Requests are counted below, but none are refused.</p>
      ) : null}
      <p>
        In force now: a burst of {diagnostics.burst} requests, then {diagnostics.refillPerMinute} more each minute.
      </p>
      <NoticeLine notice={notice} />
      <Field label="Burst size" hint={`Requests one session or token can send at once. Leave empty for the server default (${diagnostics.defaultBurst}).`}>
        <TextInput aria-label="Burst size" inputMode="numeric" placeholder={String(diagnostics.defaultBurst)} value={burst} onChange={(e) => setBurst(e.target.value)} />
      </Field>
      <Field label="Refill per minute" hint={`Requests added back each minute. Leave empty for the server default (${diagnostics.defaultRefillPerMinute}).`}>
        <TextInput aria-label="Refill per minute" inputMode="numeric" placeholder={String(diagnostics.defaultRefillPerMinute)} value={refill} onChange={(e) => setRefill(e.target.value)} />
      </Field>
      <div>
        <Btn variant="accent" size="md" onClick={save}>Save rate limits</Btn>
      </div>
    </div>
  );
}

function Usage({ diagnostics, minutes, onMinutes, onRefresh }: { diagnostics: RateLimitDiagnostics; minutes: number; onMinutes: (value: number) => void; onRefresh: () => void }) {
  const accepted = diagnostics.timeline.reduce((sum, minute) => sum + minute.accepted, 0);
  const refused = diagnostics.timeline.reduce((sum, minute) => sum + minute.refused, 0);
  const peak = Math.max(1, ...diagnostics.timeline.map((minute) => minute.accepted + minute.refused));

  return (
    <div className="form-stack rate-limits__usage">
      <SettingsSectionHeader title="Recent requests">
        Counted by this server since it started, for at most {diagnostics.maxWindowMinutes} minutes. A restart clears the counts.
      </SettingsSectionHeader>
      <div className="rate-limits__toolbar">
        <Field label="Period">
          <Select aria-label="Period" value={String(minutes)} onChange={(e) => onMinutes(Number(e.target.value))}>
            {WINDOWS.map((value) => (
              <option key={value} value={value}>{`Last ${value} minutes`}</option>
            ))}
          </Select>
        </Field>
        <Btn variant="subtle" size="md" onClick={onRefresh}>Refresh counts</Btn>
      </div>
      <p role="status">{`${accepted} requests accepted and ${refused} refused since ${formatTime(diagnostics.since)}.`}</p>
      <svg className="rate-limits__timeline" role="img" aria-label="Requests per minute" viewBox={`0 0 ${diagnostics.timeline.length * 10} 100`} preserveAspectRatio="none">
        {diagnostics.timeline.map((minute, index) => {
          const total = minute.accepted + minute.refused;
          const height = (total / peak) * 100;
          const refusedHeight = total > 0 ? (minute.refused / total) * height : 0;
          return (
            <g key={minute.at}>
              <title>{`${formatTime(minute.at)}: ${minute.accepted} accepted, ${minute.refused} refused`}</title>
              <rect className="rate-limits__bar" x={index * 10 + 1} width={8} y={100 - height} height={height - refusedHeight} />
              {refusedHeight > 0 ? <rect className="rate-limits__bar-refused" x={index * 10 + 1} width={8} y={100 - refusedHeight} height={refusedHeight} /> : null}
            </g>
          );
        })}
      </svg>
      <DataTable
        label="Requests by session or token"
        rows={diagnostics.identities}
        rowKey={(identity) => `${identity.kind}:${identity.keyPrefix}:${identity.label ?? ''}`}
        empty="No requests in this period."
        columns={[
          { key: 'who', header: 'Session or token', width: 'minmax(0, 2fr)', render: (identity) => identityName(identity) },
          { key: 'accepted', header: 'Accepted', align: 'end', render: (identity) => identity.accepted },
          { key: 'refused', header: 'Refused', align: 'end', render: (identity) => (identity.refused > 0 ? <strong>{identity.refused}</strong> : 0) },
          { key: 'remaining', header: 'Left now', align: 'end', render: (identity) => identity.remaining },
          {
            key: 'operations',
            header: 'Most requests',
            width: 'minmax(0, 3fr)',
            render: (identity) =>
              identity.operations
                .slice(0, 3)
                .map((operation) => `${operation.name} ${operation.accepted + operation.refused}${operation.refused ? ` (${operation.refused} refused)` : ''}`)
                .join(', '),
          },
        ]}
      />
    </div>
  );
}
