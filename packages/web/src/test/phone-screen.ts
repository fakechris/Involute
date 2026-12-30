import { afterEach, beforeEach } from 'vitest';

import { PHONE_SCREEN } from '../lib/phone-screen';

/** The tests of this block run on a phone 390px wide: yes to the phone's media query and to every wider limit. */
export function onAPhone() {
  const before = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: query === PHONE_SCREEN || Number(/^\(max-width: (\d+)px\)$/.exec(query)?.[1] ?? 0) >= 390,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = before;
  });
}
