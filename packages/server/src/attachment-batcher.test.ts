import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { attachmentBatcher } from './attachment-batcher.ts';

// INV-2482: candidate cards ask for their files, and Issue.attachments read once per card.
describe('attachmentBatcher', () => {
  it('reads the files of every item asked in the same tick at once, in each item\'s order', async () => {
    const row = (id: string, issueId: string, minute: number) => ({ id, issueId, filename: `${id}.md`, createdAt: new Date(minute * 60_000) });
    const findMany = vi.fn(async () => [row('b2', 'b', 2), row('a1', 'a', 1), row('b1', 'b', 1)]);
    const batch = attachmentBatcher({ attachment: { findMany } } as unknown as Pick<PrismaClient, 'attachment'>);

    const [a, b, none] = await Promise.all([batch('a'), batch('b'), batch('c')]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { issueId: { in: ['a', 'b', 'c'] } } }));
    expect(a.map((file) => file.id)).toEqual(['a1']);
    expect(b.map((file) => file.id)).toEqual(['b2', 'b1']);
    expect(none).toEqual([]);

    await batch('a');
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});
