import { useMutation } from '@apollo/client/react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { AGENT_REQUEST_ANSWER_MUTATION, AGENT_REQUEST_REPLY_MUTATION, COMMENT_CREATE_MUTATION } from '../board/queries';
import type { CommentCreateMutationVariables } from '../board/types';
import { useT } from '../i18n';
import { dropSent, useDraft } from '../lib/drafts';
import { refusal } from '../lib/failure';
import { changeFailure } from '../lib/load-errors';
import { recordFinalDecision } from '../undo/status-undo';
import { TextArea } from './controls';
import { actorName, blockerWarnings, DecisionArticle, DecisionBar, DecisionComments, onOneLine, useDecisionKeys, useDecisionWork, useFocusOnce, type DecisionProps } from './DecisionFrame';
import { MarkdownRenderer } from './MarkdownRenderer';
import { Btn } from './Primitives';
import { EmptyState, LoadingState } from './status';
import { useFailure } from './use-failure';

type Result = { success: boolean; message?: string | null };
/** A page that shows the work says that nothing waits there any more. */
const ELSEWHERE = { refetchQueries: ['IssuePage', 'WaitingDecisions'] };

/**
 * A question that waits for a person, answered on one page (INV-1092). Three
 * things ask: a request handed to the viewer, a request of the viewer's that
 * was asked back, and a run that needs a decision, which is answered with a
 * comment that names its agent. A sent answer cannot be taken back.
 */
export function QuestionDecision({ item, outcome, nextLabel, onDecided, onNext, refresh, onRefused }: DecisionProps) {
  const t = useT();
  const about = useDecisionWork(item, refresh);
  const { listed, bundle, work, comments, readOnly, loading, unread, failed, reload } = about;

  const request = item.kind === 'AGENT_REQUEST' ? (bundle?.work.agentRequests ?? []).find((entry) => entry.id === item.subjectId) ?? null : null;
  const run = item.kind === 'DECISION_REQUESTED' ? bundle?.runs.find((entry) => entry.id === item.subjectId) ?? null : null;
  // The reply goes to the agent of this run, else to the one that ran most recently, as on the work page.
  const agent = item.kind !== 'DECISION_REQUESTED' ? null : [run?.actor, ...(bundle?.runs ?? []).map((entry) => entry.actor)].find((actor) => actor?.actorKind === 'AGENT' && actor.handle) ?? null;
  const askedBack = item.actions.includes('REPLY');
  const from = askedBack ? request?.targetActor : request?.requestedByActor ?? agent;
  const who = actorName(from) ?? t('graph.context.someone');
  const askedBackIn = askedBack ? comments.find((comment) => comment.id === request?.answeredCommentId) ?? null : null;
  // The queue keeps what a run asked, after its own few words and a colon; the run may have reported something else since.
  const askedByRun = item.kind === 'DECISION_REQUESTED' ? item.reason.replace(/^[^:：\n]*[:：]\s*/, '') : null;
  const question = (askedBack ? askedBackIn?.body : request?.body ?? askedByRun)?.trim() || item.reason;
  // What was asked back may be on a later page of comments; nobody answers what they cannot read.
  const lookingForQuestion = askedBack && Boolean(request?.answeredCommentId) && !askedBackIn && !about.allComments;

  const [body, setBody] = useDraft(agent ? `respond:${listed.id}:${agent.id}` : `answer:${item.subjectId}`, '');
  const [needsText, setNeedsText] = useState(false);
  const [error, setError] = useFailure(listed.identifier, onRefused);
  const [pending, setPending] = useState<'answer' | 'back' | null>(null);
  const { field, focusSoon } = useFocusOnce<HTMLTextAreaElement>();
  const [runAnswer] = useMutation<{ agentRequestAnswer: Result }, { input: { requestId: string; body: string; state: 'completed' | 'input-required' } }>(AGENT_REQUEST_ANSWER_MUTATION, ELSEWHERE);
  const [runReply] = useMutation<{ agentRequestReply: Result }, { requestId: string; body: string }>(AGENT_REQUEST_REPLY_MUTATION, ELSEWHERE);
  const [runComment] = useMutation<{ commentCreate: Result }, CommentCreateMutationVariables>(COMMENT_CREATE_MUTATION, ELSEWHERE);

  const decided = outcome !== null;
  const nobody = Boolean(bundle) && !request && !agent;
  const cannotDecide = readOnly || loading || unread || lookingForQuestion || nobody || decided || pending !== null;

  async function send(how: 'answer' | 'back') {
    if (cannotDecide) return;
    setError(null);
    const said = body.trim();
    if (!said) {
      setNeedsText(true);
      field.current?.focus();
      return;
    }
    setPending(how);
    try {
      const result = agent
        ? (await runComment({ variables: { input: { issueId: listed.id, body: `@${agent.handle} ${said}` } } })).data?.commentCreate
        : askedBack
          ? (await runReply({ variables: { requestId: item.subjectId, body: said } })).data?.agentRequestReply
          : (await runAnswer({ variables: { input: { requestId: item.subjectId, body: said, state: how === 'back' ? 'input-required' : 'completed' } } })).data?.agentRequestAnswer;
      if (!result?.success) {
        setError(refusal(result?.message, 'attention.request.sendFailed'));
        return;
      }
      recordFinalDecision(t('attention.question.sentOn', { identifier: listed.identifier }), { quiet: true });
      setBody(dropSent(body, ''));
      onDecided({
        badge: how === 'back' ? 'attention.item.askedBack' : 'attention.item.answered',
        title: (say) => say(how === 'back' ? 'attention.question.askedBack' : 'attention.question.answered', { who }),
        detail: (say) => how === 'back' ? say('attention.question.comesBack') : say('attention.question.yourAnswer', { answer: onOneLine(said) }),
        revision: work.revision,
        final: true,
        undoId: null,
      });
      await Promise.all([refresh(), about.reloadComments()]);
    } catch (failure) {
      setError(changeFailure(failure, 'attention.request.sendFailed'));
    } finally {
      setPending(null);
    }
  }

  // Both keys lead to the answer: there is nothing to decide without words.
  useDecisionKeys(item.id, { main: () => field.current?.focus(), other: () => field.current?.focus() });

  return (
    <DecisionArticle
      item={item}
      about={about}
      label={t('attention.question.label', { identifier: listed.identifier })}
      ask={loading ? t('attention.question.waits') : t(askedBack ? 'attention.question.askBack' : 'attention.question.ask', { who })}
      warnings={blockerWarnings(about, t)}
      bar={(
        <DecisionBar
          label={t('attention.decision.yours')}
          outcome={outcome}
          nextLabel={nextLabel}
          onNext={onNext}
          readOnly={readOnly}
          error={error}
          onShowNewest={() => void reload().then(() => { setError(null); focusSoon(); }, () => undefined)}
          form={(
            <label className="finished-review__reason">
              <span>{t('attention.question.yours')}</span>
              <TextArea
                ref={field}
                rows={3}
                value={body}
                disabled={nobody || unread || lookingForQuestion}
                readOnly={pending !== null}
                aria-invalid={needsText && !body.trim()}
                placeholder={t('attention.question.placeholder')}
                onChange={(event) => { setBody(event.target.value); setNeedsText(false); }}
                onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void send('answer'); } }}
              />
            </label>
          )}
          loud={needsText}
          say={needsText ? <strong>{t('attention.question.writeFirst')}</strong>
            : failed && (unread || lookingForQuestion) ? t('review.finished.sayUnread')
            : nobody ? t('attention.decision.noAgent')
            : t('attention.question.say')}
          buttons={(
            <>
              {request && !askedBack ? (
                <Btn size="md" variant="subtle" disabled={cannotDecide} onClick={() => void send('back')}>
                  {pending === 'back' ? t('attention.question.sending') : t('attention.question.sendBack')}
                </Btn>
              ) : null}
              <Btn size="md" variant="accent" disabled={cannotDecide} onClick={() => void send('answer')}>
                {pending === 'answer' ? t('attention.question.sending') : t('attention.question.send')}
              </Btn>
            </>
          )}
        />
      )}
    >
      {loading || (lookingForQuestion && !failed) ? <LoadingState>{t('common.loading')}</LoadingState> : lookingForQuestion ? null : (
        <blockquote className="decision-question"><MarkdownRenderer content={question} /></blockquote>
      )}
      {askedBack && request?.body ? (
        <section className="finished-review__section" aria-label={t('attention.question.youAsked')}>
          <h3>{t('attention.question.youAsked')}</h3>
          <MarkdownRenderer content={request.body} size="sm" />
        </section>
      ) : null}
      <section className="finished-review__section" aria-label={t('issue.contract.acceptance')}>
        <h3>{t('issue.contract.acceptance')}</h3>
        {work.acceptance?.trim() ? <MarkdownRenderer content={work.acceptance} size="sm" /> : <EmptyState size="inline" title={t('review.finished.noAcceptance')} />}
        {work.description?.trim() ? (
          <details className="finished-review__description" open={!work.acceptance?.trim()}>
            <summary>{t('issue.field.description')}</summary>
            <MarkdownRenderer content={work.description} size="sm" />
          </details>
        ) : null}
        <p><Link to={`/work/${listed.id}`}>{t('attention.decision.runs')}</Link></p>
      </section>
      <DecisionComments about={about} withBox={false} />
    </DecisionArticle>
  );
}
