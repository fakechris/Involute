import { useState } from 'react';
import { useMutation } from '@apollo/client/react';

import { WORK_CLAIM_RELEASE_MUTATION } from '../board/queries';
import { Message, useT, type PlainMessageKey } from '../i18n';
import { changeErrorMessage } from '../lib/load-errors';
import { InlineError } from './status';

/** Why a release did not go through: the server's own words, or a message the app names by key. */
type Failure = { key: PlainMessageKey } | { text: string };

export interface ClaimSummary {
  leaseUntil: string;
  executionId?: string | null;
  actor: { id: string; name?: string | null; email?: string | null };
}

/**
 * Who holds the work and until when, and — for a person — "Release claim"
 * with a reason (INV-789), so stuck work can be taken back before the lease
 * runs out. The holder and its owner are told; open runs are closed.
 */
export function ClaimControl({ workId, claim }: { workId: string; claim: ClaimSummary | null | undefined }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<Failure | null>(null);
  const [runRelease, state] = useMutation<
    { workClaimRelease: { success: boolean; message?: string | null } },
    { workId: string; reason: string }
  >(WORK_CLAIM_RELEASE_MUTATION, { refetchQueries: ['BoardPage', 'IssuePage', 'WorkContextPage'] });

  if (!claim) return <span className="claim-control__none">{t('issue.claim.unclaimed')}</span>;
  const holder = claim.actor.name ?? claim.actor.email ?? t('issue.claim.someone');

  async function release() {
    setError(null);
    try {
      const result = await runRelease({ variables: { workId, reason: reason.trim() } });
      if (!result.data?.workClaimRelease.success) {
        const message = result.data?.workClaimRelease.message;
        setError(message ? { text: message } : { key: 'issue.claim.releaseFailed' });
        return;
      }
      setOpen(false);
      setReason('');
    } catch (failure) {
      setError({ text: changeErrorMessage(failure, t('issue.claim.releaseFailed')) });
    }
  }

  return (
    <span className="claim-control">
      <span>
        <Message
          id="issue.claim.claimedBy"
          values={{ holder: <strong>{holder}</strong>, time: new Date(claim.leaseUntil).toLocaleString() }}
        />
      </span>
      {claim.executionId ? <span>{t('issue.claim.execution', { id: claim.executionId })}</span> : null}
      {open ? (
        <span className="review-retract">
          <input
            aria-label={t('issue.claim.releaseAria')}
            placeholder={t('issue.claim.releasePlaceholder')}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <button type="button" className="ui-action ui-action--accent" disabled={!reason.trim() || state?.loading} onClick={() => void release()}>
            {t('issue.claim.release')}
          </button>
          <button type="button" className="ui-action" onClick={() => setOpen(false)}>
            {t('common.cancel')}
          </button>
        </span>
      ) : (
        <button type="button" className="ui-action" onClick={() => setOpen(true)}>
          {t('issue.claim.releaseClaim')}
        </button>
      )}
      {error ? (
        <InlineError>
          {'key' in error ? t(error.key) : error.text}
        </InlineError>
      ) : null}
    </span>
  );
}
