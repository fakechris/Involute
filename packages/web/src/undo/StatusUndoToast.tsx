import { useSyncExternalStore } from 'react';

import { useT } from '../i18n';
import {
  formatStatusToast,
  getStatusUndoSnapshot,
  redoStatusGesture,
  subscribeStatusUndo,
  undoStatusGesture,
} from './status-undo';

export function StatusUndoToast() {
  const t = useT();
  const snapshot = useSyncExternalStore(subscribeStatusUndo, getStatusUndoSnapshot, getStatusUndoSnapshot);
  const toast = snapshot.toast;
  if (!toast) {
    return null;
  }

  const label = toast.action === 'undo' ? t('issue.undo.undo') : toast.action === 'redo' ? t('issue.undo.redo') : null;

  return (
    <div className="status-undo-toast" role="status" aria-live="polite" data-testid="status-undo-toast">
      <p>{formatStatusToast(toast)}</p>
      {label ? (
        <button
          type="button"
          className="ui-action ui-action--accent"
          onClick={() => {
            void (toast.action === 'undo' ? undoStatusGesture() : redoStatusGesture());
          }}
        >
          {label}
        </button>
      ) : null}
    </div>
  );
}
