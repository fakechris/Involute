import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

import { auth as english } from '../en/auth';

export const auth: Record<keyof typeof english, MessageTemplate> = {
  'auth.error.suspended.title': '此账号已被停用',
  'auth.error.suspended.body': '请联系工作区管理员重新启用你的账号。',
  'auth.error.notInvited.title': '此工作区仅限受邀用户',
  'auth.error.notInvited.body': '请使用受邀的账号登录，或向工作区管理员申请邀请。',
  'auth.error.emailRequired.title': '此账号没有邮箱地址',
  'auth.error.emailRequired.body': '请先在登录系统中为此账号添加邮箱地址，然后重试。',
  'auth.error.emailUnverified.title': '此账号的邮箱地址未经验证',
  'auth.error.emailUnverified.body': '登录系统没有确认这个地址属于你。请让管理这台服务器的人在登录系统中启用企业邮箱，或在服务器配置中允许使用联系邮箱。',
  'auth.error.failed.title': '无法登录',
  'auth.error.failed.body': '请重新登录，以返回你刚才要打开的页面。',

  'auth.signIn.title': '登录后继续',
  'auth.signIn.checking': '正在检查登录方式…',
  'auth.signIn.unavailable': '目前无法登录。请联系工作区管理员寻求帮助。',
  'auth.signIn.private': '此工作区为私有。登录后即可返回此页面。',
  'auth.signIn.google': '使用 Google 登录',

  'auth.onboarding.checking': '正在检查此工作区…',
  'auth.onboarding.didNotAnswer': '服务器没有响应。请确认它正在运行，然后重新加载此页面。',
  'auth.onboarding.didNotAnswerRetry': '服务器没有响应。请确认它正在运行，然后重试。',
  'auth.onboarding.didNotWork': '操作没有成功。请重试。',
  'auth.onboarding.refusal': '{{title}}。{{body}}',
  'auth.onboarding.setUp.title': '设置此工作区',
  'auth.onboarding.setUp.hint': '第一个登录的人将成为管理员。',
  'auth.onboarding.ready.title': '此工作区已完成设置',
  'auth.onboarding.ready.admin': '你是此工作区的管理员。',
  'auth.onboarding.ready.signIn': '此工作区已有管理员。请使用你受邀时使用的账号登录。',
  'auth.onboarding.openBoard': '打开看板',
  'auth.onboarding.openBoard.meta': '看板',
  'auth.onboarding.inviteTeam': '邀请你的团队',
  'auth.onboarding.inviteTeam.meta': '成员',
  'auth.onboarding.connectRepository': '连接代码仓库',
  'auth.onboarding.connectRepository.meta': 'GitHub',

  'auth.onboarding.prove.title': '{{step}}. 证明此部署归你所有',
  'auth.onboarding.prove.hint': '在服务器日志中找到设置码，然后在这里输入。',
  'auth.onboarding.prove.code': '设置码',
  'auth.onboarding.prove.checking': '正在检查…',
  'auth.onboarding.prove.check': '检查设置码',

  'auth.onboarding.account.title': '{{step}}. 选择账号系统',
  'auth.onboarding.account.hint': '此工作区的每个人都使用你在这里选择的账号系统登录。',
  'auth.onboarding.account.notOffered': '此部署未提供',
  'auth.onboarding.account.ready': '就绪',
  'auth.onboarding.account.needsDetails': '需要填写应用详情',
  'auth.onboarding.account.chosen': '已选择',
  'auth.onboarding.account.use': '使用{{name}}',
  'auth.onboarding.account.addDetails': '填写详情',

  'auth.onboarding.details.title': '{{step}}. 填写应用详情',
  'auth.onboarding.details.hint': '在{{name}}中登记此地址，然后在这里填写应用 Key 和应用 Secret。',
  'auth.onboarding.details.key': '应用 Key',
  'auth.onboarding.details.keyPlaceholder': '应用页面上的 Key',
  'auth.onboarding.details.secret': '应用 Secret',
  'auth.onboarding.details.saving': '正在保存…',
  'auth.onboarding.details.save': '保存详情',

  'auth.onboarding.signIn.title': '{{step}}. 登录',
  'auth.onboarding.signIn.hint': '使用{{name}}登录。该账号将成为管理员。',

  // 登录按钮，以及开发模式下按钮下面的说明。
  'auth.authRequired': '需要登录',
  'auth.devHint':
    '用 Google 登录以使用看板；本地开发时也可以设置 `{{env}}`，或在 localStorage 的 `{{storage}}` 下存一个令牌。',
  'auth.devDefaultHint':
    '看板用了默认的开发令牌，但 API 拒绝了它。请设置 `{{env}}`，或在 localStorage 的 `{{storage}}` 下存一个有效令牌，然后重新加载。',
};
