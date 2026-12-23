import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

import { labels as english } from '../en/labels';

export const labels: Record<keyof typeof english, MessageTemplate> = {
  'state.backlog': '待办',
  'state.ready': '就绪',
  'state.inProgress': '进行中',
  'state.inReview': '评审中',
  'state.done': '已完成',
  'state.canceled': '已取消',
};
