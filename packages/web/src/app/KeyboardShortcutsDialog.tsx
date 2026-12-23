import { useEffect, useMemo, useRef, useState } from 'react';
import { IcoKeyboard, IcoSearch } from '../components/Icons';
import { Message, useLocale, useT } from '../i18n';

import { SHORTCUT_SECTIONS } from './keyboard-shortcuts';

export { SHORTCUT_SECTIONS, type ShortcutItem, type ShortcutSection } from './keyboard-shortcuts';

export function KeyboardShortcutsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const t = useT();
  const locale = useLocale();

  useEffect(() => {
    if (!open) {
      return;
    }

    setQuery('');
    window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, open]);

  // Searched in the language the app shows, so the list follows a language switch.
  const filteredSections = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return SHORTCUT_SECTIONS;
    }

    return SHORTCUT_SECTIONS.map((section) => ({
      ...section,
      items: section.items.filter((item) => {
        return (
          t(item.labelKey).toLowerCase().includes(trimmed) ||
          (item.descriptionKey ? t(item.descriptionKey).toLowerCase().includes(trimmed) : false) ||
          item.keys.some((key) => key.toLowerCase().includes(trimmed))
        );
      }),
    })).filter((section) => section.items.length > 0);
  }, [locale, query, t]);

  if (!open) {
    return null;
  }

  return (
    <div className="shortcuts-dialog" role="dialog" aria-modal="true" aria-label={t('shortcuts.dialog.label')}>
      <button
        type="button"
        className="shortcuts-dialog__backdrop"
        onClick={onClose}
        aria-label={t('shortcuts.dialog.close')}
      />
      <section className="shortcuts-dialog__panel">
        <header className="shortcuts-dialog__header">
          <div className="shortcuts-dialog__title-area">
            <span className="shortcuts-dialog__icon">
              <IcoKeyboard size={16} />
            </span>
            <div>
              <h2 className="shortcuts-dialog__title">{t('shortcuts.dialog.heading')}</h2>
              <p className="shortcuts-dialog__subtitle">{t('shortcuts.dialog.subtitle')}</p>
            </div>
          </div>
          <div className="shortcuts-dialog__search-box">
            <span className="shortcuts-dialog__search-icon"><IcoSearch size={13} /></span>
            <input
              ref={searchInputRef}
              type="text"
              className="shortcuts-dialog__search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('shortcuts.dialog.searchPlaceholder')}
              aria-label={t('shortcuts.dialog.searchLabel')}
            />
            <button
              type="button"
              className="shortcuts-dialog__close"
              onClick={onClose}
              aria-label={t('shortcuts.dialog.close')}
            >
              <kbd>Esc</kbd>
            </button>
          </div>
        </header>

        <div className="shortcuts-dialog__content">
          {filteredSections.length > 0 ? (
            <div className="shortcuts-dialog__grid">
              {filteredSections.map((section) => (
                <div key={section.id} className="shortcuts-dialog__section">
                  <h3 className="shortcuts-dialog__section-title">{t(section.titleKey)}</h3>
                  <div className="shortcuts-dialog__list">
                    {section.items.map((item) => (
                      <div key={item.id} className="shortcuts-dialog__item">
                        <div className="shortcuts-dialog__item-info">
                          <span className="shortcuts-dialog__item-label">{t(item.labelKey)}</span>
                          {item.descriptionKey ? (
                            <span className="shortcuts-dialog__item-desc">{t(item.descriptionKey)}</span>
                          ) : null}
                        </div>
                        <div className="shortcuts-dialog__item-keys">
                          {item.keys.map((key, keyIndex) => (
                            <span key={`${item.id}-key-${keyIndex}`} className="shortcuts-dialog__key-wrapper">
                              <kbd className="shortcuts-dialog__kbd">{key}</kbd>
                              {keyIndex < item.keys.length - 1 ? (
                                <span className="shortcuts-dialog__key-separator">{t('shortcuts.dialog.then')}</span>
                              ) : null}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="shortcuts-dialog__empty">
              <p>{t('shortcuts.dialog.empty', { query })}</p>
            </div>
          )}
        </div>

        <footer className="shortcuts-dialog__footer">
          <span className="shortcuts-dialog__tip">
            <Message
              id="shortcuts.dialog.tip"
              values={{
                question: <kbd className="shortcuts-dialog__kbd">?</kbd>,
                command: <kbd className="shortcuts-dialog__kbd">⌘</kbd>,
                slash: <kbd className="shortcuts-dialog__kbd">/</kbd>,
              }}
            />
          </span>
          <span className="shortcuts-dialog__badge">{t('shortcuts.dialog.badge')}</span>
        </footer>
      </section>
    </div>
  );
}
