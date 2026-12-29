import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProjectEnvironment } from '../../prisma/env.js';
import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../../prisma/seed-helpers.js';
import { listDingTalkReceipts, receiveDingTalkMessage } from '../dingtalk/receipts.js';
import { createDingTalkDelegatedContext } from '../dingtalk/bridge-context.js';
import { consumeFeishuMessage, receiveFeishuMessage } from '../feishu/service.js';
import * as settings from '../llm-settings.js';
import { sealSecret } from '../secret-box.js';
import { testParentId } from '../test-placement.js';

loadProjectEnvironment();
const prisma = new PrismaClient();
beforeEach(async () => {
  vi.stubEnv('INVOLUTE_SECRET_KEY', 'local-test-secret');
  await resetAndSeed(prisma);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
afterAll(async () => { await resetAndSeed(prisma); await prisma.$disconnect(); });

it.each(['disabled', 'limited', 'unlinked'])('protects existing links during fallback (%s)', async (mode) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
  const team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
  const issueId = await testParentId(prisma, team.id);
  const { identifier } = await prisma.issue.findUniqueOrThrow({ where: { id: issueId } });
  const initial = await prisma.issue.count();
  const id = randomUUID();
  const sender = 'reporter';
  const chatId = 'room';
  const rootMessageId = 'root';
  const link = { userId: user.id };
  const thread = { chatId, rootMessageId, issueId, createdById: user.id };
  const linked = mode !== 'unlinked';
  const text = linked ? '现在有什么进展？' : '请创建订单查询任务';
  vi.spyOn(settings, 'resolveEffectiveLlmConfig').mockResolvedValue({
    ...settings.resolveEnvLlmConfig({ SLACK_LLM_PROVIDER: 'openai', SLACK_LLM_API_KEY: 'test' }),
    enabled: mode === 'limited',
  });
  const limit = vi.spyOn(settings, 'checkLlmExtractRateLimit').mockReturnValue({ allowed: false, retryAfterSeconds: 60 });
  const ding = await prisma.dingTalkInstallation.create({ data: { corpId: id, corpName: 'Test' } });
  const feishu = await prisma.feishuInstallation.create({ data: { appId: id, appName: 'Test', appSecretEncrypted: sealSecret('secret') } });
  await prisma.dingTalkUserLink.create({ data: { ...link, installationId: ding.id, corpId: id, openDingTalkId: sender } });
  await prisma.feishuUserLink.create({ data: { ...link, installationId: feishu.id, feishuAppId: id, feishuOpenId: sender } });
  if (linked) {
    await prisma.dingTalkThreadLink.create({ data: { ...thread, installationId: ding.id } });
    await prisma.feishuThreadLink.create({ data: { ...thread, installationId: feishu.id } });
  }
  const deliver = () => receiveDingTalkMessage(prisma, ding, {
    kind: 'message', eventId: id, chatType: 'group', chatId, messageId: 'followup', quotedMessage: { messageId: rootMessageId },
    mentionsBot: true, senderOpenDingTalkId: sender, text,
  }, {});
  const dingReply = await deliver();
  const where = { installationId: ding.id, eventId: id };
  const receipt = await prisma.dingTalkReceipt.findFirstOrThrow({ where });
  expect(receipt.phase).toBe('awaiting');
  if (!linked) {
    // Simulate exit immediately after commit, before any follow-up receipt write.
    await prisma.dingTalkReceipt.updateMany({ where, data: { workIds: [], phase: 'uncertain', availableAt: null } });
    const rows = await listDingTalkReceipts(await createDingTalkDelegatedContext(prisma, user));
    expect(rows.find(row => row.id === receipt.id)?.identifiers).toEqual(dingReply.createdIdentifiers);
    expect((await deliver()).status).toBe('duplicate');
  }
  await prisma.dingTalkReceipt.deleteMany({ where });
  const answers: string[] = [];
  const fetcher: typeof fetch = async (url, options) => {
    if (String(url).includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'tenant' });
    answers.push(String(options?.body));
    return Response.json({ code: 0, data: { message_id: 'reply' } });
  };
  await receiveFeishuMessage(prisma, {
    header: { app_id: id, event_id: id },
    event: {
      sender: { sender_id: { open_id: sender } },
      message: { message_id: 'followup', root_id: rootMessageId, chat_id: chatId, chat_type: 'group',
        message_type: 'text', content: JSON.stringify({ text }), mentions: [{ name: 'Involute' }] },
    },
  }, feishu.id);
  await consumeFeishuMessage(prisma, { fetcher });
  expect(await prisma.issue.count()).toBe(initial + (linked ? 0 : 2));
  expect(await prisma.feishuInboundEvent.findUnique({ where: { eventId: id } })).toMatchObject({ phase: 'completed' });
  expect(answers).toHaveLength(1);
  if (mode === 'limited') expect(limit).toHaveBeenCalledTimes(2);
  if (linked) {
    expect(await prisma.feishuThreadLink.findFirst({ where: { installationId: feishu.id } })).toMatchObject({ groupThread: true });
    expect(dingReply.status).toBe('already-linked');
    for (const reply of [JSON.stringify(dingReply), answers[0]!]) {
      expect(reply).toContain('新话题');
      expect(reply).not.toContain(identifier);
    }
    expect(await prisma.dingTalkThreadLink.findMany({ where: { installationId: ding.id } })).toMatchObject([{ issueId }]);
    expect(await prisma.feishuThreadLink.findMany({ where: { installationId: feishu.id } })).toMatchObject([{ issueId }]);
  }
});
