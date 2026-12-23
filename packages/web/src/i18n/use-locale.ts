import { useSyncExternalStore } from 'react';

import { getLocale, subscribeToLocale, type Locale } from './locale';
import { t } from './messages';

/** The language the app shows now; the component renders again when it changes. */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribeToLocale, getLocale, getLocale);
}

/** `t` for a component. Anything that renders a message calls this, so a language switch reaches it. */
export function useT(): typeof t {
  useLocale();
  return t;
}
