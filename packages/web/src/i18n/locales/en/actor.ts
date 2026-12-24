import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

/** Who said this: a person, an agent or a service actor, and whether it is around (INV-573). */
export const actor = {
  'actor.unknown': 'Unknown author',
  'actor.kind.agent': 'AGENT',
  'actor.kind.service': 'SYSTEM',
  'actor.owner': 'owner {{owner}}',
  'actor.presence.activeNow': 'active now',
  'actor.presence.activeRecently': 'active recently',
  'actor.presence.lastSeen': 'last seen {{time}} ago',
  'actor.presence.notSeenRecently': 'not seen recently',
  'actor.presence.neverConnected': 'never connected',
} as const satisfies Record<string, MessageTemplate>;
