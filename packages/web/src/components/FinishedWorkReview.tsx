import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { COMMENT_CREATE_MUTATION } from '../board/queries';
import type { CommentCreateMutationData, CommentCreateMutationVariables } from '../board/types';
import { formatDateTime, formatList, Message, useT, type PlainMessageKey } from '../i18n';
import { useDraft } from '../lib/drafts';
import { failureText, refusal, type Failure } from '../lib/failure';
import { changeErrorMessage, readOnlyTeamMessage } from '../lib/load-errors';
import type { SessionViewer } from '../lib/session';
import { recordReviewGesture } from '../undo/review-gesture';
import { getStatusUndoSnapshot, subscribeStatusUndo, undoStatusGesture } from '../undo/status-undo';
import { useUndoRefresh } from '../undo/useUndoRefresh';
import { formatWait } from '../work/attention-text';
import { FINISHED_WORK_QUERY, WORK_CONTEXT_PAGE_QUERY, WORK_REVIEW_MUTATION } from '../work/queries';
import { acceptanceLines, foldReport } from '../work/review-text';
import type {
  AttentionItemNode,
  FinishedWorkQueryData,
  WorkContextPageQueryData,
  WorkContextPageQueryVariables,
  WorkEvidenceSummary,
  WorkReviewMutationData,
  WorkReviewMutationVariables,
  WorkRunSummary,
} from '../work/types';
import { TextArea } from './controls';
import { IcoCheck } from './Icons';
import { MarkdownRenderer } from './MarkdownRenderer';
import { Btn } from './Primitives';
import { PullRequestBadge, PullRequestList } from './PullRequestLinks';
import { EvidenceVerificationStatus } from './ReviewEvidence';
import { SafeImage } from './SafeImage';
import { EmptyState, InlineError, LoadingState } from './status';
import { WorkReference, WorkReferenceText } from './WorkReference';

/** A accepts and R returns the item in focus; the page owns the keys, this owns the decision. */
export const REVIEW_ACCEPT_EVENT = 'involute:review-accept';
export const REVIEW_RETURN_EVENT = 'involute:review-return';

/** What a person just decided, while the item stays on screen. */
export interface ReviewOutcome {
  decision: 'ACCEPTED' | 'REJECTED';
  /** The item's revision after the decision; a higher one means it was taken back. */
  revision: number;
  reason: string;
  /** A delivery package: nothing takes the decision back. */
  final: boolean;
  /** The entry on the undo stack, to show its message once the person moves on. */
  undoId: string | null;
}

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

const actorName = (actor: { name?: string | null; handle?: string | null; email?: string | null } | null | undefined): string | null =>
  actor?.name ?? (actor?.handle ? `@${actor.handle}` : null) ?? actor?.email ?? null;

/**
 * Finished work, decided on one page (INV-1092): what was asked, the report,
 * the evidence and the comments, with Accept and Return always in view. After
 * the decision the item stays, with its result, Undo and the next item.
 */
export function FinishedWorkReview({
  item,
  viewer,
  outcome,
  nextLabel,
  onDecided,
  onNext,
  refresh,
}: {
  item: AttentionItemNode;
  viewer: SessionViewer | null;
  outcome: ReviewOutcome | null;
  /** The next item waiting, by identifier; null when this was the last one. */
  nextLabel: string | null;
  onDecided: (outcome: ReviewOutcome) => void;
  onNext: () => void;
  refresh: () => Promise<unknown>;
}) {
  const t = useT();
  const listed = item.work!;
  const context = useQuery<WorkContextPageQueryData, WorkContextPageQueryVariables>(WORK_CONTEXT_PAGE_QUERY, { variables: { id: listed.id } });
  const around = useQuery<FinishedWorkQueryData, { id: string; after?: string | null }>(FINISHED_WORK_QUERY, { variables: { id: listed.id } });
  async function reload() {
    await Promise.all([context.refetch(), around.refetch(), refresh()]);
  }
  useUndoRefresh(() => Promise.all([context.refetch(), around.refetch()]));

  const loaded = context.data?.workContext ?? null;
  const bundle = loaded?.work.id === listed.id ? loaded : null;
  const work = bundle?.work ?? listed;
  const issue = around.data?.issue ?? null;
  const comments = issue?.comments.nodes ?? [];
  // The server hands out comments oldest first, a page at a time; who still waits for an answer shows in the newest.
  const moreComments = issue?.comments.pageInfo?.hasNextPage ? issue.comments.pageInfo.endCursor : null;
  const { fetchMore } = around;
  useEffect(() => {
    if (!moreComments) return;
    void fetchMore({ variables: { after: moreComments }, updateQuery: withMoreComments }).catch(() => undefined);
  }, [fetchMore, moreComments]);
  const loading = (context.loading && !context.data) || (around.loading && !around.data);
  // Without the details nobody knows what is decided, nor whether it can be undone.
  const unread = !bundle || !issue;
  const failed = !loading && (unread || Boolean(context.error ?? around.error));
  const run = reportRun(bundle?.runs ?? []);
  const report = foldReport(run?.summary ?? '');
  const evidence = oneRowPerPullRequest((bundle?.evidence ?? []).filter((entry) => !entry.retractedAt));
  const pullRequests = issue?.pullRequests ?? [];
  const reader = actorName(run?.actor);
  const readOnly = (issue?.viewerCanWrite ?? listed.viewerCanWrite) === false;
  const isPackage = Boolean(around.data?.deliveryContext?.grant);

  const [unfolded, setUnfolded] = useState(false);
  const [reason, setReason] = useDraft(`review:${listed.id}`, '');
  const [unmet, setUnmet] = useDraft<string[]>(`review-unmet:${listed.id}`, []);
  // Text written earlier and not sent is shown, not kept behind the button.
  const [returning, setReturning] = useState(() => Boolean(reason.trim()));
  const [armed, setArmed] = useState<'ACCEPTED' | 'REJECTED' | null>(null);
  const [needsReason, setNeedsReason] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const [pending, setPending] = useState<'ACCEPTED' | 'REJECTED' | null>(null);
  const [runReview] = useMutation<WorkReviewMutationData, WorkReviewMutationVariables>(WORK_REVIEW_MUTATION);

  const reasonField = useRef<HTMLTextAreaElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const focusReason = useRef(false);
  useEffect(() => {
    if (!focusReason.current) return;
    focusReason.current = false;
    reasonField.current?.focus();
  });
  // The button that moves on takes the place of the one just pressed.
  const decided = outcome !== null;
  useEffect(() => {
    if (decided) nextButton.current?.focus({ preventScroll: true });
  }, [decided]);

  const criteria = acceptanceLines(work.acceptance);
  const cannotDecide = readOnly || loading || unread || decided || pending !== null;
  // Undo takes back the last thing done; once that is something else, this result no longer offers it.
  const lastDone = useSyncExternalStore(subscribeStatusUndo, getStatusUndoSnapshot).undo.at(-1)?.id;

  async function decide(decision: 'ACCEPTED' | 'REJECTED') {
    if (cannotDecide) return;
    setError(null);
    if (decision === 'REJECTED' && !reason.trim()) {
      setNeedsReason(true);
      focusReason.current = true;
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
        variables: { id: listed.id, input: { decision, expectedRevision: work.revision, ...(said ? { reason: said } : {}) } },
      });
      const review = result.data?.workReview;
      if (!review?.success || !review.issue) {
        setError(refusal(review?.message, 'review.human.notAccepted'));
        return;
      }
      const undoId = recordReviewGesture([{ review, decision, reason: said }], { quiet: true });
      setReason('');
      setUnmet([]);
      setReturning(false);
      onDecided({ decision, revision: review.issue.revision, reason: said, final: !review.undoStateId, undoId });
      await refresh();
    } catch (failure) {
      setError({ text: changeErrorMessage(failure, t('review.human.requestFailed')) });
    } finally {
      setPending(null);
      setArmed(null);
    }
  }

  function openReturn() {
    if (cannotDecide) return;
    setArmed(null);
    setReturning(true);
    focusReason.current = true;
  }

  function closeReturn() {
    setReturning(false);
    setNeedsReason(false);
    setArmed(null);
  }

  const keys = useRef({ accept: () => {}, openReturn });
  keys.current = { accept: () => { if (!returning) void decide('ACCEPTED'); }, openReturn };
  useEffect(() => {
    const mine = (event: Event) => (event as CustomEvent<{ id?: string }>).detail?.id === listed.id;
    const onAccept = (event: Event) => { if (mine(event)) keys.current.accept(); };
    const onReturn = (event: Event) => { if (mine(event)) keys.current.openReturn(); };
    window.addEventListener(REVIEW_ACCEPT_EVENT, onAccept);
    window.addEventListener(REVIEW_RETURN_EVENT, onReturn);
    return () => {
      window.removeEventListener(REVIEW_ACCEPT_EVENT, onAccept);
      window.removeEventListener(REVIEW_RETURN_EVENT, onReturn);
    };
  }, [listed.id]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    // Enter on a button or link here presses it; the queue's own Enter opens the work page.
    if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('button, a, summary, textarea')) event.stopPropagation();
    if (event.key === 'Escape' && returning && !decided) {
      event.stopPropagation();
      closeReturn();
    }
  }

  const waiting = moreComments ? null : waitingMention(comments, viewer?.id);
  const failedEvidence = evidence.filter((entry) => entry.verifications?.[0]?.status === 'FAILED');
  const warnings: Array<{ key: string; text: ReactNode }> = [
    ...(waiting ? [{ key: 'mention', text: t('review.finished.warn.mention', { who: actorName(waiting.user) ?? t('graph.context.someone') }) }] : []),
    ...(issue?.openBlockers ?? []).map((blocker) => ({ key: blocker.id, text: <WorkReferenceText text={t('review.finished.warn.blocked', { identifier: blocker.identifier, title: blocker.title })} /> })),
    ...pullRequests.filter((pr) => pr.state === 'OPEN').map((pr) => ({ key: pr.url, text: t('review.finished.warn.notMerged', { number: pr.number }) })),
    ...(bundle?.work.pendingContractAmendment ? [{ key: 'amendment', text: t('review.finished.warn.amendment') }] : []),
    ...(run?.contractRevision && bundle?.work.contractDigest && run.contractRevision !== bundle.work.contractDigest ? [{ key: 'contract', text: t('review.finished.warn.contractChanged') }] : []),
    ...(failedEvidence.length ? [{ key: 'evidence', text: t.plural('review.finished.warn.evidenceFailed', failedEvidence.length) }] : []),
  ];

  const folded = Boolean(report.rest) && !unfolded;
  const listedPullRequests = pullRequests.filter((pr) => !evidence.some((entry) => entry.url === pr.url));

  return (
    <article className="finished-review" aria-label={t('review.finished.label', { identifier: listed.identifier })} onKeyDown={onKeyDown}>
      <header>
        <p className="finished-review__ask">{t('review.finished.ask')}</p>
        <h2 className="finished-review__title">{work.title}</h2>
        <p className="finished-review__facts">
          <span className="mono"><WorkReference reference={listed.identifier} /></span>
          <span>{t('review.finished.assignee', { who: actorName(listed.assignee) ?? t('review.finished.nobody') })}</span>
          <span title={formatDateTime(item.since)}>{t('review.page.waiting', { duration: formatWait(item.since) })}</span>
        </p>
      </header>

      {warnings.length ? (
        <ul className="finished-review__warnings" aria-label={t('review.finished.warnLabel')}>
          {warnings.map((warning) => <li key={warning.key}>{warning.text}</li>)}
        </ul>
      ) : null}
      {failed ? (
        <div className="finished-review__failed" role="alert">
          <InlineError role="none">{t('review.finished.loadFailed')}</InlineError>
          <Btn variant="subtle" onClick={() => void reload().catch(() => undefined)}>{t('common.retry')}</Btn>
        </div>
      ) : null}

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

      <section className="finished-review__section" aria-label={t('review.finished.comments')}>
        <h3>
          {t('review.finished.comments')}
          {comments.length ? <span className="observation-card__meta">{comments.length}</span> : null}
        </h3>
        {issue && !comments.length ? <EmptyState size="inline" title={t('review.finished.noComments')} /> : null}
        {comments.length ? (
          <ol className="finished-review__comments">
            {comments.map((comment) => (
              <li key={comment.id}>
                <p className="observation-card__meta">
                  <strong>{actorName(comment.user) ?? t('actor.unknown')}</strong> {formatDateTime(comment.createdAt)}
                  {waiting?.id === comment.id ? <span className="finished-review__waiting">{t('review.finished.waitsForYou')}</span> : null}
                </p>
                <MarkdownRenderer content={comment.body} size="sm" />
              </li>
            ))}
          </ol>
        ) : null}
        {issue?.comments.pageInfo?.hasNextPage ? <p className="observation-card__meta">{t('review.finished.moreComments')}</p> : null}
        {issue && !readOnly ? <CommentBox issueId={listed.id} onPosted={() => around.refetch()} /> : null}
      </section>

      <footer className="finished-review__bar" role="region" aria-label={t('review.human.title')}>
        {outcome ? (
          <div className="finished-review__row" role="status">
            <span className="finished-review__done" aria-hidden="true"><IcoCheck size={16} /></span>
            <div className="finished-review__say">
              <p><strong>{t(outcome.decision === 'ACCEPTED' ? 'review.finished.accepted' : 'review.finished.returned', { identifier: listed.identifier })}</strong></p>
              <p>
                {outcome.final ? `${t('review.finished.final')} ` : ''}
                {outcome.reason ? t('review.finished.yourReason', { reason: outcome.reason.replace(/\s*\n\s*(?:- )?/g, ' ').replace(/：\s+/g, '：') }) : reader && run?.actor?.id !== viewer?.id ? t('review.finished.told', { who: reader }) : ''}
              </p>
            </div>
            <div className="finished-review__buttons">
              {outcome.final || outcome.undoId !== lastDone ? null : <Btn size="md" variant="subtle" kbd="Z" onClick={() => void undoStatusGesture()}>{t('issue.undo.undo')}</Btn>}
              <Btn ref={nextButton} size="md" variant="accent" kbd="↵" onClick={onNext}>{nextLabel ? t('review.finished.next', { identifier: nextLabel }) : t('review.finished.finish')}</Btn>
            </div>
          </div>
        ) : readOnly ? (
          <p className="page-note page-note--wrap" role="note">{readOnlyTeamMessage()}</p>
        ) : (
          <>
            {error ? (
              <div className="finished-review__row">
                <InlineError>{failureText(error)}</InlineError>
                <Btn variant="subtle" onClick={() => void reload().then(() => setError(null), () => undefined)}>{t('review.finished.showNewest')}</Btn>
              </div>
            ) : null}
            {returning ? (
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
                    aria-invalid={needsReason && !reason.trim()}
                    placeholder={t('review.finished.reasonPlaceholder')}
                    onChange={(event) => { setReason(event.target.value); setNeedsReason(false); setArmed(null); }}
                    onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void decide('REJECTED'); } }}
                  />
                </label>
              </div>
            ) : null}
            <div className="finished-review__row">
              <p className="finished-review__say" role={armed || needsReason ? 'status' : undefined}>
                {folded && !returning ? <strong>{t('review.finished.stillFolded')} </strong> : null}
                {needsReason ? <strong>{t('review.finished.reasonFirst')}</strong>
                  : armed ? <strong>{t('review.finished.pressAgain')}</strong>
                  : failed && unread ? t('review.finished.sayUnread')
                  : isPackage ? t('review.finished.sayPackage')
                  : t(returning ? 'review.finished.sayReturn' : 'review.finished.sayAccept')}
              </p>
              <div className="finished-review__buttons">
                {returning ? (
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
              </div>
            </div>
          </>
        )}
      </footer>
    </article>
  );
}

type ReviewComment = NonNullable<FinishedWorkQueryData['issue']>['comments']['nodes'][number];

function withMoreComments(previous: FinishedWorkQueryData, { fetchMoreResult }: { fetchMoreResult?: FinishedWorkQueryData }): FinishedWorkQueryData {
  if (!previous.issue || !fetchMoreResult?.issue) return previous;
  const known = new Set(previous.issue.comments.nodes.map((comment) => comment.id));
  const more = fetchMoreResult.issue.comments;
  return { ...previous, issue: { ...previous.issue, comments: { ...more, nodes: [...previous.issue.comments.nodes, ...more.nodes.filter((comment) => !known.has(comment.id))] } } };
}

/** The newest comment that names the viewer and that the viewer has said nothing after. */
function waitingMention(comments: ReviewComment[], viewerId: string | undefined): ReviewComment | null {
  if (!viewerId) return null;
  for (const comment of [...comments].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if (comment.user?.id === viewerId) return null;
    if ((comment.mentions ?? []).some((mention) => mention.actor.id === viewerId)) return comment;
  }
  return null;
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

/** Asking or answering before deciding; the item stays where it is. */
function CommentBox({ issueId, onPosted }: { issueId: string; onPosted: () => Promise<unknown> }) {
  const t = useT();
  const [body, setBody] = useDraft(`review-comment:${issueId}`, '');
  const [error, setError] = useState<Failure | null>(null);
  const [runCreate, { loading }] = useMutation<CommentCreateMutationData, CommentCreateMutationVariables>(COMMENT_CREATE_MUTATION);

  async function post() {
    const sent = body;
    const text = sent.trim();
    if (!text || loading) return;
    setError(null);
    try {
      const result = await runCreate({ variables: { input: { issueId, body: text } } });
      if (!result.data?.commentCreate.success) {
        setError(refusal(result.data?.commentCreate.message, 'issue.page.commentFailed'));
        return;
      }
    } catch (failure) {
      setError({ text: changeErrorMessage(failure, t('issue.page.commentFailed')) });
      return;
    }
    // What was typed while it was sent is the next comment.
    setBody((current) => (current === sent ? '' : current));
    await onPosted().catch(() => undefined);
  }

  return (
    <div className="finished-review__comment-box">
      <TextArea
        rows={2}
        aria-label={t('review.finished.commentLabel')}
        placeholder={t('review.finished.commentPlaceholder')}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void post(); } }}
      />
      <Btn size="md" variant="subtle" disabled={!body.trim() || loading} onClick={() => void post()}>{t('review.finished.comment')}</Btn>
      {error ? <InlineError>{failureText(error)}</InlineError> : null}
    </div>
  );
}
