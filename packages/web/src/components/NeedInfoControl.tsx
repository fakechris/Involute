import { useState } from 'react';
import { useMutation } from '@apollo/client/react';

import { NEED_INFO_REQUEST_MUTATION, NEED_INFO_WITHDRAW_MUTATION } from '../board/queries';
import type { AgentRequestSummary, UserSummary } from '../board/types';
import type { SessionViewer } from '../lib/session';
import { useT } from '../i18n';
import { readDraft, useDraft } from '../lib/drafts';
import { changeErrorMessage } from '../lib/load-errors';
import { Select } from './controls';
import { InlineError } from './status';

// Needs you drops a needinfo once it is answered or withdrawn.
const REFETCH = ['IssuePage', 'WorkContextPage', 'AttentionPage'];
const OPEN = new Set(['SUBMITTED', 'WORKING', 'INPUT_REQUIRED', 'submitted', 'working', 'input-required']);

type Person = Pick<UserSummary, 'id' | 'name' | 'email' | 'actorKind'>;

/**
 * Ask a named person — the reporter, a teammate, an agent — for information
 * on this work (needinfo, INV-1119). It waits in their Needs you (or an
 * agent's agent_inbox) until they answer or write any comment here; while it
 * waits on a bug's reporter the bug SLA is paused.
 */
export function NeedInfoControl({
  issueId,
  people,
  viewer,
  onChanged,
}: {
  issueId: string;
  people: Person[];
  viewer: SessionViewer | null;
  onChanged?: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(() => Boolean(readDraft(`needinfo:${issueId}`, '')));
  const [targetId, setTargetId] = useState('');
  const [question, setQuestion] = useDraft(`needinfo:${issueId}`, '');
  const [error, setError] = useState<string | null>(null);
  const [run, state] = useMutation<
    { needInfoRequest: { success: boolean; message?: string | null } },
    { input: { workId: string; targetId: string; question: string } }
  >(NEED_INFO_REQUEST_MUTATION, { refetchQueries: REFETCH });

  if (!viewer) return null;
  const choices = people.filter((person) => person.id !== viewer.id && person.actorKind !== 'SERVICE');

  if (!open) {
    return (
      <button type="button" className="ui-action" onClick={() => setOpen(true)}>
        {t('misc.needInfo.open')}
      </button>
    );
  }

  async function submit() {
    setError(null);
    try {
      const result = (await run({ variables: { input: { workId: issueId, targetId, question: question.trim() } } })).data?.needInfoRequest;
      if (!result?.success) {
        setError(result?.message ?? t('misc.needInfo.failed'));
        return;
      }
      setOpen(false);
      setQuestion('');
      setTargetId('');
      onChanged?.();
    } catch (failure) {
      setError(changeErrorMessage(failure, t('misc.needInfo.failed')));
    }
  }

  return (
    <div className="request-actions" role="group" aria-label={t('misc.needInfo.aria')}>
      <Select aria-label={t('misc.needInfo.whoAria')} value={targetId} onChange={(event) => setTargetId(event.target.value)}>
        <option value="">{t('misc.needInfo.chooseWho')}</option>
        {choices.map((person) => (
          <option key={person.id} value={person.id}>
            {person.name ?? person.email ?? person.id}
            {person.actorKind === 'AGENT' ? t('misc.needInfo.agentSuffix') : ''}
          </option>
        ))}
      </Select>
      <textarea
        aria-label={t('misc.needInfo.questionAria')}
        placeholder={t('misc.needInfo.questionPlaceholder')}
        rows={2}
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
      />
      <button type="button" className="ui-action" onClick={() => setOpen(false)}>
        {t('common.cancel')}
      </button>
      <button
        type="button"
        className="ui-action ui-action--accent"
        disabled={!targetId || !question.trim() || Boolean(state?.loading)}
        onClick={() => void submit()}
      >
        {t('misc.needInfo.ask')}
      </button>
      {error ? (
        <InlineError>
          {error}
        </InlineError>
      ) : null}
    </div>
  );
}

/** Whoever raised an open needinfo takes it back; an admin may, with a reason (INV-1119). */
export function NeedInfoWithdrawButton({
  request,
  viewer,
  onChanged,
}: {
  request: AgentRequestSummary;
  viewer: SessionViewer | null;
  onChanged?: () => void;
}) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [run, state] = useMutation<
    { needInfoWithdraw: { success: boolean; message?: string | null } },
    { requestId: string; reason?: string | null }
  >(NEED_INFO_WITHDRAW_MUTATION, { refetchQueries: REFETCH });

  if (!viewer || !request.needInfo || !OPEN.has(request.state)) return null;
  const mine = request.requestedByActor?.id === viewer.id;
  if (!mine && viewer.globalRole !== 'ADMIN') return null;

  async function withdraw() {
    setError(null);
    const reason = mine ? null : window.prompt(t('misc.needInfo.withdrawPrompt'))?.trim() || null;
    if (!mine && !reason) return;
    try {
      const result = (await run({ variables: { requestId: request.id, reason } })).data?.needInfoWithdraw;
      if (!result?.success) {
        setError(result?.message ?? t('misc.needInfo.withdrawFailed'));
        return;
      }
      onChanged?.();
    } catch (failure) {
      setError(changeErrorMessage(failure, t('misc.needInfo.withdrawFailed')));
    }
  }

  return (
    <>
      <button type="button" className="ui-action" disabled={Boolean(state?.loading)} onClick={() => void withdraw()}>
        {t('misc.needInfo.withdraw')}
      </button>
      {error ? (
        <InlineError>
          {error}
        </InlineError>
      ) : null}
    </>
  );
}
