import { useEffect, useMemo, useRef, useState } from 'react';
import { gql } from '@apollo/client';
import { useMutation, useQuery } from '@apollo/client/react';
import { useNavigate } from 'react-router-dom';

import { useT } from '../i18n';
import { notificationPath } from '../work/decision-address';
import { formatNotificationType } from '../work/notification-labels';
import { notificationSummary } from '../work/notification-text';
import { IcoBell } from './Icons';

const UNREAD_COUNT_QUERY = gql`
  query UnreadNotificationCount {
    unreadNotificationCount
  }
`;

const NOTIFICATIONS_QUERY = gql`
  query NotificationPanel($first: Int) {
    notifications(first: $first) {
      nodes {
        id
        type
        payload
        readAt
        createdAt
        actionable
        resolvedAt
        work {
          id
          identifier
          title
        }
      }
    }
  }
`;

const MARK_READ_MUTATION = gql`
  mutation NotificationMarkRead($id: String!) {
    notificationMarkRead(id: $id) {
      success
    }
  }
`;

const MARK_ALL_READ_MUTATION = gql`
  mutation NotificationsMarkAllRead {
    notificationsMarkAllRead {
      count
      success
    }
  }
`;

interface NotificationItem {
  actionable?: boolean;
  resolvedAt?: string | null;
  createdAt: string;
  id: string;
  payload: Record<string, unknown> | null;
  readAt: string | null;
  type: string;
  work: { id: string; identifier: string; title: string } | null;
}

const PANEL_SIZE = 10;

export function NotificationsBell({ authenticated }: { authenticated: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const countQuery = useQuery<{ unreadNotificationCount: number }>(UNREAD_COUNT_QUERY, {
    // The one deliberate poll in the shell: notifications are push-shaped but
    // the kernel has no websocket surface yet; 60s keeps the badge honest
    // without load.
    pollInterval: 60_000,
    skip: !authenticated,
  });
  const listQuery = useQuery<{ notifications: { nodes: NotificationItem[] } }>(NOTIFICATIONS_QUERY, {
    fetchPolicy: 'network-only',
    skip: !authenticated || !isOpen,
    variables: { first: PANEL_SIZE },
  });
  const t = useT();
  const [markRead] = useMutation(MARK_READ_MUTATION);
  const [markAllRead] = useMutation(MARK_ALL_READ_MUTATION);

  const unreadCount = countQuery.data?.unreadNotificationCount ?? 0;
  const items = useMemo(() => listQuery.data?.notifications?.nodes ?? [], [listQuery.data]);

  if (!authenticated) {
    return null;
  }

  const openItem = (item: NotificationItem) => {
    if (!item.readAt) {
      void markRead({ variables: { id: item.id } });
    }
    setIsOpen(false);
    const path = notificationPath(item);
    if (path) navigate(path);
  };

  return (
    <div className="notif-bell" ref={containerRef}>
      <button
        type="button"
        className="app-shell__footer-settings"
        title={unreadCount > 0 ? t('misc.bell.unreadTitle') : t('misc.bell.activity')}
        aria-label={unreadCount > 0 ? t('misc.bell.unreadAria') : t('misc.bell.activity')}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        data-testid="notifications-bell"
        onClick={() => setIsOpen((open) => !open)}
      >
        <IcoBell size={14} />
        {/* A dot, not a number: the only count in the app is Needs you (INV-1093). */}
        {unreadCount > 0 ? <span className="notif-bell__dot" data-testid="notifications-badge" aria-hidden="true" /> : null}
      </button>

      {isOpen ? (
        <div className="notif-bell__panel" role="dialog" aria-label={t('misc.bell.activity')} data-testid="notifications-panel">
          <div className="notif-bell__panel-head">
            <strong>{t('misc.bell.activity')}</strong>
            <button
              type="button"
              className="notif-bell__link"
              onClick={() => {
                setIsOpen(false);
                navigate('/inbox');
              }}
            >
              {t('misc.bell.open')}
            </button>
            {unreadCount > 0 ? (
              <button
                type="button"
                className="notif-bell__link"
                onClick={() => {
                  void markAllRead({
                    refetchQueries: [UNREAD_COUNT_QUERY, NOTIFICATIONS_QUERY],
                  });
                }}
              >
                {t('misc.bell.markAllRead')}
              </button>
            ) : null}
          </div>
          {listQuery.loading && items.length === 0 ? (
            <div className="notif-bell__empty">{t('common.loading')}</div>
          ) : items.length === 0 ? (
            <div className="notif-bell__empty">{t('misc.bell.empty')}</div>
          ) : (
            <ul className="notif-bell__list">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`notif-bell__item${item.readAt ? '' : ' notif-bell__item--unread'}`}
                    onClick={() => openItem(item)}
                  >
                    <span className="notif-bell__item-type">{formatNotificationType(item.type)}</span>
                    {item.work ? (
                      <span className="notif-bell__item-title">
                        [{item.work.identifier}] {item.work.title}
                      </span>
                    ) : (
                      // No work item to name (an operations alert, a claim that ran out): say what happened.
                      <span className="notif-bell__item-title">{notificationSummary(item) ?? formatNotificationType(item.type)}</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
