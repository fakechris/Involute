import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@apollo/client/react';

import {
  NOTIFICATIONS_PAGE_QUERY,
  NOTIFICATION_MARK_READ_MUTATION,
  NOTIFICATIONS_MARK_ALL_READ_MUTATION,
} from '../board/queries';
import type {
  NotificationRecordItem,
  NotificationsPageQueryData,
  NotificationsPageQueryVariables,
  NotificationMarkReadMutationData,
  NotificationMarkReadMutationVariables,
  NotificationsMarkAllReadMutationData,
} from '../board/types';
import { IcoCheck, IcoInbox } from '../components/Icons';
import { Btn } from '../components/Primitives';
import { ListRow } from '../components/list';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { EmptyState, LoadingState, QueryErrorState, SegmentedControl } from '../components/status';
import { formatCompactRelativeTime, useT } from '../i18n';
import { usePhoneScreen } from '../lib/phone-screen';
import { NEEDS_YOU_PATH, notificationPath } from '../work/decision-address';
import { formatNotificationType } from '../work/notification-labels';
import { notificationSummary, resolutionText } from '../work/notification-text';
import { isWorkIdentifier } from '../work/work-reference';

export { resolutionText };
import { WorkReferenceText } from '../components/WorkReference';

type InboxFilter = 'all' | 'unread';

export interface ActivityRow {
  item: NotificationRecordItem;
  /** Older notifications about the same work, folded under the newest. */
  more: NotificationRecordItem[];
}

/**
 * One row per work item (INV-1093), like GitHub's activity: the newest
 * notification stands for the rest. Notifications with no work stay alone.
 * The list arrives newest first, so each row sits where its newest one was.
 */
export function groupActivity(items: NotificationRecordItem[]): ActivityRow[] {
  const rows: ActivityRow[] = [];
  const byWork = new Map<string, ActivityRow>();
  for (const item of items) {
    const key = item.work?.id;
    const row = key ? byWork.get(key) : undefined;
    if (row) {
      row.more.push(item);
      continue;
    }
    const created = { item, more: [] };
    rows.push(created);
    if (key) byWork.set(key, created);
  }
  return rows;
}

export function InboxPage() {
  const t = useT();
  const navigate = useNavigate();
  const isPhone = usePhoneScreen();
  const [filter, setFilter] = useState<InboxFilter>('all');

  const queryVariables: NotificationsPageQueryVariables = { first: 50 };
  if (filter === 'unread') {
    queryVariables.unreadOnly = true;
  }

  const { data, loading, error, refetch } = useQuery<
    NotificationsPageQueryData,
    NotificationsPageQueryVariables
  >(NOTIFICATIONS_PAGE_QUERY, {
    fetchPolicy: 'cache-and-network',
    variables: queryVariables,
  });

  const [runMarkRead] = useMutation<
    NotificationMarkReadMutationData,
    NotificationMarkReadMutationVariables
  >(NOTIFICATION_MARK_READ_MUTATION, {
    update(cache, { data: mutationData }) {
      if (mutationData?.notificationMarkRead.success) {
        void refetch();
      }
    },
  });

  const [runMarkAllRead, { loading: markingAll }] = useMutation<NotificationsMarkAllReadMutationData>(
    NOTIFICATIONS_MARK_ALL_READ_MUTATION,
    {
      onCompleted() {
        void refetch();
      },
    },
  );

  const notifications = useMemo(() => data?.notifications.nodes ?? [], [data?.notifications.nodes]);
  const unreadCount = data?.unreadNotificationCount ?? 0;

  const markGroupRead = (group: NotificationRecordItem[]) => {
    for (const entry of group) {
      if (!entry.readAt) void runMarkRead({ variables: { id: entry.id } });
    }
  };

  const handleOpenGroup = (group: NotificationRecordItem[]) => {
    markGroupRead(group);
    // The row speaks for the item's newest notification, but a decision still open among them comes first.
    const open = group.find((entry) => entry.actionable && !entry.resolvedAt) ?? group[0];
    const path = open ? notificationPath(open) : null;
    if (path) navigate(path);
  };

  const handleMarkGroupRead = (e: React.MouseEvent, group: NotificationRecordItem[]) => {
    e.stopPropagation();
    markGroupRead(group);
  };

  const handleMarkAllRead = async () => {
    await runMarkAllRead();
  };

  const markAll = !error && unreadCount > 0 ? (
    <Btn
      variant="ghost"
      size="sm"
      disabled={markingAll}
      onClick={() => void handleMarkAllRead()}
    >
      {t('activity.page.markAllRead')}
    </Btn>
  ) : null;
  const filterControl = (
    <SegmentedControl
      aria-label={t('activity.page.filterLabel')}
      semantics="tabs"
      value={filter}
      onChange={setFilter}
      options={[
        { value: 'all', label: t(isPhone ? 'activity.phone.all' : 'activity.page.filterAll') },
        { value: 'unread', label: t(isPhone ? 'activity.phone.unread' : 'activity.page.filterUnread') },
      ]}
    />
  );

  return (
    <main className="inbox-page" aria-label={t('activity.page.title')}>
      <PageHeader
        icon={<IcoInbox size={14} />}
        title={t('activity.page.title')}
        /* No number here: what waits on you is counted once, in Needs you (INV-1093). */
        hint={<Link className="inbox-page__todo-link" to="/todo">{t('activity.page.whatNeedsYou')}</Link>}
        actions={isPhone ? undefined : <>{markAll}{filterControl}</>}
      />
      {/* A phone's bar has room for the title only. */}
      {isPhone ? <PageToolbar filters={filterControl} view={markAll} /> : null}

      <PageBody width="full" padding="none">
        {loading && notifications.length === 0 ? (
          <LoadingState>{t('activity.page.loading')}</LoadingState>
        ) : error ? (
          <QueryErrorState title={t('activity.page.loadFailed')} onRetry={refetch} />
        ) : notifications.length === 0 ? (
          <EmptyState title={filter === 'unread' ? t('activity.page.nothingUnread') : t('activity.page.noActivity')} />
        ) : (
          groupActivity(notifications).map(({ item, more }) => {
            const group = [item, ...more];
            const isUnread = group.some((entry) => !entry.readAt);
            const summary = notificationSummary(item);
            const resolved = resolutionText(item);

            return (
              <ListRow
                as="div"
                variant="divided"
                role="button"
                tabIndex={0}
                key={item.id}
                unread={isUnread}
                onClick={() => handleOpenGroup(group)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    handleOpenGroup(group);
                  }
                }}
                leading={isPhone ? (
                  <span className="inbox-page__dot">{isUnread ? <span className="inbox-page__unread" role="img" aria-label={t('activity.phone.unread')} /> : null}</span>
                ) :
                  <span className="inbox-avatar-wrap">
                    <span className="inbox-item__glyph">⚡</span>
                    {isUnread && <span className="inbox-unread-dot" />}
                  </span>
                }
                id={item.work?.identifier}
                title={
                  <>
                    <strong className="inbox-item__type">{formatNotificationType(item.type)}</strong>
                    {isPhone && item.work ? ' ' : null}
                    {item.work ? <span className="inbox-item__issue">{item.work.title}</span> : null}
                  </>
                }
                titleText={item.work ? `${formatNotificationType(item.type)} · ${item.work.title}` : formatNotificationType(item.type)}
                detail={
                  item.actionable || more.length > 0 || !item.work || summary ? (
                    <>
                      {item.actionable ? (
                        /* The row itself opens the decision; on a phone a second target inside it is too small to hit. */
                        isPhone ? <span className="inbox-item__resolution">{resolved ?? t('activity.page.waitingOnYou')}</span> : resolved ? (
                          <span className="inbox-item__resolution">{resolved}</span>
                        ) : (
                          <Link className="inbox-item__ops-link" to={notificationPath(item) ?? NEEDS_YOU_PATH} onClick={(event) => event.stopPropagation()}>
                            {t('activity.page.waitingOnYou')}
                          </Link>
                        )
                      ) : null}
                      {more.length > 0 ? (
                        <span className="inbox-item__more">{t.plural('activity.page.moreOnItem', more.length)}</span>
                      ) : null}
                      {!item.work ? <NotificationDetails payload={item.payload} linksOnly={isPhone && Boolean(summary)} /> : null}
                      {!item.work && OPS_SECTION[item.type] ? (
                        <Link className="inbox-item__ops-link" to={`/ops#${OPS_SECTION[item.type]}`} onClick={(event) => event.stopPropagation()}>
                          {t('activity.page.openInOps')}
                        </Link>
                      ) : null}
                      {summary && (
                        <span className="inbox-item__summary">{summary}</span>
                      )}
                    </>
                  ) : null
                }
                meta={isPhone ? <span>{formatCompactRelativeTime(item.createdAt)}</span> : undefined}
                trailing={isPhone ? undefined :
                  <>
                    <span className="inbox-item__time">{formatCompactRelativeTime(item.createdAt)}</span>
                    {isUnread && (
                      <button
                        type="button"
                        className="inbox-item__mark-read"
                        title={t('activity.page.markAsRead')}
                        aria-label={t('activity.page.markAsRead')}
                        onClick={(e) => handleMarkGroupRead(e, group)}
                      >
                        <IcoCheck size={12} />
                      </button>
                    )}
                  </>
                }
              />
            );
          })
        )}
      </PageBody>
    </main>
  );
}

/** Where on the ops page each ops notification is handled (INV-796). */
const OPS_SECTION: Record<string, string> = {
  'webhook.disabled': 'webhooks',
  'ops.webhook.disabled': 'webhooks',
  'ops.event.dead_letter': 'outbox',
  'ops.github_sync.dead_letter': 'sync-dead-letters',
  'ops.github_inbound.dead_letter': 'inbound',
  'ops.github_inbound.payload_conflict': 'inbound',
  'ops.github.pr_unverified_reference': 'traceability',
};

/**
 * A notification with no work item — ops alerts, a disabled webhook — opens
 * nothing, so its details and links are shown in the row itself (INV-794).
 */
function NotificationDetails({ payload, linksOnly }: { payload: Record<string, unknown> | null; /** On a phone the summary says the rest. */ linksOnly: boolean }) {
  const t = useT();
  if (!payload) return null;
  const entries = Object.entries(payload).filter(
    ([key, value]) => key !== 'summary' && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      && (!linksOnly || /^https?:\/\//.test(String(value)) || isWorkIdentifier(String(value))),
  );
  if (entries.length === 0) return null;
  return (
    <dl className="inbox-item__details" aria-label={t('activity.page.detailsLabel')} onClick={(event) => event.stopPropagation()}>
      {entries.map(([key, value]) => {
        const text = String(value);
        return (
          <div key={key}>
            <dt>{key}</dt>
            <dd>
              {/^https?:\/\//.test(text) ? (
                <a href={text} target="_blank" rel="noreferrer">
                  {text}
                </a>
              ) : (
                // Work named in a payload links like any reference (INV-1536).
                <WorkReferenceText text={text} />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
