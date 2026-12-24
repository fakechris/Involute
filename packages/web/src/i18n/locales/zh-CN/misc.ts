import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

import { misc as english } from '../en/misc';

export const misc: Record<keyof typeof english, MessageTemplate> = {
  // Where a work item sits and what it is (components/WorkStructureEditor.tsx).
  'misc.structure.priority': '优先级',
  'misc.structure.priorityAria': '工单优先级',
  'misc.structure.severity': '严重度',
  'misc.structure.severityAria': '工单严重度',
  'misc.structure.severityTitle': '影响程度，与优先级分开。不确定？选更高的那个。',
  'misc.structure.reproduces': '复现频率',
  'misc.structure.reproducibilityAria': '缺陷复现频率',
  'misc.structure.reproducibilityTitle': '出现得有多频繁。有时或仅一次：由人工接受修复，从不自动接受。',
  'misc.structure.reproducibilityUnknown': '未知',
  'misc.structure.foundIn': '发现于部署',
  'misc.structure.foundInAria': '发现于部署的提交 SHA',
  'misc.structure.foundInTitle': '看到该缺陷的那次部署（提交 SHA）。离开输入框时保存；清空则移除。',
  'misc.structure.foundInPlaceholder': '部署 SHA',
  'misc.structure.foundInError': '一个提交 SHA：7 到 40 个十六进制字符。',
  'misc.structure.kind': '种类',
  'misc.structure.kindAria': '工单种类',
  'misc.structure.subIssueOf': '子工单：{{identifier}} — {{title}}',
  'misc.structure.inParent': '位于 {{identifier}} — {{title}}',

  // The comment editor (components/RichTextEditor.tsx).
  'misc.richText.bold': '加粗（**文字**）',
  'misc.richText.italic': '斜体（*文字*）',
  'misc.richText.code': '代码（`代码`）',
  'misc.richText.insertLink': '插入链接',
  'misc.richText.urlPlaceholder': '链接地址（https://…）',
  'misc.richText.insert': '插入',
  'misc.richText.attachFile': '添加附件',
  'misc.richText.uploading': { other: '↑ 正在上传 {{count}} 个文件…' },
  'misc.richText.toSubmit': '发送',
  'misc.richText.mentionAria': '提及智能体',
  'misc.richText.boldPlaceholder': '粗体文字',
  'misc.richText.italicPlaceholder': '斜体文字',
  'misc.richText.codePlaceholder': '代码',
  'misc.richText.linkTextPlaceholder': '链接文字',
  'misc.richText.uploadingFile': '[正在上传 {{name}}…]',
  'misc.richText.uploadFailed': '[上传失败：{{name}}]',

  // What was delivered on a work item (components/WorkLinks.tsx).
  'misc.links.section': '提交与链接',
  'misc.links.regionLabel': '提交与链接',
  'misc.links.title': '提交与链接 · {{count}}',
  'misc.links.empty': '还没有记录提交、拉取请求或链接。这项工作的每次运行和每份证据都会显示在这里。',
  'misc.links.emptyFor': '还没有为 {{repository}} 记录提交、拉取请求或链接。这项工作的每次运行和每份证据都会显示在这里。',
  'misc.links.codeLabel': '代码',
  'misc.links.loadFailed': '无法加载提交与链接：{{message}}',
  'misc.links.commitTitle': '{{product}} 上的提交 {{sha}}',
  'misc.links.commit': '提交 {{sha}}',
  'misc.links.noCommit': '没有提交：{{reason}}',
  'misc.links.noCommitTitle': '这次交付没有记录提交，也没有链接。',
  'misc.links.noCommitRecorded': '没有记录提交',
  'misc.links.externalUrl': '{{id}} 外部链接',
  'misc.links.localFile': '本地文件',
  'misc.links.link': '链接',

  // Pictures (components/ImageViewer.tsx, components/SafeImage.tsx).
  'misc.image.close': '关闭图片',
  'misc.image.rotateLeft': '向左旋转',
  'misc.image.rotateRight': '向右旋转',
  'misc.image.zoomIn': '放大',
  'misc.image.zoomOut': '缩小',
  'misc.image.view': '查看图片',
  'misc.image.fallback': '图片',

  // The fields a team defines (components/IssueFieldsPanel.tsx, components/DialogFields.tsx).
  'misc.fields.required': '必填',
  'misc.fields.nobody': '无人',
  'misc.fields.open': '打开',
  'misc.fields.requiredBeforeCommit': '承诺前必填：{{fields}}。',
  'misc.fields.defaultWhenEmpty': '留空时使用默认值：{{fields}}。',

  // Pull requests (components/PullRequestLinks.tsx).
  'misc.pr.none': '没有拉取请求',
  'misc.pr.stateMerged': '已合并',
  'misc.pr.stateOpen': '未合并',
  'misc.pr.stateLinked': '已关联',
  'misc.pr.openOn': '在 {{product}} 上打开',
  'misc.pr.openOnWithTitle': '在 {{product}} 上打开：{{title}}',
  'misc.pr.mergeCommitOn': '{{product}} 上的合并提交',
  'misc.pr.badgeTitle': '拉取请求 #{{number}} {{state}}',
  'misc.pr.badgeName': ' —— {{title}}',
  'misc.pr.badgeMore': '（另有 {{count}} 个）',
  'misc.pr.badgeAria': '拉取请求 #{{number}} {{state}}',

  // Markdown (components/MarkdownRenderer.tsx).
  'misc.markdown.showMore': '展开更多',
  'misc.markdown.showLess': '收起',
  'misc.markdown.notDone': '未完成',

  // The files on a work item (components/WorkFiles.tsx).
  'misc.files.title': '文件 · {{count}}',
  'misc.files.listLabel': '文件',
  'misc.files.preview': '预览',
  'misc.files.add': '添加文件',
  'misc.files.addFailed': '无法添加文件。',

  // Attachments (components/AttachmentChips.tsx).
  'misc.attachments.openOriginal': '打开原始文件',
  'misc.attachments.loading': '正在加载文件…',
  'misc.attachments.showFailed': '无法显示 {{name}}：{{message}}',
  'misc.attachments.serverError': '服务端返回 {{status}}。',
  'misc.attachments.readFailed': '读取该文件失败。',

  // The session that ended (components/SessionEndedNotice.tsx).
  'misc.session.copyBeforeSignIn': '会话已结束。登录前请先复制未保存的文字。',
  'misc.session.contactAdmin': '会话已结束。请先复制未保存的文字，然后联系工作区管理员登录。',

  // A route that failed (lib/lazy-route.tsx).
  'misc.route.newVersion': 'Involute 有新版本可用。',
  'misc.route.loadFailed': '这个页面加载失败。',
  'misc.route.reload': '重新加载',

  // A child work item (components/AddSubIssueButton.tsx).
  'misc.subIssue.add': '添加子工单',
  'misc.subIssue.addIssue': '添加工单',
  'misc.subIssue.addTo': '在 {{identifier}} 下添加子工单',
  'misc.subIssue.addIssueTo': '在 {{identifier}} 下添加工单',

  // The state a work item is in (components/StatusIcon.tsx).
  'misc.status.label': '状态：{{name}}',

  // 动态铃铛（components/NotificationsBell.tsx）。
  'misc.bell.activity': '动态',
  'misc.bell.unreadTitle': '动态 · 未读',
  'misc.bell.unreadAria': '动态，未读',
  'misc.bell.open': '打开动态',
  'misc.bell.markAllRead': '全部标为已读',
  'misc.bell.empty': '还没有动态。等你决定的事在「需要你」里。',

  // 交接卡（components/HandoffCard.tsx）。
  'misc.handoff.aria': '交接卡',
  'misc.handoff.baseCommit': '基准提交',
  'misc.handoff.inputs': '输入',
  'misc.handoff.allowed': '允许',
  'misc.handoff.nothing': '无',
  'misc.handoff.acceptance': '验收',
  'misc.handoff.exceeded': '越界',
  'misc.handoff.exceededNote': ' — 未经允许即上报',

  // 向人请求信息（components/NeedInfoControl.tsx）。
  'misc.needInfo.open': '请求信息',
  'misc.needInfo.aria': '请求信息',
  'misc.needInfo.whoAria': '谁来回答',
  'misc.needInfo.chooseWho': '选择谁来回答',
  'misc.needInfo.agentSuffix': '（智能体）',
  'misc.needInfo.questionAria': '你想知道什么',
  'misc.needInfo.questionPlaceholder': '你想知道什么？他们在这里的下一条评论就是回答。',
  'misc.needInfo.ask': '提问',
  'misc.needInfo.failed': '提问失败。',
  'misc.needInfo.withdrawPrompt': '你为什么撤回别人的提问？',
  'misc.needInfo.withdraw': '撤回提问',
  'misc.needInfo.withdrawFailed': '撤回失败。',

  // 拒绝提示（components/RefusalNotice.tsx）。
  'misc.refusal.dismiss': '关闭',
};
