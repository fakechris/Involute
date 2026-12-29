import { ApolloClient, ApolloLink, gql, InMemoryCache, Observable } from '@apollo/client';
import { ApolloProvider, useQuery } from '@apollo/client/react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { ASK_AGAIN } from '../lib/newest-answer';
import { useRestOfQueue } from './use-rest-of-queue';

/** With a real Apollo client, whose own rules on requests in flight decide what a refresh reads (INV-1092). */

interface Queue { attention: { __typename: string; nodes: Array<{ __typename: string; id: string }>; pageInfo: { __typename: string; hasNextPage: boolean; endCursor: string | null } } }
const QUEUE = gql`query Queue($after: String) { attention(after: $after) { nodes { id } pageInfo { hasNextPage endCursor } } }`;
const page = (id: string | null, endCursor: string | null): Queue => ({
  attention: { __typename: 'Page', nodes: id ? [{ __typename: 'Item', id }] : [], pageInfo: { __typename: 'Info', hasNextPage: endCursor !== null, endCursor } },
});

it('does not let a request from before a refresh answer for the time after it', async () => {
  const later: Array<(data: Queue) => void> = [];
  const link = new ApolloLink((operation) => new Observable((observer) => {
    const send = (data: Queue) => { observer.next({ data: data as never }); observer.complete(); };
    if (operation.variables.after) later.push(send);
    else setTimeout(() => send(page('first', 'more')));
  }));
  const client = new ApolloClient({ link, cache: new InMemoryCache() });
  let refresh: () => Promise<unknown> = async () => undefined;

  function List() {
    const { data, error, networkStatus, refetch, fetchMore } = useQuery<Queue, { after?: string }>(QUEUE);
    refresh = refetch;
    const queue = useRestOfQueue({ data, error, networkStatus }, true, async (after) => (await fetchMore({ variables: { after }, context: ASK_AGAIN, updateQuery: (shown) => shown as Queue })).data as Queue);
    return <p>{queue.complete ? `all read: ${(queue.rest ?? []).map((item) => item.id).join() || 'none'}` : 'reading'}</p>;
  }
  render(<ApolloProvider client={client}><List /></ApolloProvider>);
  await waitFor(() => expect(later).toHaveLength(1));

  // The item on the later page is decided, and the first page is read again, before the first answer is in.
  await act(async () => { await refresh(); });
  await waitFor(() => expect(later).toHaveLength(2));
  await act(async () => later[0]!(page('decided', null)));
  expect(screen.getByText('reading')).toBeInTheDocument();
  await act(async () => later[1]!(page(null, null)));
  expect(await screen.findByText('all read: none')).toBeInTheDocument();
});
