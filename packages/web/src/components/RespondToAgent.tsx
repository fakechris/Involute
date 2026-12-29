import { useState } from 'react';
import { useMutation } from '@apollo/client/react';

import { COMMENT_CREATE_MUTATION } from '../board/queries';
import type { CommentCreateMutationVariables } from '../board/types';
import { useT } from '../i18n';
import { failureText, refusal, type Failure } from '../lib/failure';
import { useDraft } from '../lib/drafts';
import { changeErrorMessage } from '../lib/load-errors';
import { InlineError } from './status';

/**
 * Answer an agent that asked for a decision (INV-794): the reply is a comment
 * that mentions the agent, which opens a request the agent picks up — the
 * same path as an @mention anywhere else, so nothing new to learn or poll.
 */
export function RespondToAgent({ workId, agent }: { workId: string; agent: { id: string; handle: string | null; name: string | null } }) {
  const t = useT();
  const [body, setBody] = useDraft(`respond:${workId}:${agent.id}`, '');
  const [error, setError] = useState<Failure | null>(null);
  const [sent, setSent] = useState(false);
  const [runComment, state] = useMutation<{ commentCreate: { success: boolean; message?: string | null } }, CommentCreateMutationVariables>(COMMENT_CREATE_MUTATION, {
    // A person's word on the work closes the decision request in Needs you (INV-1092).
    refetchQueries: ['WorkContextPage', 'AttentionPage', 'WaitingDecisions'],
  });
  if (!agent.handle) return null;

  async function send() {
    setError(null);
    setSent(false);
    try {
      const result = await runComment({ variables: { input: { issueId: workId, body: `@${agent.handle} ${body.trim()}` } } });
      if (!result.data?.commentCreate.success) {
        setError(refusal(result.data?.commentCreate.message, 'attention.respond.failed'));
        return;
      }
      setBody('');
      setSent(true);
    } catch (failure) {
      setError({ text: changeErrorMessage(failure, t('attention.respond.failed')) });
    }
  }

  return (
    <div className="request-actions">
      <textarea
        aria-label={t('attention.respond.ariaLabel', { handle: agent.handle })}
        placeholder={t('attention.respond.placeholder', { handle: agent.handle })}
        rows={2}
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      <button type="button" className="ui-action ui-action--accent" disabled={!body.trim() || state?.loading} onClick={() => void send()}>
        {t('attention.respond.button')}
      </button>
      {sent ? <span role="status">{t('attention.respond.sent', { handle: agent.handle })}</span> : null}
      {error ? (
        <InlineError>
          {failureText(error)}
        </InlineError>
      ) : null}
    </div>
  );
}
