import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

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
} as const satisfies Record<string, MessageTemplate>;
