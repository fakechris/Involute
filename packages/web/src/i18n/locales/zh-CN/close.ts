import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

import { close as english } from '../en/close';

/** Closing work without doing it: the reason dialog for one item and for a batch (INV-1118, INV-1930). */
export const close: Record<keyof typeof english, MessageTemplate> = {
  'close.batch.title': '取消 {{count}} 个条目',
  'close.title.one': '取消 {{identifier}}',
  'close.eyebrow': '不做就关闭',
  'close.reason.ariaLabel': '关闭原因',
  'close.keepOpen': '保持打开',
  'close.backdropLabel': '保持打开',
  'close.cancelWork': '取消',
  'close.chooseWhy': '选择原因…',
  'close.chooseWhyFirst': '请先选择关闭的原因。',
  'close.bugNeedsReason': '缺陷不会在没有原因的情况下关闭（零缺陷）。',
  'close.forItemsWithoutReplacement': '没有替代项的条目：{{items}}',
  'close.resolution': '解决原因',
  'close.reason': '原因',
  'close.reasonOptional': '原因（可选）',
  'close.reasonText': '关闭原因的文字',
  'close.willKeepOpen': '将保持打开（请选择解决原因并填写原因）：{{items}}',
};
