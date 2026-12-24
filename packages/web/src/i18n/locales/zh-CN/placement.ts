import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

import { placement as english } from '../en/placement';

/** Where new work goes: the project and the milestone, epic or project itself (INV-718). */
export const placement: Record<keyof typeof english, MessageTemplate> = {
  'placement.group': '放在哪里',
  'placement.choose': '选择放在哪里',
  'placement.empty': '新工作要放在项目之下。请先{{link}}。',
  'placement.createProject': '创建项目',
  'placement.chooseProject': '选择项目',
  'placement.chooseProjectFirst': '请先选择项目',
  'placement.lastUsed': ' · 上次使用',
  'placement.location': '位置',
  'placement.noMilestone': '无里程碑',
  'placement.directlyInProject': '直接放在项目下',
  'placement.epicPrefix': '史诗 · ',
};
