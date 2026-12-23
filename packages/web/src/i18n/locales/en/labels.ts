import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

/** Words that name one thing everywhere: states, kinds, priorities, roles. */
export const labels = {
  // Workflow states, as the server names them by default (team-lifecycle.ts). stateLabel() maps by type.
  'state.backlog': 'Backlog',
  'state.ready': 'Ready',
  'state.inProgress': 'In Progress',
  'state.inReview': 'In Review',
  'state.done': 'Done',
  'state.canceled': 'Canceled',
} as const satisfies Record<string, MessageTemplate>;
