import { isUniqueConstraintError } from '../idempotency.js';

/** Only an event ID collision is a retry. Other failures must reach the HTTP error handler. */
export async function recordInboundEvent(insert: Promise<unknown>): Promise<'received' | 'duplicate'> {
  try {
    await insert;
    return 'received';
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const target = (error as { meta?: { target?: unknown } }).meta?.target;
      if (Array.isArray(target) && target.length === 1 && target[0] === 'eventId') return 'duplicate';
    }
    throw error;
  }
}
