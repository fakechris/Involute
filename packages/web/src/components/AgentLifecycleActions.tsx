import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';

import {
  ACTOR_DEACTIVATE_MUTATION,
  ACTOR_REACTIVATE_MUTATION,
  ACTOR_TRANSFER_OWNER_MUTATION,
  AGENT_OWNER_CANDIDATES_QUERY,
} from '../board/queries';
import type { UserSummary } from '../board/types';
import { useT } from '../i18n';
import { Select, TextInput } from './controls';
import { Btn } from './Primitives';

type Mode = 'idle' | 'deactivate' | 'transfer';

interface OwnerCandidatesData {
  users: { nodes: Array<Pick<UserSummary, 'id' | 'name' | 'email' | 'actorKind' | 'deactivatedAt'>> };
}

/**
 * The lifecycle controls for one actor (INV-605): deactivate, reactivate,
 * transfer ownership. The server already gated and audited these; what was
 * missing was any place in the UI to reach them. Every action asks for a
 * reason, because the reason is what the audit row shows to the next person.
 */
export function AgentLifecycleActions({
  actor,
  onChanged,
}: {
  actor: Pick<UserSummary, 'id' | 'deactivatedAt' | 'owner'>;
  onChanged: () => Promise<unknown> | void;
}) {
  const [mode, setMode] = useState<Mode>('idle');
  const [reason, setReason] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const t = useT();

  const [runDeactivate] = useMutation<{ actorDeactivate: { success: boolean } }, { id: string; reason?: string }>(ACTOR_DEACTIVATE_MUTATION);
  const [runReactivate] = useMutation<{ actorReactivate: { success: boolean } }, { id: string; reason?: string }>(ACTOR_REACTIVATE_MUTATION);
  const [runTransfer] = useMutation<{ actorTransferOwner: { success: boolean } }, { id: string; ownerId: string; reason?: string }>(ACTOR_TRANSFER_OWNER_MUTATION);
  const candidates = useQuery<OwnerCandidatesData>(AGENT_OWNER_CANDIDATES_QUERY, { skip: mode !== 'transfer' });

  const humans = (candidates.data?.users.nodes ?? []).filter(
    (user) => user.actorKind === 'HUMAN' && !user.deactivatedAt && user.id !== actor.owner?.id,
  );

  function reset() {
    setMode('idle');
    setReason('');
    setOwnerId('');
    setError(null);
  }

  async function submit(run: () => Promise<{ data?: Record<string, { success: boolean }> | null | undefined }>, key: string) {
    setError(null);
    setPending(true);
    try {
      const result = await run();
      if (!result?.data?.[key]?.success) {
        setError(t('admin.lifecycle.refused'));
        return;
      }
      reset();
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('admin.lifecycle.failed'));
    } finally {
      setPending(false);
    }
  }

  const reasonField = (label: string) => (
    <TextInput
      aria-label={label}
      placeholder={label}
      value={reason}
      onChange={(event) => setReason(event.target.value)}
    />
  );

  return (
    <section className="issue-panel__section agent-lifecycle" aria-label={t('admin.lifecycle.section')}>
      <span className="issue-panel__label">{t('admin.lifecycle.manage')}</span>
      {mode === 'idle' ? (
        <div className="agent-lifecycle__actions">
          {actor.deactivatedAt ? (
            <Btn variant="subtle" size="md" onClick={() => setMode('deactivate')}>{t('admin.lifecycle.reactivate')}</Btn>
          ) : (
            <Btn variant="subtle" size="md" onClick={() => setMode('deactivate')}>{t('admin.lifecycle.deactivate')}</Btn>
          )}
          <Btn variant="ghost" size="md" onClick={() => setMode('transfer')}>{t('admin.lifecycle.transferOwner')}</Btn>
        </div>
      ) : null}

      {mode === 'deactivate' && !actor.deactivatedAt ? (
        <div className="agent-lifecycle__form">
          <p className="agent-directory__meta">
            {t('admin.lifecycle.deactivateHint')}
          </p>
          {reasonField(t('admin.lifecycle.reasonDeactivate'))}
          <div className="agent-lifecycle__actions">
            <Btn variant="primary" size="md" disabled={pending} onClick={() => void submit(
              () => runDeactivate({ variables: { id: actor.id, ...(reason.trim() ? { reason: reason.trim() } : {}) } }),
              'actorDeactivate',
            )}>
              {pending ? t('admin.lifecycle.deactivating') : t('admin.lifecycle.confirmDeactivate')}
            </Btn>
            <Btn variant="ghost" size="md" onClick={reset}>{t('admin.lifecycle.cancel')}</Btn>
          </div>
        </div>
      ) : null}

      {mode === 'deactivate' && actor.deactivatedAt ? (
        <div className="agent-lifecycle__form">
          <p className="agent-directory__meta">
            {t('admin.lifecycle.reactivateHint')}
          </p>
          {reasonField(t('admin.lifecycle.reasonReactivate'))}
          <div className="agent-lifecycle__actions">
            <Btn variant="primary" size="md" disabled={pending} onClick={() => void submit(
              () => runReactivate({ variables: { id: actor.id, ...(reason.trim() ? { reason: reason.trim() } : {}) } }),
              'actorReactivate',
            )}>
              {pending ? t('admin.lifecycle.reactivating') : t('admin.lifecycle.confirmReactivate')}
            </Btn>
            <Btn variant="ghost" size="md" onClick={reset}>{t('admin.lifecycle.cancel')}</Btn>
          </div>
        </div>
      ) : null}

      {mode === 'transfer' ? (
        <div className="agent-lifecycle__form">
          <p className="agent-directory__meta">
            {t('admin.lifecycle.transferHint')}
          </p>
          <Select aria-label={t('admin.lifecycle.newOwner')} value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
            <option value="">{candidates.loading ? t('admin.lifecycle.loadingPeople') : t('admin.lifecycle.choosePerson')}</option>
            {humans.map((user) => (
              <option key={user.id} value={user.id}>{user.name ?? user.email ?? user.id}</option>
            ))}
          </Select>
          {reasonField(t('admin.lifecycle.reasonTransfer'))}
          <div className="agent-lifecycle__actions">
            <Btn variant="primary" size="md" disabled={pending || !ownerId} onClick={() => void submit(
              () => runTransfer({ variables: { id: actor.id, ownerId, ...(reason.trim() ? { reason: reason.trim() } : {}) } }),
              'actorTransferOwner',
            )}>
              {pending ? t('admin.lifecycle.transferring') : t('admin.lifecycle.confirmTransfer')}
            </Btn>
            <Btn variant="ghost" size="md" onClick={reset}>{t('admin.lifecycle.cancel')}</Btn>
          </div>
        </div>
      ) : null}

      {error ? <p className="agent-lifecycle__error" role="alert">{error}</p> : null}
    </section>
  );
}
