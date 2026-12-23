import { LOCALES, LOCALE_NAMES, setLocale, useLocale, useT } from '../i18n';

export type ThemeMode = 'dark' | 'light';
export type DensityMode = 'compact' | 'cozy' | 'comfortable';

export function TweaksPanel({
  density,
  onClose,
  open,
  setDensity,
  setSidebarWidth,
  setTheme,
  sidebarWidth,
  theme,
}: {
  density: DensityMode;
  onClose: () => void;
  open: boolean;
  setDensity: (nextDensity: DensityMode) => void;
  setSidebarWidth: (nextSidebarWidth: number) => void;
  setTheme: (nextTheme: ThemeMode) => void;
  sidebarWidth: number;
  theme: ThemeMode;
}) {
  const t = useT();
  const locale = useLocale();
  if (!open) {
    return null;
  }

  return (
    <section className="tweaks-panel" aria-label={t('shell.tweaks.label')}>
      <div className="tweaks-panel__header">
        <strong>{t('shell.tweaks.title')}</strong>
        <button type="button" className="tweaks-panel__close" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>

      <div className="tweaks-panel__section">
        <span className="tweaks-panel__label">{t('shell.tweaks.theme')}</span>
        <div className="tweaks-panel__options" role="group" aria-label={t('shell.tweaks.theme')}>
          {(['dark', 'light'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`tweaks-panel__option${theme === mode ? ' tweaks-panel__option--active' : ''}`}
              aria-pressed={theme === mode}
              onClick={() => setTheme(mode)}
            >
              {t(mode === 'dark' ? 'shell.theme.dark' : 'shell.theme.light')}
            </button>
          ))}
        </div>
      </div>

      {/* Every language is named in itself, so a person finds theirs whatever the app shows (INV-3475). */}
      <div className="tweaks-panel__section">
        <span className="tweaks-panel__label">{t('common.language')}</span>
        <div className="tweaks-panel__options" role="group" aria-label={t('common.language')}>
          {LOCALES.map((value) => (
            <button
              key={value}
              type="button"
              className={`tweaks-panel__option${locale === value ? ' tweaks-panel__option--active' : ''}`}
              aria-pressed={locale === value}
              onClick={() => setLocale(value)}
            >
              {LOCALE_NAMES[value]}
            </button>
          ))}
        </div>
      </div>

      <div className="tweaks-panel__section">
        <span className="tweaks-panel__label">{t('shell.tweaks.density')}</span>
        <div className="tweaks-panel__options" role="group" aria-label={t('shell.tweaks.density')}>
          {(
            [
              ['compact', 'settings.preferences.densityCompact'],
              ['cozy', 'settings.preferences.densityCozy'],
              ['comfortable', 'settings.preferences.densityComfortable'],
            ] as const
          ).map(([mode, labelKey]) => (
            <button
              key={mode}
              type="button"
              className={`tweaks-panel__option${density === mode ? ' tweaks-panel__option--active' : ''}`}
              aria-pressed={density === mode}
              onClick={() => setDensity(mode)}
            >
              {t(labelKey)}
            </button>
          ))}
        </div>
      </div>

      <div className="tweaks-panel__section">
        <div className="tweaks-panel__slider-row">
          <span className="tweaks-panel__label">{t('shell.tweaks.sidebarWidth')}</span>
          <span className="tweaks-panel__value">{t('shell.tweaks.pixels', { width: sidebarWidth })}</span>
        </div>
        <input
          type="range"
          min="220"
          max="320"
          step="4"
          value={sidebarWidth}
          onChange={(event) => setSidebarWidth(Number(event.target.value))}
        />
      </div>
    </section>
  );
}
