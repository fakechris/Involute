import { LOCALES, LOCALE_NAMES, setLocale, useLocale, useT } from '../i18n';
import { SegmentedControl } from './status';

/**
 * The language switch (INV-3475). Every language is named in itself, so a
 * person finds theirs whatever language the app is showing.
 */
export function LanguageControl() {
  const locale = useLocale();
  const t = useT();
  return (
    <SegmentedControl
      aria-label={t('common.language')}
      value={locale}
      onChange={setLocale}
      options={LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] }))}
    />
  );
}
