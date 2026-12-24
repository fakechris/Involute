import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

/** What a file attachment and a piece of Markdown say (AttachmentChips.tsx, MarkdownRenderer.tsx). */
export const content = {
  'attachment.openOriginal': 'Open original file',
  'attachment.loading': 'Loading the file…',
  'attachment.showFailed': 'Could not show {{filename}}. {{reason}}',
  'attachment.serverAnswered': 'The server answered {{status}}.',
  'attachment.readFailed': 'The file could not be read.',
  'markdown.taskDone': 'Done',
  'markdown.taskNotDone': 'Not done',
  'markdown.showLess': 'Show less',
  'markdown.showMore': 'Show more',
} as const satisfies Record<string, MessageTemplate>;
