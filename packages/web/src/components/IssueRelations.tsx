import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useState } from 'react';

import {
  ISSUE_RELATIONS_QUERY,
  WORK_LINK_DELETE_MUTATION,
  WORK_LINK_MUTATION,
} from '../board/queries';
import type {
  IssueRelationsQueryData,
  IssueRelationsQueryVariables,
  WorkLinkDeleteMutationData,
  WorkLinkDeleteMutationVariables,
  WorkLinkMutationData,
  WorkLinkMutationVariables,
} from '../board/types';
import { loadErrorMessage } from '../lib/load-errors';
import { stateLabel, useT, type PlainMessageKey } from '../i18n';
import { ADDABLE_RELATIONS, groupRelations, isOpenBlocker, relationLabel, relationSummary, type RelationGroup } from '../work/relations';
import { Btn } from './Primitives';
import { StatusIcon } from './StatusIcon';
import { LINKS_CHANGED_EVENT, type LinksChangedDetail } from '../undo/LinkUndoHost';
import { recordLinkGesture } from '../undo/status-undo';
import { Select } from './controls';
import { InlineError } from './status';

/** Why a change did not go through: the server's own words, or a message the app names by key. */
type Failure = { key: PlainMessageKey } | { text: string };

/** The server's words for a refusal; when it said nothing, the message the app names by key. */
function refusal(message: string | null | undefined): Failure {
  const text = message?.trim();
  return text ? { text } : { key: 'issue.relations.refused' };
}

interface IssueRelationsProps {
  issueId: string;
  disabled?: boolean;
  onOpen: (issueId: string) => void;
}

export function IssueRelations({ issueId, disabled = false, onOpen }: IssueRelationsProps) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const [relationKey, setRelationKey] = useState(ADDABLE_RELATIONS[0]!.key);
  const [target, setTarget] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const errorText = error ? ('key' in error ? t(error.key) : error.text) : null;

  const { data, loading, error: loadError, refetch } = useQuery<IssueRelationsQueryData, IssueRelationsQueryVariables>(
    ISSUE_RELATIONS_QUERY,
    { variables: { id: issueId }, fetchPolicy: 'cache-and-network' },
  );
  // The board's blocked markers come from the same links, so refresh it too.
  const [createLink] = useMutation<WorkLinkMutationData, WorkLinkMutationVariables>(
    WORK_LINK_MUTATION,
    { refetchQueries: ['BoardPage'] },
  );
  const [deleteLink] = useMutation<WorkLinkDeleteMutationData, WorkLinkDeleteMutationVariables>(WORK_LINK_DELETE_MUTATION, {
    refetchQueries: ['BoardPage'],
  });

  const links = data?.issue?.id === issueId ? data.issue.links?.nodes ?? [] : [];
  const groups: RelationGroup[] = groupRelations(issueId, links);
  const selfIdentifier = links.find((link) => link.from.id === issueId)?.from.identifier
    ?? links.find((link) => link.to.id === issueId)?.to.identifier
    ?? issueId;

  // An undo/redo changed links on this issue: show the server's version.
  useEffect(() => {
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<LinksChangedDetail>).detail;
      if (detail?.issueIds.includes(issueId)) void refetch();
    };
    window.addEventListener(LINKS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(LINKS_CHANGED_EVENT, onChanged);
  }, [issueId, refetch]);

  /** `action` resolves to null on success, or the reason the server gave for refusing. */
  async function run(action: () => Promise<Failure | null>) {
    setError(null);
    setPending(true);
    try {
      const failure = await action();
      if (failure === null) {
        await refetch();
      } else {
        setError(failure);
      }
    } catch (caught) {
      setError(caught instanceof Error ? { text: caught.message } : { key: 'issue.relations.changeFailed' });
    } finally {
      setPending(false);
    }
  }

  function submitAdd() {
    const relation = ADDABLE_RELATIONS.find((candidate) => candidate.key === relationKey);
    const other = target.trim().toUpperCase();
    if (!relation || !other) return;
    void run(async () => {
      const result = await createLink({
        variables: {
          fromId: relation.reverse ? other : issueId,
          toId: relation.reverse ? issueId : other,
          type: relation.type,
        },
      });
      const payload = result?.data?.workLink;
      if (!payload?.success) return refusal(payload?.message);
      if (payload.link) {
        recordLinkGesture([{
          linkId: payload.link.id,
          fromId: relation.reverse ? other : issueId,
          toId: relation.reverse ? issueId : other,
          type: relation.type,
          summary: relationSummary(selfIdentifier, relation, other),
          issueIds: [issueId, other],
          phase: 'linked',
        }]);
      }
      setTarget('');
      setAdding(false);
      return null;
    });
  }

  return (
    <div className="issue-panel__section issue-relations" aria-label={t('issue.relations.title')}>
      <div className="issue-relations__header">
        <span className="issue-panel__label">{t('issue.relations.title')}</span>
        {!adding ? (
          <Btn variant="ghost" size="sm" disabled={disabled || pending} onClick={() => setAdding(true)}>
            {t('issue.relations.add')}
          </Btn>
        ) : null}
      </div>

      {loadError && links.length === 0 ? (
        <InlineError>{loadErrorMessage(loadError, t('issue.relations.loadFailed'), t('issue.relations.title'))}</InlineError>
      ) : loading && !data ? (
        <p className="issue-panel__empty-hint">{t('issue.relations.loading')}</p>
      ) : groups.length === 0 && !adding ? (
        <p className="issue-panel__empty-hint">{t('issue.relations.empty')}</p>
      ) : null}

      {groups.map((group) => (
        <div key={group.key} className="issue-relations__group">
          <span className="issue-relations__group-label">
            {group.label} · {group.rows.length}
          </span>
          <div className="issue-children" role="list" aria-label={group.label}>
            {group.rows.map((row) => {
              const blocking = group.key === 'blocked-by' && isOpenBlocker(row.other);
              return (
                <div
                  key={row.linkId}
                  role="listitem"
                  className={`issue-relations__row${blocking ? ' issue-relations__row--open-blocker' : ''}`}
                >
                  <button
                    type="button"
                    className="issue-children__row issue-relations__open"
                    onClick={() => onOpen(row.other.id)}
                    aria-label={t('common.openIdentifier', { identifier: row.other.identifier })}
                  >
                    <span className="issue-children__id">{row.other.identifier}</span>
                    <StatusIcon stateName={row.other.state?.name ?? ''} size={12} />
                    <span className="issue-children__title">{row.other.title}</span>
                    <span className="issue-relations__state">
                      {row.other.commitmentStatus === 'CANDIDATE' ? t('issue.relations.candidate') : (row.other.state ? stateLabel(row.other.state) : '')}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="issue-relations__remove"
                    aria-label={t('relation.remove', { relation: group.label.toLowerCase(), identifier: row.other.identifier })}
                    title={t('issue.relations.remove')}
                    disabled={disabled || pending}
                    onClick={() =>
                      void run(async () => {
                        const result = await deleteLink({ variables: { id: row.linkId } });
                        const payload = result?.data?.workLinkDelete;
                        if (!payload?.success) return refusal(payload?.message);
                        const link = links.find((candidate) => candidate.id === row.linkId);
                        if (link) {
                          recordLinkGesture([{
                            linkId: null,
                            fromId: link.from.id,
                            toId: link.to.id,
                            type: link.type,
                            summary: relationSummary(selfIdentifier, group, row.other.identifier),
                            issueIds: [link.from.id, link.to.id],
                            phase: 'unlinked',
                          }]);
                        }
                        return null;
                      })
                    }
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {adding ? (
        <form
          className="issue-relations__form"
          onSubmit={(event) => {
            event.preventDefault();
            submitAdd();
          }}
        >
          <Select
            aria-label={t('issue.relations.typeLabel')}
            value={relationKey}
            disabled={pending}
            onChange={(event) => setRelationKey(event.target.value)}
          >
            {ADDABLE_RELATIONS.map((relation) => (
              <option key={relation.key} value={relation.key}>
                {relationLabel(relation)}
              </option>
            ))}
          </Select>
          <input
            aria-label={t('issue.relations.targetLabel')}
            placeholder="INV-123"
            value={target}
            disabled={pending}
            autoFocus
            onChange={(event) => setTarget(event.target.value)}
          />
          <Btn variant="primary" size="sm" disabled={pending || !target.trim()} onClick={submitAdd}>
            {t('common.add')}
          </Btn>
          <Btn
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => {
              setAdding(false);
              setTarget('');
              setError(null);
            }}
          >
            {t('common.cancel')}
          </Btn>
        </form>
      ) : null}

      {errorText ? (
        <InlineError>
          {errorText}
        </InlineError>
      ) : null}
    </div>
  );
}
