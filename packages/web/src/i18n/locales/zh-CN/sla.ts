import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

import { sla as english } from '../en/sla';

/** A bug's time limit and an incident follow-up's deadline, on cards and in tooltips (INV-750, INV-1127). */
export const sla: Record<keyof typeof english, MessageTemplate> = {
  'sla.left': '时限剩余 {{duration}}',
  'sla.paused': '时限已暂停 · 剩余 {{duration}}',
  'sla.breached': '时限已超期 {{duration}}',
  'sla.met': '时限已达标',
  'sla.title': '{{label}}（预算 {{hours}} 小时）{{due}}',
  'sla.due': ' · 截止 {{date}}',
  'followUp.dueIn': '后续事项 {{duration}} 后到期',
  'followUp.paused': '后续事项已暂停 · 剩余 {{duration}}',
  'followUp.overdue': '后续事项已逾期 {{duration}}',
  'followUp.done': '后续事项按时完成',
  'followUp.declined': '后续事项已取消',
  'followUp.title': '{{label}}（预算 {{days}} 天）{{due}}{{incidents}}',
  'followUp.due': ' · 截止 {{date}}',
  'followUp.from': ' · 来自 {{identifiers}}',
};
