import { useMutation } from '@apollo/client/react';
import { useState } from 'react';

import { CONTRACT_AMENDMENT_ACCEPT_MUTATION, CONTRACT_AMENDMENT_REJECT_MUTATION } from '../board/queries';
import type { ContractAmendmentSummary } from '../board/types';
import { useT, type PlainMessageKey } from '../i18n';
import { readDraft, useDraft } from '../lib/drafts';
import { changeErrorMessage } from '../lib/load-errors';
import { recordFinalDecision } from '../undo/status-undo';

type AmendedField = ContractAmendmentSummary['changes'][number]['field'];

export const FIELD_LABEL_KEYS: Record<AmendedField, PlainMessageKey> = {
  acceptance: 'issue.contract.acceptance',
  constraints: 'issue.contract.constraints',
  outcome: 'issue.contract.outcome',
  scope: 'issue.contract.scope',
  verification: 'issue.contract.verification',
};

type Decision = { success: boolean; message?: string | null };

/**
 * Accept / reject for an agent's proposed contract change (INV-869). Each
 * returns why the server refused, or null after it succeeded and `refresh` ran.
 */
export function useContractAmendmentDecisions(refresh: () => Promise<unknown>) {
  const t = useT();
  const [runAccept] = useMutation<{ contractAmendmentAccept: Decision }, { input: { amendmentId: string; note?: string | null } }>(
    CONTRACT_AMENDMENT_ACCEPT_MUTATION,
    { refetchQueries: ['WaitingDecisions'] },
  );
  const [runReject] = useMutation<{ contractAmendmentReject: Decision }, { input: { amendmentId: string; note: string } }>(
    CONTRACT_AMENDMENT_REJECT_MUTATION,
    { refetchQueries: ['WaitingDecisions'] },
  );

  async function decide(run: () => Promise<Decision | undefined>, done: PlainMessageKey): Promise<string | null> {
    try {
      const result = await run();
      if (!result?.success) return result?.message ?? t('issue.amendment.decisionFailed');
      recordFinalDecision(t(done));
      await refresh();
      return null;
    } catch (failure) {
      return changeErrorMessage(failure, t('issue.amendment.decisionFailed'));
    }
  }

  return {
    accept: (amendmentId: string) =>
      decide(async () => (await runAccept({ variables: { input: { amendmentId } } })).data?.contractAmendmentAccept, 'issue.amendment.approved'),
    reject: (amendmentId: string, note: string) =>
      decide(async () => (await runReject({ variables: { input: { amendmentId, note } } })).data?.contractAmendmentReject, 'issue.amendment.declined'),
  };
}


/**
 * An agent's proposed change to the committed contract (INV-869): what each
 * field says now and would say, why, and two buttons. Accepting applies it as
 * the person's own edit; rejecting needs a note the agent will read.
 */
export function ContractAmendmentPanel({
  amendment,
  onAccept,
  onReject,
}: {
  amendment: ContractAmendmentSummary;
  onAccept: (id: string) => Promise<string | null>;
  onReject: (id: string, note: string) => Promise<string | null>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(() => Boolean(readDraft(`amendment:${amendment.id}`, '')));
  const [note, setNote] = useDraft(`amendment:${amendment.id}`, '');
  const [error, setError] = useState<string | null>(null);
  const proposer = amendment.proposedBy.name ?? amendment.proposedBy.email ?? t('issue.amendment.anAgent');
  const labelOf = (field: AmendedField): string => {
    const key = FIELD_LABEL_KEYS[field];
    return key ? t(key) : field;
  };

  async function decide(run: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    const refused = await run();
    setBusy(false);
    if (refused) setError(refused);
    else setNote('');
  }

  return (
    <div role="region" aria-label={t('issue.amendment.region')} className="contract-amendment" style={{ marginTop: 8, padding: 10, border: '1px solid var(--border)', borderRadius: 'var(--r-2)', background: 'var(--bg-hover)' }}>
      <p style={{ margin: 0, fontWeight: 600 }}>{t('issue.amendment.proposal', { proposer })}</p>
      {amendment.proposedByClaimant ? (
        <p className="issue-panel__inline-hint" style={{ margin: '4px 0 0' }}>
          {t('issue.amendment.claimant', { proposer })}
        </p>
      ) : null}
      <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>
        <span style={{ color: 'var(--fg-muted)' }}>{t('issue.amendment.reasonLabel')}</span>
        {amendment.reason}
      </p>
      <dl className="observation-contract observation-contract--stack" style={{ margin: '8px 0 0' }}>
        {amendment.changes.map((change) => (
          <div key={change.field} className="observation-contract__item">
            <dt>{labelOf(change.field)}</dt>
            <dd style={{ whiteSpace: 'pre-wrap' }}>
              <del aria-label={t('issue.amendment.beforeAria', { field: labelOf(change.field) })}>{change.before ?? '—'}</del>
              <br />
              <ins aria-label={t('issue.amendment.afterAria', { field: labelOf(change.field) })}>{change.after ?? t('issue.amendment.cleared')}</ins>
            </dd>
          </div>
        ))}
      </dl>
      {amendment.stale ? (
        <p role="status" className="issue-panel__inline-hint" style={{ margin: '6px 0 0' }}>
          {t('issue.amendment.stale')}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="issue-panel__inline-hint" style={{ margin: '6px 0 0', color: 'var(--danger)' }}>
          {error}
        </p>
      ) : null}
      <p className="issue-panel__inline-hint" style={{ margin: '6px 0 0' }}>{t('issue.amendment.stands')}</p>
      {rejecting ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
          <label className="observation-field">
            <span>{t('issue.amendment.rejectReason')}</span>
            <textarea aria-label={t('issue.amendment.rejectNoteAria')} rows={2} value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} />
          </label>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="ui-action ui-action--accent"
              disabled={busy || !note.trim()}
              onClick={() => void decide(() => onReject(amendment.id, note.trim()))}
            >
              {t('issue.amendment.declineChange')}
            </button>
            <button type="button" className="ui-action ui-action--subtle" disabled={busy} onClick={() => setRejecting(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <button
            type="button"
            className="ui-action ui-action--accent"
            disabled={busy || amendment.stale}
            onClick={() => void decide(() => onAccept(amendment.id))}
          >
            {t('issue.amendment.approveChange')}
          </button>
          <button type="button" className="ui-action ui-action--subtle" disabled={busy} onClick={() => setRejecting(true)}>
            {t('issue.amendment.decline')}
          </button>
        </div>
      )}
    </div>
  );
}
