import { describe, expect, it } from 'vitest';

import {
  FeishuClient,
  FeishuError,
  feishuAccountsBase,
  feishuApiBase,
  parseFeishuTrustContactEmail,
  pickFeishuEmail,
  toDirectoryUser,
} from './client.ts';

interface FakeCall {
  url: URL;
  authorization: string | null;
}

function fakeFetch(handlers: {
  token?: { code?: number; msg?: string; token?: string; ok?: boolean };
  api?: (path: string, query: URL['searchParams']) => { ok?: boolean; payload: unknown };
}) {
  const calls: FakeCall[] = [];
  let tokenRequests = 0;

  const impl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());

    if (url.pathname === '/open-apis/auth/v3/tenant_access_token/internal') {
      tokenRequests += 1;
      const token = handlers.token ?? {};
      const body = JSON.parse(String(init?.body)) as { app_id?: string; app_secret?: string };
      expect(body).toEqual({ app_id: 'app-id', app_secret: 'secret' });

      return Response.json(
        { code: token.code ?? 0, msg: token.msg, tenant_access_token: token.token, expire: 7200 },
        { status: token.ok === false ? 400 : 200 },
      );
    }

    calls.push({
      url,
      authorization: new Headers(init?.headers).get('authorization'),
    });

    const path = url.pathname.replace('/open-apis', '');
    const answer = handlers.api?.(path, url.searchParams) ?? { payload: { code: 0, data: {} } };

    return Response.json(answer.payload, { status: answer.ok === false ? 500 : 200 });
  };

  return { impl, calls, tokenRequests: () => tokenRequests };
}

function clientFor(fetcher: ReturnType<typeof fakeFetch>, domain?: string): FeishuClient {
  return new FeishuClient({
    appId: 'app-id',
    appSecret: 'secret',
    fetchImpl: fetcher.impl,
    ...(domain ? { domain } : {}),
  });
}

describe('the Feishu client', () => {
  it('asks for a tenant token once and sends it as a bearer token', async () => {
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: () => ({
        payload: { code: 0, data: { department: { open_department_id: 'od-1', name: 'Core', parent_department_id: '0' } } },
      }),
    });
    const client = clientFor(fetcher);

    await client.getDepartment('od-1');
    await client.getDepartment('od-1');

    expect(fetcher.tokenRequests()).toBe(1);
    expect(fetcher.calls[0]?.authorization).toBe('Bearer token-1');
    expect(fetcher.calls[0]?.url.searchParams.get('department_id_type')).toBe('open_department_id');
  });

  it('says what went wrong when the token cannot be had', async () => {
    const fetcher = fakeFetch({ token: { code: 10003, msg: 'invalid app_id', ok: false } });

    await expect(clientFor(fetcher).getAccessToken()).rejects.toThrow(/invalid app_id/);
  });

  it('talks to the Lark domain when asked', async () => {
    expect(feishuApiBase(undefined)).toBe('https://open.feishu.cn');
    expect(feishuApiBase('https://larksuite.com/')).toBe('https://open.larksuite.com');
    expect(feishuAccountsBase('larksuite.com')).toBe('https://accounts.larksuite.com');
  });

  it('reads one department', async () => {
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: () => ({
        payload: {
          code: 0,
          data: { department: { open_department_id: 'od-7', name: 'Platform', parent_department_id: 'od-1' } },
        },
      }),
    });

    expect(await clientFor(fetcher).getDepartment('od-7')).toEqual({
      departmentId: 'od-7',
      name: 'Platform',
      parentId: 'od-1',
    });
    expect(fetcher.calls[0]?.url.pathname).toBe('/open-apis/contact/v3/departments/od-7');
  });

  it('treats the root as the whole organisation without asking Feishu', async () => {
    const fetcher = fakeFetch({ token: { token: 'token-1' } });

    expect(await clientFor(fetcher).getDepartment('0')).toEqual({
      departmentId: '0',
      name: 'Root',
      parentId: null,
    });
    expect(fetcher.calls).toHaveLength(0);
  });

  it('reports a department outside the contact range as missing, not as an error', async () => {
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: () => ({ payload: { code: 40004, msg: 'no dept authority error' } }),
    });

    expect(await clientFor(fetcher).getDepartment('od-7')).toBeNull();
  });

  it('reports a deleted department (40015) as missing, not as an error', async () => {
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: () => ({ payload: { code: 40015, msg: 'department not found' } }),
    });

    expect(await clientFor(fetcher).getDepartment('od-gone')).toBeNull();
  });

  it('still raises other department errors', async () => {
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: () => ({ payload: { code: 99991672, msg: 'no permission' } }),
    });

    await expect(clientFor(fetcher).getDepartment('od-1')).rejects.toThrow(FeishuError);
  });

  it('follows the pages of a department list', async () => {
    let page = 0;
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: () => {
        page += 1;

        return page === 1
          ? {
              payload: {
                code: 0,
                data: { has_more: true, items: [{ open_department_id: 'od-2', name: 'A' }], page_token: 'next' },
              },
            }
          : { payload: { code: 0, data: { has_more: false, items: [{ open_department_id: 'od-3', name: 'B' }] } } };
      },
    });

    const departments = await clientFor(fetcher).listSubDepartments('0', { recursive: true });

    expect(departments.map((entry) => entry.departmentId)).toEqual(['od-2', 'od-3']);
    expect(fetcher.calls[0]?.url.searchParams.get('fetch_child')).toBe('true');
    expect(fetcher.calls[1]?.url.searchParams.get('page_token')).toBe('next');
  });

  it('maps the people of a department and keeps the ones with no id', async () => {
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: () => ({
        payload: {
          code: 0,
          data: {
            items: [
              {
                avatar: { avatar_72: 'https://img/72', avatar_240: 'https://img/240' },
                department_ids: ['od-1'],
                email: ' Personal@Example.com ',
                enterprise_email: ' Ann@Example.com ',
                job_title: 'Engineer ',
                name: ' Ann Li ',
                open_id: 'ou-1',
                status: { is_activated: true },
                union_id: 'on-1',
              },
              { name: 'No Id' },
              { name: 'Gone', union_id: 'on-3', status: { is_resigned: true } },
            ],
          },
        },
      }),
    });

    const users = await clientFor(fetcher).listDepartmentUsers('od-1');

    expect(fetcher.calls[0]?.url.searchParams.get('user_id_type')).toBe('union_id');
    expect(users).toHaveLength(3);
    expect(users[0]).toEqual({
      active: true,
      avatarUrl: 'https://img/240',
      departmentIds: ['od-1'],
      email: 'ann@example.com',
      name: 'Ann Li',
      openId: 'ou-1',
      title: 'Engineer',
      unionId: 'on-1',
      unverifiedEmail: null,
    });
    expect(users[1]).toMatchObject({ name: 'No Id', openId: null, unionId: null, active: true });
    expect(users[2]?.active).toBe(false);
  });

  it('walks a department and everything under it', async () => {
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: (path) =>
        path.endsWith('/children')
          ? {
              payload: {
                code: 0,
                data: {
                  items: [
                    { open_department_id: 'od-2', name: 'Platform', parent_department_id: 'od-1' },
                    { open_department_id: 'od-3', name: 'Data', parent_department_id: 'od-2' },
                  ],
                },
              },
            }
          : { payload: { code: 0, data: { department: { open_department_id: 'od-1', name: 'Core' } } } },
    });

    const collected = await clientFor(fetcher).collectDepartmentTree('od-1');

    expect(collected.map((entry) => entry.departmentId)).toEqual(['od-1', 'od-2', 'od-3']);
  });

  it('reads one person by union id', async () => {
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: () => ({
        payload: { code: 0, data: { user: { union_id: 'on-1', name: 'Ann', enterprise_email: 'a@example.com' } } },
      }),
    });

    const user = await clientFor(fetcher).getUserByUnionId('on-1');

    expect(user?.email).toBe('a@example.com');
    expect(fetcher.calls[0]?.url.searchParams.get('user_id_type')).toBe('union_id');
  });

  it('raises the error Feishu reported, even on an HTTP 200', async () => {
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: () => ({ payload: { code: 99991672, msg: 'no permission' } }),
    });
    const client = clientFor(fetcher);

    await expect(client.getDepartment('od-1')).rejects.toThrow(FeishuError);
    await expect(client.getDepartment('od-1')).rejects.toThrow(/no permission/);
  });

  // A list cut short would read as people who left, and prune would act on it.
  it.each([
    ['a body cut short', () => new Response('{"code":0,"data":{"items":[', { status: 200 })],
    ['a body that is not an object', () => Response.json(null)],
    ['a reply with no code', () => Response.json({ data: { items: [] } })],
    ['a reply with no list', () => Response.json({ code: 0, msg: 'success' })],
    ['more pages without saying where', () => Response.json({ code: 0, data: { has_more: true, items: [] } })],
  ])('refuses %s instead of returning a short list', async (_label, answer) => {
    const client = new FeishuClient({
      appId: 'app-id',
      appSecret: 'secret',
      fetchImpl: async (input) =>
        String(input).endsWith('/tenant_access_token/internal')
          ? Response.json({ code: 0, tenant_access_token: 'token-1' })
          : answer(),
    });

    await expect(client.listDepartmentUsers('od-1')).rejects.toThrow(FeishuError);
    await expect(client.listSubDepartments('od-1')).rejects.toThrow(FeishuError);
  });

  it('reads an empty department as empty', async () => {
    const fetcher = fakeFetch({
      token: { token: 'token-1' },
      api: () => ({ payload: { code: 0, data: { has_more: false } } }),
    });

    expect(await clientFor(fetcher).listDepartmentUsers('od-1')).toEqual([]);
  });

  it('uses the organisation mailbox, and the contact address only when it is trusted', () => {
    expect(pickFeishuEmail({ email: 'P@x.com', enterprise_email: 'E@x.com' })).toBe('e@x.com');
    expect(pickFeishuEmail({ email: 'P@x.com', enterprise_email: 'E@x.com' }, true)).toBe('e@x.com');
    expect(pickFeishuEmail({ email: 'P@x.com', enterprise_email: '' })).toBeNull();
    expect(pickFeishuEmail({ email: 'P@x.com', enterprise_email: '' }, true)).toBe('p@x.com');
    expect(pickFeishuEmail({}, true)).toBeNull();

    expect(toDirectoryUser({ email: 'P@x.com' })).toMatchObject({ email: null, unverifiedEmail: 'p@x.com' });
    expect(toDirectoryUser({ email: 'P@x.com' }, true)).toMatchObject({ email: 'p@x.com', unverifiedEmail: null });
    expect(toDirectoryUser({})).toMatchObject({ email: null, unverifiedEmail: null });
  });

  it('trusts the contact address only when told so in as many words', () => {
    expect(parseFeishuTrustContactEmail(undefined)).toBe(false);
    expect(parseFeishuTrustContactEmail('')).toBe(false);
    expect(parseFeishuTrustContactEmail('1')).toBe(false);
    expect(parseFeishuTrustContactEmail(' True ')).toBe(true);
  });
});
