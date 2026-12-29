import { gql } from '@apollo/client';
import { useQuery } from '@apollo/client/react';

import { ATTENTION_SUMMARY_QUERY } from '../work/queries';
import type { AttentionSummaryQueryData } from '../work/types';

export const UNREAD_COUNT_QUERY = gql`
  query UnreadNotificationCount {
    unreadNotificationCount
  }
`;

// Notifications are push-shaped, but the kernel has no websocket surface yet;
// 60s keeps the numbers honest without load.
const POLL_INTERVAL = 60_000;

/** How many decisions wait on the signed-in person (INV-1092/1093); 0 when the server predates the field. */
export function useNeedsYouCount(authenticated: boolean): number {
  const { data } = useQuery<AttentionSummaryQueryData>(ATTENTION_SUMMARY_QUERY, { pollInterval: POLL_INTERVAL, skip: !authenticated });
  return data?.attentionSummary?.total ?? 0;
}

/** How many notifications are unread; shown as a dot, never as a number (INV-1093). */
export function useUnreadCount(authenticated: boolean): number {
  const { data } = useQuery<{ unreadNotificationCount: number }>(UNREAD_COUNT_QUERY, { pollInterval: POLL_INTERVAL, skip: !authenticated });
  return data?.unreadNotificationCount ?? 0;
}
