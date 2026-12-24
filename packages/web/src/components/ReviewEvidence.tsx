import { useState } from 'react';
import { useMutation } from '@apollo/client/react';
import { mergeRequestUrl, resolveCodeHostIdentity } from '@lumenopen/involute-shared';

import { EVIDENCE_RETRACT_MUTATION } from '../work/queries';
import type { WorkEvidenceSummary, WorkRunSummary } from '../work/types';
import { InlineError } from './status';
import { formatDateTime, useT, type PlainMessageKey } from '../i18n';
import { failureText, refusal, type Failure } from '../lib/failure';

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
  const prLabel = identity && run.pullRequestNumber
    ? identity.provider === 'gitlab'
      ? t('review.binding.mr', { number: run.pullRequestNumber })
      : t('review.binding.pr', { number: run.pullRequestNumber })
    : null;
  const stale = Boolean(run.contractRevision && contractDigest && run.contractRevision !== contractDigest);
  return (
    <span className="review-binding">
      {run.executionId ? <span className="mono">{t('review.binding.execution', { id: run.executionId })}</span> : null}
      {run.executionRevokedAt ? <span>{t('review.binding.executionEnded')}</span> : null}
      {run.commitSha ? (
        <span className="mono" title={run.commitSha}>
          {t('review.binding.commit', { sha: run.commitSha.slice(0, 7) })}
        </span>
      ) : run.noCommitReason ? (
        <span className="observation-card__meta" title={run.noCommitReason}>
          {t('review.binding.noCommit', { reason: run.noCommitReason })}
        </span>
      ) : (
        <span className="observation-card__meta">{t('review.binding.noCommitBound')}</span>
      )}
      {prUrl && prLabel ? (
        <a href={prUrl} target="_blank" rel="noreferrer">
          {prLabel}
        </a>
      ) : null}
      {run.contractRevision ? (
        stale ? (
          <span className="review-binding__stale" title={t('review.binding.staleTitle')}>
            {t('review.binding.stale')}
          </span>
        ) : (
          <span className="observation-card__meta">{t('review.binding.current')}</span>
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

const STATUS_MESSAGE: Record<string, PlainMessageKey> = {
  VERIFIED: 'review.verification.verified',
  FAILED: 'review.verification.failed',
  STALE: 'review.verification.stale',
};

export function EvidenceVerificationStatus({ evidence }: { evidence: WorkEvidenceSummary }) {
  const t = useT();
  // The server lists verifications newest first.
  const latest = (evidence.verifications ?? [])[0];
  if (!latest) return <span className="observation-card__meta">{t('review.verification.notVerified')}</span>;
  const statusKey = STATUS_MESSAGE[latest.status];
  const checked = t('review.verification.checked', { date: formatDateTime(latest.observedAt) });
  return (
    <span
      className={`review-verification ${STATUS_CLASS[latest.status] ?? ''}`}
      title={`${checked}${latest.failureCode ? ` — ${latest.failureCode}` : ''}`}
    >
      {statusKey ? t(statusKey) : latest.status.toLowerCase()}
      {latest.failureCode ? ` · ${latest.failureCode}` : ''} · {checked}
    </span>
  );
}

/** A person marks evidence as wrongly attached, with a reason (evidenceRetract, INV-598). */
export function RetractEvidence({ evidence, onRetracted }: { evidence: WorkEvidenceSummary; onRetracted: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<Failure | null>(null);
  const [runRetract, state] = useMutation<
    { evidenceRetract: { success: boolean; message?: string | null } },
    { input: { evidenceId: string; reason: string } }
  >(EVIDENCE_RETRACT_MUTATION);

  if (evidence.retractedAt) return null;
  if (!open) {
    return (
      <button type="button" className="ui-action" aria-label={`${t('review.retract.evidence')} ${evidence.url}`} onClick={() => setOpen(true)}>
        {t('review.retract.action')}
      </button>
    );
  }

  async function submit() {
    setError(null);
    try {
      const result = await runRetract({ variables: { input: { evidenceId: evidence.id, reason: reason.trim() } } });
      if (!result.data?.evidenceRetract.success) {
        setError(refusal(result.data?.evidenceRetract.message, 'review.retract.failed'));
        return;
      }
    } catch {
      setError({ key: 'review.retract.failed' });
      return;
    }
    setOpen(false);
    onRetracted();
  }

  return (
    <span className="review-retract">
      <input
        aria-label={t('review.retract.reasonLabel', { url: evidence.url })}
        placeholder={t('review.retract.placeholder')}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <button type="button" className="ui-action ui-action--accent" disabled={!reason.trim() || state?.loading} onClick={() => void submit()}>
        {t('review.retract.confirm')}
      </button>
      <button type="button" className="ui-action" onClick={() => setOpen(false)}>
        {t('common.cancel')}
      </button>
      {error ? (
        <InlineError>
          {failureText(error)}
        </InlineError>
      ) : null}
    </span>
  );
}
