import type { ReactNode } from 'react';

import { useT } from '../i18n';
import { Btn } from './Primitives';

/**
 * A line beside a form whose text has not been saved (lib/drafts.ts): that it
 * is a draft, or that what it replaces has changed since it was started, with
 * the ways out as buttons.
 */
export function DraftNote({ tone = 'info', children, actions }: { tone?: 'info' | 'warn'; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className={`draft-note${tone === 'warn' ? ' draft-note--warn' : ''}`} role="status">
      <span>{children}</span>
      {actions}
    </div>
  );
}

/** Under a title whose save did not go through: the field shows what was typed, not what is saved. */
export function UnsavedTitleNote({ saved, onSave, onDiscard }: { saved: string; onSave: () => void; onDiscard: () => void }) {
  const t = useT();
  return (
    <DraftNote
      tone="warn"
      actions={(
        <>
          <Btn size="sm" variant="subtle" onClick={onSave}>{t('issue.draft.saveTitle')}</Btn>
          <Btn size="sm" variant="ghost" onClick={onDiscard}>{t('issue.draft.discard')}</Btn>
        </>
      )}
    >
      {t('issue.draft.titleUnsaved', { title: saved })}
    </DraftNote>
  );
}

/** At the top of a dialog that opened with what was typed in it last time and never sent. */
export function RestoredDraftNote({ onStartEmpty }: { onStartEmpty: () => void }) {
  const t = useT();
  return (
    <DraftNote actions={<Btn size="sm" variant="subtle" onClick={onStartEmpty}>{t('common.draft.startEmpty')}</Btn>}>
      {t('common.draft.restored')}
    </DraftNote>
  );
}
