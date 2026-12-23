import { Fragment, type ReactNode } from 'react';
import { isPluralForms, pickPluralForm } from '@turnkeyai/involute-shared/messages';

import { templateFor, type MessageKey, type MessageParams } from './messages';
import { useLocale } from './use-locale';

/** The values of a message in JSX: text, a number, or an element the sentence is built around. */
export type MessageNodeValues<K extends MessageKey> = [MessageParams<K>] extends [never]
  ? Record<never, never>
  : Record<MessageParams<K>, ReactNode>;

const TOKEN = /(\{\{\s*\w+\s*\}\})/;
const TOKEN_NAME = /^\{\{\s*(\w+)\s*\}\}$/;

/**
 * A message whose values are elements: "Claimed by <strong>Ada</strong> until
 * Tuesday" keeps its whole sentence in the catalog, in every language, instead
 * of being stitched together from fragments. `t` is for plain text.
 */
export function Message<K extends MessageKey>({ id, values }: { id: K; values?: MessageNodeValues<K> }): ReactNode {
  const locale = useLocale();
  const template = templateFor(locale, id);
  const filled = values as Record<string, ReactNode> | undefined;
  const text = isPluralForms(template) ? pickPluralForm(template, Number(filled?.count ?? 0), locale) : template;
  return (
    <>
      {text.split(TOKEN).map((part, index) => {
        const name = TOKEN_NAME.exec(part)?.[1];
        if (!name) return part;
        const value = filled?.[name];
        // A value that was not passed stays visible as {{name}} rather than vanishing.
        return <Fragment key={index}>{value === undefined ? part : value}</Fragment>;
      })}
    </>
  );
}
