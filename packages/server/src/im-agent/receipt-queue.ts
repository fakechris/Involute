const MAX_ATTEMPTS = 5;
const LEASE_MS = 120_000;

interface Receipt {
  id: string;
  attempt: number;
  phase: string | null;
  payloadEncrypted: string | null;
}

interface ReceiptQueue {
  updateMany(args: {
    where: Pick<Receipt, 'id' | 'attempt' | 'phase'> & { availableAt?: { gt?: Date; lte?: Date } };
    data: Partial<Receipt> & { availableAt: Date | null };
  }): Promise<{ count: number }>;
}

/** Retry only the read phase. An expired reader cannot cross the write boundary. */
export async function consumeReceipt(
  queue: ReceiptQueue,
  row: Receipt,
  handle: (beforeEffects: () => Promise<void>) => Promise<void>,
) {
  const due = { availableAt: { lte: new Date() } };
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
    if (!result.count) throw new Error('Inbound lease expired');
    applying = true;
  }
  try {
    await handle(beforeEffects);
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
    console.error('[im] inbound processing interrupted', { id: row.id, attempt, retry });
  }
  return true;
}

export function startReceiptWorker(channel: string, consume: () => Promise<boolean>) {
  let stopped = false;
  let active: Promise<void> | undefined;
  function tick() {
    if (active || stopped) return;
    active = (async () => {
      for (let i = 0; i < 10 && !stopped; i++) {
        if (!await consume()) break;
      }
    })().catch(() => console.error('[im] inbound queue unavailable', { channel })).finally(() => { active = undefined; });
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
