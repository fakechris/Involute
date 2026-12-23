import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

import { common as english } from '../en/common';

export const common: Record<keyof typeof english, MessageTemplate> = {
  'common.appName': 'Involute',
  'common.language': '语言',
  'common.close': '关闭',
  'common.closeNamed': '关闭{{name}}',
  'common.dialog': '对话框',
  'common.cancel': '取消',
};
