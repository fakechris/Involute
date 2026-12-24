import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

import { content as english } from '../en/content';

/** What a file attachment and a piece of Markdown say (AttachmentChips.tsx, MarkdownRenderer.tsx). */
export const content: Record<keyof typeof english, MessageTemplate> = {
  'attachment.openOriginal': '打开原始文件',
  'attachment.loading': '正在加载文件…',
  'attachment.showFailed': '无法显示 {{filename}}。{{reason}}',
  'attachment.serverAnswered': '服务器返回了 {{status}}。',
  'attachment.readFailed': '无法读取这个文件。',
  'markdown.taskDone': '已完成',
  'markdown.taskNotDone': '未完成',
  'markdown.showLess': '收起',
  'markdown.showMore': '展开',
};
