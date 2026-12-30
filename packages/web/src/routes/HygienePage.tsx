import { useState, type ReactNode } from 'react';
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
import { formatNumber, Message, useT } from '../i18n';
import { usePhoneScreen } from '../lib/phone-screen';
import type { PlainMessageKey } from '../i18n';

/**
 * Where the team's work graph falls short of norm v1 (INV-718/721): the
 * numbers to watch go to zero, with each item one click away. Recording a
 * worded dependency is offered inline; everything else is fixed on the item.
 */
export function HygienePage() {
  const t = useT();
  const isPhone = usePhoneScreen();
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
            {isPhone ? null : <StatRow aria-label={t('ops.hygiene.summaryLabel')}>
              {stats.map(([key, count]) => (
                <StatTile key={key} tone={count ? 'warn' : 'success'} value={count} label={t(key)} />
              ))}
            </StatRow>}

            <HygieneSection label={t('ops.hygiene.stat.unplaced')} count={hygiene.unplacedCount} hint={t('ops.hygiene.hint.unplaced')}>
              <ul className="list-rows">
                {hygiene.unplaced.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} meta={`${item.kind} · ${item.repository ?? t('ops.hygiene.noRepository')}`} />
                ))}
              </ul>
            </HygieneSection>

            <HygieneSection label={t('ops.hygiene.stat.dependencyWithoutBlocks')} count={hygiene.dependencyWithoutBlocksCount} hint={t('ops.hygiene.hint.dependencies')}>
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
            </HygieneSection>

            <HygieneSection label={t('ops.hygiene.stat.researchWithoutDownstream')} count={hygiene.researchWithoutDownstreamCount} hint={t('ops.hygiene.hint.researchDownstream')}>
              <ul className="list-rows">
                {hygiene.researchWithoutDownstream.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} />
                ))}
              </ul>
            </HygieneSection>

            <HygieneSection label={t('ops.hygiene.stat.researchClosable')} count={hygiene.researchClosableCount} hint={t('ops.hygiene.hint.researchClosable')}>
              <ul className="list-rows">
                {hygiene.researchClosable.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} />
                ))}
              </ul>
            </HygieneSection>

            <HygieneSection label={t('ops.hygiene.stat.researchWithoutAttachment')} count={hygiene.researchWithoutAttachmentCount} hint={t('ops.hygiene.hint.researchAttachment')}>
              <ul className="list-rows">
                {hygiene.researchWithoutAttachment.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} />
                ))}
              </ul>
            </HygieneSection>

            <HygieneSection label={t('ops.hygiene.stat.reviewWithoutDelivery')} count={hygiene.reviewWithoutDeliveryLinksCount} hint={t('ops.hygiene.hint.reviewWithoutDelivery')}>
              <ul className="list-rows">
                {hygiene.reviewWithoutDeliveryLinks.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} />
                ))}
              </ul>
            </HygieneSection>

            <HygieneSection label={t('ops.hygiene.stat.overdueFollowUps')} count={hygiene.overdueFollowUpCount} hint={t('ops.hygiene.hint.overdueFollowUps')}>
              <ul className="list-rows">
                {hygiene.overdueFollowUps.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} />
                ))}
              </ul>
            </HygieneSection>

            <HygieneSection label={t('ops.hygiene.stat.incidentsWithoutDownstream')} count={hygiene.incidentsWithoutDownstreamCount} hint={(
                <Message
                  id="ops.hygiene.hint.incidentsWithoutDownstream"
                  values={{
                    relation: <strong>{t('issue.relations.title')} → {t('issue.relations.add')} → {t('relation.derivedFrom')}</strong>,
                    add: <strong>{t('common.add')}</strong>,
                  }}
                />
              )}>
              <ul className="list-rows">
                {hygiene.incidentsWithoutDownstream.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} meta={<Badge mono>{item.severity ?? t('ops.hygiene.noSeverity')}</Badge>} />
                ))}
              </ul>
            </HygieneSection>

            <HygieneSection label={t('ops.hygiene.stat.incidentsWithoutPostmortem')} count={hygiene.incidentsWithoutPostmortemCount} hint={t('ops.hygiene.hint.incidentsWithoutPostmortem')}>
              <ul className="list-rows">
                {hygiene.incidentsWithoutPostmortem.map((item) => (
                  <IssueRow open="drawer" key={item.id} issue={item} meta={<Badge mono>{item.severity}</Badge>} />
                ))}
              </ul>
            </HygieneSection>

            <HygieneSection label={t('ops.hygiene.stat.unlinkedMentions')} count={hygiene.unlinkedMentionCount} hint={t('ops.hygiene.hint.unlinkedMentions')}>
              <ul className="list-rows">
                {hygiene.unlinkedMentions.map((pair) => (
                  <IssueRow open="drawer" key={`${pair.from.id}>${pair.to.id}`} issue={pair.from} meta={<Message id="ops.hygiene.mentions" values={{ reference: itemRef(pair.to) }} />} />
                ))}
              </ul>
            </HygieneSection>
          </div>
        ) : null}
      </PageBody>
    </div>
  );
}

/** One thing to fix, with how many there are. On a phone each folds, so all ten fit on the screen. */
function HygieneSection({ label, count, hint, children }: { label: string; count: number; hint: ReactNode; children: ReactNode }) {
  const t = useT();
  if (usePhoneScreen()) {
    return (
      <details className="hygiene__fold">
        <summary><span>{label}</span><span className="hygiene__count">{formatNumber(count)}</span></summary>
        <p className="observation-hint">{hint}</p>
        {children}
      </details>
    );
  }
  return (
    <section aria-label={label}>
      <h2>{t('ops.hygiene.sectionCount', { label, count })}</h2>
      <p className="observation-hint">{hint}</p>
      {children}
    </section>
  );
}
