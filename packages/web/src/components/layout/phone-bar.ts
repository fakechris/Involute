import { createContext } from 'react';

/**
 * On a phone the page's own header is the only bar at the top (INV-1385): the
 * shell hands it the way back and the search that a computer has elsewhere.
 * Null on a computer and a tablet, and where a page is drawn without the shell.
 */
export interface PhoneBar {
  /** Null on the pages the bottom tabs open: there is nothing to go back to. */
  goBack: (() => void) | null;
  /** Null on a page whose bar ends in its own menu. */
  openSearch: (() => void) | null;
}

export const PhoneBarContext = createContext<PhoneBar | null>(null);
