import { formatMessage, isPluralForms, type MessageTemplate, type MessageValues, type PluralForms } from '@lumenopen/involute-shared/messages';

import { en } from './locales/en';
import { zhCN } from './locales/zh-CN';
import { getLocale, type Locale } from './locale';

/** Every message, named by its key in the English catalog. */
export type MessageKey = keyof typeof en;

type EnglishMessage<K extends MessageKey> = (typeof en)[K];

/** A message that is one text. */
export type StringMessageKey = { [K in MessageKey]: EnglishMessage<K> extends string ? K : never }[MessageKey];

/** A message with nothing to fill in: one a table can name by its key alone. */
export type PlainMessageKey = { [K in StringMessageKey]: [MessageParams<K>] extends [never] ? K : never }[StringMessageKey];

/** A message with plural forms (`{ one, other }`), read with `t.plural`. */
export type PluralMessageKey = { [K in MessageKey]: EnglishMessage<K> extends PluralForms ? K : never }[MessageKey];

/** A plural message with only `{{count}}` to fill in: one a table may name by its key, for any count. */
export type CountPluralMessageKey = { [K in PluralMessageKey]: [Exclude<MessageParams<K>, 'count'>] extends [never] ? K : never }[PluralMessageKey];

/** The `{{name}}` placeholders of a template, read off its type. */
type Placeholders<S extends string> = S extends `${string}{{${infer Name}}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type FormPlaceholders<F> = F extends { other: string } ? { [Form in keyof F]: Placeholders<F[Form] & string> }[keyof F] : never;

/** The values a message is filled with, one per placeholder. */
export type MessageParams<K extends MessageKey> = EnglishMessage<K> extends PluralForms
  ? FormPlaceholders<EnglishMessage<K>>
  : Placeholders<EnglishMessage<K> & string>;

type MessageArgs<K extends MessageKey> = [MessageParams<K>] extends [never] ? [values?: MessageValues] : [values: Record<MessageParams<K>, string | number>];

type PluralArgs<K extends MessageKey> = [Exclude<MessageParams<K>, 'count'>] extends [never]
  ? [values?: MessageValues]
  : [values: Record<Exclude<MessageParams<K>, 'count'>, string | number>];

export interface Translate {
  <K extends StringMessageKey>(key: K, ...args: MessageArgs<K>): string;
  /** A message with plural forms, read with the form for `count`; `{{count}}` is filled in. */
  plural<K extends PluralMessageKey>(key: K, count: number, ...args: PluralArgs<K>): string;
}

const catalogs: Record<Locale, Record<MessageKey, MessageTemplate>> = { en, 'zh-CN': zhCN };

/** A message in a language; one the language lacks reads as English. */
export function templateFor(locale: Locale, key: MessageKey): MessageTemplate {
  return catalogs[locale][key] ?? en[key];
}

/** A message in a language, filled with its values. */
export function translate<K extends StringMessageKey>(locale: Locale, key: K, ...args: MessageArgs<K>): string {
  return formatMessage(templateFor(locale, key), (args[0] ?? {}) as MessageValues, locale);
}

export function translatePlural<K extends PluralMessageKey>(locale: Locale, key: K, count: number, ...args: PluralArgs<K>): string {
  return formatMessage(templateFor(locale, key), { ...((args[0] ?? {}) as MessageValues), count }, locale);
}

function read(key: MessageKey, values: MessageValues | undefined, count?: number): string {
  return formatMessage(templateFor(getLocale(), key), count === undefined ? values ?? {} : { ...values, count }, getLocale());
}

/**
 * A message in the language the app shows now. For code that runs — event
 * handlers, services, toasts. A component renders with `useT()` instead, so it
 * renders again when the language changes.
 */
export const t: Translate = Object.assign(
  (key: MessageKey, values?: MessageValues) => read(key, values),
  { plural: (key: MessageKey, count: number, values?: MessageValues) => read(key, values, count) },
);
