import { type DragEvent, type ClipboardEvent, useCallback, useRef, useState } from 'react';
import { useMutation } from '@apollo/client/react';

import { FILE_UPLOAD_MUTATION } from '../board/queries';
import type { FileUploadMutationData, FileUploadMutationVariables, UserSummary } from '../board/types';
import { useT } from '../i18n';
import { applyMention, findMentionQuery, useMentionSuggest } from './useMentionSuggest';
import { IcoClip, IcoLink } from './Icons';
import { Btn, Kbd } from './Primitives';

/** The next text, or how to get it from the text as it is by then. */
export type TextChange = string | ((current: string) => string);

export function applyTextChange(change: TextChange, current: string): string {
  return typeof change === 'function' ? change(current) : change;
}

interface RichTextEditorProps {
  value: string;
  /** An upload answers later, when the editor may be gone or show another item: it then changes only the text it was dropped into. */
  onChange: (change: TextChange) => void;
  onSubmit?: () => void;
  placeholder?: string;
  submitLabel?: string;
  disabled?: boolean;
  ariaLabel?: string;
  /** Mentionable actors for `@` completion (INV-573). Empty disables it. */
  mentionables?: UserSummary[];
  /** Fired the first time the caret sits in an `@…` token, so the host can
   *  load the directory on demand instead of on every render. */
  onMentionStart?: () => void;
  /** Inside a form with its own submit (the create drawer): no Comment button (INV-1132). */
  hideSubmit?: boolean;
  id?: string;
  /** A file that landed in the text, so the host can claim that upload. */
  onUploaded?: (attachment: { id: string; url: string }) => void;
}

const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const base64 = result.split(',')[1] ?? '';
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function wrapSelection(
  textarea: HTMLTextAreaElement,
  before: string,
  after: string,
  placeholder: string,
): string {
  const { selectionStart, selectionEnd, value } = textarea;
  const selected = value.slice(selectionStart, selectionEnd);
  const replacement = selected || placeholder;
  const newValue =
    value.slice(0, selectionStart) + before + replacement + after + value.slice(selectionEnd);

  // Schedule cursor position after React re-render
  requestAnimationFrame(() => {
    textarea.focus();
    if (selected) {
      textarea.setSelectionRange(
        selectionStart + before.length,
        selectionStart + before.length + replacement.length,
      );
    } else {
      textarea.setSelectionRange(
        selectionStart + before.length,
        selectionStart + before.length + placeholder.length,
      );
    }
  });

  return newValue;
}

function insertAtCursor(textarea: HTMLTextAreaElement, text: string): string {
  const { selectionStart, value } = textarea;
  const newValue = value.slice(0, selectionStart) + text + value.slice(selectionStart);

  requestAnimationFrame(() => {
    textarea.focus();
    const pos = selectionStart + text.length;
    textarea.setSelectionRange(pos, pos);
  });

  return newValue;
}

export function RichTextEditor({
  value,
  onChange,
  onSubmit,
  placeholder,
  submitLabel,
  disabled = false,
  ariaLabel,
  mentionables = [],
  onMentionStart,
  hideSubmit = false,
  id,
  onUploaded,
}: RichTextEditorProps) {
  const t = useT();
  const placeholderText = placeholder ?? t('issue.action.leaveComment');
  const submitText = submitLabel ?? t('issue.action.comment');
  const mention = useMentionSuggest(mentionables);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const linkInputRef = useRef<HTMLInputElement>(null);

  const [runFileUpload] = useMutation<FileUploadMutationData, FileUploadMutationVariables>(
    FILE_UPLOAD_MUTATION,
  );

  const uploadFile = useCallback(
    async (file: File) => {
      const textarea = textareaRef.current;
      if (!textarea) return;

      setUploadingCount((c) => c + 1);
      const uploadPlaceholder = t('misc.richText.uploadingFile', { name: file.name });
      onChange(insertAtCursor(textarea, uploadPlaceholder));

      try {
        const base64Content = await readFileAsBase64(file);
        const result = await runFileUpload({
          variables: {
            input: {
              filename: file.name,
              mimeType: file.type,
              content: base64Content,
            },
          },
        });

        const uploadResult = result.data?.fileUpload;
        if (!uploadResult?.success || !uploadResult.attachment?.url) {
          throw new Error(t('common.mutation.uploadFailed'));
        }
        const attachment = uploadResult.attachment;
        if (attachment.id) onUploaded?.({ id: attachment.id, url: attachment.url });

        const isImage = IMAGE_MIME_TYPES.has(file.type);
        const markdownLink = isImage
          ? `![${attachment.filename}](${attachment.url})`
          : `[${attachment.filename}](${attachment.url})`;

        onChange((current) => current.replace(uploadPlaceholder, () => markdownLink));
      } catch {
        // Remove placeholder on error
        onChange((current) => current.replace(uploadPlaceholder, () => t('misc.richText.uploadFailed', { name: file.name })));
      } finally {
        setUploadingCount((c) => c - 1);
      }
    },
    [onChange, onUploaded, runFileUpload, t],
  );

  const handleFiles = useCallback(
    (files: FileList | File[]) => {
      Array.from(files).forEach((file) => {
        void uploadFile(file);
      });
    },
    [uploadFile],
  );

  function handleBold() {
    const textarea = textareaRef.current;
    if (!textarea) return;
    onChange(wrapSelection(textarea, '**', '**', t('misc.richText.boldPlaceholder')));
  }

  function handleItalic() {
    const textarea = textareaRef.current;
    if (!textarea) return;
    onChange(wrapSelection(textarea, '*', '*', t('misc.richText.italicPlaceholder')));
  }

  function handleCode() {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const { selectionStart, selectionEnd, value: val } = textarea;
    const selected = val.slice(selectionStart, selectionEnd);
    const isMultiline = selected.includes('\n');

    if (isMultiline) {
      onChange(wrapSelection(textarea, '```\n', '\n```', t('misc.richText.codePlaceholder')));
    } else {
      onChange(wrapSelection(textarea, '`', '`', t('misc.richText.codePlaceholder')));
    }
  }

  function handleLinkInsert() {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const url = linkUrl.trim();
    if (!url) return;

    const { selectionStart, selectionEnd, value: val } = textarea;
    const selected = val.slice(selectionStart, selectionEnd);
    const text = selected || t('misc.richText.linkTextPlaceholder');
    const markdown = `[${text}](${url})`;
    const newValue = val.slice(0, selectionStart) + markdown + val.slice(selectionEnd);
    onChange(newValue);
    setLinkPopoverOpen(false);
    setLinkUrl('');

    requestAnimationFrame(() => {
      textarea.focus();
      const pos = selectionStart + markdown.length;
      textarea.setSelectionRange(pos, pos);
    });
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    if (e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files);
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      e.preventDefault();
      handleFiles(files);
    }
  }

  function syncMentionQuery(target: HTMLTextAreaElement) {
    const next = findMentionQuery(target.value, target.selectionStart ?? 0);

    if (next) {
      onMentionStart?.();
    }

    mention.setQuery(next);
  }

  function chooseMention(handle: string) {
    const textarea = textareaRef.current;
    if (!textarea || !mention.query) {
      return;
    }

    const applied = applyMention(value, mention.query, handle, textarea.selectionStart ?? 0);
    onChange(applied.value);
    mention.close();

    // Restore the caret after React re-renders with the new value.
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(applied.caret, applied.caret);
    });
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    const open = mention.query !== null && mention.matches.length > 0;

    if (open) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        mention.setHighlighted((mention.highlighted + 1) % mention.matches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        mention.setHighlighted(
          (mention.highlighted - 1 + mention.matches.length) % mention.matches.length,
        );
        return;
      }
      // Enter and Tab accept; Escape dismisses without touching the text.
      if (e.key === 'Enter' || e.key === 'Tab') {
        const picked = mention.matches[mention.highlighted];
        if (picked?.handle) {
          e.preventDefault();
          chooseMention(picked.handle);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        mention.close();
        return;
      }
    }

    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onSubmit?.();
    }
  }

  return (
    <div className="rich-text-shell">
    <div
      className={`rich-text-editor${isDragOver ? ' rich-text-editor--dragover' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <textarea
        ref={textareaRef}
        id={id}
        className="rich-text-textarea"
        aria-label={ariaLabel ?? placeholderText}
        value={value}
        placeholder={placeholderText}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.value);
          syncMentionQuery(e.target);
        }}
        onKeyUp={(e) => syncMentionQuery(e.currentTarget)}
        onClick={(e) => syncMentionQuery(e.currentTarget)}
        onBlur={() => window.setTimeout(() => mention.close(), 120)}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
      />

      <div className="rich-text-toolbar">
        <button
          type="button"
          title={t('misc.richText.bold')}
          disabled={disabled}
          onClick={handleBold}
          style={{ fontWeight: 700 }}
        >
          B
        </button>
        <button
          type="button"
          title={t('misc.richText.italic')}
          disabled={disabled}
          onClick={handleItalic}
          style={{ fontStyle: 'italic' }}
        >
          I
        </button>
        <button
          type="button"
          title={t('misc.richText.code')}
          disabled={disabled}
          onClick={handleCode}
          style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}
        >
          {'</>'}
        </button>
        <span style={{ position: 'relative' }}>
          <button
            type="button"
            title={t('misc.richText.insertLink')}
            disabled={disabled}
            onClick={() => {
              setLinkPopoverOpen(!linkPopoverOpen);
              requestAnimationFrame(() => linkInputRef.current?.focus());
            }}
          >
            <IcoLink size={12} />
          </button>
          {linkPopoverOpen ? (
            <div className="rich-text-link-popover">
              <input
                ref={linkInputRef}
                type="url"
                placeholder={t('misc.richText.urlPlaceholder')}
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleLinkInsert();
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setLinkPopoverOpen(false);
                    setLinkUrl('');
                  }
                }}
              />
              <Btn variant="subtle" size="sm" onClick={handleLinkInsert}>
                {t('misc.richText.insert')}
              </Btn>
            </div>
          ) : null}
        </span>
        <button
          type="button"
          title={t('misc.richText.attachFile')}
          aria-label={t('misc.richText.attachFile')}
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
        >
          <IcoClip size={12} />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          accept="image/jpeg,image/png,image/gif,image/webp,*/*"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              handleFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <div className="rich-text__trail">
        {uploadingCount > 0 ? (
          <span className="upload-indicator">
            {t.plural('misc.richText.uploading', uploadingCount)}
          </span>
        ) : null}
{hideSubmit ? null : (
          <>
        <span className="rich-text__hint">
          <Kbd keys={['⌘', '↵']} /> {t('misc.richText.toSubmit')}
        </span>
        <button
          type="button"
          className="rich-text-submit"
          disabled={disabled || !value.trim()}
          onClick={() => onSubmit?.()}
          style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            height: 24, padding: '0 10px', fontSize: 14, fontWeight: 500,
            borderRadius: 'var(--r-2)', border: '1px solid transparent', cursor: 'pointer',
            whiteSpace: 'nowrap',
            ...(value.trim()
              ? { background: 'var(--accent-solid)', color: 'var(--accent-fg)', borderColor: 'var(--accent-border)' }
              : { background: 'transparent', color: 'var(--fg-muted)', borderColor: 'var(--border-control)' }),
            ...(disabled || !value.trim() ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
          }}
        >
          {submitText}
        </button>
          </>
        )}
        </div>
      </div>
    </div>
      {mention.query !== null && mention.matches.length > 0 ? (
        <ul className="mention-suggest__list" role="listbox" aria-label={t('misc.richText.mentionAria')}>
          {mention.matches.map((agent, index) => (
            <li key={agent.id}>
              <button
                type="button"
                role="option"
                aria-selected={index === mention.highlighted}
                className="mention-suggest__option"
                onMouseDown={(event) => {
                  event.preventDefault();
                  if (agent.handle) chooseMention(agent.handle);
                }}
              >
                <span className="mention-suggest__handle">@{agent.handle}</span>
                <span className="mention-suggest__detail">
                  {[agent.name, agent.runtime, agent.presence].filter(Boolean).join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
