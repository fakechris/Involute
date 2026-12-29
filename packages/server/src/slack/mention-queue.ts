import type { PrismaClient } from '@prisma/client';
import { recordInboundEvent } from '../im-agent/inbound-receipt.js';
import { openSecret, sealSecret } from '../secret-box.js';
import { processReceivedSlackEvent, type SlackEnvConfig } from './service.js';
import type { SlackFetcher } from './client.js';

const MAX_ATTEMPTS = 5;
const LEASE_MS = 120_000;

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
  const current = { ...due, id: row.id, attempt: row.attempt, phase: row.phase };
  if (row.phase === 'applying' || row.attempt >= MAX_ATTEMPTS) {
    await queue.updateMany({ where: current, data: { phase: row.phase === 'applying' ? 'uncertain' : 'failed', payloadEncrypted: null, availableAt: null } });
    return true;
  }
  const attempt = row.attempt + 1;
  const claimed = await queue.updateMany({
    where: current,
    data: { phase: 'reading', attempt, availableAt: new Date(Date.now() + LEASE_MS) },
  });
  if (!claimed.count) return false;

  const owner = { id: row.id, attempt };
  let applying = false;
  async function beforeEffects() {
    const result = await queue.updateMany({
      where: { ...owner, phase: 'reading', availableAt: { gt: new Date() } },
      data: { phase: 'applying', availableAt: new Date(Date.now() + 15 * 60_000) },
    });
    if (!result.count) throw new Error('Slack mention lease expired');
    applying = true;
  }
  try {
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
    if (result.body.error || result.status >= 400) throw new Error('Mention failed');
    await queue.updateMany({
      where: { ...owner, phase: applying ? 'applying' : 'reading' },
      data: { phase: 'completed', payloadEncrypted: null, availableAt: null },
    });
  } catch {
    const retry = !applying && attempt < MAX_ATTEMPTS;
    await queue.updateMany({
      where: { ...owner, phase: applying ? 'applying' : 'reading' },
      data: {
        phase: applying ? 'uncertain' : retry ? 'queued' : 'failed',
        payloadEncrypted: retry ? row.payloadEncrypted : null,
        availableAt: retry ? new Date(Date.now() + 1000 * 2 ** attempt) : null,
      },
    });
    console.error('[slack] mention processing interrupted', { id: row.id, attempt, retry });
  }
  return true;
}

export function startMentionWorker(prisma: PrismaClient, config: SlackEnvConfig) {
  let stopped = false;
  let active: Promise<void> | undefined;
  function tick() {
    if (active || stopped) return;
    active = (async () => {
      for (let i = 0; i < 10 && !stopped; i++) {
        if (!await consumeMention(prisma, config)) break;
      }
    })().catch(() => console.error('[slack] mention queue unavailable')).finally(() => { active = undefined; });
  }
  const timer = setInterval(tick, 1000);
  timer.unref();
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await active;
  };
}
