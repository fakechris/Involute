import { expect, it } from 'vitest';
import { recordInboundEvent } from './inbound-receipt.js';

it('propagates conflicts unrelated to the event ID and ambiguous failures', async () => {
  for (const target of [['id'], ['eventId', 'other'], undefined]) {
    const error = Object.assign(new Error('conflict'), { code: 'P2002', meta: { target } });
    await expect(recordInboundEvent(Promise.reject(error))).rejects.toBe(error);
  }
});
