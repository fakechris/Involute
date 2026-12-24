import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

import { labels as english } from '../en/labels';

export const labels: Record<keyof typeof english, MessageTemplate> = {
  // Workflow states, as the server names them by default (team-lifecycle.ts). stateLabel() maps by type.
  'state.backlog': '待办',
  'state.ready': '就绪',
  'state.inProgress': '进行中',
  'state.inReview': '评审中',
  'state.done': '已完成',
  'state.canceled': '已取消',

  // Priority orders work and sets a bug's SLA (INV-750). priorityLabel() maps by number.
  'priority.none': '无优先级',
  'priority.urgent': '紧急',
  'priority.high': '高',
  'priority.medium': '中',
  'priority.low': '低',
  'priority.named': '优先级 {{value}}',

  // Kinds of work. kindLabel() maps by kind.
  'kind.issue': '工单',
  'kind.epic': '史诗',
  'kind.milestone': '里程碑',
  'kind.decision': '决策',
  'kind.project': '项目',

  // The same kinds in capitals, as a card's badge spells them (CSS uppercases; the words stay exact).
  'kindBadge.issue': '工单',
  'kindBadge.epic': '史诗',
  'kindBadge.milestone': '里程碑',
  'kindBadge.decision': '决策',
  'kindBadge.project': '项目',

  // The Type label group (INV-748, INV-912, INV-1123). workTypeLabel() maps by label name.
  'workType.bug': '缺陷',
  'workType.feature': '功能',
  'workType.improvement': '改进',
  'workType.research': '调研',
  'workType.incident': '事故',

  // Severity (docs/severity.md). severityLabel() and severityOptions() map by value.
  'severity.none': '无严重度',
  'severity.sev1': 'SEV1 严重',
  'severity.sev1.description': '服务中断、数据丢失或安全暴露；没有变通办法。',
  'severity.sev2': 'SEV2 主要',
  'severity.sev2.description': '核心流程损坏或严重降级；变通办法代价很高。',
  'severity.sev3': 'SEV3 轻微',
  'severity.sev3.description': '影响有限；有变通办法。',

  // How often a bug shows up (INV-1122). reproducibilityOptions() maps by value.
  'reproducibility.always': '总是',
  'reproducibility.always.description': '每次尝试都能复现。',
  'reproducibility.sometimes': '有时',
  'reproducibility.sometimes.description': '有些尝试能复现。由人工接受修复，从不自动接受。',
  'reproducibility.once': '仅一次',
  'reproducibility.once.description': '只出现过一次，之后没有再复现。由人工接受修复，从不自动接受。',

  // Why work was closed without being done (INV-1118). resolutionOptions() maps by value.
  'resolution.wontDo': '不做',
  'resolution.invalid': '无效（不是真实问题）',
  'resolution.duplicate': '重复',
  'resolution.cannotReproduce': '无法复现',
  'resolution.obsolete': '已过时',
  'resolution.completed': '已在别处完成',

  // Typed links between work items (work-graph norm v1).
  'relation.blockedBy': '阻塞它的',
  'relation.blocking': '被它阻塞的',
  'relation.related': '相关',
  'relation.relatedTo': '相关',
  'relation.duplicateOf': '重复于',
  'relation.duplicatedBy': '它的重复项',
  'relation.regressedBy': '引入此回归的',
  'relation.regressions': '由此引入的回归',
  'relation.derivedFrom': '派生自',
  'relation.derivedInto': '派生出',
  'relation.discoveredDuring': '发现于',
  'relation.discoveredHere': '在此发现的',

  // Who work is assigned to, as the board, the filters and the view summaries name it.
  'assignee.label': '经办人',
  'assignee.unassigned': '无经办人',
  'project.none': '无项目',

  // The relation panel's remove button, with the relation's name and the other item.
  'relation.remove': '移除关系：{{relation}} {{identifier}}',

  // Notification types, for Activity and the bell (INV-2135). formatNotificationType() maps by type.
  'notification.type.decisionRequested': '需要你做决定',
  'notification.type.runCompleted': '运行已完成',
  'notification.type.workAccepted': '工作已接受',
  'notification.type.workCommitted': '候选已承诺',
  'notification.type.workRejected': '候选已拒绝',
  'notification.type.workUncommitted': '已退回候选',
  'notification.type.workReviewRejected': '已退回就绪',
  'notification.type.workClaimExpired': '智能体的认领已过期',
  'notification.type.runStale': '智能体的运行已停滞',
  'notification.type.reviewOverdue': '已修复的缺陷等待评审过久',
  'notification.type.reviewDigest': '等你评审',
  'notification.type.attentionDigest': '今天需要你的事',
  'notification.type.researchClosable': '调研可以收尾',
  'notification.type.incidentClosable': '事故可以收尾',
  'notification.type.deliveryApproved': '交付变更已批准',
  'notification.type.executorDispatched': '已派给智能体',
  'notification.type.deliveryDeclined': '交付变更已拒绝',
  'notification.type.contractBreached': '合同未履行',
  'notification.type.evidenceSubmitted': '已提交证据',
  'notification.type.webhookDisabled': 'Webhook 已停用',
  'notification.type.bugReported': '已报告缺陷',
  'notification.type.contractAmendmentProposed': '已提出合同修改',
  'notification.type.duplicateMarked': '已标记为重复',
  'notification.type.duplicateOriginalChanged': '你报告的重复项，它的原条目有变化',
  'notification.type.bugSlaAtRisk': '缺陷时限有超期风险',
  'notification.type.bugSlaBreached': '缺陷时限已超期',
  'notification.type.incidentFollowUpAtRisk': '事故后续事项即将到期',
  'notification.type.incidentFollowUpOverdue': '事故后续事项已逾期',
  'notification.type.workProposedBatch': '新的候选',
  'notification.type.deliveryProposed': '已提出交付变更',
  'notification.type.executorExhausted': '智能体尝试全部失败后已放弃',
  'notification.type.contractAmendmentAccepted': '合同修改已批准',
  'notification.type.contractAmendmentRejected': '合同修改已拒绝',
  'notification.type.agentRequestInputRequired': '智能体请求你补充信息',
  'notification.type.commentMentioned': '评论中提到了你',
  'notification.type.incidentDeclared': '已申报事故',
  'notification.type.needinfoAnswered': '请求的信息已答复',
  'notification.type.needinfoRequested': '请求信息',
  'notification.type.policyCompleted': '自主策略已办结',
  'notification.type.workClaimReleased': '认领已释放',
  'notification.type.workScheduledRun': '定时任务跑完一轮',
};
