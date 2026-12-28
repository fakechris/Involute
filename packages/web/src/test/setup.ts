import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { configure } from '@testing-library/react';

// findBy* waits up to this long. The default 1 s is shorter than a large page's
// first render on a busy CI runner: with pages preloaded (app-test-helpers,
// INV-950), the board still took 500–600 ms on an oversubscribed laptop and
// ran past 1 s on GitHub runners. A passing test is not slower — findBy returns
// as soon as the element appears; only a real failure takes longer to report.
configure({ asyncUtilTimeout: 3000 });

// The app follows the browser's language until a person chooses one (INV-3475).
// Tests read English: every text assertion in the suite is written in it. Pin
// the browser language rather than rely on jsdom's default, so a runner with
// another locale changes nothing here.
Object.defineProperty(navigator, 'language', { configurable: true, value: 'en-US' });
Object.defineProperty(navigator, 'languages', { configurable: true, value: ['en-US', 'en'] });

// Unsaved text is kept per tab (lib/drafts.ts); each test starts a new one.
afterEach(() => globalThis.window?.sessionStorage.clear());
