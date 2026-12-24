import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

/** Where new work goes: the project and the milestone, epic or project itself (INV-718). */
export const placement = {
  'placement.group': 'Where it belongs',
  'placement.choose': 'Choose where it belongs',
  'placement.empty': 'New work goes under a project. {{link}} first.',
  'placement.createProject': 'Create a project',
  'placement.chooseProject': 'Choose a project',
  'placement.chooseProjectFirst': 'Choose a project first',
  'placement.lastUsed': ' · Last used',
  'placement.location': 'Location',
  'placement.noMilestone': 'No milestone',
  'placement.directlyInProject': 'Directly in the project',
  'placement.epicPrefix': 'Epic · ',
} as const satisfies Record<string, MessageTemplate>;
