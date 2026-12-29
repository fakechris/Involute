import { consumeReceipt, startReceiptWorker } from '../im-agent/receipt-queue.js';
import type { PrismaClient } from '@prisma/client';
import { recordInboundEvent } from '../im-agent/inbound-receipt.js';
import { openSecret, sealSecret } from '../secret-box.js';
import { processReceivedSlackEvent, type SlackEnvConfig } from './service.js';
import type { SlackFetcher } from './client.js';

/** One atomic insert is both the deduplication record and the recoverable request. */
export async function enqueueMention(prisma: PrismaClient, eventId: string, slackTeamId: string, event: object) {
  return recordInboundEvent(prisma.slackInboundEvent.create({
    data: {
      eventId, slackTeamId, eventType: 'app_mention',
      payloadEncrypted: sealSecret(JSON.stringify({ eventId, slackTeamId, event })),
      phase: 'queued', availableAt: new Date(),
    },
  }));
}

/** Retry only the read phase. An expired reader cannot cross the write boundary. */
export async function consumeMention(prisma: PrismaClient, config: SlackEnvConfig, fetcher?: SlackFetcher) {
  const queue = prisma.slackInboundEvent;
  const due = { availableAt: { lte: new Date() }, eventType: 'app_mention' };
  const row = await queue.findFirst({ where: due, orderBy: { availableAt: 'asc' } });
  if (!row) return false;
  return consumeReceipt(queue, row, async (beforeEffects) => {
    const payload = JSON.parse(openSecret(row.payloadEncrypted ?? ''));
    if (payload.eventId !== row.eventId || payload.slackTeamId !== row.slackTeamId) throw new Error('Receipt mismatch');
    const boundedFetch: SlackFetcher = (input, init) => {
      const deadline = AbortSignal.timeout(30_000);
      const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
      return (fetcher ?? fetch)(input, { ...init, signal });
    };
    const result = await processReceivedSlackEvent(
      prisma, row.slackTeamId, 'app_mention', payload.event, config, boundedFetch, undefined, beforeEffects,
    );
    if (result.body.error || result.body.outcome === 'unconfirmed' || result.status >= 400) throw new Error('Mention failed');
  });
}

export function startMentionWorker(prisma: PrismaClient, config: SlackEnvConfig) {
  return startReceiptWorker('slack', () => consumeMention(prisma, config));
}
