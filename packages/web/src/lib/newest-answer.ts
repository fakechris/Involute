import { ApolloLink, Observable } from '@apollo/client';
import { canonicalStringify } from '@apollo/client/utilities';

/**
 * How a read is asked for that must not be answered from before a change.
 * Apollo joins a read to the same one already on its way, whose answer may be
 * older than the change; and without that, the older answer may arrive last
 * and take the newer one's place. `newestAnswerLink` settles both.
 */
export const ASK_AGAIN = { queryDeduplication: false, newestAnswer: true };

interface Reader {
  next: (answer: ApolloLink.Result) => void;
  error: (failure: unknown) => void;
  complete: () => void;
}
interface Reading {
  readers: Set<Reader>;
  stop: () => void;
}

/**
 * Asked for the same thing again, drops the request on its way and gives
 * everybody who waits for it the newer answer (INV-1092). Only for reads that
 * ask with `ASK_AGAIN`.
 */
export function newestAnswerLink(): ApolloLink {
  const readings = new Map<string, Reading>();

  return new ApolloLink((operation, forward) => {
    if (!operation.getContext().newestAnswer) return forward(operation);
    const key = `${operation.operationName} ${canonicalStringify(operation.variables)}`;

    return new Observable((reader) => {
      const earlier = readings.get(key);
      earlier?.stop();
      const readers = new Set<Reader>([...(earlier?.readers ?? []), reader]);
      const reading: Reading = { readers, stop: () => undefined };
      readings.set(key, reading);
      const done = () => { if (readings.get(key) === reading) readings.delete(key); };
      const request = forward(operation).subscribe({
        next: (answer) => { for (const each of [...readers]) each.next(answer); },
        error: (failure) => { done(); for (const each of [...readers]) each.error(failure); },
        complete: () => { done(); for (const each of [...readers]) each.complete(); },
      });
      reading.stop = () => request.unsubscribe();
      return () => {
        // Whoever waits may have been handed on to a later request.
        const current = readings.get(key);
        if (!current?.readers.delete(reader) || current.readers.size) return;
        current.stop();
        readings.delete(key);
      };
    });
  });
}
