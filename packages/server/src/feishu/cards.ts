import type { Attachment, Issue } from '@prisma/client';

const PRIORITY_LABELS: Record<number, string> = {
  0: 'No priority',
  1: 'Urgent',
  2: 'High',
  3: 'Medium',
  4: 'Low',
};

export function buildFeishuLinkAccountCard(input: {
  appName: string;
  linkUrl: string;
}): Record<string, unknown> {
  return {
    config: { wide_screen_mode: true },
    header: {
      template: 'blue',
      title: { tag: 'plain_text', content: `绑定 Involute 账号 (${input.appName})` },
    },
    elements: [
      {
        tag: 'markdown',
        content:
          '为了按你的 Involute 权限查询、创建或更新工作项，请先在浏览器中完成一次个人飞书账号绑定（链接 15 分钟内有效）。',
      },
      {
        tag: 'action',
        actions: [
          {
            tag: 'button',
            type: 'primary',
            text: { tag: 'plain_text', content: '前往绑定 Involute 账号' },
            url: input.linkUrl,
          },
        ],
      },
    ],
  };
}

export function buildFeishuHelpCard(input: { appName: string }): Record<string, unknown> {
  return {
    config: { wide_screen_mode: true },
    header: {
      template: 'indigo',
      title: { tag: 'plain_text', content: `${input.appName} 使用指南` },
    },
    elements: [
      {
        tag: 'markdown',
        content: [
          '- **创建任务 / Bug**：在群里 `@Involute` 描述需求或问题，自动创建工单并绑定当前话题。',
          '- **话题双向同步**：建单后，直接在当前话题回复文字或发送截图/文件，自动同步为工单评论与附件，无需再次 `@`。',
          '- **查询与更新**：直接 `@Involute` 提问进度、搜索工单或更新状态/优先级。',
          '- **卡片快捷操作**：点击卡片上的优先级按钮或「取消工单」即可即时更新（遵循你的 Involute 团队写权限）。',
        ].join('\n'),
      },
    ],
  };
}

export interface FeishuWorkCardInput {
  issue: Pick<Issue, 'id' | 'identifier' | 'title' | 'priority' | 'revision' | 'commitmentStatus'>;
  statusName: string;
  isIncident?: boolean;
  isBug: boolean;
  parentIdentifier: string | null;
  assigneeName: string | null;
  appOrigin: string;
  installationId: string;
  uploadedAttachments?: Array<Pick<Attachment, 'filename'>>;
  skippedAttachments?: Array<{ name: string; reason: string }>;
  canceled?: boolean;
}

export function buildFeishuWorkCard(input: FeishuWorkCardInput): Record<string, unknown> {
  const origin = input.appOrigin.replace(/\/$/, '');
  const issueUrl = `${origin}/issues/${input.issue.identifier}`;
  const declined = input.issue.commitmentStatus === 'REJECTED';
  const closed = declined || input.canceled;
  const status = declined ? 'Declined' : input.canceled ? 'Canceled' : input.statusName;
  const kindBadge = input.isIncident ? 'Incident' : input.isBug ? 'Bug' : input.issue.commitmentStatus === 'CANDIDATE' ? 'Candidate' : 'Issue';
  const priorityLabel = PRIORITY_LABELS[input.issue.priority ?? 0] ?? 'No priority';

  const metaLines = [
    `**状态**：${status}  |  **类型**：${kindBadge}  |  **优先级**：${priorityLabel}`,
  ];
  if (input.parentIdentifier) {
    metaLines.push(`**所属上级**：${input.parentIdentifier}`);
  }
  if (input.assigneeName) {
    metaLines.push(`**负责人**：${input.assigneeName}`);
  }
  if (input.uploadedAttachments && input.uploadedAttachments.length > 0) {
    metaLines.push(
      `**已同步附件**：${input.uploadedAttachments.map((a) => a.filename).join(', ')}`,
    );
  }
  if (input.skippedAttachments && input.skippedAttachments.length > 0) {
    metaLines.push(
      `**跳过附件**：${input.skippedAttachments.map((a) => `${a.name} (${a.reason})`).join(', ')}`,
    );
  }

  const actions: Array<Record<string, unknown>> = [
    {
      tag: 'button',
      type: 'primary',
      text: { tag: 'plain_text', content: `打开 ${input.issue.identifier}` },
      url: issueUrl,
    },
  ];

  if (!closed) {
    actions.push(
      {
        tag: 'button',
        type: 'default',
        text: { tag: 'plain_text', content: 'P1 Urgent' },
        value: {
          action: 'feishu_set_priority',
          installationId: input.installationId,
          issueId: input.issue.id,
          expectedRevision: input.issue.revision,
          priority: 1,
        },
      },
      {
        tag: 'button',
        type: 'default',
        text: { tag: 'plain_text', content: 'P2 High' },
        value: {
          action: 'feishu_set_priority',
          installationId: input.installationId,
          issueId: input.issue.id,
          expectedRevision: input.issue.revision,
          priority: 2,
        },
      },
      {
        tag: 'button',
        type: 'danger',
        text: { tag: 'plain_text', content: input.issue.commitmentStatus === 'CANDIDATE' ? '拒绝候选' : '取消工单' },
        value: {
          action: 'feishu_cancel_linked_work',
          installationId: input.installationId,
          issueId: input.issue.id,
          expectedRevision: input.issue.revision,
        },
      },
    );
  }

  return {
    config: { wide_screen_mode: true },
    header: {
      template: closed ? 'grey' : input.isBug ? 'red' : 'blue',
      title: {
        tag: 'plain_text',
        content: `${input.issue.identifier} · ${input.issue.title}`.slice(0, 120),
      },
    },
    elements: [
      {
        tag: 'markdown',
        content: metaLines.join('\n'),
      },
      {
        tag: 'action',
        actions,
      },
      {
        tag: 'note',
        elements: [
          {
            tag: 'plain_text',
            content: closed
              ? (declined ? '该候选已拒绝。' : '该工单已取消。')
              : '直接在此话题回复文字或发送截图/文件，将自动同步到该工单。',
          },
        ],
      },
    ],
  };
}

export function buildFeishuNotificationCard(input: {
  title: string;
  summary: string;
  url: string;
  template?: 'blue' | 'red' | 'green' | 'orange';
}): Record<string, unknown> {
  return {
    config: { wide_screen_mode: true },
    header: {
      template: input.template ?? 'blue',
      title: { tag: 'plain_text', content: input.title.slice(0, 120) },
    },
    elements: [
      { tag: 'markdown', content: input.summary },
      {
        tag: 'action',
        actions: [
          {
            tag: 'button',
            type: 'primary',
            text: { tag: 'plain_text', content: '在 Involute 中查看' },
            url: input.url,
          },
        ],
      },
    ],
  };
}
