import type { PrismaClient, User } from '@prisma/client';
import { assertCanWriteIssue, assertTeamNotArchived } from '../access-control.js';
import type { GraphQLContext } from '../auth.js';
import { proposeWorkWithReceipt } from '../claim-service.js';
import { createValidationError } from '../errors.js';
import { hashIdempotencyRequest } from '../idempotency.js';
import { INCIDENT_LABEL_NAME } from '../labels.js';
import { writeActorFromViewer } from '../work-service.js';
import type { ImAgentChannel } from './tools.js';

/** All channels declare through the same transaction as the work graph. */
export async function declareImIncident(
  prisma: PrismaClient,
  principal: { user: User; context: GraphQLContext },
  channel: ImAgentChannel,
  message: readonly string[] | null,
  input: {
    sourceMessageId?: string | undefined;
    teamId: string;
    title: string;
    parentId?: string | null | undefined;
    description?: string | null;
    acceptance?: string | null;
    severity?: string | null;
    priority?: number | null;
    labelIds?: string[] | null | undefined;
    isBug?: boolean;
  },
) {
  if (input.isBug || !input.parentId || !input.description?.trim() || !input.severity) {
    throw createValidationError('An incident needs a parent, impact and severity and cannot also be a bug.');
  }
  await assertTeamNotArchived(prisma, input.teamId);
  await assertCanWriteIssue(prisma, principal.context, input.parentId);
  const labels = input.labelIds?.length
    ? await prisma.issueLabel.findMany({ where: { id: { in: input.labelIds } }, select: { name: true } })
    : [];
  const actor = writeActorFromViewer(principal.user, channel);
  if (input.sourceMessageId) actor.sourceMessageId = input.sourceMessageId;
  return proposeWorkWithReceipt(prisma, {
    idempotencyKey: message ? hashIdempotencyRequest(['incident', channel, ...message, input.parentId, input.title]) : null,
    title: input.title, teamId: input.teamId, parentId: input.parentId, source: channel,
    description: input.description, severity: input.severity, priority: input.priority ?? null,
    acceptance: input.acceptance ?? null, labels: [INCIDENT_LABEL_NAME, ...labels.map(({ name }) => name).sort()],
  }, actor);
}
