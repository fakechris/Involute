import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

import { common as english } from '../en/common';

export const common: Record<keyof typeof english, MessageTemplate> = {
  'common.appName': 'Involute',
  'common.language': '语言',
  'common.close': '关闭',
  'common.closeNamed': '关闭{{name}}',
  'common.dialog': '对话框',
  'common.add': '添加',
  'common.create': '创建',
  'common.clear': '清除',
  'common.retry': '重试',
  'common.loading': '加载中…',
  'common.agent': '智能体',
  'common.yes': '是',
  'common.no': '否',
  'common.openIdentifier': '打开 {{identifier}}',
  'common.requestFailedRetry': '请求失败。请重试以重新加载这个列表。',
  'common.selectAll': '全选',
  'common.bulkActions': '批量操作',
  'common.selectedCount': { other: '已选 {{count}} 项' },
  'common.selectedCountNamed': '已选 {{count}} {{noun}}',
  'common.cancel': '取消',
};
