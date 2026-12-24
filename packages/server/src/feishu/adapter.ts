/**
 * The Feishu organisation, read as an organisation.
 *
 * This is the **adapter**: it walks the shape Feishu has — a tree of
 * departments, each with its own members — and produces the source-neutral
 * contract the import engine reads (`../org-sync/types.ts`). The engine does
 * not know what a department is, and this file does not know what a team is.
 *
 * It sits next to the DingTalk adapter and changes nothing else: the engine,
 * the identity table and the workspace policy are the same for every source.
 */

import type { TeamMembershipRole } from '@prisma/client';

import type { OrganizationGroup, OrganizationPerson, OrganizationSyncInput } from '../org-sync/types.js';
import { FEISHU_ROOT_DEPARTMENT_ID, type FeishuClient, type FeishuDirectoryUser } from './client.js';

/** Which Feishu department becomes which Involute team. */
export interface FeishuDepartmentMapping {
  /** The Feishu `open_department_id` (`od-...`); `0` is the whole organisation. */
  departmentId: string;
  /** The Involute team key this department becomes, e.g. `CORE`. */
  teamKey: string;
  /** The team name; the department name is used when this is absent. */
  teamName?: string;
  /** The membership role people get. Defaults to EDITOR. */
  role?: TeamMembershipRole;
  /**
   * Whether people in sub-departments join too. Defaults to false; `0` always
   * includes them, because it is the whole organisation.
   */
  includeSubDepartments?: boolean;
}

export const FEISHU_ORG_PROVIDER = 'feishu';

/**
 * Read the named departments and their people, in the shape the import
 * engine reads.
 *
 * A department that Feishu does not have is reported and skipped; it is not
 * an error, because a mapping file outlives the organisation it was written
 * for.
 */
export async function collectFeishuOrganization(
  client: FeishuClient,
  mappings: readonly FeishuDepartmentMapping[],
): Promise<{ input: OrganizationSyncInput; warnings: string[] }> {
  const groups: OrganizationGroup[] = [];
  const warnings: string[] = [];

  for (const mapping of mappings) {
    const department = await client.getDepartment(mapping.departmentId);

    if (!department) {
      warnings.push(
        `Department ${mapping.departmentId} was not found in Feishu (or is outside the app's contact permission range); it was skipped.`,
      );
      continue;
    }

    const people = await collectPeople(client, mapping, department.departmentId, warnings);

    const group: OrganizationGroup = {
      externalId: mapping.departmentId,
      name: mapping.teamName?.trim() || department.name,
      people,
      teamKey: mapping.teamKey,
    };

    if (mapping.role !== undefined) {
      group.role = mapping.role;
    }

    groups.push(group);
  }

  return { input: { groups, provider: FEISHU_ORG_PROVIDER }, warnings };
}

/** The people of a department, and of its sub-departments when asked for. */
async function collectPeople(
  client: FeishuClient,
  mapping: FeishuDepartmentMapping,
  departmentId: string,
  warnings: string[],
): Promise<OrganizationPerson[]> {
  const people = new Map<string, FeishuDirectoryUser>();

  const departments = mapping.includeSubDepartments || departmentId === FEISHU_ROOT_DEPARTMENT_ID
    ? await client.collectDepartmentTree(departmentId)
    : [{ departmentId, name: '', parentId: null }];

  for (const department of departments) {
    for (const person of await client.listDepartmentUsers(department.departmentId)) {
      // Someone who has resigned is no longer in the organisation; a stale
      // directory row must not put them back into a team.
      if (!person.active) {
        continue;
      }

      // Two rows of one person share a `union_id`; a row with none is kept
      // apart by its `open_id`, and only then by what it says about itself.
      people.set(person.unionId ?? person.openId ?? `${person.name}\u0000${person.email ?? ''}`, person);
    }
  }

  const unverified = [...people.values()].filter((person) => person.unverifiedEmail).length;

  if (unverified > 0) {
    warnings.push(
      `${String(unverified)} person/people in department ${departmentId} have only a contact email, which Feishu does not verify, so that address adds or links nobody. If your organisation controls that address, set FEISHU_TRUST_CONTACT_EMAIL=true.`,
    );
  }

  return [...people.values()].map((person) => ({
    avatarUrl: person.avatarUrl,
    email: person.email,
    // The `union_id` is the identity that is stable across every app of the
    // developer — the same one the sign-in flow uses. A person without one
    // can still be a member, but cannot be recognised at sign-in, and the
    // engine reports that rather than inventing an id.
    externalId: person.unionId,
    name: person.name,
    unverifiedEmail: person.unverifiedEmail,
  }));
}
