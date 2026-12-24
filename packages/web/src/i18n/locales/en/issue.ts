import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

/** The issue page and drawer. So far the relations panel (INV-679). */
export const issue = {
  'issue.relations.title': 'Relations',
  'issue.relations.add': 'Add relation',
  'issue.relations.loadFailed': 'Could not load relations.',
  'issue.relations.loading': 'Loading relations…',
  'issue.relations.empty': 'No blocking, related or duplicate links.',
  'issue.relations.candidate': 'Candidate',
  'issue.relations.remove': 'Remove relation',
  'issue.relations.typeLabel': 'Relation type',
  'issue.relations.targetLabel': 'Related issue identifier',
  'issue.relations.refused': 'The server refused the change.',
  'issue.relations.changeFailed': 'Could not change the relation.',
} as const satisfies Record<string, MessageTemplate>;
