import { useState } from 'react';
import { useMutation } from '@apollo/client/react';

import { AGENT_REQUEST_ANSWER_MUTATION, AGENT_REQUEST_REPLY_MUTATION } from '../board/queries';
import type { SessionViewer } from '../lib/session';
import type { WorkContextRequest } from '../work/types';
import { Select } from './controls';
import { InlineError } from './status';
import { useT } from '../i18n';
import { failureText, refusal, type Failure } from '../lib/failure';
import { useDraft } from '../lib/drafts';
import { changeErrorMessage } from '../lib/load-errors';

const OPEN = new Set(['SUBMITTED', 'WORKING', 'submitted', 'working']);
const ASKED_BACK = new Set(['INPUT_REQUIRED', 'input-required']);
// The Needs you queue drops a request once it is replied to or answered (INV-1092).
const REFETCH = ['WorkContextPage', 'IssuePage', 'AttentionPage', 'WaitingDecisions'];

type AnswerState = 'completed' | 'failed' | 'input-required';

/**
 * What a person can do with a request on the work page itself (INV-794):
 * the person it is addressed to answers it (done, cannot do it, or ask back);
 * the person who asked replies when it was asked back. An admin can act for
 * either, saying why. Nothing here for anyone else.
 */
export function AgentRequestActions({ request, viewer }: { request: WorkContextRequest; viewer: SessionViewer | null }) {
  const t = useT();
  const [body, setBody] = useDraft(`answer:${request.id}`, '');
  const [state, setState] = useState<AnswerState>('completed');
  const [overrideReason, setOverrideReason] = useDraft(`answer-reason:${request.id}`, '');
  const [error, setError] = useState<Failure | null>(null);
  const [runAnswer, answerState] = useMutation<
    { agentRequestAnswer: { success: boolean; message?: string | null } },
    { input: { requestId: string; body: string; state: AnswerState; overrideReason?: string | null } }
  >(AGENT_REQUEST_ANSWER_MUTATION, { refetchQueries: REFETCH });
  const [runReply, replyState] = useMutation<
    { agentRequestReply: { success: boolean; message?: string | null } },
    { requestId: string; body: string; overrideReason?: string | null }
  >(AGENT_REQUEST_REPLY_MUTATION, { refetchQueries: REFETCH });

  if (!viewer) return null;
  const isAdmin = viewer.globalRole === 'ADMIN';
  const answering = OPEN.has(request.state) && (request.targetActor.id === viewer.id || isAdmin);
  const replying = ASKED_BACK.has(request.state) && (request.requestedByActor?.id === viewer.id || isAdmin);
  if (!answering && !replying) return null;
  const onBehalf = answering ? request.targetActor.id !== viewer.id : request.requestedByActor?.id !== viewer.id;
  const pending = Boolean(answerState?.loading || replyState?.loading);

  async function submit() {
    setError(null);
    const reason = onBehalf ? overrideReason.trim() : null;
    try {
      const ok = answering
        ? (await runAnswer({ variables: { input: { requestId: request.id, body: body.trim(), state, overrideReason: reason } } })).data?.agentRequestAnswer
        : (await runReply({ variables: { requestId: request.id, body: body.trim(), overrideReason: reason } })).data?.agentRequestReply;
      if (!ok?.success) {
        setError(refusal(ok?.message, 'attention.request.sendFailed'));
        return;
      }
      setBody('');
      setOverrideReason('');
    } catch (failure) {
      setError({ text: changeErrorMessage(failure, t('attention.request.sendFailed')) });
    }
  }

  const label = answering ? t('attention.request.answer') : t('attention.request.reply');
  return (
    <div className="request-actions">
      <textarea
        aria-label={answering ? t('attention.request.answerLabel', { id: request.id }) : t('attention.request.replyLabel', { id: request.id })}
        placeholder={answering ? t('attention.request.answerPlaceholder') : t('attention.request.replyPlaceholder')}
        rows={2}
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      {answering ? (
        <Select aria-label={t('attention.request.answerAs')} value={state} onChange={(event) => setState(event.target.value as AnswerState)}>
          <option value="completed">{t('attention.request.state.completed')}</option>
          <option value="failed">{t('attention.request.state.failed')}</option>
          <option value="input-required">{t('attention.request.state.inputRequired')}</option>
        </Select>
      ) : null}
      {onBehalf ? (
        <input
          aria-label={t('attention.request.onBehalf')}
          placeholder={t('attention.request.onBehalf')}
          value={overrideReason}
          onChange={(event) => setOverrideReason(event.target.value)}
        />
      ) : null}
      <button
        type="button"
        className="ui-action ui-action--accent"
        disabled={!body.trim() || (onBehalf && !overrideReason.trim()) || pending}
        onClick={() => void submit()}
      >
        {onBehalf ? t('attention.request.onBehalfButton', { label }) : label}
      </button>
      {error ? (
        <InlineError>
          {failureText(error)}
        </InlineError>
      ) : null}
    </div>
  );
}
