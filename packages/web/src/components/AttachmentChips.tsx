import { useEffect, useState } from 'react';

import { useT } from '../i18n';
import { getAuthToken } from '../lib/apollo';
import { DialogShell } from './DialogShell';
import { IcoClip, IcoExternal } from './Icons';
import { MarkdownRenderer } from './MarkdownRenderer';
import { InlineError, LoadingState } from './status';

export interface AttachmentChipFile {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  url: string;
}

const TEXT_EXTENSIONS = /\.(md|markdown|txt|log|json)$/i;

/** Text an attachment holds that the page can show itself: Markdown, plain text, logs, JSON. */
export function isReadableText(file: Pick<AttachmentChipFile, 'filename' | 'mimeType'>): boolean {
  return file.mimeType.startsWith('text/') || file.mimeType === 'application/json' || TEXT_EXTENSIONS.test(file.filename);
}

function isMarkdown(file: Pick<AttachmentChipFile, 'filename' | 'mimeType'>): boolean {
  return /markdown/.test(file.mimeType) || /\.(md|markdown)$/i.test(file.filename);
}

function sizeLabel(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * The files attached to a piece of work, as chips that read as buttons. A text
 * file opens in a drawer on the page, Markdown rendered; anything else opens
 * in a new tab (INV-2489). A reviewer used to find a plain line under the
 * description, and had to download a report to read it.
 */
export function AttachmentChips({ files, label }: { files: AttachmentChipFile[]; label: string }) {
  const [reading, setReading] = useState<AttachmentChipFile | null>(null);
  if (files.length === 0) return null;
  return (
    <>
      <ul className="attachment-chips" role="list" aria-label={label}>
        {files.map((file) => (
          <li key={file.id}>
            {isReadableText(file) ? (
              <button type="button" className="attachment-chip" onClick={() => setReading(file)}>
                <IcoClip aria-hidden="true" />
                <span className="attachment-chip__name">{file.filename}</span>
                <span className="attachment-chip__size">{sizeLabel(file.size)}</span>
              </button>
            ) : (
              <a className="attachment-chip" href={file.url} target="_blank" rel="noreferrer">
                <IcoClip aria-hidden="true" />
                <span className="attachment-chip__name">{file.filename}</span>
                <span className="attachment-chip__size">{sizeLabel(file.size)}</span>
                <IcoExternal />
              </a>
            )}
          </li>
        ))}
      </ul>
      {reading ? <AttachmentReader file={reading} onClose={() => setReading(null)} /> : null}
    </>
  );
}

type ReadState = { status: 'loading' } | { status: 'ready'; text: string } | { status: 'failed'; message: string };

function AttachmentReader({ file, onClose }: { file: AttachmentChipFile; onClose: () => void }) {
  const t = useT();
  const [state, setState] = useState<ReadState>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    const token = getAuthToken();
    fetch(file.url, { credentials: 'same-origin', headers: token ? { authorization: `Bearer ${token}` } : {} })
      .then(async (response) => {
        if (!response.ok) throw new Error(t('attachment.serverAnswered', { status: response.status }));
        const text = await response.text();
        if (!cancelled) setState({ status: 'ready', text });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ status: 'failed', message: error instanceof Error ? error.message : t('attachment.readFailed') });
      });
    return () => {
      cancelled = true;
    };
  }, [file.url]);

  return (
    <DialogShell
      variant="side"
      title={file.filename}
      eyebrow={sizeLabel(file.size)}
      onClose={onClose}
      footer={(
        <a className="ui-action" href={file.url} target="_blank" rel="noreferrer">
          {t('attachment.openOriginal')} <IcoExternal />
        </a>
      )}
    >
      {state.status === 'loading' ? <LoadingState>{t('attachment.loading')}</LoadingState> : null}
      {state.status === 'failed' ? <InlineError>{t('attachment.showFailed', { filename: file.filename, reason: state.message })}</InlineError> : null}
      {state.status === 'ready' ? (
        isMarkdown(file) ? <MarkdownRenderer content={state.text} /> : <pre className="attachment-reader__text">{state.text}</pre>
      ) : null}
    </DialogShell>
  );
}
