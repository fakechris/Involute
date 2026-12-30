import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { MarkdownRenderer } from '../components/MarkdownRenderer';

import { readStoredTeamKey } from '../board/utils';
import { useT, type PlainMessageKey, type Translate } from '../i18n';
import { IcoCheck, IcoClose, IcoFilter } from '../components/Icons';
import { TextInput } from '../components/controls';
import { FilterChip } from '../components/filters';
import { ListRow } from '../components/list';
import { PhoneRecord, PhoneRecordMissing, useOpenRecord } from '../components/PhoneRecord';
import { ProjectBadge } from '../components/ProjectBadge';
import { usePhoneScreen } from '../lib/phone-screen';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { Btn } from '../components/Primitives';
import { ProjectFilterCombobox, type AvailableProject } from '../components/ProjectFilterCombobox';
import { Badge, BulkActionBar, EmptyState, InlineError, LoadingState } from '../components/status';
import { filtersToIql, joinIql, useWorkFilters, WorkFilterBar } from '../components/WorkFilterBar';
import { useListKeys } from '../components/useListKeys';
import { isForbiddenError } from '../lib/apollo';
import { failureText, refusal, type Failure } from '../lib/failure';
import { recordReviewGesture } from '../undo/review-gesture';
import { useUndoRefresh } from '../undo/useUndoRefresh';
import { changeErrorMessage, readOnlyTeamMessage } from '../lib/load-errors';
import { IN_REVIEW_PAGE_QUERY, IN_REVIEW_PROJECTS_QUERY, WORK_REVIEW_MUTATION } from '../work/queries';
import type {
  InReviewPageQueryData,
  InReviewPageQueryVariables,
  InReviewWork,
  WorkReviewMutationData,
  WorkReviewMutationVariables,
} from '../work/types';

const DEFAULT_IQL = 'state:"In Review"';
/** `?project=` value for work with no repository (same as /candidates). */
const NO_REPOSITORY = '__none__';
const IN_REVIEW_VIEW_STORAGE_KEY = 'involute.inReview.iqlQuery';
const BULK_ACCEPT_ERROR: PlainMessageKey = 'review.page.bulkAcceptFailed';
const BULK_REJECT_ERROR: PlainMessageKey = 'review.page.bulkReturnFailed';
const ITEM_ACCEPT_ERROR: PlainMessageKey = 'review.page.acceptFailed';
const ITEM_REJECT_ERROR: PlainMessageKey = 'review.page.returnFailed';

/** A team Viewer reads the queue but cannot decide it (docs/permissions.md, INV-2158). */
function canReview(item: InReviewWork): boolean {
  return !item.deliveryRootId && item.viewerCanWrite !== false;
}

function readStoredIql(): string {
  try {
    const stored = localStorage.getItem(IN_REVIEW_VIEW_STORAGE_KEY);
    return stored && stored.trim() ? stored : DEFAULT_IQL;
  } catch {
    return DEFAULT_IQL;
  }
}

function writeStoredIql(query: string) {
  try {
    localStorage.setItem(IN_REVIEW_VIEW_STORAGE_KEY, query);
  } catch {
    /* ignore quota / private mode */
  }
}

/** Days waiting in Review, as people say it (INV-1002). */
function formatWaitDays(t: Translate, waitMs: number): string {
  const days = Math.floor(waitMs / 86_400_000);
  if (days >= 1) return t.plural('review.wait.days', days);
  const hours = Math.floor(waitMs / 3_600_000);
  return hours >= 1 ? t.plural('review.wait.hours', hours) : t('review.wait.underHour');
}

function buildFilter(teamKey: string | null, repository: string | null = null): InReviewPageQueryVariables['filter'] {
  return {
    commitmentStatus: 'COMMITTED',
    // By type: an admin may rename the state (INV-797).
    state: { type: { eq: 'REVIEW' } },
    ...(teamKey ? { team: { key: { eq: teamKey } } } : {}),
    // One project at a time, so "Select all" never reaches into another (INV-1076).
    ...(repository === NO_REPOSITORY ? { repository: { isNull: true } } : repository ? { repository: { eq: repository } } : {}),
  } as InReviewPageQueryVariables['filter'];
}

const PAGE_SIZE = 50;

export function InReviewPage() {
  const t = useT();
  const navigate = useNavigate();
  const isPhone = usePhoneScreen();
  // A phone lists the work in rows, and one of them opens as a page (INV-1385).
  // On the way back it is read again, since someone else may have changed it, unless that would drop the later pages.
  const record = useOpenRecord(() => { if ((data?.issues.nodes.length ?? 0) <= PAGE_SIZE) void refetch(); });
  const teamKey = readStoredTeamKey();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedProject = searchParams.get('project');
  const workFilters = useWorkFilters(() => {
    setSelectedIds([]);
    setBulkError(null);
  });
  const filterIql = filtersToIql(workFilters.filters);
  const [iqlDraft, setIqlDraft] = useState(readStoredIql);
  const [activeIql, setActiveIql] = useState(readStoredIql);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // Any change of what is listed — a filter, the project, or Back/Forward — drops
  // the selection, so a bulk decision never applies to rows no longer shown.
  useEffect(() => {
    setSelectedIds([]);
  }, [filterIql, selectedProject, isPhone]);
  // About the items selected now, so it is not kept for the next selection.
  const [bulkReason, setBulkReason] = useState('');
  const [bulkError, setBulkError] = useState<Failure | null>(null);
  const [pendingAction, setPendingAction] = useState<'accept' | 'reject' | null>(null);
  // One item at a time (INV-790): accept or return a single card.
  const [itemPending, setItemPending] = useState<Record<string, 'ACCEPTED' | 'REJECTED'>>({});
  const [itemErrors, setItemErrors] = useState<Record<string, Failure>>({});
  const [loadingMore, setLoadingMore] = useState(false);
  const [paginationError, setPaginationError] = useState(false);

  const queryVariables: InReviewPageQueryVariables = {
    first: PAGE_SIZE,
    filter: buildFilter(teamKey, selectedProject),
    query: joinIql(activeIql, filterIql) || null,
  };
  const { data: projectData } = useQuery<{ issues?: { nodes: Array<{ id: string; repository: string | null }>; pageInfo?: { hasNextPage: boolean } } }>(IN_REVIEW_PROJECTS_QUERY, {
    variables: { filter: buildFilter(teamKey), query: joinIql(activeIql, filterIql) || null },
    fetchPolicy: 'cache-and-network',
  });
  const projectCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const node of projectData?.issues?.nodes ?? []) {
      if (node.repository) counts.set(node.repository, (counts.get(node.repository) ?? 0) + 1);
    }
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [projectData]);
  const noRepoCount = useMemo(
    () => (projectData?.issues?.nodes ?? []).filter((node) => !node.repository).length,
    [projectData],
  );
  const projectOptions = useMemo<AvailableProject[]>(() => {
    const entries = selectedProject && selectedProject !== NO_REPOSITORY && !projectCounts.some(([repo]) => repo === selectedProject)
      ? [...projectCounts, [selectedProject, 0] as [string, number]]
      : projectCounts;
    return entries.map(([repo, count]) => ({ id: repo, identifier: '', name: repo, key: repo, issueCount: count }));
  }, [projectCounts, selectedProject]);
  function selectProject(repo: string | null) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (repo) next.set('project', repo);
      else next.delete('project');
      return next;
    });
    setSelectedIds([]);
    setBulkError(null);
  }

  const { data, error, fetchMore, loading, refetch } = useQuery<
    InReviewPageQueryData,
    InReviewPageQueryVariables
  >(IN_REVIEW_PAGE_QUERY, {
    variables: queryVariables,
    fetchPolicy: 'cache-and-network',
  });
  useUndoRefresh(refetch);

  const [runReview] = useMutation<WorkReviewMutationData, WorkReviewMutationVariables>(WORK_REVIEW_MUTATION);

  const items: InReviewWork[] = (data?.issues?.nodes ?? []) as InReviewWork[];
  const pageInfo = data?.issues?.pageInfo;
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedItems = useMemo(
    () => items.filter((item) => canReview(item) && selectedIdSet.has(item.id)),
    [items, selectedIdSet],
  );

  function applyIqlFilter() {
    const next = iqlDraft.trim() || DEFAULT_IQL;
    setIqlDraft(next);
    setActiveIql(next);
    writeStoredIql(next);
    setSelectedIds([]);
    setBulkError(null);
  }

  function resetInReviewFilter() {
    setIqlDraft(DEFAULT_IQL);
    setActiveIql(DEFAULT_IQL);
    writeStoredIql(DEFAULT_IQL);
    setSelectedIds([]);
    setBulkError(null);
  }

  function toggleSelection(item: InReviewWork) {
    if (!canReview(item)) return;
    setSelectedIds((current) =>
      current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id],
    );
  }

  function selectAllVisible() {
    setSelectedIds(items.filter(canReview).map((item) => item.id));
  }

  function clearSelection() {
    setSelectedIds([]);
  }

  // J/K, X, ⇧A, ⇧X, Enter like the board (INV-1087).
  const listKeys = useListKeys(items, {
    onToggle: (item) => { if (!isPhone) toggleSelection(item); },
    onSelectAll: () => { if (!isPhone) selectAllVisible(); },
    onClear: clearSelection,
    onOpen: (item) => (isPhone ? record.open(item.id) : navigate(`/issue/${item.id}`)),
  });

  // ?focus=INV-972 — a refusal's "Go to In Review" (INV-1535): focus and show
  // that card once it has loaded, so the person lands on what to accept.
  const focusReference = searchParams.get('focus');
  const focusedFromLink = useRef<string | null>(null);
  const { setFocusedId } = listKeys;
  useEffect(() => {
    if (!focusReference || focusedFromLink.current === focusReference) return;
    const target = items.find((item) => item.identifier.toUpperCase() === focusReference.toUpperCase());
    if (!target) return;
    focusedFromLink.current = focusReference;
    setFocusedId(target.id);
    // What is open already was opened after that link.
    if (isPhone && !record.openId) record.open(target.id);
  }, [focusReference, isPhone, items, setFocusedId]);

  async function handleLoadMore() {
    if (!pageInfo?.hasNextPage || !pageInfo.endCursor) return;
    setLoadingMore(true);
    setPaginationError(false);
    try {
      await fetchMore({
        variables: { after: pageInfo.endCursor },
        updateQuery: (previous, { fetchMoreResult }) => ({
          ...fetchMoreResult,
          issues: {
            ...fetchMoreResult.issues,
            nodes: [...previous.issues.nodes, ...fetchMoreResult.issues.nodes],
          },
        }),
      });
    } catch {
      setPaginationError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  async function reviewOne(item: InReviewWork, decision: 'ACCEPTED' | 'REJECTED') {
    setItemErrors(({ [item.id]: _cleared, ...rest }) => rest);
    setItemPending((current) => ({ ...current, [item.id]: decision }));
    try {
      const result = await runReview({ variables: { id: item.id, input: { decision, expectedRevision: item.revision } } });
      if (!result.data?.workReview.success || !result.data.workReview.issue) {
        setItemErrors((current) => ({
          ...current,
          [item.id]: refusal(result.data?.workReview.message, decision === 'ACCEPTED' ? ITEM_ACCEPT_ERROR : ITEM_REJECT_ERROR),
        }));
        return;
      }
      recordReviewGesture([{ review: result.data.workReview, decision }]);
      setSelectedIds((current) => current.filter((id) => id !== item.id));
      if (isPhone) record.closeIf(item.id);
      await refetch();
    } catch (error) {
      setItemErrors((current) => ({ ...current, [item.id]: { text: changeErrorMessage(error, t(decision === 'ACCEPTED' ? ITEM_ACCEPT_ERROR : ITEM_REJECT_ERROR)) } }));
    } finally {
      setItemPending(({ [item.id]: _done, ...rest }) => rest);
    }
  }

  async function applyBulkReview(decision: 'ACCEPTED' | 'REJECTED') {
    if (selectedItems.length === 0 || pendingAction) return;

    setBulkError(null);
    setPendingAction(decision === 'ACCEPTED' ? 'accept' : 'reject');

    const reason = bulkReason.trim();
    const results = await Promise.allSettled(
      selectedItems.map((item) =>
        runReview({
          variables: {
            id: item.id,
            input: {
              decision,
              expectedRevision: item.revision,
              ...(reason ? { reason } : {}),
            },
          },
        }),
      ),
    );

    let hadFailure = false;
    let forbidden = false;
    const succeededIds: string[] = [];
    const reviewed: Parameters<typeof recordReviewGesture>[0] = [];

    results.forEach((result, index) => {
      const item = selectedItems[index]!;
      if (
        result.status === 'fulfilled' &&
        result.value.data?.workReview.success &&
        result.value.data.workReview.issue
      ) {
        succeededIds.push(item.id);
        reviewed.push({ review: result.value.data.workReview, decision, reason });
        return;
      }
      hadFailure = true;
      if (result.status === 'rejected' && isForbiddenError(result.reason)) forbidden = true;
    });

    recordReviewGesture(reviewed);
    setSelectedIds((current) => current.filter((id) => !succeededIds.includes(id)));
    setPendingAction(null);

    if (succeededIds.length > 0) {
      await refetch();
    }

    if (hadFailure) {
      setBulkError(forbidden ? { key: 'common.readOnly.team' } : { key: decision === 'ACCEPTED' ? BULK_ACCEPT_ERROR : BULK_REJECT_ERROR });
    } else {
      setBulkReason('');
    }
  }

  function renderItem(item: InReviewWork) {
    const checked = selectedIdSet.has(item.id);
    return (
      <article
        key={item.id}
        className={`observation-card${checked ? ' observation-card--selected' : ''}${listKeys.focusedId === item.id ? ' observation-card--focused' : ''}`}
        data-list-key-id={item.id}
        aria-current={listKeys.focusedId === item.id ? 'true' : undefined}
        aria-label={t('review.page.itemLabel', { identifier: item.identifier })}
        role="listitem"
      >
        <header className="observation-card__header">
          {canReview(item) && !isPhone ? <label className="in-review-select">
            <input
              type="checkbox"
              checked={checked}
              onChange={() => toggleSelection(item)}
              aria-label={t('board.card.select', { identifier: item.identifier })}
            />
          </label> : null}
          <button
            type="button"
            className="observation-card__id"
            onClick={() => navigate(`/work/${item.id}`)}
          >
            {item.identifier}
          </button>
          <Badge tone="accent">{t('review.page.title')}</Badge>
          {item.reviewWait ? (
            <span className={`observation-card__meta${item.reviewWait.overdue ? ' observation-card__meta--overdue' : ''}`} title={t('review.page.since', { since: item.reviewWait.since })}>
              {t('review.page.waiting', { duration: formatWaitDays(t, item.reviewWait.waitMs) })}{item.reviewWait.overdue ? t('review.page.overdue') : ''}
            </span>
          ) : null}
          {item.autoAccept && !item.autoAccept.accepted ? (
            <span className="observation-card__meta" title={t('review.page.autoAcceptTitle', { at: item.autoAccept.createdAt })}>
              {t('review.page.autoAcceptPending', { reasons: item.autoAccept.reasons.join('; ') })}
            </span>
          ) : null}
          <Badge mono>{item.team.key}</Badge>
          <span className="observation-card__meta">{t('review.page.revision', { revision: item.revision })}</span>
          {item.pendingContractAmendment ? (
            <Badge
              tone="warn"
              title={t('review.page.contractProposedTitle')}
              onClick={() => navigate(`/issue/${item.id}#contract`)}
            >
              {t('review.page.contractProposed')}
            </Badge>
          ) : null}
          {item.assignee ? (
            <span className="observation-card__meta">
              {item.assignee.name ?? item.assignee.email}
            </span>
          ) : null}
        </header>
        <h2 className="observation-card__title">{item.title}</h2>
        {item.description ? <MarkdownRenderer content={item.description} clamp={6} size="sm" className="observation-card__body" /> : null}
        <dl className="observation-contract">
          <div>
            <dt>{t('issue.contract.acceptance')}</dt>
            <dd>{item.acceptance?.trim() ? <MarkdownRenderer content={item.acceptance} size="sm" /> : '-'}</dd>
          </div>
          <div>
            <dt>{t('issue.contract.verification')}</dt>
            <dd>{item.verification?.trim() ? <MarkdownRenderer content={item.verification} size="sm" /> : '-'}</dd>
          </div>
          <div>
            <dt>{t('issue.contract.outcome')}</dt>
            <dd>{item.outcome?.trim() ? <MarkdownRenderer content={item.outcome} size="sm" /> : '-'}</dd>
          </div>
          <div>
            <dt>{t('review.page.repository')}</dt>
            <dd>{item.repository || '-'}</dd>
          </div>
        </dl>
        {itemErrors[item.id] ? <InlineError>{failureText(itemErrors[item.id])}</InlineError> : null}
        <div className="observation-card__actions">
          {item.deliveryRootId ? <Btn variant="accent" onClick={() => navigate(`/work/${item.deliveryRootId}`)}>{t('review.page.reviewDelivery')}</Btn> : item.viewerCanWrite === false ? (
            <p className="page-note page-note--wrap" role="note">{readOnlyTeamMessage()}</p>
          ) : <>
          <Btn
            variant="accent"
            icon={<IcoCheck size={12} />}
            disabled={Boolean(itemPending[item.id]) || pendingAction !== null}
            onClick={() => void reviewOne(item, 'ACCEPTED')}
          >
            {itemPending[item.id] === 'ACCEPTED' ? t('review.action.accepting') : t('review.action.accept')}
          </Btn>
          <Btn
            variant="danger"
            icon={<IcoClose size={12} />}
            disabled={Boolean(itemPending[item.id]) || pendingAction !== null}
            onClick={() => void reviewOne(item, 'REJECTED')}
          >
            {itemPending[item.id] === 'REJECTED' ? t('review.action.returning') : t('review.action.return')}
          </Btn>
          </>}
          <Btn variant="ghost" onClick={() => navigate(`/work/${item.id}`)}>
            {t('review.page.openContext')}
          </Btn>
        </div>
      </article>
    );
  }

  const listed = isPhone && record.openId ? items.find((item) => item.id === record.openId) ?? null : null;
  // The address may name an item from a later page, or one the filters leave out.
  const lookup = useQuery<InReviewPageQueryData, InReviewPageQueryVariables>(IN_REVIEW_PAGE_QUERY, {
    variables: { first: PAGE_SIZE, filter: { ...buildFilter(teamKey), under: record.openId }, query: null },
    skip: !isPhone || !record.openId || !data || Boolean(listed),
    fetchPolicy: 'network-only',
  });
  const opened = listed ?? (((lookup.data?.issues?.nodes ?? []) as InReviewWork[]).find((item) => item.id === record.openId) ?? null);
  const loadMore = paginationError ? (
    <div role="alert">
      <InlineError role="none">{t('review.page.loadMoreFailed')}</InlineError>
      <Btn variant="subtle" disabled={loadingMore} onClick={() => void handleLoadMore()}>
        {t('review.page.retryLoadMore')}
      </Btn>
    </div>
  ) : pageInfo?.hasNextPage ? (
    <Btn variant="subtle" disabled={loadingMore} onClick={() => void handleLoadMore()}>
      {loadingMore ? t('common.loading') : t('board.loadMore')}
    </Btn>
  ) : null;

  return (
    <div className="observation-page">
      <PageHeader
        title={t('review.page.title')}
        count={error || (loading && !data) ? undefined : items.length}
        hint={t('review.page.hint')}
      />

      <PageToolbar
        aria-label={t('review.page.filtersLabel')}
        projects={
          <ProjectFilterCombobox
            projects={projectOptions}
            selectedProjectKey={selectedProject}
            totalCount={projectData?.issues?.nodes?.length ?? 0}
            onSelectProject={selectProject}
            showQuickPills
            extraOptions={noRepoCount > 0 || selectedProject === NO_REPOSITORY ? [{ key: NO_REPOSITORY, label: t('review.page.noRepository'), count: noRepoCount }] : []}
          />
        }
        filters={isPhone ? (
          <>
            <WorkFilterBar {...workFilters} />
            {/* A typed query is for a computer; one set there still narrows the list, so it is shown, and can be taken off. */}
            {activeIql !== DEFAULT_IQL ? (
              <FilterChip removeLabel={t('board.phone.removeFilter', { name: activeIql })} onRemove={resetInReviewFilter}>{activeIql}</FilterChip>
            ) : null}
          </>
        ) :
          <>
          <WorkFilterBar {...workFilters} />
          {/* The IQL query narrows the list, so it flows with the filters (INV-1311). */}
          <div className="in-review-filter" role="group" aria-label={t('review.page.filterLabel')}>
            <span className="in-review-filter__label">
              <IcoFilter size={12} /> {t('review.page.filterQuery')}
            </span>
            <TextInput
              size="sm"
              className="in-review-filter__input"
              aria-label={t('review.page.filterQueryLabel')}
              value={iqlDraft}
              onChange={(event) => setIqlDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  applyIqlFilter();
                }
              }}
              placeholder={DEFAULT_IQL}
            />
            <Btn variant="subtle" size="sm" onClick={applyIqlFilter}>
              {t('review.page.applyFilter')}
            </Btn>
            <Btn variant="ghost" size="sm" onClick={resetInReviewFilter}>
              {t('review.page.reset')}
            </Btn>
            <span className="page-note">{t('review.page.active', { query: activeIql })}</span>
          </div>
          </>
        }
      />

      <PageBody>
        {projectData?.issues?.pageInfo?.hasNextPage && (
          <p role="note" className="page-note page-note--wrap">{t('common.partialProjects', { count: projectData.issues.nodes.length })}</p>
        )}
        {bulkError && selectedIds.length === 0 ? <InlineError>{failureText(bulkError)}</InlineError> : null}

        {error ? (
          <div role="alert">
            <EmptyState
              title={t('review.page.loadFailedTitle')}
              body={t('review.page.loadFailedBody')}
              action={
                <Btn variant="subtle" onClick={() => void refetch()}>
                  {t('common.retry')}
                </Btn>
              }
            />
          </div>
        ) : loading && items.length === 0 ? (
          <LoadingState>{t('review.page.loading')}</LoadingState>
        ) : items.length === 0 ? (
          <EmptyState title={t('review.page.emptyTitle')} body={t('review.page.emptyBody')} />
        ) : isPhone ? (
          <>
            <ul className="list-rows" aria-label={t('review.page.listLabel')}>
              {items.map((item) => (
                <ListRow
                  key={item.id}
                  id={item.identifier}
                  title={item.title}
                  alert={item.reviewWait?.overdue}
                  onOpen={() => record.open(item.id)}
                  meta={(
                    <>
                      <ProjectBadge repository={item.repository} />
                      {item.assignee ? <span>{item.assignee.name ?? item.assignee.email}</span> : null}
                      {item.reviewWait ? (
                        <span className={item.reviewWait.overdue ? 'phone-work__alert' : undefined}>
                          {t('review.page.waiting', { duration: formatWaitDays(t, item.reviewWait.waitMs) })}{item.reviewWait.overdue ? t('review.page.overdue') : ''}
                        </span>
                      ) : null}
                    </>
                  )}
                />
              ))}
            </ul>
            {loadMore ? <div className="phone-list__more">{loadMore}</div> : null}
          </>
        ) : (
          <div className="in-review-queue">
          <div className="in-review-list-toolbar">
            <Btn variant="ghost" size="sm" onClick={selectAllVisible} disabled={!items.some(canReview)}>
              {t('shortcuts.list.selectAll')}
            </Btn>
          </div>
          <div className="observation-list" role="list" aria-label={t('review.page.listLabel')}>
            {items.map(renderItem)}
            {loadMore}
          </div>
          </div>
        )}

        <BulkActionBar
          aria-label={t('review.page.bulkLabel')}
          count={selectedIds.length}
          onClear={clearSelection}
          status={
            bulkError ? <InlineError>{failureText(bulkError)}</InlineError> : <span>{t('review.page.bulkRecorded')}</span>
          }
        >
          <TextInput
            size="sm"
            aria-label={t('review.page.bulkReasonLabel')}
            value={bulkReason}
            onChange={(event) => setBulkReason(event.target.value)}
            placeholder={t('review.page.bulkReasonPlaceholder')}
          />
          <Btn
            variant="accent"
            icon={<IcoCheck size={12} />}
            disabled={pendingAction !== null}
            onClick={() => void applyBulkReview('ACCEPTED')}
          >
            {pendingAction === 'accept' ? t('review.action.accepting') : t('review.page.bulkAccept')}
          </Btn>
          <Btn
            variant="danger"
            icon={<IcoClose size={12} />}
            disabled={pendingAction !== null}
            onClick={() => void applyBulkReview('REJECTED')}
          >
            {pendingAction === 'reject' ? t('review.action.returning') : t('review.page.returnSelected')}
          </Btn>
        </BulkActionBar>
      </PageBody>
      {opened ? (
        <PhoneRecord label={t('review.page.itemLabel', { identifier: opened.identifier })} onClose={record.close}>
          <div className="observation-page">
            <PageHeader title={<span className="mono">{opened.identifier}</span>} />
            <PageBody className="phone-record">{renderItem(opened)}</PageBody>
          </div>
        </PhoneRecord>
      ) : isPhone && record.openId && data && !loading && !error ? <PhoneRecordMissing id={record.openId} lookup={lookup} onClose={record.close} /> : null}
    </div>
  );
}
