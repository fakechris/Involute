import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

import { actor as english } from '../en/actor';

/** Who said this: a person, an agent or a service actor, and whether it is around (INV-573). */
export const actor: Record<keyof typeof english, MessageTemplate> = {
  'actor.unknown': '未知作者',
  'actor.kind.agent': '智能体',
  'actor.kind.service': '系统',
  'actor.owner': '归属 {{owner}}',
  'actor.presence.activeNow': '现在活跃',
  'actor.presence.activeRecently': '最近活跃',
  'actor.presence.lastSeen': '上次活跃于 {{time}}前',
  'actor.presence.notSeenRecently': '最近没有活跃',
  'actor.presence.neverConnected': '从未连接',
};
