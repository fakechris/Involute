import { useState } from 'react';
import { useMutation, useQuery } from '@apollo/client/react';

import { loadErrorMessage } from '../lib/load-errors';
import { readStoredTeamKey } from '../board/utils';
import { WORK_LINK_MUTATION, WORK_HYGIENE_QUERY } from '../work/queries';
import type { WorkHygieneQueryData, HygieneRef } from '../work/types';
import type { WorkLinkMutationData, WorkLinkMutationVariables } from '../board/types';
import { PageBody, PageHeader } from '../components/layout';
import { Btn } from '../components/Primitives';
import { IssueRow } from '../components/list';
import { Badge, EmptyState, InlineError, LoadingState, StatRow, StatTile } from '../components/status';
import { Message, useT } from '../i18n';
import type { PlainMessageKey } from '../i18n';

/**
 * Where the team's work graph falls short of norm v1 (INV-718/721): the
 * numbers to watch go to zero, with each item one click away. Recording a
 * worded dependency is offered inline; everything else is fixed on the item.
 */
export function HygienePage() {
  const t = useT();
  const teamKey = readStoredTeamKey() ?? 'INV';
  const { data, loading, error, refetch } = useQuery<WorkHygieneQueryData, { teamKey: string }>(WORK_HYGIENE_QUERY, {
    variables: { teamKey },
  });
  const [runLink] = useMutation<WorkLinkMutationData, WorkLinkMutationVariables>(WORK_LINK_MUTATION);
  const [linkError, setLinkError] = useState<string | null>(null);
  const hygiene = data?.workHygiene;
  /** "A mentions B": the second item as an inline reference. */
  const itemRef = (ref: HygieneRef) => <IssueRow as="div" variant="compact" issue={ref} open="drawer" />;

  const stats: Array<[PlainMessageKey, number]> = [
    ['ops.hygiene.stat.unplaced', hygiene?.unplacedCount ?? 0],
    ['ops.hygiene.stat.unlinkedMentions', hygiene?.unlinkedMentionCount ?? 0],
    ['ops.hygiene.stat.dependencyWithoutBlocks', hygiene?.dependencyWithoutBlocksCount ?? 0],
    ['ops.hygiene.stat.researchWithoutDownstream', hygiene?.researchWithoutDownstreamCount ?? 0],
    ['ops.hygiene.stat.researchClosable', hygiene?.researchClosableCount ?? 0],
    ['ops.hygiene.stat.researchWithoutAttachment', hygiene?.researchWithoutAttachmentCount ?? 0],
    ['ops.hygiene.stat.reviewWithoutDelivery', hygiene?.reviewWithoutDeliveryLinksCount ?? 0],
    ['ops.hygiene.stat.incidentsWithoutDownstream', hygiene?.incidentsWithoutDownstreamCount ?? 0],
    ['ops.hygiene.stat.incidentsWithoutPostmortem', hygiene?.incidentsWithoutPostmortemCount ?? 0],
    ['ops.hygiene.stat.overdueFollowUps', hygiene?.overdueFollowUpCount ?? 0],
  ];

  return (
    <div className="observation-page">
      <PageHeader title={t('shell.nav.hygiene')} hint={t('ops.hygiene.hint', { team: teamKey })} />
      <PageBody width="wide">
        {error ? (
          <div role="alert">
            <EmptyState
              title={t('ops.hygiene.errorTitle')}
              body={loadErrorMessage(error)}
              action={<Btn variant="subtle" onClick={() => void refetch()}>{t('common.retry')}</Btn>}
            />
          </div>
        ) : loading && !hygiene ? (
          <LoadingState />
        ) : hygiene ? (
          <div className="hygiene">
            <StatRow aria-label={t('ops.hygiene.summaryLabel')}>
              {stats.map(([key, count]) => (
                <StatTile key={key} tone={count ? 'warn' : 'success'} value={count} label={t(key)} />
              ))}
            </StatRow>

            <section aria-label={t('ops.hygiene.stat.unplaced')}>
              <h2>{t('ops.hygiene.sectionCount', { label: t('ops.hygiene.stat.unplaced'), count: hygiene.unplacedCount })}</h2>
              <p className="observation-hint">{t('ops.hygiene.hint.unplaced')}</p>
              <ul className="list-rows">
                {hygiene.unplaced.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} meta={`${item.kind} · ${item.repository ?? t('ops.hygiene.noRepository')}`} />
                ))}
              </ul>
            </section>

            <section aria-label={t('ops.hygiene.stat.dependencyWithoutBlocks')}>
              <h2>{t('ops.hygiene.sectionCount', { label: t('ops.hygiene.stat.dependencyWithoutBlocks'), count: hygiene.dependencyWithoutBlocksCount })}</h2>
              <p className="observation-hint">{t('ops.hygiene.hint.dependencies')}</p>
              {linkError ? <InlineError>{linkError}</InlineError> : null}
              <ul className="list-rows">
                {hygiene.dependencyWithoutBlocks.map((pair) => (
                  <IssueRow
                    open="drawer"
                    key={`${pair.from.id}>${pair.to.id}`}
                    issue={pair.from}
                    meta={<Message id="ops.hygiene.mentions" values={{ reference: itemRef(pair.to) }} />}
                    trailing={
                    <button
                      type="button"
                      className="ui-action"
                      onClick={async () => {
                        setLinkError(null);
                        try {
                          const result = await runLink({ variables: { fromId: pair.to.id, toId: pair.from.id, type: 'BLOCKS' } });
                          if (!result.data?.workLink.success) {
                            setLinkError(result.data?.workLink.message ?? t('ops.hygiene.recordFailed', { to: pair.to.identifier, from: pair.from.identifier }));
                            return;
                          }
                        } catch (linkFailure) {
                          setLinkError(linkFailure instanceof Error ? linkFailure.message : String(linkFailure));
                          return;
                        }
                        await refetch();
                      }}
                    >
                      {t('ops.hygiene.recordLink', { to: pair.to.identifier, from: pair.from.identifier })}
                    </button>
                    }
                  />
                ))}
              </ul>
            </section>

            <section aria-label={t('ops.hygiene.stat.researchWithoutDownstream')}>
              <h2>{t('ops.hygiene.sectionCount', { label: t('ops.hygiene.stat.researchWithoutDownstream'), count: hygiene.researchWithoutDownstreamCount })}</h2>
              <p className="observation-hint">{t('ops.hygiene.hint.researchDownstream')}</p>
              <ul className="list-rows">
                {hygiene.researchWithoutDownstream.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} />
                ))}
              </ul>
            </section>

            <section aria-label={t('ops.hygiene.stat.researchClosable')}>
              <h2>{t('ops.hygiene.sectionCount', { label: t('ops.hygiene.stat.researchClosable'), count: hygiene.researchClosableCount })}</h2>
              <p className="observation-hint">{t('ops.hygiene.hint.researchClosable')}</p>
              <ul className="list-rows">
                {hygiene.researchClosable.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} />
                ))}
              </ul>
            </section>

            <section aria-label={t('ops.hygiene.stat.researchWithoutAttachment')}>
              <h2>{t('ops.hygiene.sectionCount', { label: t('ops.hygiene.stat.researchWithoutAttachment'), count: hygiene.researchWithoutAttachmentCount })}</h2>
              <p className="observation-hint">{t('ops.hygiene.hint.researchAttachment')}</p>
              <ul className="list-rows">
                {hygiene.researchWithoutAttachment.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} />
                ))}
              </ul>
            </section>

            <section aria-label={t('ops.hygiene.stat.reviewWithoutDelivery')}>
              <h2>{t('ops.hygiene.sectionCount', { label: t('ops.hygiene.stat.reviewWithoutDelivery'), count: hygiene.reviewWithoutDeliveryLinksCount })}</h2>
              <p className="observation-hint">{t('ops.hygiene.hint.reviewWithoutDelivery')}</p>
              <ul className="list-rows">
                {hygiene.reviewWithoutDeliveryLinks.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} />
                ))}
              </ul>
            </section>

            <section aria-label={t('ops.hygiene.stat.overdueFollowUps')}>
              <h2>{t('ops.hygiene.sectionCount', { label: t('ops.hygiene.stat.overdueFollowUps'), count: hygiene.overdueFollowUpCount })}</h2>
              <p className="observation-hint">{t('ops.hygiene.hint.overdueFollowUps')}</p>
              <ul className="list-rows">
                {hygiene.overdueFollowUps.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} />
                ))}
              </ul>
            </section>

            <section aria-label={t('ops.hygiene.stat.incidentsWithoutDownstream')}>
              <h2>{t('ops.hygiene.sectionCount', { label: t('ops.hygiene.stat.incidentsWithoutDownstream'), count: hygiene.incidentsWithoutDownstreamCount })}</h2>
              <p className="observation-hint">
                <Message
                  id="ops.hygiene.hint.incidentsWithoutDownstream"
                  values={{
                    relation: <strong>{t('issue.relations.title')} → {t('issue.relations.add')} → {t('relation.derivedFrom')}</strong>,
                    add: <strong>{t('common.add')}</strong>,
                  }}
                />
              </p>
              <ul className="list-rows">
                {hygiene.incidentsWithoutDownstream.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} meta={<Badge mono>{item.severity ?? t('ops.hygiene.noSeverity')}</Badge>} />
                ))}
              </ul>
            </section>

            <section aria-label={t('ops.hygiene.stat.incidentsWithoutPostmortem')}>
              <h2>{t('ops.hygiene.sectionCount', { label: t('ops.hygiene.stat.incidentsWithoutPostmortem'), count: hygiene.incidentsWithoutPostmortemCount })}</h2>
              <p className="observation-hint">{t('ops.hygiene.hint.incidentsWithoutPostmortem')}</p>
              <ul className="list-rows">
                {hygiene.incidentsWithoutPostmortem.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} meta={<Badge mono>{item.severity}</Badge>} />
                ))}
              </ul>
            </section>

            <section aria-label={t('ops.hygiene.stat.unlinkedMentions')}>
              <h2>{t('ops.hygiene.sectionCount', { label: t('ops.hygiene.stat.unlinkedMentions'), count: hygiene.unlinkedMentionCount })}</h2>
              <p className="observation-hint">{t('ops.hygiene.hint.unlinkedMentions')}</p>
              <ul className="list-rows">
                {hygiene.unlinkedMentions.map((pair) => (
                  <IssueRow open="drawer" key={`${pair.from.id}>${pair.to.id}`} issue={pair.from} meta={<Message id="ops.hygiene.mentions" values={{ reference: itemRef(pair.to) }} />} />
                ))}
              </ul>
            </section>
          </div>
        ) : null}
      </PageBody>
    </div>
  );
}
