import { useMutation } from '@apollo/client/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { CONTRACT_AMENDMENT_ACCEPT_MUTATION, CONTRACT_AMENDMENT_REJECT_MUTATION } from '../board/queries';
import { formatDateTime, useT } from '../i18n';
import { dropSent, useDraft } from '../lib/drafts';
import { refusal } from '../lib/failure';
import { changeFailure } from '../lib/load-errors';
import { recordFinalDecision } from '../undo/status-undo';
import { FIELD_LABEL_KEYS } from './ContractAmendmentPanel';
import { TextArea } from './controls';
import { actorName, blockerWarnings, DecisionArticle, DecisionBar, DecisionComments, onOneLine, readAgain, useDecisionKeys, useDecisionWork, useFocusOnce, type DecisionProps } from './DecisionFrame';
import { MarkdownRenderer } from './MarkdownRenderer';
import { Btn } from './Primitives';
import { EmptyState, LoadingState } from './status';
import { useFailure } from './use-failure';
import { WorkReferenceText } from './WorkReference';

type Result = { success: boolean; message?: string | null };

/**
 * A change an agent wants to the committed contract, decided on one page
 * (INV-1092): the text now and the text proposed, why, and the comments.
 * Neither decision can be undone, so each asks for a second press.
 */
export function ContractChangeDecision({ item, outcome, nextLabel, onDecided, onNext, refresh, onRefused }: DecisionProps) {
  const t = useT();
  const about = useDecisionWork(item, refresh);
  const { listed, bundle, work, readOnly, loading, unread, outdated, failed, reload } = about;
  const waiting = bundle?.work.pendingContractAmendment?.id === item.subjectId ? bundle.work.pendingContractAmendment : null;
  // It is gone from the work once it is decided, and stays on screen with its result.
  const seen = useRef(waiting);
  if (waiting) seen.current = waiting;
  const change = waiting ?? (outcome ? seen.current : null);
  const who = change ? actorName(change.proposedBy) ?? t('issue.amendment.anAgent') : t('issue.amendment.anAgent');

  const [note, setNote] = useDraft(`amendment:${item.subjectId}`, '');
  const [declining, setDeclining] = useState(() => Boolean(note.trim()));
  const [armed, setArmed] = useState<'approve' | 'decline' | null>(null);
  // A first press was for what the page showed then.
  useEffect(() => setArmed(null), [work.revision]);
  const [needsNote, setNeedsNote] = useState(false);
  const [error, setError] = useFailure(listed.identifier, onRefused);
  const [pending, setPending] = useState<'approve' | 'decline' | null>(null);
  const { field: noteField, focusSoon } = useFocusOnce<HTMLTextAreaElement>();
  const [runAccept] = useMutation<{ contractAmendmentAccept: Result }, { input: { amendmentId: string } }>(CONTRACT_AMENDMENT_ACCEPT_MUTATION, { refetchQueries: ['WaitingDecisions'] });
  const [runReject] = useMutation<{ contractAmendmentReject: Result }, { input: { amendmentId: string; note: string } }>(CONTRACT_AMENDMENT_REJECT_MUTATION, { refetchQueries: ['WaitingDecisions'] });

  const decided = outcome !== null;
  // The contract moved since the proposal: the server refuses to apply it, and declining still closes it.
  const stale = change?.stale ?? !item.actions.includes('ACCEPT');
  const cannotDecide = readOnly || loading || unread || outdated || !change || decided || pending !== null;

  async function decide(decision: 'approve' | 'decline') {
    if (cannotDecide || (decision === 'approve' && stale)) return;
    setError(null);
    const said = note.trim();
    if (decision === 'decline' && !said) {
      setNeedsNote(true);
      focusSoon();
      return;
    }
    if (armed !== decision) {
      setArmed(decision);
      return;
    }
    setPending(decision);
    try {
      const result = decision === 'approve'
        ? (await runAccept({ variables: { input: { amendmentId: item.subjectId } } })).data?.contractAmendmentAccept
        : (await runReject({ variables: { input: { amendmentId: item.subjectId, note: said } } })).data?.contractAmendmentReject;
      if (!result?.success) {
        setError(refusal(result?.message, 'issue.amendment.decisionFailed'));
        return;
      }
      recordFinalDecision(t(decision === 'approve' ? 'issue.amendment.approved' : 'issue.amendment.declined'), { quiet: true });
      setNote(dropSent(note, ''));
      setDeclining(false);
      onDecided({
        badge: decision === 'approve' ? 'attention.item.approved' : 'attention.item.declined',
        title: (say) => say(decision === 'approve' ? 'attention.change.approved' : 'attention.change.declined'),
        detail: (say) => [say('review.finished.final'), decision === 'decline' ? say('review.finished.yourReason', { reason: onOneLine(said) }) : ''].filter(Boolean).join(' '),
        revision: work.revision,
        final: true,
        undoId: null,
      });
      readAgain(refresh);
    } catch (failure) {
      setError(changeFailure(failure, 'issue.amendment.decisionFailed'));
    } finally {
      setPending(null);
      setArmed(null);
    }
  }

  function openDecline() {
    if (cannotDecide) return;
    setArmed(null);
    setDeclining(true);
    focusSoon();
  }

  function closeDecline() {
    setDeclining(false);
    setNeedsNote(false);
    setArmed(null);
  }

  useDecisionKeys(item.id, { main: () => { if (!declining) void decide('approve'); }, other: openDecline });

  // Shown above already when it is what changes.
  const acceptance = change?.changes.some((entry) => entry.field === 'acceptance') ? '' : work.acceptance?.trim() ?? '';
  const warnings: Array<{ key: string; text: ReactNode }> = [
    ...(stale && !decided && !loading ? [{ key: 'stale', text: t('issue.amendment.stale') }] : []),
    ...(change?.proposedByClaimant ? [{ key: 'claimant', text: t('issue.amendment.claimant', { proposer: who }) }] : []),
    ...blockerWarnings(about, t),
  ];

  return (
    <DecisionArticle
      item={item}
      about={about}
      label={t('attention.change.label', { identifier: listed.identifier })}
      ask={t('attention.change.ask', { who })}
      warnings={warnings}
      onEscape={declining && !decided ? closeDecline : undefined}
      bar={(
        <DecisionBar
          label={t('attention.decision.yours')}
          outcome={outcome}
          nextLabel={nextLabel}
          onNext={onNext}
          readOnly={readOnly}
          error={error}
          onShowNewest={() => void reload().then(() => setError(null), () => undefined)}
          form={declining ? (
            <div className="finished-review__return">
              <label className="finished-review__reason">
                <span>{t('attention.change.whyDecline')}</span>
                <TextArea
                  ref={noteField}
                  rows={3}
                  value={note}
                  readOnly={pending !== null}
                  aria-invalid={needsNote && !note.trim()}
                  onChange={(event) => { setNote(event.target.value); setNeedsNote(false); setArmed(null); }}
                  onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); if (!event.repeat) void decide('decline'); } }}
                />
              </label>
            </div>
          ) : null}
          loud={Boolean(armed) || needsNote}
          say={needsNote ? <strong>{t('review.finished.reasonFirst')}</strong>
            : armed ? <strong>{t('review.finished.pressAgain')}</strong>
            : (failed && unread) || outdated ? t('review.finished.sayUnread')
            : stale && !loading ? t('attention.change.sayStale')
            : t('issue.amendment.stands')}
          buttons={declining ? (
            <>
              <Btn size="md" variant="ghost" onClick={closeDecline}>{t('common.cancel')}</Btn>
              <Btn size="md" variant="accent" disabled={cannotDecide} onClick={() => void decide('decline')}>
                {pending === 'decline' ? t('candidates.card.declining') : t('issue.amendment.declineChange')}
              </Btn>
            </>
          ) : (
            <>
              <Btn size="md" variant="subtle" kbd="R" disabled={cannotDecide} onClick={openDecline}>{t('issue.amendment.decline')}</Btn>
              <Btn size="md" variant="accent" kbd="A" disabled={cannotDecide || stale} onClick={() => void decide('approve')}>
                {pending === 'approve' ? t('attention.change.approving') : t('issue.amendment.approveChange')}
              </Btn>
            </>
          )}
        />
      )}
    >
      <section className="finished-review__section" aria-label={t('issue.amendment.region')}>
        <h3>
          {t('attention.change.heading')}
          {change ? <span className="observation-card__meta">{t('review.finished.reportBy', { who, when: formatDateTime(change.createdAt) })}</span> : null}
        </h3>
        {loading ? <LoadingState>{t('common.loading')}</LoadingState> : null}
        {bundle && !change ? <EmptyState size="inline" title={t('attention.change.gone')} /> : null}
        {change?.changes.map((entry) => {
          const field = t(FIELD_LABEL_KEYS[entry.field]);
          // The proposal keeps the text it started from; once the contract moved on, that is no longer what it says now.
          const now = stale ? work[entry.field] : entry.before;
          return (
            // Both sides show the text as it is written: rendered, a link to another address looks the same.
            <div key={entry.field} className="decision-change">
              <h4>{field}</h4>
              <div className="decision-change__sides">
                <div className="decision-change__side" role="group" aria-label={t('issue.amendment.beforeAria', { field })}>
                  <p className="decision-change__when">{t('attention.change.now')}</p>
                  {now?.trim() ? <p className="decision-change__text"><WorkReferenceText text={now} /></p> : <EmptyState size="inline" title={t('attention.change.nothing')} />}
                </div>
                <div className="decision-change__side decision-change__side--new" role="group" aria-label={t('issue.amendment.afterAria', { field })}>
                  <p className="decision-change__when">{t('attention.change.proposed')}</p>
                  {entry.after?.trim() ? <p className="decision-change__text"><WorkReferenceText text={entry.after} /></p> : <EmptyState size="inline" title={t('issue.amendment.cleared')} />}
                </div>
              </div>
            </div>
          );
        })}
      </section>
      {change ? (
        <section className="finished-review__section" aria-label={t('attention.change.why')}>
          <h3>{t('attention.change.why')}</h3>
          <MarkdownRenderer content={change.reason} />
        </section>
      ) : null}
      <section className="finished-review__section" aria-label={t('issue.contract.title')}>
        {acceptance || work.description?.trim() ? <h3>{t('issue.contract.title')}</h3> : null}
        {acceptance ? <MarkdownRenderer content={acceptance} size="sm" /> : null}
        {work.description?.trim() ? (
          <details className="finished-review__description">
            <summary>{t('issue.field.description')}</summary>
            <MarkdownRenderer content={work.description} size="sm" />
          </details>
        ) : null}
        <p><Link to={`/work/${listed.id}`}>{t('attention.decision.runs')}</Link></p>
      </section>
      <DecisionComments about={about} />
    </DecisionArticle>
  );
}
