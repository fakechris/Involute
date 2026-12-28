import { useState } from 'react';
import { useMutation } from '@apollo/client/react';
import { mergeRequestUrl, resolveCodeHostIdentity } from '@lumenopen/involute-shared';

import { EVIDENCE_RETRACT_MUTATION } from '../work/queries';
import type { WorkEvidenceSummary, WorkRunSummary } from '../work/types';
import { InlineError } from './status';
import { useT } from '../i18n';
import type { Translate } from '../i18n';
import { useDraft } from '../lib/drafts';
import { changeErrorMessage } from '../lib/load-errors';

/**
 * What a reviewer needs before accepting (INV-790): what each run was bound to
 * — commit, pull request, and whether the contract changed since — and what
 * the server observed about each piece of evidence.
 */
export function RunBinding({
  run,
  contractDigest,
  repositoryProvider,
  repositoryHost,
}: {
  run: WorkRunSummary;
  contractDigest?: string | null;
  /** Code host identity of the work (INV-3494); absent means GitHub on github.com. */
  repositoryProvider?: string | null | undefined;
  repositoryHost?: string | null | undefined;
}) {
  const t = useT();
  const identity = run.repository
    ? resolveCodeHostIdentity({ repository: run.repository, repositoryProvider, repositoryHost })
    : null;
  const prUrl = identity && run.pullRequestNumber ? mergeRequestUrl(identity, run.pullRequestNumber) : null;
  const prLabel = identity?.provider === 'gitlab' ? `MR !${run.pullRequestNumber}` : `PR #${run.pullRequestNumber}`;
  const stale = Boolean(run.contractRevision && contractDigest && run.contractRevision !== contractDigest);
  return (
    <span className="review-binding">
      {run.executionId ? <span className="mono">{t('delivery.evidence.execution', { id: run.executionId })}</span> : null}
      {run.executionRevokedAt ? <span>{t('delivery.evidence.executionEnded')}</span> : null}
      {run.commitSha ? (
        <span className="mono" title={run.commitSha}>
          {t('delivery.evidence.commit', { sha: run.commitSha.slice(0, 7) })}
        </span>
      ) : run.noCommitReason ? (
        <span className="observation-card__meta" title={run.noCommitReason}>
          {t('delivery.evidence.noCommit', { reason: run.noCommitReason })}
        </span>
      ) : (
        <span className="observation-card__meta">{t('delivery.evidence.noCommitBound')}</span>
      )}
      {prUrl ? (
        <a href={prUrl} target="_blank" rel="noreferrer">
          {prLabel}
        </a>
      ) : null}
      {run.contractRevision ? (
        stale ? (
          <span className="review-binding__stale" title={t('delivery.evidence.contractChangedTitle')}>
            {t('delivery.evidence.contractChanged')}
          </span>
        ) : (
          <span className="observation-card__meta">{t('delivery.evidence.currentContract')}</span>
        )
      ) : null}
    </span>
  );
}

const STATUS_CLASS: Record<string, string> = {
  VERIFIED: 'review-verification--ok',
  FAILED: 'review-verification--bad',
  STALE: 'review-verification--warn',
};

/** The verification states the server records, by the name it stores. */
function statusText(status: string, t: Translate): string {
  if (status === 'VERIFIED') return t('delivery.evidence.status.verified');
  if (status === 'FAILED') return t('delivery.evidence.status.failed');
  if (status === 'STALE') return t('delivery.evidence.status.stale');
  return status.toLowerCase();
}

export function EvidenceVerificationStatus({ evidence }: { evidence: WorkEvidenceSummary }) {
  const t = useT();
  // The server lists verifications newest first.
  const latest = (evidence.verifications ?? [])[0];
  if (!latest) return <span className="observation-card__meta">{t('delivery.evidence.notVerified')}</span>;
  const observedAt = new Date(latest.observedAt).toLocaleString();
  return (
    <span
      className={`review-verification ${STATUS_CLASS[latest.status] ?? ''}`}
      title={`${t('delivery.evidence.checked', { date: observedAt })}${latest.failureCode ? t('delivery.evidence.failureCodeTitle', { code: latest.failureCode }) : ''}`}
    >
      {statusText(latest.status, t)}
      {latest.failureCode ? t('delivery.evidence.failureCode', { code: latest.failureCode }) : ''} · {t('delivery.evidence.checkedAt', { date: observedAt })}
    </span>
  );
}

/** A person marks evidence as wrongly attached, with a reason (evidenceRetract, INV-598). */
export function RetractEvidence({ evidence, onRetracted }: { evidence: WorkEvidenceSummary; onRetracted: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useDraft(`evidence:${evidence.id}`, '');
  const [error, setError] = useState<string | null>(null);
  const [runRetract, state] = useMutation<
    { evidenceRetract: { success: boolean; message?: string | null } },
    { input: { evidenceId: string; reason: string } }
  >(EVIDENCE_RETRACT_MUTATION);

  if (evidence.retractedAt) return null;
  if (!open) {
    return (
      <button type="button" className="ui-action" aria-label={t('delivery.evidence.retractAria', { url: evidence.url })} onClick={() => setOpen(true)}>
        {t('delivery.evidence.retract')}
      </button>
    );
  }

  async function submit() {
    setError(null);
    try {
      const result = await runRetract({ variables: { input: { evidenceId: evidence.id, reason: reason.trim() } } });
      if (!result.data?.evidenceRetract.success) {
        setError(result.data?.evidenceRetract.message ?? t('delivery.evidence.retractFailed'));
        return;
      }
    } catch (failure) {
      setError(changeErrorMessage(failure, t('delivery.evidence.retractFailed')));
      return;
    }
    setReason('');
    setOpen(false);
    onRetracted();
  }

  return (
    <span className="review-retract">
      <input
        aria-label={t('delivery.evidence.whyAria', { url: evidence.url })}
        placeholder={t('delivery.evidence.whyPlaceholder')}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <button type="button" className="ui-action ui-action--accent" disabled={!reason.trim() || state?.loading} onClick={() => void submit()}>
        {t('delivery.evidence.confirmRetract')}
      </button>
      <button type="button" className="ui-action" onClick={() => setOpen(false)}>
        {t('common.cancel')}
      </button>
      {error ? (
        <InlineError>
          {error}
        </InlineError>
      ) : null}
    </span>
  );
}
