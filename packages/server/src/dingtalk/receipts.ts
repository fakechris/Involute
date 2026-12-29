import { buildReadableIssueWhere } from '../access-control.js';
import type { GraphQLContext } from '../auth.js';
import type { DingTalkInstallation, DingTalkReceipt, PrismaClient } from '@prisma/client';
import { openSecret, sealSecret } from '../secret-box.js';
import { handleDingTalkBridgeMessage, type DingTalkBridgeMessagePayload, type DingTalkBridgeReply } from './bridge-service.js';

type Options = NonNullable<Parameters<typeof handleDingTalkBridgeMessage>[3]>;
const duplicate = { status: 'duplicate', action: 'noop' } as const;
const retry = { status: 'retry-before-write', action: 'noop' } as const;
const lifetime = 24 * 60 * 60_000;
const terminal = { payloadEncrypted: null, availableAt: null };

export async function receiveDingTalkMessage(
  prisma: PrismaClient, installation: DingTalkInstallation, payload: DingTalkBridgeMessagePayload, options: Options,
) {
  if (![payload.eventId, payload.chatId, payload.senderOpenDingTalkId, payload.messageId].every(
    value => typeof value === 'string' && value.trim(),
  )) return { status: 'ignored-incomplete', action: 'noop' };
  if (installation.allowedChatIds.length && !installation.allowedChatIds.includes(payload.chatId)) {
    return { status: 'ignored-chat-not-allowed', action: 'noop' };
  }
  const key = { installationId: installation.id, eventId: payload.eventId.trim() };
  let row: DingTalkReceipt;
  try {
    row = await prisma.dingTalkReceipt.upsert({
      where: { installationId_eventId: key },
      // Give the signed HTTP request first chance to deliver the reply.
      create: { ...key, availableAt: new Date(Date.now() + 120_000), payloadEncrypted: sealSecret(JSON.stringify(payload), options.env) },
      update: {},
    });
  } catch {
    return retry;
  }
  if (row.phase !== 'queued') return duplicate;
  // The sidecar delivers to the incoming destination. Never return a stored reply
  // through an envelope with a different audience.
  try {
    const stored: DingTalkBridgeMessagePayload = JSON.parse(openSecret(row.payloadEncrypted!, options.env));
    if (stored.chatId !== payload.chatId || stored.chatType !== payload.chatType ||
        stored.messageId !== payload.messageId || stored.senderOpenDingTalkId !== payload.senderOpenDingTalkId) return duplicate;
  } catch {
    return retry;
  }
  return processReceipt(prisma, row, installation, options, false);
}

async function processReceipt(
  prisma: PrismaClient, row: DingTalkReceipt, installation: DingTalkInstallation | null, options: Options, background: boolean,
): Promise<DingTalkBridgeReply & { receiptId?: string }> {
  const queue = prisma.dingTalkReceipt;
  const current = { id: row.id, attempt: row.attempt, phase: row.phase };
  const expired = Date.now() - row.receivedAt.getTime() >= lifetime;
  if (row.phase === 'applying' || row.phase === 'awaiting' || expired || row.attempt >= 5 ||
      !installation || installation.status !== 'ACTIVE') {
    await queue.updateMany({
      where: current,
      data: { ...terminal, phase: row.phase === 'awaiting' ? 'unconfirmed-delivery' : row.phase === 'applying' ? 'uncertain' : 'failed' },
    });
    return duplicate;
  }
  const attempt = row.attempt + 1;
  const owner = { id: row.id, attempt };
  const claim = await queue.updateMany({
    where: current, data: { phase: 'reading', attempt, availableAt: new Date(Date.now() + 120_000) },
  });
  if (!claim.count) return duplicate;
  let applying = false;
  try {
    const payload: DingTalkBridgeMessagePayload = JSON.parse(openSecret(row.payloadEncrypted!, options.env));
    if (payload.eventId.trim() !== row.eventId) throw new Error('Invalid stored receipt');
    // A redelivery can never substitute a new request body for this event.
    const reply = await handleDingTalkBridgeMessage(prisma, installation, payload, {
      ...options,
      sourceMessageId: row.id,
      beforeWrite: async () => {
        const locked = await queue.updateMany({
          where: { ...owner, phase: 'reading', availableAt: { gt: new Date() } },
          data: { phase: 'applying', payloadEncrypted: null, availableAt: new Date(Date.now() + 900_000) },
        });
        if (!locked.count) throw new Error('Receipt lease expired');
        applying = true;
      },
      recordWork: async id => {
        await queue.updateMany({ where: owner, data: { workIds: { push: id } } });
      },
    });
    if (reply.status === retry.status) throw new Error('Request interrupted');
    const deliver = reply.action !== 'noop';
    const phase = reply.status === 'unconfirmed' ? 'uncertain'
      : !deliver ? 'completed' : background ? 'unconfirmed-delivery' : 'awaiting';
    const saved = await queue.updateMany({
      where: { ...owner, phase: applying ? 'applying' : 'reading' },
      data: { phase, payloadEncrypted: null, availableAt: phase === 'awaiting' ? new Date(Date.now() + 120_000) : null },
    });
    if (!saved.count) return duplicate;
    return deliver ? { ...reply, receiptId: row.id } : reply;
  } catch {
    const canRetry = !applying && attempt < 5;
    await queue.updateMany({
      where: { ...owner, phase: applying ? 'applying' : 'reading' },
      data: canRetry ? { phase: 'queued', availableAt: new Date(Date.now() + 1000 * 2 ** attempt) }
        : { ...terminal, phase: applying ? 'uncertain' : 'failed' },
    });
    return canRetry ? retry : { status: 'needs-check', action: 'noop' };
  }
}

export async function consumeDingTalkReceipt(prisma: PrismaClient, options: Options = {}) {
  const row = await prisma.dingTalkReceipt.findFirst({
    where: { availableAt: { lte: new Date() } }, orderBy: { availableAt: 'asc' },
  });
  if (!row) return false;
  const installation = await prisma.dingTalkInstallation.findUnique({ where: { id: row.installationId } });
  await processReceipt(prisma, row, installation, options, true);
  return true;
}

export async function listDingTalkReceipts(context: GraphQLContext, after?: string | null) {
  if (context.viewer?.actorKind !== 'HUMAN' || context.viewer.globalRole !== 'ADMIN') return [];
  const rows = await context.prisma.dingTalkReceipt.findMany({
    where: { phase: { not: 'completed' } },
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], take: 25,
    select: { id: true, eventId: true, phase: true, receivedAt: true, workIds: true, installationId: true },
  });
  if (!rows.length) return [];
  // The audit is committed with the created work, even if the process exits
  // before the bridge can save any further receipt data.
  const audits = await context.prisma.workAudit.findMany({
    where: { surface: 'dingtalk', sourceMessageId: { in: rows.map(row => row.id) } },
    select: { sourceMessageId: true, workId: true },
  });
  for (const row of rows) {
    row.workIds = [...new Set([...row.workIds, ...audits.filter(a => a.sourceMessageId === row.id).map(a => a.workId)])];
  }
  const issues = await context.prisma.issue.findMany({
    where: { ...buildReadableIssueWhere(context), id: { in: rows.flatMap(row => row.workIds) } },
    select: { id: true, identifier: true },
  });
  const names = new Map(issues.map(issue => [issue.id, issue.identifier]));
  return rows.map(({ workIds, ...row }) => ({
    ...row, identifiers: workIds.flatMap(id => names.get(id) ?? []),
  }));
}
