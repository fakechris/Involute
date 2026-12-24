import { useEffect, useState } from 'react';
import { useLazyQuery, useMutation, useQuery } from '@apollo/client/react';
import { Link, useLocation } from 'react-router-dom';

import { loadErrorMessage } from '../lib/load-errors';
import { PageBody, PageHeader } from '../components/layout';
import { Btn } from '../components/Primitives';
import { EmptyState, InlineError, LoadingState } from '../components/status';
import { useT, type PlainMessageKey, type Translate } from '../i18n';

import {
  IMPORT_BATCHES_QUERY,
  IMPORT_BATCH_ROLLBACK_MUTATION,
  OPS_INBOUND_REPLAY_MUTATION,
  OPS_OVERVIEW_QUERY,
  OPS_SYNC_DEAD_LETTER_CLEAR_MUTATION,
  TRACEABILITY_AUDIT_QUERY,
  WEBHOOK_CREATE_MUTATION,
  WEBHOOK_DELETE_MUTATION,
  WEBHOOK_ROTATE_SECRET_MUTATION,
  WEBHOOK_UPDATE_MUTATION,
  type ImportBatchesData,
  type MutationResult,
  type OpsOverviewData,
  type OpsWebhook,
  type TraceabilityAuditData,
} from '../ops/queries';

const REFETCH = ['OpsOverview'];

function isForbidden(error: unknown): boolean {
  const graphQLErrors = (error as { errors?: Array<{ extensions?: { code?: unknown } }> } | undefined)?.errors ?? [];
  return graphQLErrors.some((graphQLError) => graphQLError.extensions?.code === 'FORBIDDEN');
}

function when(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString() : '—';
}

/**
 * The ops page (INV-796): the checks and recoveries of AGENTS.md §9 — sync
 * watermarks and dead letters, the inbound GitHub queue, failed outbox events,
 * webhooks and the traceability audit — for workspace admins. Every action
 * asks why and lands on the ops audit at the bottom of the page.
 */
export function OpsPage() {
  const t = useT();
  // The server decides who is an admin; a refusal is shown as such.
  const { data, loading, error, refetch } = useQuery<OpsOverviewData>(OPS_OVERVIEW_QUERY);
  const forbidden = isForbidden(error);
  const overview = data?.opsOverview;
  const { hash } = useLocation();
  // An ops notification links to its section; scroll there once it renders.
  useEffect(() => {
    if (overview && hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [overview, hash]);

  if (forbidden) {
    return (
      <div className="observation-page">
        <PageHeader title={t('shell.nav.operations')} />
        <PageBody width="wide">
          <EmptyState size="inline" title={t('ops.forbidden.body')} />
        </PageBody>
      </div>
    );
  }

  return (
    <div className="observation-page">
      <PageHeader title={t('ops.page.title')} hint={t('ops.page.hint')} />
      <PageBody width="wide" className="ops">
        {error ? (
          <div role="alert">
            <EmptyState
              title={t('ops.error.title')}
              body={loadErrorMessage(error)}
              action={<Btn variant="subtle" onClick={() => void refetch()}>{t('common.retry')}</Btn>}
            />
          </div>
        ) : loading && !overview ? (
          <LoadingState />
        ) : overview ? (
          <>
            <section id="sync" className="work-context__section">
              <h2>{t('ops.sync.section')}</h2>
              {overview.watermarks.length === 0 ? (
                <EmptyState size="inline" title={t('ops.sync.empty')} />
              ) : (
                <table className="ops-table" aria-label={t('ops.sync.tableLabel')}>
                  <thead><tr><th>{t('ops.sync.repository')}</th><th>{t('ops.sync.syncedUpTo')}</th><th>{t('ops.sync.lastRun')}</th></tr></thead>
                  <tbody>
                    {overview.watermarks.map((row) => (
                      <tr key={row.key}><td className="mono">{row.repository}</td><td>{when(row.watermark)}</td><td>{when(row.updatedAt)}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section id="sync-dead-letters" className="work-context__section">
              <h2>{t('ops.deadLetters.section')}</h2>
              <p className="observation-hint">{t('ops.deadLetters.hint')}</p>
              {overview.syncDeadLetters.length === 0 ? (
                <EmptyState size="inline" title={t('ops.empty.none')} />
              ) : (
                <ul className="work-context__timeline">
                  {overview.syncDeadLetters.map((row) => (
                    <li key={row.id} className="observation-card">
                      <span className="mono">{row.repository} {row.itemRef}</span>
                      <span>{t('ops.deadLetters.attempts', { count: row.attempts, when: when(row.lastFailedAt) })}</span>
                      <p className="observation-card__body mono">{row.error}</p>
                      <ReasonAction
                        labelKey="ops.action.clearAndRetry"
                        mutation={OPS_SYNC_DEAD_LETTER_CLEAR_MUTATION}
                        field="opsSyncDeadLetterClear"
                        variables={{ id: row.id }}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section id="inbound" className="work-context__section">
              <h2>{t('ops.inbound.section')}</h2>
              <p aria-label={t('ops.inbound.countsLabel')}>
                {overview.inbound.counts.length === 0
                  ? t('ops.inbound.empty')
                  : overview.inbound.counts.map((row) => t('ops.inbound.count', { status: row.status.toLowerCase(), count: row.count })).join(' · ')}
                {overview.inbound.oldestPendingAt ? t('ops.inbound.oldestWaiting', { when: when(overview.inbound.oldestPendingAt) }) : ''}
              </p>
              {overview.inbound.dead.length === 0 ? null : (
                <ul className="work-context__timeline">
                  {overview.inbound.dead.map((row) => (
                    <li key={row.id} className="observation-card">
                      <span className="mono">{row.repository}</span>
                      <span>{row.eventType} · {row.deliveryId}</span>
                      <span>{t('ops.inbound.attempts', { count: row.attempts })}{row.lastErrorCode ? t('ops.inbound.errorCode', { code: row.lastErrorCode }) : ''}</span>
                      <span className="observation-card__meta">{t('ops.inbound.received', { when: when(row.receivedAt) })}</span>
                      {row.replayable ? (
                        <ReasonAction
                          labelKey="ops.action.replay"
                          mutation={OPS_INBOUND_REPLAY_MUTATION}
                          field="opsInboundReplay"
                          variables={{ id: row.id, expectedAttempts: row.attempts }}
                        />
                      ) : (
                        <span className="observation-card__meta">{t('ops.inbound.compacted')}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section id="outbox" className="work-context__section">
              <h2>{t('ops.outbox.section')}</h2>
              <p className="observation-hint">{t('ops.outbox.hint')}</p>
              {overview.outboxFailures.length === 0 ? (
                <EmptyState size="inline" title={t('ops.empty.none')} />
              ) : (
                <table className="ops-table" aria-label={t('ops.outbox.tableLabel')}>
                  <thead><tr><th>{t('ops.outbox.event')}</th><th>{t('ops.outbox.attempts')}</th><th>{t('ops.outbox.lastError')}</th><th>{t('ops.outbox.created')}</th><th>{t('ops.outbox.stoppedRetrying')}</th></tr></thead>
                  <tbody>
                    {overview.outboxFailures.map((row) => (
                      <tr key={row.id}>
                        <td className="mono">{row.type}</td>
                        <td>{row.attempts}</td>
                        <td className="mono">{row.lastError ?? '—'}</td>
                        <td>{when(row.createdAt)}</td>
                        <td>{when(row.deadLetteredAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section id="webhooks" className="work-context__section">
              <h2>{t('ops.webhooks.section')}</h2>
              <WebhookCreateForm />
              {overview.webhooks.length === 0 ? (
                <EmptyState size="inline" title={t('ops.webhooks.empty')} />
              ) : (
                <ul className="work-context__timeline">
                  {overview.webhooks.map((webhook) => <WebhookRow key={webhook.id} webhook={webhook} />)}
                </ul>
              )}
            </section>

            <section id="traceability" className="work-context__section">
              <h2>{t('ops.trace.section')}</h2>
              <TraceabilityAudit />
            </section>

            <section id="import-batches" className="work-context__section">
              <h2>{t('ops.batches.section')}</h2>
              <ImportBatchesSection />
            </section>

            <section id="audit" className="work-context__section">
              <h2>{t('ops.audit.section')}</h2>
              {overview.audits.length === 0 ? (
                <EmptyState size="inline" title={t('ops.audit.empty')} />
              ) : (
                <ul className="work-context__timeline" aria-label={t('ops.audit.listLabel')}>
                  {overview.audits.map((audit) => (
                    <li key={audit.id}>
                      <span className="mono">{audit.action}</span>
                      <span>{audit.subject}</span>
                      {audit.reason ? <span>“{audit.reason}”</span> : null}
                      <span className="observation-card__meta">{audit.byActor?.name ?? t('ops.audit.system')} · {when(audit.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        ) : null}
      </PageBody>
    </div>
  );
}

/** A recovery action that asks why before it runs; the reason goes on the ops audit. */
function ReasonAction({
  labelKey,
  mutation,
  field,
  variables,
}: {
  labelKey: PlainMessageKey;
  mutation: typeof OPS_SYNC_DEAD_LETTER_CLEAR_MUTATION;
  field: 'opsSyncDeadLetterClear' | 'opsInboundReplay';
  variables: Record<string, unknown>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [run, state] = useMutation<Record<string, MutationResult>>(mutation, { refetchQueries: REFETCH });
  const label = t(labelKey);

  async function submit() {
    setError(null);
    try {
      const result = (await run({ variables: { ...variables, reason: reason.trim() } })).data?.[field];
      if (!result?.success) {
        setError(result?.message ?? t('ops.action.failed', { action: label.toLowerCase() }));
        return;
      }
      setOpen(false);
      setReason('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('ops.action.failed', { action: label.toLowerCase() }));
    }
  }

  if (!open) {
    return <button type="button" className="ui-action" onClick={() => setOpen(true)}>{label}</button>;
  }
  return (
    <div className="request-actions">
      <input aria-label={t('ops.reason.aria', { label })} placeholder={t('ops.reason.placeholder')} value={reason} onChange={(event) => setReason(event.target.value)} />
      <button type="button" className="ui-action ui-action--accent" disabled={!reason.trim() || state?.loading} onClick={() => void submit()}>
        {label}
      </button>
      <button type="button" className="ui-action" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
      {error ? <InlineError>{error}</InlineError> : null}
    </div>
  );
}

function parseEventTypes(text: string): string[] {
  return text.split(/[\s,]+/).map((part) => part.trim()).filter(Boolean);
}

function WebhookCreateForm() {
  const t = useT();
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [team, setTeam] = useState('');
  const [eventTypes, setEventTypes] = useState('');
  const [agent, setAgent] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [run, state] = useMutation<{ webhookCreate: MutationResult & { secret: string | null } }>(WEBHOOK_CREATE_MUTATION, { refetchQueries: REFETCH });

  async function submit() {
    setError(null);
    setSecret(null);
    try {
      const result = (
        await run({
          variables: {
            input: {
              url: url.trim(),
              label: label.trim() || null,
              team: team.trim() || null,
              eventTypes: parseEventTypes(eventTypes),
              agent: agent.trim() || null,
            },
          },
        })
      ).data?.webhookCreate;
      if (!result?.success) {
        setError(result?.message ?? t('ops.webhook.addFailed'));
        return;
      }
      setSecret(result.secret);
      setUrl('');
      setLabel('');
      setEventTypes('');
      setAgent('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('ops.webhook.addFailed'));
    }
  }

  return (
    <div className="request-actions" aria-label={t('ops.webhook.formLabel')}>
      <input aria-label={t('ops.webhook.urlAria')} placeholder={t('ops.webhook.urlPlaceholder')} value={url} onChange={(event) => setUrl(event.target.value)} />
      <input aria-label={t('ops.webhook.labelAria')} placeholder={t('ops.webhook.labelPlaceholder')} value={label} onChange={(event) => setLabel(event.target.value)} />
      <input aria-label={t('ops.webhook.teamAria')} placeholder={t('ops.webhook.teamPlaceholder')} value={team} onChange={(event) => setTeam(event.target.value)} />
      <input aria-label={t('ops.webhook.agentAria')} placeholder={t('ops.webhook.agentPlaceholder')} value={agent} onChange={(event) => setAgent(event.target.value)} />
      <input
        aria-label={t('ops.webhook.eventsAria')}
        placeholder={t('ops.webhook.eventsPlaceholder')}
        value={eventTypes}
        onChange={(event) => setEventTypes(event.target.value)}
      />
      <button type="button" className="ui-action ui-action--accent" disabled={!url.trim() || state?.loading} onClick={() => void submit()}>
        {t('ops.webhook.add')}
      </button>
      {secret ? <SecretOnce secret={secret} /> : null}
      {error ? <InlineError>{error}</InlineError> : null}
    </div>
  );
}

function SecretOnce({ secret }: { secret: string }) {
  const t = useT();
  return (
    <p role="status" className="ops-secret">
      {t('ops.webhook.secret')} <code>{secret}</code>
    </p>
  );
}

function WebhookRow({ webhook }: { webhook: OpsWebhook }) {
  const t = useT();
  const [events, setEvents] = useState(webhook.eventTypes.join(', '));
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [runUpdate, updateState] = useMutation<{ webhookUpdate: MutationResult }>(WEBHOOK_UPDATE_MUTATION, { refetchQueries: REFETCH });
  const [runRotate] = useMutation<{ webhookRotateSecret: MutationResult & { secret: string | null } }>(WEBHOOK_ROTATE_SECRET_MUTATION, {
    refetchQueries: REFETCH,
  });
  const [runDelete] = useMutation<{ webhookDelete: MutationResult }>(WEBHOOK_DELETE_MUTATION, { refetchQueries: REFETCH });

  async function attempt(action: () => Promise<MutationResult | undefined>, fallback: string) {
    setError(null);
    try {
      const result = await action();
      if (!result?.success) setError(result?.message ?? fallback);
      return result;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : fallback);
      return undefined;
    }
  }

  const update = (input: Record<string, unknown>) =>
    attempt(async () => (await runUpdate({ variables: { id: webhook.id, input } })).data?.webhookUpdate, t('ops.webhook.updateFailed'));

  return (
    <li className="observation-card" aria-label={t('ops.webhook.rowLabel', { label: webhook.label ?? webhook.url })}>
      <span>{webhook.label ?? t('ops.webhook.unlabelled')}</span>
      <span className="mono">{webhook.url}</span>
      <span>{webhook.teamId ? t('ops.webhook.oneTeam') : t('ops.webhook.allTeams')}</span>
      {webhook.actorId ? <span>{t('ops.webhook.pushChannel', { handle: webhook.actorHandle ?? webhook.actorId })}</span> : null}
      <span className={webhook.enabled ? undefined : 'ops__disabled'}>
        {webhook.enabled
          ? t('ops.webhook.enabled')
          : webhook.consecutiveFailures
            ? t('ops.webhook.disabledAfter', { count: webhook.consecutiveFailures })
            : t('ops.webhook.disabled')}
      </span>
      <div className="request-actions">
        <input aria-label={t('ops.webhook.eventsFor', { url: webhook.url })} placeholder={t('ops.webhook.allEvents')} value={events} onChange={(event) => setEvents(event.target.value)} />
        <button type="button" className="ui-action" disabled={updateState?.loading} onClick={() => void update({ eventTypes: parseEventTypes(events) })}>
          {t('ops.webhook.saveEvents')}
        </button>
        <button type="button" className="ui-action" onClick={() => void update({ enabled: !webhook.enabled })}>
          {webhook.enabled ? t('ops.webhook.disable') : t('ops.webhook.enable')}
        </button>
        <button
          type="button"
          className="ui-action"
          onClick={() =>
            void attempt(async () => {
              const result = (await runRotate({ variables: { id: webhook.id } })).data?.webhookRotateSecret;
              if (result?.success) setSecret(result.secret);
              return result;
            }, t('ops.webhook.rotateFailed'))
          }
        >
          {t('ops.webhook.rotateSecret')}
        </button>
        <button
          type="button"
          className="ui-action"
          onClick={() => {
            if (!window.confirm(t('ops.webhook.deleteConfirm', { url: webhook.url }))) return;
            void attempt(async () => (await runDelete({ variables: { id: webhook.id } })).data?.webhookDelete, t('ops.webhook.deleteFailed'));
          }}
        >
          {t('ops.webhook.delete')}
        </button>
      </div>
      {secret ? <SecretOnce secret={secret} /> : null}
      {error ? <InlineError>{error}</InlineError> : null}
    </li>
  );
}

const ANOMALY_HELP: Record<string, PlainMessageKey> = {
  'no-identifier': 'ops.anomaly.noIdentifier',
  'unknown-identifier': 'ops.anomaly.unknownIdentifier',
  'team-mismatch': 'ops.anomaly.teamMismatch',
  'project-mismatch': 'ops.anomaly.projectMismatch',
  'no-evidence': 'ops.anomaly.noEvidence',
};

function TraceabilityAudit() {
  const t = useT();
  const [days, setDays] = useState(7);
  const [runAudit, { data, loading, error }] = useLazyQuery<TraceabilityAuditData, { days: number }>(TRACEABILITY_AUDIT_QUERY, {
    fetchPolicy: 'network-only',
  });
  const audit = data?.traceabilityAudit;

  return (
    <div>
      <div className="request-actions">
        <label>
          {t('ops.trace.mergedInLast')}{' '}
          <input
            aria-label={t('ops.trace.daysAria')}
            type="number"
            min={1}
            max={90}
            value={days}
            onChange={(event) => setDays(Math.min(90, Math.max(1, Number(event.target.value) || 1)))}
          />{' '}
          {t('ops.trace.days')}
        </label>
        <button type="button" className="ui-action ui-action--accent" disabled={loading} onClick={() => void runAudit({ variables: { days } })}>
          {t('ops.trace.run')}
        </button>
      </div>
      {error ? <InlineError>{loadErrorMessage(error)}</InlineError> : null}
      {audit ? (
        <>
          <p role="status">
            {t('ops.trace.summary', { count: audit.scannedPrCount, days: audit.days, anomalies: audit.anomalies.length })}
          </p>
          {audit.repoErrors.map((repoError) => (
            <InlineError key={repoError.repository} role="none">
              {t('ops.trace.repoError', { repository: repoError.repository, message: repoError.message })}
            </InlineError>
          ))}
          <ul className="work-context__timeline" aria-label={t('ops.trace.anomaliesLabel')}>
            {audit.anomalies.map((anomaly) => (
              <li key={`${anomaly.repository}#${anomaly.prNumber}-${anomaly.reason}`} className="observation-card">
                <span className="mono">{anomaly.reason}</span>
                <a href={anomaly.prUrl} target="_blank" rel="noreferrer">
                  {anomaly.repository}#{anomaly.prNumber}
                </a>
                <span>{anomaly.prTitle}</span>
                {anomaly.identifier ? <Link to={`/work/${anomaly.identifier}`}>{anomaly.identifier}</Link> : null}
                <span className="observation-card__meta">{ANOMALY_HELP[anomaly.reason] ? t(ANOMALY_HELP[anomaly.reason]!) : ''}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

const BATCH_STATUS_LABEL: Record<string, PlainMessageKey> = {
  PENDING: 'ops.batches.status.pending',
  DRY_RUN: 'ops.batches.status.dryRun',
  APPLIED: 'ops.batches.status.applied',
  ROLLED_BACK: 'ops.batches.status.rolledBack',
  FAILED: 'ops.batches.status.failed',
};

function formatBatchSummary(summary: Record<string, unknown> | null, t: Translate): string {
  if (!summary) return '—';
  const counts = summary.counts as Record<string, unknown> | undefined;
  const created = typeof counts?.issuesCreated === 'number' ? counts.issuesCreated : null;
  const updated = typeof counts?.issuesUpdated === 'number' ? counts.issuesUpdated : null;
  const warnings = Array.isArray(summary.warnings) ? summary.warnings.length : 0;
  const parts: string[] = [];
  if (created !== null) parts.push(t('ops.batches.summary.created', { count: created }));
  if (updated !== null && updated > 0) parts.push(t('ops.batches.summary.updated', { count: updated }));
  if (warnings > 0) parts.push(t('ops.batches.summary.warnings', { count: warnings }));
  return parts.length > 0 ? parts.join(' · ') : t('ops.batches.summary.recorded');
}

function ImportBatchesSection() {
  const t = useT();
  const { data, loading, error, refetch } = useQuery<ImportBatchesData>(IMPORT_BATCHES_QUERY, {
    variables: { limit: 30 },
    fetchPolicy: 'network-only',
  });
  const [runRollback, { loading: rollingBack }] = useMutation<
    { importBatchRollback: MutationResult },
    { batchId: string }
  >(IMPORT_BATCH_ROLLBACK_MUTATION);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  if (loading && !data) return <LoadingState>{t('ops.batches.loading')}</LoadingState>;
  if (error) return <InlineError>{loadErrorMessage(error)}</InlineError>;

  const batches = data?.importBatches ?? [];
  if (batches.length === 0) {
    return <EmptyState size="inline" title={t('ops.batches.empty')} />;
  }

  async function handleRollback(batchId: string) {
    setActionError(null);
    setActionMessage(null);
    try {
      const result = (await runRollback({ variables: { batchId } })).data?.importBatchRollback;
      if (result?.success) {
        setActionMessage(result.message ?? t('ops.batches.rolledBack'));
        await refetch();
      } else {
        setActionError(result?.message ?? t('ops.batches.rollbackFailed'));
      }
    } catch (err) {
      setActionError(loadErrorMessage(err) ?? t('ops.batches.rollbackFailed'));
    }
  }

  return (
    <div>
      {actionError ? <InlineError>{actionError}</InlineError> : null}
      {actionMessage ? <p role="status">{actionMessage}</p> : null}
      <table className="ops-table" aria-label={t('ops.batches.tableLabel')}>
        <thead>
          <tr>
            <th>{t('ops.batches.sourceOrigin')}</th>
            <th>{t('ops.batches.team')}</th>
            <th>{t('ops.batches.status')}</th>
            <th>{t('ops.batches.summary')}</th>
            <th>{t('ops.batches.created')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {batches.map((batch) => (
            <tr key={batch.id}>
              <td className="mono">{batch.sourceOrigin}</td>
              <td className="mono">{batch.targetTeamKey}</td>
              <td>{BATCH_STATUS_LABEL[batch.status] ? t(BATCH_STATUS_LABEL[batch.status]!) : batch.status}</td>
              <td>{formatBatchSummary(batch.summary, t)}</td>
              <td>{when(batch.createdAt)}</td>
              <td>
                {batch.status === 'APPLIED' ? (
                  <Btn
                    variant="subtle"
                    size="sm"
                    disabled={rollingBack}
                    onClick={() => void handleRollback(batch.id)}
                  >
                    {t('ops.batches.rollback')}
                  </Btn>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
