import { getLocale, type Locale } from '../i18n/locale';
import { translate, type PlainMessageKey } from '../i18n/messages';

/** Why work was closed without being done (INV-1118); mirrors the server enum. */
export type WorkResolution = 'COMPLETED' | 'WONT_DO' | 'INVALID' | 'DUPLICATE' | 'CANNOT_REPRODUCE' | 'OBSOLETE';

const RESOLUTION_MESSAGE: Record<WorkResolution, PlainMessageKey> = {
  WONT_DO: 'resolution.wontDo',
  INVALID: 'resolution.invalid',
  DUPLICATE: 'resolution.duplicate',
  CANNOT_REPRODUCE: 'resolution.cannotReproduce',
  OBSOLETE: 'resolution.obsolete',
  COMPLETED: 'resolution.completed',
};

export interface ResolutionOption {
  value: WorkResolution;
  label: string;
}

/** The resolutions a person chooses from, in the language the app shows. */
export function resolutionOptions(locale: Locale = getLocale()): ResolutionOption[] {
  return (['WONT_DO', 'INVALID', 'DUPLICATE', 'CANNOT_REPRODUCE', 'OBSOLETE', 'COMPLETED'] as const).map((value) => ({
    value,
    label: translate(locale, RESOLUTION_MESSAGE[value]),
  }));
}

export function resolutionLabel(value: string | null | undefined, locale: Locale = getLocale()): string | null {
  if (!value) return null;
  const key = RESOLUTION_MESSAGE[value as WorkResolution];
  return key ? translate(locale, key) : value;
}
