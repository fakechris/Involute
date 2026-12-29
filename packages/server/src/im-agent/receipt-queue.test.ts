import { PrismaClient } from '@prisma/client';
import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { consumeReceipt } from './receipt-queue.js';

it('fences an expired reader after a replacement has completed the receipt', async () => {
  const prisma = new PrismaClient();
  const queue = prisma.feishuInboundEvent;
  const eventId = randomUUID();
  try {
    const initial = await queue.create({
      data: { eventId, feishuAppId: 'test-app', eventType: 'test', phase: 'queued', availableAt: new Date(0) },
    });
    const write = vi.fn();
    await consumeReceipt(queue, initial, async (oldLease) => {
      const expired = await queue.update({ where: { eventId }, data: { availableAt: new Date(0) } });
      await consumeReceipt(queue, expired, async (newLease) => {
        await newLease();
        write('new');
      });
      await oldLease();
      write('old');
    });
    expect(write.mock.calls).toEqual([['new']]);
    expect(await queue.findUnique({ where: { eventId } })).toMatchObject({ phase: 'completed', attempt: 2 });
  } finally {
    await queue.deleteMany({ where: { eventId } });
    await prisma.$disconnect();
  }
});
