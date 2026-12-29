import { ApolloClient, ApolloLink, gql, InMemoryCache, Observable } from '@apollo/client';
import { describe, expect, it } from 'vitest';

import { ASK_AGAIN, newestAnswerLink } from './newest-answer';

const QUERY = gql`query Count($of: String) { count(of: $of) }`;

function server() {
  const requests: Array<{ answer: (count: number) => void; fail: () => void; dropped: boolean }> = [];
  const link = new ApolloLink(() => new Observable((observer) => {
    const request = {
      answer: (count: number) => { observer.next({ data: { count } }); observer.complete(); },
      fail: () => observer.error(new Error('offline')),
      dropped: false,
    };
    requests.push(request);
    return () => { request.dropped = true; };
  }));
  const client = new ApolloClient({ cache: new InMemoryCache(), link: newestAnswerLink().concat(link) });
  const ask = (of?: string, context: Record<string, unknown> = ASK_AGAIN) => client.query<{ count: number }>({ query: QUERY, variables: { of }, fetchPolicy: 'network-only', context }).then((result) => result.data!.count);
  return { ask, requests };
}

describe('newestAnswerLink', () => {
  it('drops an earlier request for the same thing, and answers everybody with the later one', async () => {
    const { ask, requests } = server();
    const both = Promise.all([ask(), ask()]);
    expect(requests.map((request) => request.dropped)).toEqual([true, false]);
    requests[0]!.answer(1);
    requests[1]!.answer(2);
    expect(await both).toEqual([2, 2]);
  });

  it('fails for everybody when the later one fails, and starts over after that', async () => {
    const { ask, requests } = server();
    const both = Promise.allSettled([ask(), ask()]);
    requests[1]!.fail();
    expect((await both).map((result) => result.status)).toEqual(['rejected', 'rejected']);
    const again = ask();
    requests[2]!.answer(3);
    expect(await again).toBe(3);
  });

  it('leaves other questions, and reads that did not ask for this, alone', async () => {
    const { ask, requests } = server();
    const all = Promise.all([ask('a'), ask('b'), ask('c', {}), ask('c', {})]);
    expect(requests).toHaveLength(3);
    requests.forEach((request, index) => request.answer(index));
    expect(await all).toEqual([0, 1, 2, 2]);
  });
});
