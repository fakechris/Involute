import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

import { issue as english } from '../en/issue';

/** The issue page and drawer. So far the relations panel (INV-679). */
export const issue: Record<keyof typeof english, MessageTemplate> = {
  'issue.relations.title': '关系',
  'issue.relations.add': '添加关系',
  'issue.relations.loadFailed': '无法加载关系。',
  'issue.relations.loading': '正在加载关系…',
  'issue.relations.empty': '没有阻塞、相关或重复的链接。',
  'issue.relations.candidate': '候选',
  'issue.relations.remove': '移除关系',
  'issue.relations.typeLabel': '关系类型',
  'issue.relations.targetLabel': '相关工单的编号',
  'issue.relations.refused': '服务端拒绝了这次修改。',
  'issue.relations.changeFailed': '无法修改关系。',
};
