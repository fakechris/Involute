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
  'common.partialResults': '计数和筛选仅涵盖已加载的结果。',
  'common.moreFailed': '无法加载更多结果。请重试。',
  'common.partialProjects': '项目计数仅涵盖前 {{count}} 项。',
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

  // 一次保存可能落到的失败，以及卡片上写死的几个词。棘轮只数 JSX 里的
  // 文字，这些在模块里，所以放在语言包里。
  'common.mutation.contractNotSaved': '合同没有保存。',
  'common.mutation.commentFailed': '评论提交失败。',
  'common.mutation.commentDeleteFailed': '删除评论失败。',
  'common.mutation.issueDeleteFailed': '删除工单失败。',
  'common.mutation.failed': '操作失败。',
  'common.mutation.uploadFailed': '上传失败。',
  'common.mutation.serverNoAnswer': '服务端没有回应。',
  'common.mutation.serverCopyChanged': '服务端的内容已经变了。',
  'common.mutation.issueUpdateRefused': '工单更新被拒绝。',
  'common.mutation.noMilestoneResponse': '没有拿到里程碑的数据。',
  'common.mutation.noBurndownResponse': '没有拿到燃尽图的数据。',
  'common.mutation.noDeliveryLatencyResponse': '没有拿到交付延迟的数据。',

  // 还什么都没有的列表。
  'common.empty.noLabelsYet': '还没有标签。',
  'common.empty.noRepository': '没有仓库',

  // 评审卡片对代码与运行的说法。
  'common.review.merged': '已合并',
  'common.review.commitNotMerged': '有提交或合并请求，尚未合并。',
  'common.review.noCommit': '没有提交或合并请求。',
  'common.review.agentRunFinished': '智能体运行已结束。',
  'common.review.noFinishedAgentRun': '没有已结束的智能体运行。',

  // 时间线给出的几个时间窗。
  'common.timeline.allTime': '全部时间',
  'common.timeline.last7Days': '最近 7 天',
  'common.timeline.last30Days': '最近 30 天',
  'common.timeline.thisMonth': '本月',
  'common.timeline.custom': '自定义',
};
