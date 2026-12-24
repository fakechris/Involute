import { useQuery } from '@apollo/client/react';
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';

import { formatMessage, type MessageTemplate } from '@lumenopen/involute-shared/messages';

import { loadErrorMessage } from '../../lib/load-errors';
import { formatList, Message, useLocale, useT, type Locale } from '../../i18n';
import { graph as english } from '../../i18n/locales/en/graph';
import { ISSUE_GRAPH_QUERY } from '../../work/queries';
import type {
  IssueGraphOmittedCounts,
  IssueGraphQueryData,
  IssueGraphQueryVariables,
  WorkGraphNodeRecord,
} from '../../work/types';
import { isOpenBlocker, type GraphEdge, type GraphNode } from '../../work/graph-model';
import { buildNeighbourhood, toRollupLine, type RollupLine } from '../../work/neighbourhood-model';
import { StatusIcon } from '../StatusIcon';
import { Btn } from '../Primitives';
import { InlineError } from '../status';
import { NeighbourhoodMap } from './NeighbourhoodMap';

/**
 * One item's neighbourhood, drawn small enough to live in the issue drawer
 * (INV-1496).
 *
 * A work item is never alone: it sits under a milestone or epic, it has
 * peers under the same parent, and it waits on things that are not finished.
 * None of that is visible on an item page — only the item itself is.
 *
 * Involute already has the typed work graph underneath (CONTAINS, BLOCKS, no
 * cycles). This puts the part of it a reader needs *with the item open* on
 * the screen:
 *
 * - **Where am I** — the chain of ancestors above the item, so the milestone
 *   it belongs to is visible without leaving the page.
 * - **How is it going** — the rollup of the nearest milestone and epic: how
 *   many are done, how many are in flight, how many are stuck.
 * - **Who are my peers** — the siblings under the same parent, and the
 *   sub-issues under this one.
 * - **What am I waiting on** — the blockers, with the open ones first.
 *
 * Every row is a link: clicking one opens that item, and the drawer then
 * shows *its* neighbourhood. The full canvas — the same graph the /graph page
 * draws — is one click away through "Open full graph".
 */

interface IssueNeighbourhoodProps {
  /** The open item. */
  issueId: string;
  /** Used for the "open full graph" link, which addresses items by identifier. */
  issueIdentifier: string;
  /** Repository of the open item, so the board opens on that project. */
  issueRepository?: string | null | undefined;
  /** Opens another item; the caller swaps the open item. */
  onOpen: (issueId: string) => void;
}

/** Board URL that filters to this item's neighbourhood (INV-1758). No `issue=`, so the drawer closes. */
export function neighbourhoodBoardPath(identifier: string, repository?: string | null | undefined): string {
  const params = new URLSearchParams();
  if (repository) params.set('project', repository);
  params.set('query', `neighbourhood:${identifier}`);
  return `/?${params.toString()}`;
}

/** The map's drawing space in the drawer, and how many of each role fit. */
const DRAWER_MAP_WIDTH = 360;
const DRAWER_MAP_HEIGHT = 300;
const DRAWER_MAP_CAPS = { ancestor: 3, sibling: 5, child: 4, blocker: 2, dependent: 2 };

/**
 * One ancestor's progress. The counts stay apart rather than collapsing into
 * a single percentage: "3 of 8 done" and "2 in flight" answer different
 * questions, and a reader deciding whether to lend a hand wants both.
 */
export function RollupCard({ rollup }: { rollup: RollupLine }) {
  const t = useT();
  const label = rollup.total > 0
    ? t('graph.neighbourhood.rollupProgress', { done: rollup.completed, total: rollup.total })
    : t('graph.neighbourhood.rollupEmpty');
  return (
    <div className="issue-neighbourhood__rollup">
      <div className="issue-neighbourhood__rollup-head">
        <span className="mono issue-neighbourhood__rollup-id">{rollup.identifier}</span>
        <span className="issue-neighbourhood__rollup-title">{rollup.title}</span>
      </div>
      <progress
        className="issue-neighbourhood__bar"
        value={rollup.completed}
        max={Math.max(rollup.total, 1)}
        aria-label={`${label} (${Math.round(rollup.ratio * 100)}%)`}
      />
      <div className="issue-neighbourhood__rollup-meta">
        <span>{label}</span>
        <span>{t('graph.neighbourhood.rollupNote')}</span>
        {rollup.inProgress > 0 ? (
          <span className="issue-neighbourhood__chip issue-neighbourhood__chip--progress">
            {t('graph.neighbourhood.inFlight', { count: rollup.inProgress })}
          </span>
        ) : null}
        {rollup.blocked > 0 ? (
          <span className="issue-neighbourhood__chip issue-neighbourhood__chip--blocked">
            {t('graph.neighbourhood.stuck', { count: rollup.blocked })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** One work item in a list: its state, its number, and its title. */
export function NeighbourhoodRow({
  node,
  blockers,
  blocked,
  onOpen,
}: {
  node: GraphNode;
  /** How many things hold this item up. */
  blockers?: GraphNode[];
  /** Whether this item is waiting on something unfinished. */
  blocked?: boolean;
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const held = blockers ?? [];
  return (
    <button
      type="button"
      className={`issue-neighbourhood__row${blocked ? ' issue-neighbourhood__row--blocked' : ''}`}
      onClick={() => onOpen(node.id)}
      aria-label={t('graph.neighbourhood.openLabel', { identifier: node.identifier, title: node.title })}
    >
      <StatusIcon stateName={node.stateName} stateType={node.stateType} size={11} />
      <span className="mono issue-neighbourhood__id">{node.identifier}</span>
      <span className="issue-neighbourhood__title">{node.title}</span>
      {held.length > 0 ? (
        <span
          className="issue-neighbourhood__chip issue-neighbourhood__chip--blocked"
          title={t('graph.neighbourhood.blockedByTitle', { blockers: held.map((blocker) => blocker.identifier).join(', ') })}
        >
          {held.length}
        </span>
      ) : null}
    </button>
  );
}

/** What each kind of omission is called, in words. */
const OMISSION_MESSAGES = {
  siblings: 'graph.neighbourhood.omittedSiblings',
  children: 'graph.neighbourhood.omittedChildren',
  blockers: 'graph.neighbourhood.omittedBlockers',
  dependents: 'graph.neighbourhood.omittedDependents',
  ancestors: 'graph.neighbourhood.omittedAncestors',
  rollups: 'graph.neighbourhood.omittedRollups',
} as const satisfies Record<keyof IssueGraphOmittedCounts, keyof typeof english>;

/**
 * The omitted kinds, joined the way the sentence has always joined them in
 * English: "a, b and c". Chinese reads with its own punctuation.
 */
function joinParts(parts: string[], locale: Locale): string {
  if (parts.length <= 1) return parts[0] ?? '';
  if (locale.toLowerCase().startsWith('zh')) return formatList(parts, locale);
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The sentence in English, for a caller that has no language of its own. */
function englishSentence(omitted: IssueGraphOmittedCounts): string | null {
  const parts = (Object.keys(OMISSION_MESSAGES) as Array<keyof IssueGraphOmittedCounts>).flatMap((key) => {
    const count = omitted[key];
    if (!count || count < 1) return [];
    const template = english[OMISSION_MESSAGES[key]] as MessageTemplate;
    return [formatMessage(template, { count }, 'en')];
  });
  if (parts.length === 0) return null;
  return formatMessage(
    english['graph.neighbourhood.omitted'] as MessageTemplate,
    { parts: joinParts(parts, 'en') },
    'en',
  );
}

/**
 * One sentence for the drawer, the full neighbourhood page and the board chip
 * (INV-1767). Empty when the read left nothing out.
 */
export function neighbourhoodOmissionSentence(omitted: IssueGraphOmittedCounts | null | undefined): string | null {
  if (!omitted) return null;
  return englishSentence(omitted);
}

export function NeighbourhoodOmissionNote({
  omitted,
  className = 'issue-panel__empty-hint',
}: {
  omitted: IssueGraphOmittedCounts | null | undefined;
  className?: string;
}) {
  const t = useT();
  const locale = useLocale();
  const parts = omitted
    ? (Object.keys(OMISSION_MESSAGES) as Array<keyof IssueGraphOmittedCounts>).flatMap((key) => {
      const count = omitted[key];
      if (!count || count < 1) return [];
      return [t.plural(OMISSION_MESSAGES[key], count)];
    })
    : [];
  if (parts.length === 0) return null;
  return (
    <p className={className} role="status">
      <Message id="graph.neighbourhood.omitted" values={{ parts: joinParts(parts, locale) }} />
    </p>
  );
}

/**
 * The board filter uses the same depth-1 read. When that read leaves items
 * out, say which kind, with the sentence the section already uses (INV-1758, INV-1767).
 */
export function NeighbourhoodTruncationHint({ identifier }: { identifier: string }) {
  const { data } = useQuery<IssueGraphQueryData, IssueGraphQueryVariables>(ISSUE_GRAPH_QUERY, {
    variables: { id: identifier, depth: 1 },
    fetchPolicy: 'cache-and-network',
  });
  return <NeighbourhoodOmissionNote omitted={data?.issueGraph.omitted} />;
}

function toGraphNode(record: WorkGraphNodeRecord): GraphNode {
  return {
    id: record.id,
    identifier: record.identifier,
    title: record.title,
    kind: record.kind,
    commitmentStatus: record.commitmentStatus,
    stateName: record.state.name,
    stateType: record.state.type,
    assigneeName: record.assignee?.name ?? null,
    external: false,
    ...(record.updatedAt ? { updatedAt: record.updatedAt } : {}),
  };
}

export function IssueNeighbourhood({ issueId, issueIdentifier, issueRepository, onOpen }: IssueNeighbourhoodProps) {
  const navigate = useNavigate();
  const t = useT();
  const { data, loading, error } = useQuery<IssueGraphQueryData, IssueGraphQueryVariables>(ISSUE_GRAPH_QUERY, {
    variables: { id: issueId, depth: 1 },
    // The neighbourhood changes as the item's relations change; a stale
    // picture of who is blocking whom is worse than no picture.
    fetchPolicy: 'cache-and-network',
  });

  const graph = data?.issueGraph ?? null;
  const nodes = useMemo(() => (graph?.nodes ?? []).map(toGraphNode), [graph?.nodes]);
  const edges = useMemo<GraphEdge[]>(
    () => (graph?.edges ?? []).map((edge) => ({ ...edge })),
    [graph?.edges],
  );
  const neighbourhood = useMemo(
    () => (graph ? buildNeighbourhood(nodes, edges, graph.focus.id) : null),
    [edges, graph, nodes],
  );
  const rollups = useMemo(() => (graph?.rollups ?? []).map(toRollupLine), [graph?.rollups]);

  if (error && !graph) {
    return (
      <div className="issue-panel__section issue-neighbourhood">
        <InlineError>{loadErrorMessage(error, t('graph.neighbourhood.loadFailed'), t('graph.neighbourhood.title'))}</InlineError>
      </div>
    );
  }

  if (loading && !graph) {
    return (
      <div className="issue-panel__section issue-neighbourhood">
        <span className="issue-panel__label">{t('graph.neighbourhood.title')}</span>
        <p className="issue-panel__empty-hint">{t('graph.neighbourhoodPage.loading')}</p>
      </div>
    );
  }

  if (!graph || !neighbourhood) {
    return (
      <div className="issue-panel__section issue-neighbourhood">
        <span className="issue-panel__label">{t('graph.neighbourhood.title')}</span>
        <p className="issue-panel__empty-hint">{t('graph.neighbourhood.empty')}</p>
      </div>
    );
  }

  const { focus, blockers, dependents } = neighbourhood;
  const openBlockers = blockers.filter((node) => isOpenBlocker(node));

  return (
    <div className="issue-panel__section issue-neighbourhood" aria-label={t('graph.neighbourhood.title')}>
      <div className="issue-neighbourhood__header">
        <span className="issue-panel__label">{t('graph.neighbourhood.title')}</span>
        <div className="issue-neighbourhood__actions">
          <Btn
            variant="ghost"
            size="sm"
            onClick={() => navigate(neighbourhoodBoardPath(issueIdentifier, issueRepository))}
          >
            {t('graph.neighbourhood.showOnBoard')}
          </Btn>
          <Btn
            variant="ghost"
            size="sm"
            onClick={() => navigate(`/graph?scope=issue&focus=${encodeURIComponent(issueIdentifier)}`)}
          >
            {t('graph.neighbourhood.openFullGraph')}
          </Btn>
        </div>
      </div>

      {rollups.length > 0 ? (
        <div className="issue-neighbourhood__rollups">
          {rollups.map((rollup) => (
            <RollupCard key={rollup.id} rollup={rollup} />
          ))}
        </div>
      ) : null}

      <NeighbourhoodMap
        nodes={nodes}
        edges={edges}
        focusId={focus.id}
        width={DRAWER_MAP_WIDTH}
        height={DRAWER_MAP_HEIGHT}
        caps={DRAWER_MAP_CAPS}
        onSelect={onOpen}
      />

      {blockers.length > 0 || dependents.length > 0 ? (
        <>
          {blockers.length > 0 ? (
            <div className="issue-neighbourhood__group">
              <span className="issue-neighbourhood__group-label">
                {t('graph.neighbourhood.blockedByCount', { count: blockers.length })}
                {openBlockers.length > 0 ? t('graph.neighbourhood.stillOpen', { count: openBlockers.length }) : ''}
              </span>
              {blockers.map((node) => (
                <NeighbourhoodRow
                  key={node.id}
                  node={node}
                  blocked={isOpenBlocker(node)}
                  onOpen={onOpen}
                />
              ))}
            </div>
          ) : null}
          {dependents.length > 0 ? (
            <div className="issue-neighbourhood__group">
              <span className="issue-neighbourhood__group-label">{t('graph.neighbourhood.blockingCount', { count: dependents.length })}</span>
              {dependents.map((node) => (
                <NeighbourhoodRow key={node.id} node={node} onOpen={onOpen} />
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      <NeighbourhoodOmissionNote omitted={graph.omitted} />
    </div>
  );
}
