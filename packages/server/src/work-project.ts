import type { Prisma, PrismaClient } from '@prisma/client';

import { findWorkByIdOrIdentifier } from './context-service.js';
import type { IssueFilterInput } from './issue-filter.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/**
 * The project a piece of work belongs to is the PROJECT it sits under, whether
 * or not that project has a repository (INV-1918). A repository names a project
 * only when there is one, so anything that groups, filters or places work by
 * project reads the hierarchy here.
 */
export interface WorkProject {
  id: string;
  identifier: string;
  title: string;
  repository: string | null;
}

interface Placed {
  id: string;
  kind: string;
  parentId: string | null;
}

/** The nearest PROJECT at or above each item; one read per level, not per item. */
export async function loadWorkProjects(
  prisma: DatabaseClient,
  items: ReadonlyArray<Placed>,
  readableWhere?: Prisma.IssueWhereInput,
): Promise<Map<string, WorkProject>> {
  const nodes = new Map<string, Placed & { project: WorkProject | null }>();
  // A PROJECT given as an item is read again with its name.
  let missing = [...new Set(items.flatMap((item) => (item.kind === 'PROJECT' ? [item.id] : item.parentId ? [item.parentId] : [])))];
  while (missing.length > 0) {
    const rows = await prisma.issue.findMany({
      where: { AND: [{ id: { in: missing } }, readableWhere ?? {}] },
      select: { id: true, identifier: true, title: true, kind: true, parentId: true, repository: true },
    });
    for (const row of rows) {
      nodes.set(row.id, {
        id: row.id,
        kind: row.kind,
        parentId: row.parentId,
        project: row.kind === 'PROJECT' ? { id: row.id, identifier: row.identifier, title: row.title, repository: row.repository } : null,
      });
    }
    missing = [...new Set(rows.flatMap((row) => (row.kind !== 'PROJECT' && row.parentId && !nodes.has(row.parentId) ? [row.parentId] : [])))];
  }

  const result = new Map<string, WorkProject>();
  for (const item of items) {
    const seen = new Set<string>();
    let cursor = item.kind === 'PROJECT' ? item.id : item.parentId;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const node = nodes.get(cursor);
      if (!node) break;
      if (node.project) {
        result.set(item.id, node.project);
        break;
      }
      cursor = node.parentId;
    }
  }
  return result;
}

/** One read for every Issue.workProject asked in the same tick (a board asks for hundreds). */
export function workProjectBatcher(prisma: DatabaseClient, readableWhere?: Prisma.IssueWhereInput) {
  let pending: Array<{ item: Placed; resolve: (value: WorkProject | null) => void; reject: (error: unknown) => void }> = [];
  return (item: Placed): Promise<WorkProject | null> =>
    new Promise((resolve, reject) => {
      pending.push({ item, resolve, reject });
      if (pending.length > 1) return;
      queueMicrotask(() => {
        const batch = pending;
        pending = [];
        loadWorkProjects(prisma, batch.map((entry) => entry.item), readableWhere).then(
          (map) => batch.forEach((entry) => entry.resolve(map.get(entry.item.id) ?? null)),
          (error: unknown) => batch.forEach((entry) => entry.reject(error)),
        );
      });
    });
}

/** The item and everything below it, whichever of the two hierarchy records names it. */
async function subtreeIds(prisma: DatabaseClient, rootId: string): Promise<string[]> {
  const visited = new Set([rootId]);
  let frontier = [rootId];
  while (frontier.length > 0) {
    const children = await prisma.issue.findMany({
      where: {
        OR: [
          { parentId: { in: frontier } },
          { incomingLinks: { some: { type: 'CONTAINS', fromId: { in: frontier } } } },
        ],
      },
      select: { id: true },
    });
    frontier = children.map((child) => child.id).filter((id) => !visited.has(id));
    for (const id of frontier) visited.add(id);
  }
  return [...visited];
}

/**
 * Replaces `under` with the ids it covers, here and in every nested filter, so
 * the filter itself stays a plain translation. An unknown item covers nothing.
 */
export async function resolveUnderFilter<T extends IssueFilterInput | null | undefined>(prisma: DatabaseClient, filter: T): Promise<T> {
  if (!filter || (!filter.under?.trim() && !filter.and?.length)) return filter;
  const root = filter.under?.trim() ? await findWorkByIdOrIdentifier(prisma, filter.under.trim()) : null;
  return {
    ...filter,
    ...(filter.under?.trim() ? { ids: root ? await subtreeIds(prisma, root.id) : [] } : {}),
    ...(filter.and ? { and: await Promise.all(filter.and.map((nested) => resolveUnderFilter(prisma, nested))) } : {}),
  };
}
