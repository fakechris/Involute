import type { Attachment, Issue } from '@prisma/client';

export const DINGTALK_A2UI_CATALOG_ID =
  'https://dingtalk.com/card/a2ui/catalogs/public/catalog.json';

export type A2uiMessage = Record<string, unknown>;

const PRIORITY_LABELS: Record<number, string> = {
  0: 'No priority',
  1: 'Urgent',
  2: 'High',
  3: 'Medium',
  4: 'Low',
};

export interface DingTalkA2uiCardBundle {
  surfaceId: string;
  summary: string;
  a2uiMessages: A2uiMessage[];
  finishDelta: A2uiMessage[];
  fallbackMarkdown: string;
}

function makeSurfaceId(prefix: string): string {
  const safe = prefix.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32);
  return `inv-${safe}-${Date.now().toString(36)}`;
}

function buildMarkdownCardBundle(input: {
  surfaceId?: string | undefined;
  prefix: string;
  title: string;
  summary: string;
  markdown: string;
}): DingTalkA2uiCardBundle {
  const surfaceId = input.surfaceId ?? makeSurfaceId(input.prefix);
  const fullMarkdown = `### ${input.title}\n\n${input.markdown}`;
  const a2uiMessages: A2uiMessage[] = [
    {
      version: 'v1.0',
      createSurface: {
        surfaceId,
        catalogId: DINGTALK_A2UI_CATALOG_ID,
      },
    },
    {
      version: 'v1.0',
      updateDataModel: {
        surfaceId,
        path: '/',
        value: {
          body: fullMarkdown,
        },
      },
    },
    {
      version: 'v1.0',
      updateComponents: {
        surfaceId,
        components: [
          {
            id: 'root',
            component: 'Column',
            children: ['main_markdown'],
          },
          {
            id: 'main_markdown',
            component: 'Markdown',
            content: { path: '/body' },
          },
        ],
      },
    },
  ];
  const finishDelta: A2uiMessage[] = [
    {
      version: 'v1.0',
      updateDataModel: {
        surfaceId,
        path: '/body',
        value: fullMarkdown,
      },
    },
  ];
  return {
    surfaceId,
    summary: input.summary,
    a2uiMessages,
    finishDelta,
    fallbackMarkdown: fullMarkdown,
  };
}

export function buildDingTalkLinkAccountCard(input: {
  botName: string;
  corpName: string;
  linkUrl: string;
  surfaceId?: string | undefined;
}): DingTalkA2uiCardBundle {
  const markdown = [
    `为了按你的 Involute 权限查询、创建或更新工作项，请先在浏览器中完成一次个人钉钉账号绑定（链接 15 分钟内有效）。`,
    '',
    `👉 [前往绑定 Involute 账号](${input.linkUrl})`,
  ].join('\n');

  return buildMarkdownCardBundle({
    surfaceId: input.surfaceId,
    prefix: 'link',
    title: `绑定 Involute 账号 · ${input.botName}`,
    summary: `请绑定你的 Involute 账号以使用 ${input.botName}`,
    markdown,
  });
}

export function buildDingTalkHelpCard(input: {
  botName: string;
  surfaceId?: string | undefined;
}): DingTalkA2uiCardBundle {
  const markdown = [
    `- **带上下文建单**：群里讨论完后直接 \`@${input.botName}\` 说“把上面讨论的问题建个 Bug / 任务”，会自动读取群内最近消息与截图生成工单。`,
    `- **引用 / 合并转发**：引用某条聊天或合并转发讨论记录并 \`@${input.botName}\`，自动提取背景和图片附件。`,
    `- **查询与更新**：直接 \`@${input.botName}\` 询问项目进度、检索工单或更新状态/优先级。`,
    `- **话题续聊同步**：引用已创建的工单消息继续补充说明或发图，自动同步为工单评论与附件。`,
  ].join('\n');

  return buildMarkdownCardBundle({
    surfaceId: input.surfaceId,
    prefix: 'help',
    title: `${input.botName} · Involute 使用指南`,
    summary: `${input.botName} 使用指南`,
    markdown,
  });
}

export interface DingTalkWorkCardInput {
  issue: Pick<Issue, 'id' | 'identifier' | 'title' | 'priority' | 'commitmentStatus'>;
  statusName: string;
  isIncident?: boolean;
  isBug: boolean;
  parentIdentifier: string | null;
  assigneeName: string | null;
  appOrigin: string;
  uploadedAttachments?: Array<Pick<Attachment, 'filename'>>;
  skippedAttachments?: Array<{ name: string; reason: string }>;
  canceled?: boolean;
  replyNote?: string | null | undefined;
  surfaceId?: string | undefined;
}

export function buildDingTalkWorkCard(input: DingTalkWorkCardInput): DingTalkA2uiCardBundle {
  const origin = input.appOrigin.replace(/\/$/, '');
  const issueUrl = `${origin}/issues/${input.issue.identifier}`;
  const kindBadge = input.isIncident ? 'Incident' : input.isBug
    ? 'Bug'
    : input.issue.commitmentStatus === 'CANDIDATE'
      ? 'Candidate'
      : 'Issue';
  const priorityLabel = PRIORITY_LABELS[input.issue.priority ?? 0] ?? 'No priority';

  const lines: string[] = [
    `**[${input.issue.identifier}](${issueUrl})** ${input.issue.title}`,
    '',
    `**状态**：${input.canceled ? 'Canceled' : input.statusName}  |  **类型**：${kindBadge}  |  **优先级**：${priorityLabel}`,
  ];
  if (input.parentIdentifier) {
    lines.push(`**所属上级**：${input.parentIdentifier}`);
  }
  if (input.assigneeName) {
    lines.push(`**负责人**：${input.assigneeName}`);
  }
  if (input.uploadedAttachments && input.uploadedAttachments.length > 0) {
    lines.push(
      `**已同步附件**：${input.uploadedAttachments.map((a) => a.filename).join(', ')}`,
    );
  }
  if (input.skippedAttachments && input.skippedAttachments.length > 0) {
    lines.push(
      `**跳过附件**：${input.skippedAttachments.map((a) => `${a.name} (${a.reason})`).join(', ')}`,
    );
  }
  if (input.replyNote?.trim()) {
    lines.push('', input.replyNote.trim());
  }
  lines.push('', `🔗 [在 Involute 中查看 ${input.issue.identifier}](${issueUrl})`);

  return buildMarkdownCardBundle({
    surfaceId: input.surfaceId,
    prefix: input.issue.identifier.toLowerCase(),
    title: `${input.issue.identifier} · ${kindBadge}`,
    summary: `${input.issue.identifier} ${input.issue.title}`.slice(0, 80),
    markdown: lines.join('\n'),
  });
}

export function buildDingTalkReplyCard(input: {
  botName: string;
  replyText: string;
  surfaceId?: string | undefined;
}): DingTalkA2uiCardBundle {
  const trimmed = input.replyText.trim();
  const firstLine = trimmed.split('\n')[0]?.replace(/[#*`]/g, '').trim() || `${input.botName} 回复`;
  return buildMarkdownCardBundle({
    surfaceId: input.surfaceId,
    prefix: 'reply',
    title: input.botName,
    summary: firstLine.slice(0, 80),
    markdown: trimmed,
  });
}
