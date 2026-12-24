import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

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

  // 几个页面共用的失败提示（lib/load-errors.ts）。
  'common.load.sessionEnded': '会话已结束。',
  'common.load.sectionFailed': '{{section}}未加载。请重新登录后再看。',
  'common.readOnly.team': '你可以查看这份工作，但不能修改。请向团队负责人申请编辑权限。',

  // 服务端因请求过多而拒绝（lib/rate-limit.ts）。
  'common.rateLimit.saveRefused': {
    other: '未保存：此浏览器发送了过多请求，服务端暂时拒绝这些请求。请在 {{count}} 秒后重试。',
  },
  'common.rateLimit.notice': {
    other: '此浏览器发送了过多请求。服务端将在 {{count}} 秒内继续拒绝这些请求。此时的更改不会被保存。',
  },
};
