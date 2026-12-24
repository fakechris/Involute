import { getLocale, type Locale } from '../i18n/locale';
import { translate, type PlainMessageKey } from '../i18n/messages';

import type { BugReproducibility } from './types';

/**
 * How often a bug shows up when someone tries (INV-1122). A SOMETIMES or ONCE
 * bug is never auto-accepted: green CI cannot prove an intermittent bug gone.
 */
const REPRODUCIBILITY_MESSAGE: Record<BugReproducibility, { label: PlainMessageKey; description: PlainMessageKey }> = {
  ALWAYS: { label: 'reproducibility.always', description: 'reproducibility.always.description' },
  SOMETIMES: { label: 'reproducibility.sometimes', description: 'reproducibility.sometimes.description' },
  ONCE: { label: 'reproducibility.once', description: 'reproducibility.once.description' },
};

export interface ReproducibilityOption {
  value: BugReproducibility;
  label: string;
  description: string;
}

/** How often a bug shows up, the choices a person has, in the language the app shows. */
export function reproducibilityOptions(locale: Locale = getLocale()): ReproducibilityOption[] {
  return (['ALWAYS', 'SOMETIMES', 'ONCE'] as const).map((value) => {
    const message = REPRODUCIBILITY_MESSAGE[value];
    return { value, label: translate(locale, message.label), description: translate(locale, message.description) };
  });
}
