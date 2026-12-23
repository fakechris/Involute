import type { Issue, Prisma, WorkKind } from '@prisma/client';
import {
  CONTAINS_CROSS_REPOSITORY_MESSAGE,
  CONTAINS_KINDS_MESSAGE,
  CONTAINS_MULTIPLE_PARENTS_MESSAGE,
  CONTAINS_REPOSITORY_REQUIRED_MESSAGE,
  CONTAINS_REPOSITORY_WHITESPACE_MESSAGE,
  createValidationError,
  HIERARCHY_PARENT_MISSING_MESSAGE,
  WORK_LINK_TEAM_MISMATCH_MESSAGE,
} from './errors.js';

export { CONTAINS_KINDS_MESSAGE };

type Node = Pick<Issue, 'id' | 'kind' | 'teamId' | 'repository' | 'parentId'> & {
  repositoryProvider?: string | null | undefined;
  repositoryHost?: string | null | undefined;
};

/** All application hierarchy writers acquire this lock before reading graph state. */
export async function lockWorkGraph(tx: Prisma.TransactionClient, teamId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${teamId}, 0))`;
}

export function assertContainsEndpoints(parent: Node, child: Node): void {
  if (parent.teamId !== child.teamId) throw createValidationError(WORK_LINK_TEAM_MISMATCH_MESSAGE);
  const parentRepo = parent.repository || null;
  const childRepo = child.repository || null;
  // A tree without a GitHub repository is legal as a whole (INV-1918); one never mixes with a repository.
  if (parentRepo || childRepo) {
    if (!parentRepo || !childRepo) throw createValidationError(CONTAINS_REPOSITORY_REQUIRED_MESSAGE);
    if (parentRepo !== parentRepo.trim() || childRepo !== childRepo.trim()) throw createValidationError(CONTAINS_REPOSITORY_WHITESPACE_MESSAGE);
    const parentProvider = parent.repositoryProvider ?? 'github';
    const childProvider = child.repositoryProvider ?? 'github';
    const parentHost = parent.repositoryHost ?? (parentProvider === 'github' ? 'github.com' : '');
    const childHost = child.repositoryHost ?? (childProvider === 'github' ? 'github.com' : '');
    if (parentRepo !== childRepo || parentProvider !== childProvider || parentHost.toLowerCase() !== childHost.toLowerCase()) {
      throw createValidationError(CONTAINS_CROSS_REPOSITORY_MESSAGE);
    }
  }
  if (!isLegalContains(parent.kind, child.kind)) throw createValidationError(CONTAINS_KINDS_MESSAGE);
}

/**
 * Which kinds may contain which (work-graph norm v1, INV-718): a PROJECT holds
 * milestones, decisions, epics and — shown as "No milestone" — issues; a
 * MILESTONE holds epics and issues; an EPIC holds issues; an ISSUE holds
 * sub-issues. Single parent, no cycles and one repository still apply.
 */
const LEGAL_CONTAINS: Record<WorkKind, readonly WorkKind[]> = {
  PROJECT: ['MILESTONE', 'DECISION', 'EPIC', 'ISSUE'],
  MILESTONE: ['EPIC', 'ISSUE'],
  EPIC: ['ISSUE'],
  ISSUE: ['ISSUE'],
  DECISION: [],
};

export function isLegalContains(parentKind: WorkKind, childKind: WorkKind): boolean {
  return LEGAL_CONTAINS[parentKind].includes(childKind);
}

/** Validate a prospective node against both persisted hierarchy representations. */
export async function assertNodeHierarchy(tx: Prisma.TransactionClient, node: Node, replacingParent = false): Promise<void> {
  const incoming = replacingParent ? [] : await tx.workLink.findMany({
    where: { type: 'CONTAINS', toId: node.id }, select: { fromId: true },
  });
  const parents = new Set(incoming.map(link => link.fromId));
  if (node.parentId) parents.add(node.parentId);
  if (parents.size > 1) throw createValidationError(CONTAINS_MULTIPLE_PARENTS_MESSAGE);
  for (const id of parents) {
    const parent = await tx.issue.findUnique({ where: { id } });
    if (!parent) throw createValidationError(HIERARCHY_PARENT_MISSING_MESSAGE);
    assertContainsEndpoints(parent, node);
  }
  const links = await tx.workLink.findMany({ where: { type: 'CONTAINS', fromId: node.id }, select: { toId: true } });
  const children = await tx.issue.findMany({ where: { OR: [
    { parentId: node.id }, { id: { in: links.map(link => link.toId) } },
  ] } });
  for (const child of children) assertContainsEndpoints(node, child);
}

/**
 * Recursively find all descendant node IDs reachable via CONTAINS hierarchy
 * (inspecting both parentId and WorkLink type=CONTAINS).
 */
export async function getContainsDescendantIds(
  tx: Prisma.TransactionClient,
  rootId: string,
): Promise<string[]> {
  const visited = new Set<string>();
  const queue: string[] = [rootId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const links = await tx.workLink.findMany({
      where: { type: 'CONTAINS', fromId: currentId },
      select: { toId: true },
    });
    const children = await tx.issue.findMany({
      where: {
        OR: [
          { parentId: currentId },
          { id: { in: links.map((link) => link.toId) } },
        ],
      },
      select: { id: true },
    });

    for (const child of children) {
      if (!visited.has(child.id) && child.id !== rootId) {
        visited.add(child.id);
        queue.push(child.id);
      }
    }
  }

  return Array.from(visited);
}
