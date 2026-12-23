import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

/** Shared words: the app's name for itself and the controls every page has. */
export const common = {
  'common.appName': 'Involute',
  'common.language': 'Language',
  'common.close': 'Close',
  'common.closeNamed': 'Close {{name}}',
  'common.dialog': 'dialog',
  'common.cancel': 'Cancel',
} as const satisfies Record<string, MessageTemplate>;
