import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';

import { COMMENT_CREATE_MUTATION } from '../board/queries';
import type { CommentCreateMutationData, CommentCreateMutationVariables } from '../board/types';
import { formatDateTime, useT, type PlainMessageKey, type Translate } from '../i18n';
import { useDraft } from '../lib/drafts';
import { failureText, refusal, type Failure } from '../lib/failure';
import { changeFailure, readOnlyTeamMessage } from '../lib/load-errors';
import { ASK_AGAIN } from '../lib/newest-answer';
import type { SessionViewer } from '../lib/session';
import { getStatusUndoSnapshot, subscribeStatusUndo, undoStatusGesture } from '../undo/status-undo';
import { useUndoRefresh } from '../undo/useUndoRefresh';
import { formatWait } from '../work/attention-text';
import { FINISHED_WORK_QUERY, WORK_CONTEXT_PAGE_QUERY } from '../work/queries';
import type {
  AttentionItemNode,
  FinishedWorkQueryData,
  WorkContextPageQueryData,
  WorkContextPageQueryVariables,
} from '../work/types';
import { TextArea } from './controls';
import { IcoCheck } from './Icons';
import { MarkdownRenderer } from './MarkdownRenderer';
import { Btn } from './Primitives';
import { EmptyState, InlineError } from './status';
import { WorkReference, WorkReferenceText } from './WorkReference';
import type { LateRefusal } from './use-failure';

/**
 * What every decision in Needs you shares (INV-1092): the question on top,
 * what stands in the way, the comments, and a bar with the buttons that is
 * always in view. One rule holds for all of them. A decision that can be undone
 * takes one press and offers Undo. One that cannot says so before it is made
 * and asks for a second press; an answer says so too, and typing it is that
 * second thought.
 */

type DecisionKey = 'main' | 'other' | 'snooze';
const DECIDE_EVENT = 'involute:decide';

/** The page owns the keys (A, R, H); the decision on screen owns what they do. */
export function sendDecisionKey(itemId: string, key: DecisionKey) {
  window.dispatchEvent(new CustomEvent(DECIDE_EVENT, { detail: { id: itemId, key } }));
}

export function useDecisionKeys(itemId: string, on: Partial<Record<DecisionKey, () => void>>) {
  const latest = useRef(on);
  latest.current = on;
  useEffect(() => {
    const onKey = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; key?: DecisionKey }>).detail;
      if (detail?.id === itemId && detail.key) latest.current[detail.key]?.();
    };
    window.addEventListener(DECIDE_EVENT, onKey);
    return () => window.removeEventListener(DECIDE_EVENT, onKey);
  }, [itemId]);
}

/** What a person just decided, while the item stays on screen. */
export interface DecisionOutcome {
  /** One word for the list: Accepted, Declined, Answered. */
  badge: PlainMessageKey;
  /** What happened, in the language shown now. */
  title: (t: Translate) => string;
  detail: (t: Translate) => string;
  /** The item's revision after the decision; a higher one means it was taken back. */
  revision: number;
  /** Nothing takes it back. */
  final: boolean;
  /** The entry on the undo stack, to show its message once the person moves on. */
  undoId: string | null;
}

/** What each kind of decision is given by the page. */
export interface DecisionProps {
  item: AttentionItemNode;
  viewer: SessionViewer | null;
  outcome: DecisionOutcome | null;
  /** The next item waiting, by identifier; null when this was the last one. */
  nextLabel: string | null;
  onDecided: (outcome: DecisionOutcome) => void;
  onNext: () => void;
  refresh: () => Promise<unknown>;
  /** Said by the page when the refusal comes after the person has moved on. */
  onRefused?: (refusal: LateRefusal) => void;
}

export const actorName = (actor: { name?: string | null; handle?: string | null; email?: string | null } | null | undefined): string | null =>
  actor?.name ?? (actor?.handle ? `@${actor.handle}` : null) ?? actor?.email ?? null;

/** Typed text on one line, as the result quotes it. */
export const onOneLine = (text: string): string => text.replace(/\s*\n\s*(?:- )?/g, ' ').replace(/：\s+/g, '：');

/**
 * The work a decision is about, with everything around it that a person reads
 * first. A proposal has no runs, and the queue already holds the whole of it.
 */
export function useDecisionWork(item: AttentionItemNode, refresh: () => Promise<unknown>, { withRuns = true }: { withRuns?: boolean } = {}) {
  const listed = item.work!;
  const context = useQuery<WorkContextPageQueryData, WorkContextPageQueryVariables>(WORK_CONTEXT_PAGE_QUERY, {
    variables: { id: listed.id },
    skip: !withRuns,
    // The report and the revision it belongs to stay together. In the cache the
    // list's next refresh would put its newer revision over the older report,
    // and a decision made on the old one would pass for one on the new.
    fetchPolicy: 'no-cache',
    nextFetchPolicy: 'no-cache',
    context: ASK_AGAIN,
  });
  const around = useQuery<FinishedWorkQueryData, { id: string; after?: string | null }>(FINISHED_WORK_QUERY, { variables: { id: listed.id }, context: ASK_AGAIN });
  async function reload() {
    await Promise.all([refetchAround(), refresh()]);
    setCommentsFailed(false);
    setAttempt((count) => count + 1);
  }
  const refetchAround = () => Promise.all([withRuns ? context.refetch() : null, around.refetch()]);
  useUndoRefresh(() => readAgain(refetchAround));

  const loaded = context.data?.workContext ?? null;
  const bundle = loaded?.work.id === listed.id ? loaded : null;
  // The list knows of a newer version than the one read here: read that one, and decide nothing until it is here.
  const outdated = Boolean(bundle && listed.revision > bundle.work.revision);
  useEffect(() => {
    if (outdated) readAgain(() => context.refetch());
    // One more read for each version the list brings.
  }, [outdated, listed.revision]);
  const issue = around.data?.issue?.id === listed.id ? around.data.issue : null;
  // The server hands out comments oldest first, a page at a time; who still waits for an answer shows in the newest.
  const hasMoreComments = issue?.comments.pageInfo?.hasNextPage === true;
  const moreComments = hasMoreComments ? issue?.comments.pageInfo?.endCursor : null;
  const { fetchMore } = around;
  const [commentsFailed, setCommentsFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!moreComments) return;
    let current = true;
    fetchMore({ variables: { after: moreComments }, updateQuery: withMoreComments })
      .then((page) => {
        const next = page?.data?.issue;
        if (current && page && (page.error || next?.id !== listed.id || !next.comments.pageInfo ||
          (next.comments.pageInfo.hasNextPage && next.comments.pageInfo.endCursor === moreComments))) {
          setCommentsFailed(true);
        }
      })
      .catch(() => { if (current) setCommentsFailed(true); });
    return () => { current = false; };
  }, [fetchMore, listed.id, moreComments, attempt]);
  const loading = (withRuns && context.loading && !context.data) || (around.loading && !around.data);
  // Without the details nobody knows what is decided, nor whether it can be undone.
  const unread = (withRuns && !bundle) || !issue;

  return {
    listed,
    bundle,
    issue,
    work: bundle?.work ?? listed,
    comments: issue?.comments.nodes ?? [],
    allComments: !hasMoreComments && !commentsFailed,
    pullRequests: issue?.pullRequests ?? [],
    isPackage: Boolean(around.data?.deliveryContext?.grant),
    readOnly: (issue?.viewerCanWrite ?? listed.viewerCanWrite) === false,
    loading,
    unread,
    outdated,
    failed: !loading && (unread || commentsFailed || (hasMoreComments && !moreComments) || Boolean(context.error ?? around.error)),
    reload,
    reloadComments: () => around.refetch(),
  };
}

export type DecisionWork = ReturnType<typeof useDecisionWork>;

/**
 * Reads again what a decision changed. The decision stands whatever becomes of
 * this: leaving the item cuts these requests off, and the list says itself when
 * it could not be refreshed. So a failure here is never told as a refusal.
 */
export function readAgain(...reads: Array<() => Promise<unknown>>): void {
  for (const read of reads) void read().catch(() => undefined);
}

export function DecisionArticle({
  item,
  about,
  label,
  ask,
  assignee = true,
  warnings,
  children,
  bar,
  onEscape,
}: {
  item: AttentionItemNode;
  about: DecisionWork;
  label: string;
  ask: string;
  assignee?: boolean;
  warnings: Array<{ key: string; text: ReactNode }>;
  children: ReactNode;
  bar: ReactNode;
  /** Closes the form that is open in the bar; undefined when none is. */
  onEscape?: (() => void) | undefined;
}) {
  const t = useT();
  const { listed, work, failed, reload } = about;

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    // Enter held on a button presses it again and again; only a press of its own confirms.
    if (event.key === 'Enter' && event.repeat && event.target instanceof Element && event.target.closest('button')) event.preventDefault();
    // Enter on a button or link here presses it; the queue's own Enter opens the work page.
    if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('button, a, summary, textarea, input, select')) event.stopPropagation();
    if (event.key === 'Escape' && onEscape) {
      event.stopPropagation();
      onEscape();
    }
  }

  return (
    <article className="finished-review" aria-label={label} onKeyDown={onKeyDown}>
      <header>
        <p className="finished-review__ask">{ask}</p>
        <h2 className="finished-review__title">{work.title}</h2>
        <p className="finished-review__facts">
          <span className="mono"><WorkReference reference={listed.identifier} /></span>
          {assignee ? <span>{t('review.finished.assignee', { who: actorName(listed.assignee) ?? t('review.finished.nobody') })}</span> : null}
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
      {children}
      {bar}
    </article>
  );
}

/** Work that has to be finished first, as the warnings on top say it. */
export function blockerWarnings(about: DecisionWork, t: Translate) {
  return (about.issue?.openBlockers ?? []).map((blocker) => ({
    key: blocker.id,
    text: <WorkReferenceText text={t('review.finished.warn.blocked', { identifier: blocker.identifier, title: blocker.title })} />,
  }));
}

/** The part of the page that never scrolls away: the buttons, then what came of them. */
export function DecisionBar({
  label,
  outcome,
  nextLabel,
  onNext,
  readOnly,
  error,
  onShowNewest,
  form,
  say,
  loud = false,
  buttons,
}: {
  label: string;
  outcome: DecisionOutcome | null;
  nextLabel: string | null;
  onNext: () => void;
  readOnly: boolean;
  error: Failure | null;
  onShowNewest: () => void;
  /** Fields that belong to the button just pressed. */
  form?: ReactNode;
  say: ReactNode;
  /** What is said answers a press, so it is read out. */
  loud?: boolean;
  buttons: ReactNode;
}) {
  const t = useT();
  // The button that moves on takes the place of the one just pressed.
  const nextButton = useRef<HTMLButtonElement>(null);
  const decided = outcome !== null;
  useEffect(() => {
    if (decided) nextButton.current?.focus({ preventScroll: true });
  }, [decided]);
  // Undo takes back the last thing done; once that is something else, this result no longer offers it.
  const lastDone = useSyncExternalStore(subscribeStatusUndo, getStatusUndoSnapshot).undo.at(-1)?.id;

  return (
    <footer className="finished-review__bar" role="region" aria-label={label}>
      {outcome ? (
        <div className="finished-review__row" role="status">
          <span className="finished-review__done" aria-hidden="true"><IcoCheck size={16} /></span>
          <div className="finished-review__say">
            <p><strong><WorkReferenceText text={outcome.title(t)} /></strong></p>
            <p><WorkReferenceText text={outcome.detail(t)} /></p>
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
              <Btn variant="subtle" onClick={onShowNewest}>{t('review.finished.showNewest')}</Btn>
            </div>
          ) : null}
          {form}
          <div className="finished-review__row">
            <p className="finished-review__say" role={loud ? 'status' : undefined}>{say}</p>
            <div className="finished-review__buttons">{buttons}</div>
          </div>
        </>
      )}
    </footer>
  );
}

const FIELDS = 'textarea, input, select, button';

/** Sets the cursor in a field, or in the first one of a group, once it is on screen. */
export function useFocusOnce<T extends HTMLElement>() {
  const field = useRef<T>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!asked) return;
    const target = field.current;
    (target?.matches(FIELDS) ? target : target?.querySelector<HTMLElement>(FIELDS))?.focus();
  }, [asked]);
  return { field, focusSoon: () => setAsked((count) => count + 1) };
}

type DecisionComment = NonNullable<FinishedWorkQueryData['issue']>['comments']['nodes'][number];

function withMoreComments(previous: FinishedWorkQueryData, { fetchMoreResult }: { fetchMoreResult?: FinishedWorkQueryData }): FinishedWorkQueryData {
  if (!previous.issue || fetchMoreResult?.issue?.id !== previous.issue.id || !fetchMoreResult.issue.comments.pageInfo) return previous;
  const known = new Set(previous.issue.comments.nodes.map((comment) => comment.id));
  const more = fetchMoreResult.issue.comments;
  return { ...previous, issue: { ...previous.issue, comments: { ...more, nodes: [...previous.issue.comments.nodes, ...more.nodes.filter((comment) => !known.has(comment.id))] } } };
}

/** The newest comment that names the viewer and that the viewer has said nothing after. */
export function waitingMention(about: DecisionWork, viewerId: string | undefined): DecisionComment | null {
  if (!viewerId || !about.allComments) return null;
  for (const comment of [...about.comments].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if (comment.user?.id === viewerId) return null;
    if ((comment.mentions ?? []).some((mention) => mention.actor.id === viewerId)) return comment;
  }
  return null;
}

export function DecisionComments({
  about,
  waitingId = null,
  withBox = true,
}: {
  about: DecisionWork;
  /** The comment that waits for the viewer's answer. */
  waitingId?: string | null;
  /** A question is answered in the bar, so it has no second box to type in. */
  withBox?: boolean;
}) {
  const t = useT();
  const { comments, issue, listed, readOnly } = about;
  return (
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
                {waitingId === comment.id ? <span className="finished-review__waiting">{t('review.finished.waitsForYou')}</span> : null}
              </p>
              <MarkdownRenderer content={comment.body} size="sm" />
            </li>
          ))}
        </ol>
      ) : null}
      {issue?.comments.pageInfo?.hasNextPage ? <p className="observation-card__meta">{t('review.finished.moreComments')}</p> : null}
      {withBox && issue && !readOnly ? <CommentBox issueId={listed.id} onPosted={about.reloadComments} /> : null}
    </section>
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
      setError(changeFailure(failure, 'issue.page.commentFailed'));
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
