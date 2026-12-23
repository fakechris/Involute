/**
 * Message formatting for translated text (INV-3475), shared by the web app's
 * message catalogs and the server's request-locale rendering. Dependency-free,
 * so it runs in the web bundle and in the server.
 *
 * A message is a template with `{{name}}` placeholders, or a set of plural
 * forms keyed by CLDR category (`one`, `other`, …). The form is picked with
 * `Intl.PluralRules` for the locale: English has one/other, Chinese only other.
 */

/** CLDR plural categories; `other` is the form every language has. */
export interface PluralForms {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

export type MessageTemplate = string | PluralForms;

/** Values filled into `{{name}}`: text, or a number formatted for the locale. */
export type MessageValues = Record<string, string | number | undefined>;

/** The request header the web app sends with the language it shows (INV-3475). */
export const LOCALE_HEADER = 'x-involute-locale';

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

export function isPluralForms(template: MessageTemplate): template is PluralForms {
  return typeof template !== 'string';
}

/** The `{{name}}` placeholders of one template, each once, in order. */
export function placeholders(template: string): string[] {
  const names: string[] = [];
  for (const match of template.matchAll(PLACEHOLDER)) {
    const name = match[1]!;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

/** The placeholders of a message, whichever form they are in. */
export function templatePlaceholders(template: MessageTemplate): string[] {
  if (isPluralForms(template)) {
    const names: string[] = [];
    for (const form of Object.values(template)) {
      for (const name of placeholders(form)) if (!names.includes(name)) names.push(name);
    }
    return names;
  }
  return placeholders(template);
}

export function pluralCategory(count: number, locale: string): Intl.LDMLPluralRule {
  return new Intl.PluralRules(locale).select(count);
}

/** The form a count reads with in a locale; `other` when that category has no form. */
export function pickPluralForm(forms: PluralForms, count: number, locale: string): string {
  return forms[pluralCategory(count, locale)] ?? forms.other;
}

/** `{{name}}` filled in; a number is formatted for the locale. A missing value stays visible as `{{name}}`. */
export function interpolate(template: string, values: MessageValues, locale: string): string {
  const numbers = new Intl.NumberFormat(locale);
  return template.replace(PLACEHOLDER, (whole, name: string) => {
    const value = values[name];
    if (value === undefined) return whole;
    return typeof value === 'number' ? numbers.format(value) : value;
  });
}

/** A message in one locale; a message with plural forms reads with the form for `values.count`. */
export function formatMessage(template: MessageTemplate, values: MessageValues, locale: string): string {
  const text = isPluralForms(template) ? pickPluralForm(template, Number(values.count ?? 0), locale) : template;
  return interpolate(text, values, locale);
}
