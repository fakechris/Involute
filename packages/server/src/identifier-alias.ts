import type { Prisma, PrismaClient } from '@prisma/client';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

export function normalizeIdentifierKey(raw: string): string {
  return raw.trim().toUpperCase();
}

export interface ResolvedIssueIdentifier {
  id: string;
  identifier: string;
  matchedAlias: string | null;
}

/**
 * Resolve an issue identifier: active Issue.identifier always wins, falling
 * back to IssueIdentifierAlias for historical or imported identifiers.
 */
export async function findIssueIdByIdentifierOrAlias(
  prisma: DatabaseClient,
  rawIdentifier: string,
): Promise<ResolvedIssueIdentifier | null> {
  const normalized = normalizeIdentifierKey(rawIdentifier);
  if (!normalized) return null;

  const direct = await prisma.issue.findFirst({
    where: { identifier: { equals: normalized, mode: 'insensitive' } },
    select: { id: true, identifier: true },
  });
  if (direct) {
    return { id: direct.id, identifier: direct.identifier, matchedAlias: null };
  }

  const alias = await prisma.issueIdentifierAlias.findUnique({
    where: { identifier: normalized },
    select: {
      identifier: true,
      issue: { select: { id: true, identifier: true } },
    },
  });
  if (!alias) return null;
  return {
    id: alias.issue.id,
    identifier: alias.issue.identifier,
    matchedAlias: alias.identifier,
  };
}

export async function loadPreviousIdentifiers(
  prisma: DatabaseClient,
  issueId: string,
): Promise<string[]> {
  const rows = await prisma.issueIdentifierAlias.findMany({
    where: { issueId },
    orderBy: [{ createdAt: 'asc' }, { identifier: 'asc' }],
    select: { identifier: true },
  });
  return rows.map((row) => row.identifier);
}

/**
 * Allocate the next free issue identifier for a team, skipping any number
 * already taken by an existing Issue or an IssueIdentifierAlias redirect.
 */
export async function allocateNextIssueIdentifier(
  prisma: DatabaseClient,
  teamId: string,
): Promise<string> {
  for (;;) {
    const updatedTeam = await prisma.team.update({
      where: { id: teamId },
      data: { nextIssueNumber: { increment: 1 } },
      select: { key: true, nextIssueNumber: true },
    });
    const candidate = `${updatedTeam.key.toUpperCase()}-${updatedTeam.nextIssueNumber - 1}`;
    const [existingIssue, existingAlias] = await Promise.all([
      prisma.issue.findUnique({ where: { identifier: candidate }, select: { id: true } }),
      prisma.issueIdentifierAlias.findUnique({ where: { identifier: candidate }, select: { id: true } }),
    ]);
    if (!existingIssue && !existingAlias) {
      return candidate;
    }
  }
}
