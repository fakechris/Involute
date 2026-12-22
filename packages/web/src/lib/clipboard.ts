/**
 * Put text on the clipboard; true when it arrived.
 *
 * `navigator.clipboard` does not exist outside a secure context (a plain-HTTP
 * address on a LAN or a tailnet) and `writeText` rejects when the browser
 * withholds permission or the document is not focused. A bare
 * `navigator.clipboard?.writeText` then does nothing and tells nobody, so
 * both cases fall back to the older selection-based copy and the caller
 * learns the outcome.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refused: the fallback below gets its turn.
  }
  return copyBySelection(text);
}

/** The copy that predates the Clipboard API: an off-screen text area, selected, and the copy command. */
function copyBySelection(text: string): boolean {
  const area = document.createElement('textarea');
  try {
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'clipboard-copy';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  } catch {
    area.remove();
    return false;
  }
}
