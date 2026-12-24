import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

/** Shared words: the app's name for itself and the controls every page has. */
export const common = {
  'common.appName': 'Involute',
  'common.language': 'Language',
  'common.close': 'Close',
  'common.closeNamed': 'Close {{name}}',
  'common.dialog': 'dialog',
  'common.cancel': 'Cancel',
  'common.add': 'Add',
  'common.create': 'Create',
  'common.clear': 'Clear',
  'common.retry': 'Retry',
  'common.loading': 'Loading…',
  'common.agent': 'Agent',
  'common.yes': 'Yes',
  'common.no': 'No',
  'common.openIdentifier': 'Open {{identifier}}',
  'common.requestFailedRetry': 'The request failed. Try again to reload this list.',
  'common.selectAll': 'Select all',
  'common.bulkActions': 'Bulk actions',
  'common.selectedCount': { one: '{{count}} selected', other: '{{count}} selected' },
  'common.selectedCountNamed': '{{count}} {{noun}}',

  // The failures several pages share (lib/load-errors.ts).
  'common.load.sessionEnded': 'Your session ended.',
  'common.load.sectionFailed': '{{section}} did not load. Sign in again to see it.',
  'common.readOnly.team': 'You can view this work but not change it. Ask a team owner for edit access.',

  // The server refused this browser's requests for sending too many (lib/rate-limit.ts).
  'common.rateLimit.saveRefused': {
    one: 'Not saved: this browser sent too many requests, so the server refuses them for now. Try again in a second.',
    other: 'Not saved: this browser sent too many requests, so the server refuses them for now. Try again in {{count}} seconds.',
  },
  'common.rateLimit.notice': {
    one: 'This browser sent too many requests. The server refuses them for {{count}} more second. Changes you make now are not saved.',
    other: 'This browser sent too many requests. The server refuses them for {{count}} more seconds. Changes you make now are not saved.',
  },
} as const satisfies Record<string, MessageTemplate>;
