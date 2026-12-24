import { getLocale, type Locale } from '../i18n/locale';
import { translate, type PlainMessageKey } from '../i18n/messages';

import type { IssueSeverity } from './types';

/**
 * Severity says how bad the effect is; priority says what goes first and sets a
 * bug's SLA (INV-1115). Definitions: docs/severity.md — unsure, pick the higher.
 */
const SEVERITY_MESSAGE: Record<IssueSeverity, { label: PlainMessageKey; description: PlainMessageKey }> = {
  SEV1: { label: 'severity.sev1', description: 'severity.sev1.description' },
  SEV2: { label: 'severity.sev2', description: 'severity.sev2.description' },
  SEV3: { label: 'severity.sev3', description: 'severity.sev3.description' },
};

export interface SeverityOption {
  value: IssueSeverity;
  label: string;
  description: string;
}

/** The severities to choose from, worst first, in the language the app shows. */
export function severityOptions(locale: Locale = getLocale()): SeverityOption[] {
  return (['SEV1', 'SEV2', 'SEV3'] as const).map((value) => {
    const message = SEVERITY_MESSAGE[value];
    return { value, label: translate(locale, message.label), description: translate(locale, message.description) };
  });
}

export function severityLabel(severity: IssueSeverity | null | undefined, locale: Locale = getLocale()): string {
  if (!severity) return translate(locale, 'severity.none');
  return severityOptions(locale).find((option) => option.value === severity)?.label ?? severity;
}
