import { gql } from '@apollo/client';
import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuthenticationFailure } from '../lib/apollo';
import { loadErrorMessage } from '../lib/load-errors';
import { Select } from './controls';
import { useT } from '../i18n';
import type { Translate } from '../i18n';
const CONTEXT = gql`query ExecutorPanel($id: String!) { executorContextJson(id: $id) }`;
const UPDATE = gql`mutation ExecutorAction($workId: String!, $operation: String!, $detailsJson: String) { executorUpdate(workId: $workId, operation: $operation, detailsJson: $detailsJson) { success message resultJson } }`;
type Receipt = { id: string; final?: boolean; generation: number; payload: { commitSha: string; pullRequestNumber: number | null; mergedSha?: string | null; environment: string | null; deployedSha: string | null; health: string; behavior: string; evidenceUrls: string[] }; assessment: { versionMatches: boolean | null } | null };
type Effect = { id: string; generation: number; action: string; environment: string | null; commitSha: string; state: string; resolution?: { outcome: string; reason: string; evidenceUrl: string; observedSha?: string } | null };
type Dispatch = { id: string; workId: string; revision: number; generation: number; visibleState: string; executorActorId: string; checkpoint: string | null; feedback: string | null; receipts: Receipt[]; effects?: Effect[] };
type Context = { protocolVersion: number; viewerCanWrite: boolean; viewerCanReconcile?: boolean; dispatches: Dispatch[] };

/** The outcomes a reconciliation may record, by the name the protocol stores. */
function outcomeText(outcome: string, t: Translate): string {
  if (outcome === 'FAILED') return t('delivery.executor.outcome.failed');
  if (outcome === 'COMPLETED') return t('delivery.executor.outcome.completed');
  return outcome;
}

export function ExecutorPanel({ workId, canDispatch = false }: { workId: string; canDispatch?: boolean }) {
  const t = useT();
  // No polling while the session has ended (INV-2146): every request would be refused.
  const sessionEnded = useAuthenticationFailure();
  const { data, error, refetch } = useQuery<{ executorContextJson: string }>(CONTEXT, { variables: { id: workId }, pollInterval: sessionEnded ? 0 : 5000 });
  const [update, { loading }] = useMutation<{ executorUpdate: { success: boolean; message: string | null } }>(UPDATE);
  const [message, setMessage] = useState('');
  const [resolutions, setResolutions] = useState<Record<string, { outcome: string; reason: string; evidenceUrl: string; observedSha: string }>>({});
  let context: Context | null = null;
  try { if (data) context = JSON.parse(data.executorContextJson) as Context; } catch { /* explicit error below */ }
  if (error || data && (!context || context.protocolVersion !== 1 || !Array.isArray(context.dispatches))) return <p role="alert">{loadErrorMessage(error, t('delivery.executor.statusFailed'), t('delivery.executor.statusTitle'))}</p>;
  if (!context || !context.dispatches.length && !canDispatch) return null;
  async function act(operation: string, dispatch?: Dispatch, extra: Record<string, unknown> = {}) {
    try {
      const result = (await update({ variables: { workId: dispatch?.workId ?? workId, operation, detailsJson: JSON.stringify(dispatch ? { expectedRevision: dispatch.revision, generation: dispatch.generation, ...extra } : extra) } })).data?.executorUpdate;
      setMessage(result?.success ? t('delivery.executor.requestRecorded') : result?.message ?? t('delivery.executor.requestFailed'));
      await refetch();
    } catch (failure) { setMessage(String(failure)); }
  }
  return <section className="work-context__section"><h2>{t('delivery.executor.section')}</h2>
    <p>{t('delivery.executor.hint')}</p>
    {context.viewerCanWrite && canDispatch && !context.dispatches.length ? <button type="button" disabled={loading} onClick={() => void act('dispatch')}>{t('delivery.executor.dispatch')}</button> : null}
    {context.dispatches.map((dispatch) => <article key={dispatch.id} className="observation-card">
      <h3><Link to={`/work/${dispatch.workId}`}>{t('delivery.executor.implementation')}</Link> · {dispatch.visibleState} · {t('delivery.executor.attempt', { count: dispatch.generation })}</h3>
      <p>{t('delivery.executor.actor', { actor: dispatch.executorActorId })}</p>
      {dispatch.visibleState === 'UNKNOWN' ? <p role="status">{t('delivery.executor.unacknowledged')}</p> : null}
      {dispatch.feedback ? <p>{t('delivery.executor.requestedChanges', { feedback: dispatch.feedback })}</p> : null}
      {dispatch.checkpoint ? <p style={{ whiteSpace: 'pre-wrap' }}>{t('delivery.executor.checkpoint', { checkpoint: dispatch.checkpoint })}</p> : null}
      {context.viewerCanWrite && !['STOPPED', 'DELIVERED', 'EXHAUSTED'].includes(dispatch.visibleState) ? <button type="button" disabled={loading} onClick={() => void act('stop', dispatch)}>{t('delivery.executor.stop')}</button> : null}
      {context.viewerCanWrite && ['STOPPED', 'UNKNOWN'].includes(dispatch.visibleState) && !(dispatch.effects ?? []).some((effect) => effect.state === 'STARTED') ? <button type="button" disabled={loading} onClick={() => void act('recover', dispatch)}>{t('delivery.executor.recover')}</button> : null}
      {(dispatch.effects ?? []).filter((effect) => effect.state === 'STARTED' || effect.resolution).map((effect) => {
        const resolution = resolutions[effect.id] ?? { outcome: 'FAILED', reason: '', evidenceUrl: '', observedSha: '' };
        return <div key={effect.id}><h4>{t('delivery.executor.effect', { action: effect.action, environment: effect.environment ?? t('delivery.executor.repositoryEnvironment'), state: effect.state })}</h4>
          <p>{t('delivery.executor.requestedVersion', { sha: effect.commitSha })}</p>
          {effect.resolution ? <p>{t('delivery.executor.reconciled', { outcome: outcomeText(effect.resolution.outcome, t), reason: effect.resolution.reason })} · <a href={effect.resolution.evidenceUrl}>{t('delivery.executor.reconciliationEvidence')}</a></p> : null}
          {context.viewerCanReconcile && effect.state === 'STARTED' ? <details><summary>{t('delivery.executor.reconcileSummary')}</summary>
            <p>{t('delivery.executor.reconcileHint')}</p>
            <label>{t('delivery.executor.observedResult')}<Select value={resolution.outcome} onChange={(event) => setResolutions({ ...resolutions, [effect.id]: { ...resolution, outcome: event.target.value } })}><option value="FAILED">{t('delivery.executor.outcome.failed')}</option><option value="COMPLETED">{t('delivery.executor.outcome.completed')}</option></Select></label>
            <label>{t('delivery.executor.reconcileReason')}<textarea value={resolution.reason} onChange={(event) => setResolutions({ ...resolutions, [effect.id]: { ...resolution, reason: event.target.value } })} /></label>
            <label>{t('delivery.executor.evidenceUrl')}<input type="url" value={resolution.evidenceUrl} onChange={(event) => setResolutions({ ...resolutions, [effect.id]: { ...resolution, evidenceUrl: event.target.value } })} /></label>
            <label>{t('delivery.executor.observedSha')}<input value={resolution.observedSha} onChange={(event) => setResolutions({ ...resolutions, [effect.id]: { ...resolution, observedSha: event.target.value } })} /></label>
            <button type="button" disabled={loading || !resolution.reason.trim() || !resolution.evidenceUrl.trim()} onClick={() => void act('reconcile', dispatch, { effectId: effect.id, resolution: { outcome: resolution.outcome, reason: resolution.reason, evidenceUrl: resolution.evidenceUrl, ...(resolution.observedSha ? { observedSha: resolution.observedSha } : {}) } })}>{t('delivery.executor.recordReconciliation')}</button>
          </details> : null}
        </div>;
      })}
      {dispatch.receipts.map((receipt) => !receipt.assessment ? <p key={receipt.id} role="alert">{t('delivery.executor.receiptUnreadable', { id: receipt.id })}</p> : <div key={receipt.id}><h4>{receipt.final === false ? t('delivery.executor.effectObservation') : t('delivery.executor.deliveryReceipt')} · {t('delivery.executor.attempt', { count: receipt.generation })}</h4>
        <p>{t('delivery.executor.pr', { number: receipt.payload.pullRequestNumber ?? t('delivery.executor.prNotReported') })} · {t('delivery.executor.prCommit', { sha: receipt.payload.commitSha })}</p>
        {receipt.payload.mergedSha ? <p>{t('delivery.executor.mergeCommit', { sha: receipt.payload.mergedSha })}</p> : null}
        <p>{t('delivery.executor.environment', { environment: receipt.payload.environment ?? t('delivery.executor.noDeployment') })} · {t('delivery.executor.deployedVersion', { sha: receipt.payload.deployedSha ?? t('delivery.executor.unknown') })}</p>
        {receipt.assessment.versionMatches === false ? <p role="alert">{t('delivery.executor.versionMismatch')}</p> : null}
        <p>{t('delivery.executor.health', { health: receipt.payload.health })} · {t('delivery.executor.behavior', { behavior: receipt.payload.behavior })}</p>
        {receipt.payload.evidenceUrls.map((url) => <p key={url}><a href={url} target="_blank" rel="noreferrer">{t('delivery.executor.viewEvidence')}</a></p>)}
      </div>)}
    </article>)}{message ? <p role="status">{message}</p> : null}
  </section>;
}
