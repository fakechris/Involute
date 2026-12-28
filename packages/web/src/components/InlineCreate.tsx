import { useEffect, useRef, useState } from 'react';
import { IcoPlus } from './Icons';
import { useT } from '../i18n';

interface InlineCreateProps {
  contextLabel: string;
  /** Answers false when nothing was created, so the title goes back in the field. */
  onSubmit: (title: string) => void | Promise<boolean>;
  onCancel: () => void;
}

export function InlineCreate({ contextLabel, onSubmit, onCancel }: InlineCreateProps) {
  const t = useT();
  const [title, setTitle] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      const trimmed = title.trim();
      if (trimmed) {
        setTitle('');
        void Promise.resolve(onSubmit(trimmed)).then((created) => {
          if (created === false) setTitle((typedSince) => typedSince || trimmed);
        });
      }
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  }

  return (
    <div className="inline-create">
      <span className="inline-create__icon">
        <IcoPlus size={13} />
      </span>
      <input
        ref={inputRef}
        className="inline-create__input"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={t('board.inlineCreate.placeholder', { context: contextLabel })}
      />
      <span className="inline-create__hint">
        <kbd>↵</kbd> {t('common.create')}
        <span style={{ marginLeft: 6 }}><kbd>Esc</kbd></span>
      </span>
    </div>
  );
}
