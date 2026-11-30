import type { Attachment, PrismaClient } from '@prisma/client';

/**
 * One read for every Issue.attachments asked in the same tick, instead of one
 * per item: the Candidates and Needs you lists ask for each card's files
 * (INV-2482).
 */
export function attachmentBatcher(prisma: Pick<PrismaClient, 'attachment'>) {
  let pending: Array<{ issueId: string; resolve: (value: Attachment[]) => void; reject: (error: unknown) => void }> = [];
  return (issueId: string): Promise<Attachment[]> =>
    new Promise((resolve, reject) => {
      pending.push({ issueId, resolve, reject });
      if (pending.length > 1) return;
      queueMicrotask(() => {
        const batch = pending;
        pending = [];
        const ids = [...new Set(batch.map((item) => item.issueId))];
        prisma.attachment
          .findMany({ where: { issueId: { in: ids } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
          .then(
            (rows) => {
              const byIssue = new Map<string, Attachment[]>();
              for (const row of rows) {
                if (!row.issueId) continue;
                const list = byIssue.get(row.issueId) ?? [];
                list.push(row);
                byIssue.set(row.issueId, list);
              }
              batch.forEach((item) => item.resolve(byIssue.get(item.issueId) ?? []));
            },
            (error: unknown) => batch.forEach((item) => item.reject(error)),
          );
      });
    });
}
