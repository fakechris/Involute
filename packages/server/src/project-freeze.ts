import type { Issue, Prisma, PrismaClient } from '@prisma/client';
import { createNotFoundError, createValidationError } from './errors.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

export interface FrozenProjectInfo {
  projectId: string;
  identifier: string;
  title: string;
  migrationFrozenAt: Date;
  migratedToOrigin: string | null;
  migratedToRoot: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Walk `parentId` up to the root PROJECT node (max 16 hops) and return freeze info
 * if the node itself or any ancestor PROJECT is frozen for migration cutover.
 */
export async function findFrozenProjectAncestor(
  prisma: DatabaseClient,
  workIdOrIdentifier: string | null | undefined,
): Promise<FrozenProjectInfo | null> {
  const raw = workIdOrIdentifier?.trim();
  if (!raw) return null;

  let current = await prisma.issue.findFirst({
    where: UUID_RE.test(raw)
      ? { id: raw }
      : { identifier: { equals: raw, mode: 'insensitive' } },
    select: {
      id: true,
      identifier: true,
      title: true,
      kind: true,
      parentId: true,
      migrationFrozenAt: true,
      migratedToOrigin: true,
      migratedToRoot: true,
    },
  });

  const visited = new Set<string>();
  let depth = 0;
  while (current && depth < 16) {
    if (visited.has(current.id)) break;
    visited.add(current.id);
    if (current.kind === 'PROJECT' && current.migrationFrozenAt) {
      return {
        projectId: current.id,
        identifier: current.identifier,
        title: current.title,
        migrationFrozenAt: current.migrationFrozenAt,
        migratedToOrigin: current.migratedToOrigin,
        migratedToRoot: current.migratedToRoot,
      };
    }
    if (!current.parentId) break;
    current = await prisma.issue.findUnique({
      where: { id: current.parentId },
      select: {
        id: true,
        identifier: true,
        title: true,
        kind: true,
        parentId: true,
        migrationFrozenAt: true,
        migratedToOrigin: true,
        migratedToRoot: true,
      },
    });
    depth += 1;
  }

  return null;
}

export function formatFrozenProjectMessage(info: FrozenProjectInfo): string {
  const targetParts = [info.migratedToOrigin, info.migratedToRoot].filter(Boolean);
  const destination = targetParts.length > 0 ? ` (migrated to ${targetParts.join(' / ')})` : '';
  return `Project ${info.identifier} is frozen read-only for migration cutover${destination}. Writes are disabled until an administrator unfreezes this project.`;
}

/**
 * Throw a validation error if `workIdOrIdentifier` belongs to a frozen PROJECT subtree.
 */
export async function assertProjectNotFrozen(
  prisma: DatabaseClient,
  workIdOrIdentifier: string | null | undefined,
): Promise<void> {
  const frozen = await findFrozenProjectAncestor(prisma, workIdOrIdentifier);
  if (frozen) {
    throw createValidationError(formatFrozenProjectMessage(frozen));
  }
}

/**
 * Freeze or unfreeze a PROJECT node for online migration cutover (Admin only).
 */
export async function setProjectMigrationFreeze(
  prisma: PrismaClient,
  input: {
    projectId: string;
    frozen: boolean;
    migratedToOrigin?: string | null | undefined;
    migratedToRoot?: string | null | undefined;
  },
): Promise<Issue> {
  const raw = input.projectId.trim();
  const project = await prisma.issue.findFirst({
    where: UUID_RE.test(raw)
      ? { id: raw }
      : { identifier: { equals: raw, mode: 'insensitive' } },
  });
  if (!project) {
    throw createNotFoundError(`Project "${input.projectId}" not found.`);
  }
  if (project.kind !== 'PROJECT') {
    throw createValidationError(`Only PROJECT work items can be frozen for migration cutover (${project.identifier} is ${project.kind}).`);
  }

  return prisma.issue.update({
    where: { id: project.id },
    data: input.frozen
      ? {
          migrationFrozenAt: new Date(),
          migratedToOrigin: input.migratedToOrigin?.trim() || null,
          migratedToRoot: input.migratedToRoot?.trim() || null,
        }
      : {
          migrationFrozenAt: null,
          migratedToOrigin: null,
          migratedToRoot: null,
        },
  });
}
