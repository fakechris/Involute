import { useMutation } from '@apollo/client/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { formatDateTime, formatList, Message, useT, type PlainMessageKey } from '../i18n';
import { dropSent, useDraft } from '../lib/drafts';
import { refusal } from '../lib/failure';
import { changeFailure } from '../lib/load-errors';
import { recordReviewGesture } from '../undo/review-gesture';
import { WORK_REVIEW_MUTATION } from '../work/queries';
import { acceptanceLines, foldReport } from '../work/review-text';
import type { FinishedWorkQueryData, WorkEvidenceSummary, WorkReviewMutationData, WorkReviewMutationVariables, WorkRunSummary } from '../work/types';
import { TextArea } from './controls';
import { actorName, blockerWarnings, DecisionArticle, DecisionBar, DecisionComments, onOneLine, readAgain, useDecisionKeys, useDecisionWork, useFocusOnce, waitingMention, type DecisionProps } from './DecisionFrame';
import { MarkdownRenderer } from './MarkdownRenderer';
import { Btn } from './Primitives';
import { PullRequestBadge, PullRequestList } from './PullRequestLinks';
import { EvidenceVerificationStatus } from './ReviewEvidence';
import { SafeImage } from './SafeImage';
import { EmptyState, LoadingState } from './status';
import { useFailure } from './use-failure';
import { WorkReferenceText } from './WorkReference';

const EVIDENCE_KIND: Record<string, PlainMessageKey> = {
  PR: 'graph.context.evidenceKindPr',
  TEST: 'graph.context.evidenceKindTest',
  LOG: 'graph.context.evidenceKindLog',
  SCREENSHOT: 'graph.context.evidenceKindScreenshot',
  ARTIFACT: 'graph.context.evidenceKindArtifact',
  DECISION: 'graph.context.evidenceKindDecision',
};

/** The run whose report is read: the newest completed one, else the newest that said anything. Runs arrive newest first. */
function reportRun(runs: WorkRunSummary[]): WorkRunSummary | null {
  return runs.find((run) => run.status === 'COMPLETED') ?? runs.find((run) => run.summary?.trim()) ?? null;
}

/** A pull request leaves one piece of evidence when it opens and one when it merges; a person reads it once. */
function oneRowPerPullRequest(evidence: WorkEvidenceSummary[]): WorkEvidenceSummary[] {
  const checked = (entry: WorkEvidenceSummary) => Number(Boolean(entry.verifications?.length));
  return evidence.filter((entry) => entry.kind !== 'PR' || !evidence.some((other) => (
    other.id !== entry.id && other.kind === 'PR' && other.url === entry.url
    && (checked(other) - checked(entry) || other.createdAt.localeCompare(entry.createdAt) || other.id.localeCompare(entry.id)) > 0
  )));
}

/**
 * Finished work, decided on one page (INV-1092): what was asked, the report,
 * the evidence and the comments, with Accept and Return always in view. After
 * the decision the item stays, with its result, Undo and the next item.
 */
export function FinishedWorkReview({ item, viewer, outcome, nextLabel, onDecided, onNext, refresh, onRefused }: DecisionProps) {
  const t = useT();
  const about = useDecisionWork(item, refresh);
  const { listed, bundle, work, issue, pullRequests, isPackage, readOnly, loading, unread, outdated, failed, reload } = about;
  const run = reportRun(bundle?.runs ?? []);
  const report = foldReport(run?.summary ?? '');
  const evidence = oneRowPerPullRequest((bundle?.evidence ?? []).filter((entry) => !entry.retractedAt));
  const reader = actorName(run?.actor);
  // An agent may hand in again while the page is open; then what was read is not what is accepted.
  const opened = useRef<string | null>(null);
  const reported = `${run?.id ?? ''}:${run?.summary ?? ''}`;
  if (bundle && opened.current === null) opened.current = reported;
  const replaced = Boolean(bundle) && opened.current !== reported;

  const [unfolded, setUnfolded] = useState(false);
  const [reason, setReason] = useDraft(`review:${listed.id}`, '');
  const [unmet, setUnmet] = useDraft<string[]>(`review-unmet:${listed.id}`, []);
  // Text written earlier and not sent is shown, not kept behind the button.
  const [returning, setReturning] = useState(() => Boolean(reason.trim()));
  const [armed, setArmed] = useState<'ACCEPTED' | 'REJECTED' | null>(null);
  // A first press was for what the page showed then.
  useEffect(() => setArmed(null), [reported, work.revision]);
  const [needsReason, setNeedsReason] = useState(false);
  const [error, setError] = useFailure(listed.identifier, onRefused);
  const [pending, setPending] = useState<'ACCEPTED' | 'REJECTED' | null>(null);
  const [runReview] = useMutation<WorkReviewMutationData, WorkReviewMutationVariables>(WORK_REVIEW_MUTATION);

  const { field: reasonField, focusSoon } = useFocusOnce<HTMLTextAreaElement>();
  const decided = outcome !== null;
  const criteria = acceptanceLines(work.acceptance);
  const cannotDecide = readOnly || loading || unread || outdated || failed || !about.allComments || decided || pending !== null;

  async function decide(decision: 'ACCEPTED' | 'REJECTED') {
    if (cannotDecide) return;
    setError(null);
    if (decision === 'REJECTED' && !reason.trim()) {
      setNeedsReason(true);
      focusSoon();
      return;
    }
    // What cannot be undone asks for a second press.
    if (isPackage && armed !== decision) {
      setArmed(decision);
      return;
    }
    const notMet = decision === 'REJECTED' ? criteria.filter((line) => unmet.includes(line)) : [];
    const said = decision === 'REJECTED'
      ? [notMet.length ? `${t('review.finished.notMetIntro')}\n${notMet.map((line) => `- ${line}`).join('\n')}` : '', reason.trim()].filter(Boolean).join('\n\n')
      : '';
    setPending(decision);
    try {
      const result = await runReview({
        variables: { id: listed.id, input: { decision, expectedRevision: work.revision, maxComments: about.comments.length, ...(said ? { reason: said } : {}) } },
      });
      const review = result.data?.workReview;
      if (!review?.success || !review.issue) {
        setError(refusal(review?.message, 'review.human.notAccepted'));
        return;
      }
      const undoId = recordReviewGesture([{ review, decision, reason: said, maxComments: about.comments.length }], { quiet: true });
      setReason(dropSent(reason, ''));
      setUnmet(dropSent(unmet, []));
      setReturning(false);
      const final = !review.undoStateId;
      onDecided({
        badge: decision === 'ACCEPTED' ? 'attention.item.accepted' : 'attention.item.returned',
        title: (say) => say(decision === 'ACCEPTED' ? 'review.finished.accepted' : 'review.finished.returned', { identifier: listed.identifier }),
        detail: (say) => [
          final ? say('review.finished.final') : '',
          said ? say('review.finished.yourReason', { reason: onOneLine(said) }) : reader && run?.actor?.id !== viewer?.id ? say('review.finished.told', { who: reader }) : '',
        ].filter(Boolean).join(' '),
        revision: review.issue.revision,
        final,
        undoId,
      });
      readAgain(refresh);
    } catch (failure) {
      setError(changeFailure(failure, 'review.human.requestFailed'));
    } finally {
      setPending(null);
      setArmed(null);
    }
  }

  function openReturn() {
    if (cannotDecide) return;
    setArmed(null);
    setReturning(true);
    focusSoon();
  }

  function closeReturn() {
    setReturning(false);
    setNeedsReason(false);
    setArmed(null);
  }

  useDecisionKeys(item.id, { main: () => { if (!returning) void decide('ACCEPTED'); }, other: openReturn });

  const waiting = waitingMention(about, viewer?.id);
  const failedEvidence = evidence.filter((entry) => entry.verifications?.[0]?.status === 'FAILED');
  const warnings: Array<{ key: string; text: ReactNode }> = [
    ...(replaced && !decided ? [{ key: 'replaced', text: t('review.finished.warn.replaced') }] : []),
    ...(waiting ? [{ key: 'mention', text: t('review.finished.warn.mention', { who: actorName(waiting.user) ?? t('graph.context.someone') }) }] : []),
    ...blockerWarnings(about, t),
    ...pullRequests.filter((pr) => pr.state === 'OPEN').map((pr) => ({ key: pr.url, text: t('review.finished.warn.notMerged', { number: pr.number }) })),
    ...(bundle?.work.pendingContractAmendment ? [{ key: 'amendment', text: t('review.finished.warn.amendment') }] : []),
    ...(run?.contractRevision && bundle?.work.contractDigest && run.contractRevision !== bundle.work.contractDigest ? [{ key: 'contract', text: t('review.finished.warn.contractChanged') }] : []),
    ...(failedEvidence.length ? [{ key: 'evidence', text: t.plural('review.finished.warn.evidenceFailed', failedEvidence.length) }] : []),
  ];

  const folded = Boolean(report.rest) && !unfolded;
  const listedPullRequests = pullRequests.filter((pr) => !evidence.some((entry) => entry.url === pr.url));

  return (
    <DecisionArticle
      item={item}
      about={about}
      label={t('review.finished.label', { identifier: listed.identifier })}
      ask={t('review.finished.ask')}
      warnings={warnings}
      onEscape={returning && !decided ? closeReturn : undefined}
      bar={(
        <DecisionBar
          label={t('review.human.title')}
          outcome={outcome}
          nextLabel={nextLabel}
          onNext={onNext}
          readOnly={readOnly}
          error={error}
          onShowNewest={() => void reload().then(() => setError(null), () => undefined)}
          form={returning ? (
            <div className="finished-review__return">
              {criteria.length ? (
                <fieldset className="finished-review__criteria">
                  <legend>{t('review.finished.whatNotMet')}</legend>
                  {criteria.map((line) => (
                    <button key={line} type="button" className="finished-review__criterion" aria-pressed={unmet.includes(line)} onClick={() => setUnmet((current) => (current.includes(line) ? current.filter((entry) => entry !== line) : [...current, line]))}>
                      {line}
                    </button>
                  ))}
                </fieldset>
              ) : null}
              <label className="finished-review__reason">
                <span>{t('review.finished.whatToChange')}</span>
                <TextArea
                  ref={reasonField}
                  rows={3}
                  value={reason}
                  readOnly={pending !== null}
                  aria-invalid={needsReason && !reason.trim()}
                  placeholder={t('review.finished.reasonPlaceholder')}
                  onChange={(event) => { setReason(event.target.value); setNeedsReason(false); setArmed(null); }}
                  onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); if (!event.repeat) void decide('REJECTED'); } }}
                />
              </label>
            </div>
          ) : null}
          loud={Boolean(armed) || needsReason}
          say={(
            <>
              {folded && !returning ? <strong>{t('review.finished.stillFolded')} </strong> : null}
              {needsReason ? <strong>{t('review.finished.reasonFirst')}</strong>
                : armed ? <strong>{t('review.finished.pressAgain')}</strong>
                : failed || outdated ? t('review.finished.sayUnread')
                : !about.allComments ? t('review.finished.waitForComments')
                : isPackage ? t('review.finished.sayPackage')
                : t(returning ? 'review.finished.sayReturn' : 'review.finished.sayAccept')}
            </>
          )}
          buttons={returning ? (
            <>
              <Btn size="md" variant="ghost" onClick={closeReturn}>{t('common.cancel')}</Btn>
              <Btn size="md" variant="accent" disabled={cannotDecide} onClick={() => void decide('REJECTED')}>
                {pending === 'REJECTED' ? t('review.action.returning') : t('review.human.returnToReady')}
              </Btn>
            </>
          ) : (
            <>
              <Btn size="md" variant="subtle" kbd="R" disabled={cannotDecide} onClick={openReturn}>{t('review.finished.return')}</Btn>
              <Btn size="md" variant="accent" kbd="A" disabled={cannotDecide} onClick={() => void decide('ACCEPTED')}>
                {pending === 'ACCEPTED' ? t('review.action.accepting') : t('review.action.accept')}
              </Btn>
            </>
          )}
        />
      )}
    >
      <div className="finished-review__columns">
        <section className="finished-review__asked" aria-label={t('issue.contract.acceptance')}>
          <h3>{t('issue.contract.acceptance')}</h3>
          {work.acceptance?.trim() ? <MarkdownRenderer content={work.acceptance} size="sm" /> : <EmptyState size="inline" title={t('review.finished.noAcceptance')} />}
          {work.description?.trim() ? (
            <details className="finished-review__description" open={!work.acceptance?.trim()}>
              <summary>{t('issue.field.description')}</summary>
              <MarkdownRenderer content={work.description} size="sm" />
            </details>
          ) : null}
        </section>

        <section className="finished-review__report" aria-label={t('review.finished.report')}>
          <h3>
            {t('review.finished.report')}
            {run ? <span className="observation-card__meta">{t('review.finished.reportBy', { who: reader ?? t('graph.context.someone'), when: formatDateTime(run.endedAt ?? run.startedAt) })}</span> : null}
          </h3>
          {loading ? <LoadingState>{t('common.loading')}</LoadingState> : null}
          {run && run.status !== 'COMPLETED' ? <p className="observation-card__meta">{t('review.finished.notCompleted')}</p> : null}
          {report.shown ? <MarkdownRenderer content={folded ? report.shown : `${report.shown}\n\n${report.rest}`.trim()} /> : null}
          {folded ? (
            <button type="button" className="finished-review__unfold" onClick={() => setUnfolded(true)}>
              {report.headings.length ? t('review.finished.unfoldNamed', { headings: formatList(report.headings, undefined, 'unit') }) : t('review.finished.unfold')}
            </button>
          ) : null}
          {bundle && !report.shown ? <EmptyState size="inline" title={t(run ? 'review.finished.emptyReport' : 'review.finished.noReport')} /> : null}
          {run?.followups ? (
            <p className="observation-card__meta">
              {run.followups.noneReason != null
                ? <Message id="graph.context.noFollowups" values={{ reason: run.followups.noneReason }} />
                : <Message id="graph.context.followups" values={{ list: <WorkReferenceText text={run.followups.identifiers.join(', ')} /> }} />}
            </p>
          ) : null}
          {run && !run.commitSha && run.noCommitReason ? <p className="observation-card__meta">{t('delivery.evidence.noCommit', { reason: run.noCommitReason })}</p> : null}
        </section>
      </div>

      <section className="finished-review__section" aria-label={t('graph.context.evidence')}>
        <h3>{t('graph.context.evidence')}</h3>
        {bundle && !evidence.length && !listedPullRequests.length ? <EmptyState size="inline" title={t('graph.context.noEvidence')} /> : null}
        {evidence.length ? (
          <ul className="finished-review__evidence">
            {evidence.map((entry) => (
              <EvidenceRow
                key={entry.id}
                entry={entry}
                by={actorName(bundle?.runs.find((candidate) => candidate.id === entry.runId)?.actor)}
                pullRequest={pullRequests.find((pr) => pr.url === entry.url) ?? null}
              />
            ))}
          </ul>
        ) : null}
        {listedPullRequests.length ? <PullRequestList pullRequests={listedPullRequests} repository={listed.repository} /> : null}
        <p><Link to={`/work/${listed.id}`}>{t('attention.decision.runs')}</Link></p>
      </section>

      <DecisionComments about={about} waitingId={waiting?.id ?? null} />
    </DecisionArticle>
  );
}

function EvidenceRow({ entry, by, pullRequest }: { entry: WorkEvidenceSummary; by: string | null; pullRequest: NonNullable<FinishedWorkQueryData['issue']>['pullRequests'][number] | null }) {
  const t = useT();
  const title = (pullRequest?.title ? `#${pullRequest.number} ${pullRequest.title}` : entry.summary?.trim().split('\n')[0]) || entry.url;
  const added = by ? t('review.finished.addedBy', { who: by, when: formatDateTime(entry.createdAt) }) : t('review.finished.added', { when: formatDateTime(entry.createdAt) });
  return (
    <li>
      <div className="finished-review__evidence-main">
        <strong>{t(EVIDENCE_KIND[entry.kind] ?? 'graph.context.evidenceKindArtifact')}</strong>
        {entry.kind === 'SCREENSHOT' ? <SafeImage src={entry.url} alt={title} allowExtensionless /> : <a href={entry.url} target="_blank" rel="noreferrer">{title}</a>}
        <span className="observation-card__meta">{added}</span>
      </div>
      <div className="finished-review__evidence-state">
        {pullRequest ? <PullRequestBadge pullRequests={[pullRequest]} /> : null}
        <EvidenceVerificationStatus evidence={entry} />
      </div>
    </li>
  );
}
