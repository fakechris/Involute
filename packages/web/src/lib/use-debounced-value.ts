import { useEffect, useState } from 'react';

/**
 * `value` once it has stopped changing for `delayMs`. With `defer` false the
 * value passes through at once: only typing waits, a click or a cleared box
 * does not (INV-2488).
 */
export function useDebouncedValue<T>(value: T, delayMs: number, defer = true): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (!defer) {
      setSettled(value);
      return;
    }
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs, defer]);
  return defer ? settled : value;
}
