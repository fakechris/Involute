import { describe, expect, it } from 'vitest';

import { collectFeishuOrganization } from './adapter.ts';
import type { FeishuClient, FeishuDepartment, FeishuDirectoryUser } from './client.ts';

function department(id: string, name: string, parentId: string | null = null): FeishuDepartment {
  return { departmentId: id, name, parentId };
}

function person(
  name: string,
  email: string | null,
  unionId: string | null = `on-${name}`,
  active = true,
): FeishuDirectoryUser {
  return {
    active,
    avatarUrl: null,
    departmentIds: [],
    email,
    name,
    openId: `ou-${name}`,
    title: null,
    unionId,
    unverifiedEmail: null,
  };
}

function fakeClient(options: {
  departments: Map<string, FeishuDepartment>;
  users: Map<string, FeishuDirectoryUser[]>;
}): FeishuClient {
  return {
    getDepartment: async (id: string) => options.departments.get(id) ?? null,
    listDepartmentUsers: async (id: string) => options.users.get(id) ?? [],
    collectDepartmentTree: async (id: string) => {
      const collected: FeishuDepartment[] = [];
      const queue = [id];

      while (queue.length > 0) {
        const current = queue.shift()!;
        const entry = options.departments.get(current);
        if (entry) {
          collected.push(entry);
        }
        for (const child of options.departments.values()) {
          if (child.parentId === current) {
            queue.push(child.departmentId);
          }
        }
      }

      return collected;
    },
  } as unknown as FeishuClient;
}

describe('the Feishu organisation adapter', () => {
  const directory = () =>
    fakeClient({
      departments: new Map([
        ['od-1', department('od-1', 'Core')],
        ['od-2', department('od-2', 'Platform', 'od-1')],
      ]),
      users: new Map([
        ['od-1', [person('Ann', 'ann@example.com'), person('Bo', null), person('Old', 'old@example.com', undefined, false)]],
        ['od-2', [person('Cat', 'cat@example.com')]],
      ]),
    });

  it('turns a department into a group the engine can read', async () => {
    const { input, warnings } = await collectFeishuOrganization(directory(), [
      { departmentId: 'od-1', teamKey: 'CORE' },
    ]);

    expect(warnings).toEqual([]);
    expect(input.provider).toBe('feishu');
    expect(input.groups[0]).toEqual({
      externalId: 'od-1',
      name: 'Core',
      people: [
        { avatarUrl: null, email: 'ann@example.com', externalId: 'on-Ann', name: 'Ann', unverifiedEmail: null },
        { avatarUrl: null, email: null, externalId: 'on-Bo', name: 'Bo', unverifiedEmail: null },
      ],
      teamKey: 'CORE',
    });
  });

  it('takes the sub-departments in when asked', async () => {
    const { input } = await collectFeishuOrganization(directory(), [
      { departmentId: 'od-1', includeSubDepartments: true, teamKey: 'CORE' },
    ]);

    expect(input.groups[0]?.people.map((entry) => entry.name)).toEqual(['Ann', 'Bo', 'Cat']);
  });

  it('reads the whole organisation for the root, whatever the flag says', async () => {
    const client = fakeClient({
      departments: new Map([
        ['0', department('0', 'Root')],
        ['od-1', department('od-1', 'Core', '0')],
        ['od-2', department('od-2', 'Platform', 'od-1')],
      ]),
      users: new Map([
        ['0', [person('Ann', 'ann@example.com')]],
        ['od-1', [person('Bo', 'bo@example.com')]],
        ['od-2', [person('Cat', 'cat@example.com')]],
      ]),
    });

    const { input } = await collectFeishuOrganization(client, [
      { departmentId: '0', includeSubDepartments: false, teamKey: 'ALL' },
    ]);

    expect(input.groups[0]?.people.map((entry) => entry.name)).toEqual(['Ann', 'Bo', 'Cat']);
  });

  it('says how many people have only an address Feishu does not verify', async () => {
    const client = fakeClient({
      departments: new Map([['od-1', department('od-1', 'Core')]]),
      users: new Map([['od-1', [{ ...person('Ann', null), unverifiedEmail: 'ann@example.com' }, person('Bo', null)]]]),
    });

    const { input, warnings } = await collectFeishuOrganization(client, [{ departmentId: 'od-1', teamKey: 'CORE' }]);

    // The address goes along, marked as unverified: the engine admits nobody by
    // it, but does not take the person for somebody who left.
    expect(input.groups[0]?.people).toMatchObject([
      { email: null, name: 'Ann', unverifiedEmail: 'ann@example.com' },
      { email: null, name: 'Bo', unverifiedEmail: null },
    ]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^1 person/);
    expect(warnings[0]).toMatch(/FEISHU_TRUST_CONTACT_EMAIL=true/);
  });

  it('passes the role and prefers the team name', async () => {
    const { input } = await collectFeishuOrganization(directory(), [
      { departmentId: 'od-1', role: 'OWNER', teamKey: 'CORE', teamName: '核心研发' },
    ]);

    expect(input.groups[0]?.name).toBe('核心研发');
    expect(input.groups[0]?.role).toBe('OWNER');
  });

  it('reports a department Feishu does not have, and skips it', async () => {
    const { input, warnings } = await collectFeishuOrganization(directory(), [
      { departmentId: 'od-gone', teamKey: 'GONE' },
    ]);

    expect(input.groups).toHaveLength(0);
    expect(warnings[0]).toMatch(/od-gone/);
    expect(warnings[0]).toMatch(/not found/);
  });

  it('keeps a person with neither id, so the engine can count them', async () => {
    const client = fakeClient({
      departments: new Map([['od-1', department('od-1', 'Core')]]),
      users: new Map([
        [
          'od-1',
          [
            { ...person('Ann', 'ann@example.com', null), openId: null },
            { ...person('Bo', 'bo@example.com', null), openId: null },
            { ...person('Cy', 'cy@example.com', null), openId: 'ou-cy' },
          ],
        ],
      ]),
    });

    const { input } = await collectFeishuOrganization(client, [{ departmentId: 'od-1', teamKey: 'CORE' }]);

    expect(input.groups[0]?.people.map((entry) => [entry.name, entry.externalId])).toEqual([
      ['Ann', null],
      ['Bo', null],
      ['Cy', null],
    ]);
  });

  it('says a person has no stable id rather than inventing one', async () => {
    const client = fakeClient({
      departments: new Map([['od-1', department('od-1', 'Core')]]),
      users: new Map([['od-1', [person('Ann', 'ann@example.com', null)]]]),
    });

    const { input } = await collectFeishuOrganization(client, [{ departmentId: 'od-1', teamKey: 'CORE' }]);

    expect(input.groups[0]?.people[0]?.externalId).toBeNull();
  });
});
