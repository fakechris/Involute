import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

/** A bug's time limit and an incident follow-up's deadline, on cards and in tooltips (INV-750, INV-1127). */
export const sla = {
  'sla.left': 'SLA {{duration}} left',
  'sla.paused': 'SLA paused · {{duration}} left',
  'sla.breached': 'SLA breached {{duration}} ago',
  'sla.met': 'SLA met',
  'sla.title': '{{label}} (budget {{hours}}h){{due}}',
  'sla.due': ' · due {{date}}',
  'followUp.dueIn': 'Follow-up due in {{duration}}',
  'followUp.paused': 'Follow-up paused · {{duration}} left',
  'followUp.overdue': 'Follow-up overdue {{duration}}',
  'followUp.done': 'Follow-up done in time',
  'followUp.declined': 'Follow-up declined',
  'followUp.title': '{{label}} (budget {{days}}d){{due}}{{incidents}}',
  'followUp.due': ' · due {{date}}',
  'followUp.from': ' · from {{identifiers}}',
} as const satisfies Record<string, MessageTemplate>;
