import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyText } from './clipboard';

type ClipboardStub = { writeText: (text: string) => Promise<void> };

function setClipboard(writeText: ClipboardStub | undefined) {
  Object.defineProperty(navigator, 'clipboard', { value: writeText, configurable: true });
}

function setExecCommand(implementation: (() => boolean) | undefined) {
  Object.defineProperty(document, 'execCommand', { value: implementation, configurable: true, writable: true });
}

describe('copyText', () => {
  afterEach(() => {
    setClipboard(undefined);
    setExecCommand(undefined);
    document.body.replaceChildren();
  });

  it('uses the Clipboard API and reports success', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    await expect(copyText('inv_agent_abc')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('inv_agent_abc');
    expect(document.body.childElementCount).toBe(0);
  });

  it('falls back to a selected text area when the Clipboard API is missing (a plain-HTTP address)', async () => {
    const copied: string[] = [];
    let seenValue = '';
    setClipboard(undefined);
    setExecCommand(() => {
      const area = document.querySelector('textarea.clipboard-copy');
      seenValue = (area as HTMLTextAreaElement | null)?.value ?? '';
      return copied.push(seenValue) > 0;
    });

    await expect(copyText('inv_agent_abc')).resolves.toBe(true);
    expect(seenValue).toBe('inv_agent_abc');
    // The helper text area is gone again.
    expect(document.querySelector('textarea.clipboard-copy')).toBeNull();
  });

  it('falls back when the browser refuses writeText', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new DOMException('Document is not focused.', 'NotAllowedError')) });
    setExecCommand(() => true);

    await expect(copyText('inv_agent_abc')).resolves.toBe(true);
  });

  it('reports failure when neither path works', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')) });
    setExecCommand(() => false);

    await expect(copyText('inv_agent_abc')).resolves.toBe(false);
    expect(document.querySelector('textarea.clipboard-copy')).toBeNull();
  });

  it('reports failure when the copy command throws or is missing', async () => {
    setClipboard(undefined);
    setExecCommand(undefined); // jsdom has no execCommand: the call itself throws

    await expect(copyText('inv_agent_abc')).resolves.toBe(false);
    expect(document.querySelector('textarea.clipboard-copy')).toBeNull();
  });
});
