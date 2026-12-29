import { useSyncExternalStore } from 'react';

/**
 * A phone, upright or on its side: the same condition as styles/phone.css
 * (styles/control-outline.test.ts keeps the two equal). A tablet is not one.
 */
export const PHONE_SCREEN = '(max-width: 720px), (pointer: coarse) and (max-height: 500px)';

function subscribe(onChange: () => void) {
  const media = window.matchMedia?.(PHONE_SCREEN);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

const isPhoneScreen = () => Boolean(window.matchMedia?.(PHONE_SCREEN).matches);

export function usePhoneScreen(): boolean {
  return useSyncExternalStore(subscribe, isPhoneScreen, () => false);
}
