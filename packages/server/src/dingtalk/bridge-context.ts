import type { PrismaClient, User } from '@prisma/client';

import type { GraphQLContext } from '../auth.js';
import { DEFAULT_SERVER_LOCALE } from '../i18n/index.js';
import { EMPTY_SHARE_SCOPE, resolveShareScope } from '../project-sharing.js';

/**
 * Construct a strictly non-trusted human GraphQLContext for an explicitly
 * linked DingTalk user (INV-3890).
 *
 * `isTrustedSystem` is ALWAYS false so every team membership, role, and
 * project-share check in `access-control.ts` applies verbatim.
 */
export async function createDingTalkDelegatedContext(
  prisma: PrismaClient,
  user: User,
): Promise<GraphQLContext> {
  const shareScope =
    user.globalRole === 'ADMIN'
      ? EMPTY_SHARE_SCOPE
      : await resolveShareScope(prisma, user.id);

  return {
    authMode: 'dingtalk-delegated',
    agentCredentialId: null,
    agentScopes: null,
    agentTeamId: null,
    isTrustedSystem: false,
    locale: DEFAULT_SERVER_LOCALE,
    prisma,
    semanticIndex: null,
    shareScope,
    viewer: user,
  };
}
