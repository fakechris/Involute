import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { applyTextChange, RichTextEditor, type TextChange } from './RichTextEditor';

// INV-1015: the attachment upload entry point (fileUpload) has a click test.
const runFileUpload = vi.fn().mockResolvedValue({ data: { fileUpload: { success: true, attachment: { url: 'https://files.example.com/note.txt', filename: 'note.txt' } } } });
vi.mock('@apollo/client/react', () => ({ useMutation: () => [runFileUpload], useQuery: () => ({ data: undefined }) }));

afterEach(() => { cleanup(); runFileUpload.mockClear(); });

describe('RichTextEditor attachments', () => {
  it('uploads a chosen file through fileUpload and marks the text while it uploads', async () => {
    const onChange = vi.fn();
    const { container } = render(<RichTextEditor value="" onChange={onChange} ariaLabel="Comment" />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    fireEvent.change(input, { target: { files: [new File(['hi'], 'note.txt', { type: 'text/plain' })] } });

    await waitFor(() => {
      expect(runFileUpload).toHaveBeenCalledWith({ variables: { input: { filename: 'note.txt', mimeType: 'text/plain', content: 'aGk=' } } });
    });
    // The controlled value is the caller's: here it only gets the placeholder (the link replaces it once the parent re-renders).
    expect(onChange).toHaveBeenCalledWith(expect.stringContaining('[Uploading note.txt…]'));
  });

  it('puts the link in the text the file was dropped into, also after the editor shows another item', async () => {
    const drafts: Record<string, string> = { a: '', b: 'Written on B' };
    const changeOf = (key: string) => (change: TextChange) => { drafts[key] = applyTextChange(change, drafts[key]!); };
    let finish!: (value: unknown) => void;
    runFileUpload.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }) as never);
    const { container, rerender } = render(<RichTextEditor value="" onChange={changeOf('a')} ariaLabel="Comment" />);
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(['hi'], 'note.txt', { type: 'text/plain' })] } });
    await waitFor(() => expect(runFileUpload).toHaveBeenCalled());
    expect(drafts.a).toContain('[Uploading note.txt…]');

    rerender(<RichTextEditor value={drafts.b!} onChange={changeOf('b')} ariaLabel="Comment" />);
    finish({ data: { fileUpload: { success: true, attachment: { id: 'f1', filename: 'note.txt', url: '/uploads/note.txt' } } } });
    await waitFor(() => expect(drafts.a).toContain('[note.txt](/uploads/note.txt)'));
    expect(drafts.a).not.toContain('Uploading');
    expect(drafts.b).toBe('Written on B');
  });
});
