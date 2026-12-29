import { assertCanWriteIssue } from '../access-control.js';
import { requireAuthentication, type GraphQLContext } from '../auth.js';
import { createValidationError } from '../errors.js';
import { hashIdempotencyRequest, isUniqueConstraintError } from '../idempotency.js';
import { FeishuError } from './client.js';
import { FeishuBotClient } from './bot-client.js';
import { openFeishuInstallationSecrets } from './service.js';

export interface ThreadReply {
  issueId: string;
  threadId: string;
  version: string;
  requestId: string;
  text: string;
  image?: string | null;
}

async function sender(ctx: GraphQLContext, issueId: string) {
  const viewer = requireAuthentication(ctx);
  if (ctx.authMode !== 'session' || viewer.actorKind !== 'HUMAN' || viewer.deactivatedAt) {
    throw createValidationError('Sign in to reply to a group.');
  }
  await assertCanWriteIssue(ctx.prisma, ctx, issueId);
  return viewer.id;
}

function eligible(issueId: string, userId: string) {
  return {
    issueId, groupThread: true, syncComments: true,
    installation: { status: 'ACTIVE', userLinks: { some: { userId, user: { deactivatedAt: null } } } },
  };
}

export async function threadOptions(ctx: GraphQLContext, issueId: string) {
  const actorId = await sender(ctx, issueId);
  const threads = await ctx.prisma.feishuThreadLink.findMany({
    where: eligible(issueId, actorId), orderBy: { updatedAt: 'desc' },
    select: { id: true, chatId: true, rootMessageId: true, updatedAt: true, installation: { select: { appName: true } } },
  });
  const receipts = await ctx.prisma.feishuReplyReceipt.findMany({
    where: { actorId, issueId }, orderBy: { updatedAt: 'desc' }, take: 10,
    select: { id: true, threadId: true, status: true, messageId: true, updatedAt: true },
  });
  return {
    threads: threads.map(t => ({
      id: t.id, label: [t.installation.appName, t.chatId, t.rootMessageId].join(' · '), version: t.updatedAt.toISOString(),
    })),
    receipts,
  };
}

function imageFile(value: string) {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+=*)$/.exec(value);
  if (!match || value.length > 2_800_000) throw createValidationError('Choose a PNG or JPEG under 2 MB.');
  const bytes = Buffer.from(match[2]!, 'base64');
  const magic = match[1] === 'png' ? '89504e470d0a1a0a' : 'ffd8ff';
  if (bytes.length > 2 * 1024 ** 2 || !bytes.toString('hex', 0, magic.length / 2).startsWith(magic)) {
    throw createValidationError('Invalid image.');
  }
  return new Blob([new Uint8Array(bytes)], { type: 'image/' + match[1] });
}

export async function sendThreadReply(ctx: GraphQLContext, input: ThreadReply, fetchImpl: typeof fetch = fetch) {
  const { issueId, threadId, requestId: id, version } = input;
  const actorId = await sender(ctx, issueId);
  const text = input.text.trim();
  if ((!text && !input.image) || text.length > 4000 || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
    throw createValidationError('Invalid reply.');
  }
  const image = input.image ? imageFile(input.image) : null;
  async function target() {
    const row = await ctx.prisma.feishuThreadLink.findFirst({
      where: { ...eligible(issueId, actorId), id: threadId }, include: { installation: true },
    });
    if (!row || row.updatedAt.toISOString() !== version) throw createValidationError('Select the group again.');
    return row;
  }
  const thread = await target();
  const { appId, domain } = thread.installation;
  const client = new FeishuBotClient({ appId, domain, appSecret: openFeishuInstallationSecrets(thread.installation).appSecret, fetchImpl });
  const fingerprint = hashIdempotencyRequest([actorId, issueId, threadId, version, text, input.image ?? null]);
  const db = ctx.prisma.feishuReplyReceipt;
  const where = { id };
  try {
    await db.create({ data: { id, actorId, issueId, threadId, fingerprint, status: 'pending' } });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const previous = await db.findUniqueOrThrow({ where });
    if (previous.fingerprint !== fingerprint) throw createValidationError('The reply changed. Confirm it again.');
    if (previous.status !== 'failed') return previous;
    const claimed = await db.updateMany({ where: { id, status: 'failed', updatedAt: previous.updatedAt }, data: { status: 'pending' } });
    if (!claimed.count) return db.findUniqueOrThrow({ where });
  }
  async function authorize() {
    await sender(ctx, issueId);
    const latest = await target();
    if (latest.installation.id !== thread.installation.id || latest.installation.updatedAt.getTime() !== thread.installation.updatedAt.getTime()) {
      throw createValidationError('The connected app changed.');
    }
  }
  let started = false;
  try {
    const imageKey = image ? await client.uploadReplyImage(image, authorize) : null;
    const content = imageKey ? { zh_cn: { title: '', content: [
      ...(text ? [[{ tag: 'text', text }]] : []), [{ tag: 'img', image_key: imageKey }],
    ] } } : { text };
    const reply = await client.replyMessage({
      messageId: thread.rootMessageId, replyInThread: true, msgType: imageKey ? 'post' : 'text', content,
      uuid: id, beforeSend: async () => { await authorize(); started = true; },
    });
    return await db.update({ where, data: { status: reply.messageId ? 'sent' : 'unknown', messageId: reply.messageId } });
  } catch (error) {
    // A lost HTTP response is not proof that Feishu did not publish the reply.
    // Explicit membership and permission refusals are safe to retry.
    const refused = error instanceof FeishuError && (error.code === 230002 || error.code === 99991672);
    return db.update({ where, data: { status: started && !refused ? 'unknown' : 'failed' } });
  }
}
