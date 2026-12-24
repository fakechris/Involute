import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

/** Closing work without doing it: the reason dialog for one item and for a batch (INV-1118, INV-1930). */
export const close = {
  'close.batch.title': 'Cancel {{count}} items',
  'close.title.one': 'Cancel {{identifier}}',
  'close.eyebrow': 'Close without doing it',
  'close.reason.ariaLabel': 'Close reason',
  'close.keepOpen': 'Keep open',
  'close.backdropLabel': 'Keep it open',
  'close.cancelWork': 'Cancel work',
  'close.chooseWhy': 'Choose why…',
  'close.chooseWhyFirst': 'Choose why it is closed.',
  'close.bugNeedsReason': 'A bug is never closed without a reason (zero-bug).',
  'close.forItemsWithoutReplacement': 'For items without a replacement: {{items}}',
  'close.resolution': 'Resolution',
  'close.reason': 'Reason',
  'close.reasonOptional': 'Reason (optional)',
  'close.reasonText': 'Close reason text',
  'close.willKeepOpen': 'Will keep open (choose a resolution and enter a reason): {{items}}',
} as const satisfies Record<string, MessageTemplate>;
