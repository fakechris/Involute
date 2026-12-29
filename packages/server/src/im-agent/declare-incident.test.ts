import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { loadProjectEnvironment } from '../../prisma/env.js';
import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../../prisma/seed-helpers.js';
import { createDingTalkDelegatedContext } from '../dingtalk/bridge-context.js';
import { createWorkFromDingTalk, handleDingTalkBridgeCardAction } from '../dingtalk/bridge-service.js';
import { FeishuBotClient } from '../feishu/bot-client.js';
import { createWorkFromFeishu, handleFeishuCardAction, resolveFeishuPrincipal } from '../feishu/service.js';
import { testParentId } from '../test-placement.js';

loadProjectEnvironment();
const prisma = new PrismaClient();
beforeEach(async () => { await resetAndSeed(prisma); });
afterAll(async () => { await resetAndSeed(prisma); await prisma.$disconnect(); });

it.each(['feishu', 'dingtalk'])('declares one investigation and links the thread on %s', async (channel) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
  const team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
  const parentId = await testParentId(prisma, team.id);
  const input = {
    teamId: team.id, title: 'Checkout unavailable', description: 'All orders fail.',
    isIncident: true, severity: 'SEV2', parentId, chatId: 'room', rootMessageId: 'thread',
  };
  const id = randomUUID();
  const created = await (async () => {
    if (channel === 'feishu') {
      const installation = await prisma.feishuInstallation.create({ data: { appId: id, appName: 'Test' } });
      await prisma.feishuUserLink.create({ data: { installationId: installation.id, userId: user.id, feishuAppId: id, feishuOpenId: 'reporter' } });
      const principal = await resolveFeishuPrincipal(prisma, id, 'reporter');
      const client = new FeishuBotClient({ appId: id, appSecret: 'unused' });
      const result = await createWorkFromFeishu(prisma, principal!, client, { ...input, messageId: 'message' });
      await prisma.issue.update({ where: { id: result.issue.id }, data: { assigneeId: null } });
      const replay = await createWorkFromFeishu(prisma, principal!, client, { ...input, messageId: 'message' });
      expect(replay.assigneeName).toBeNull();
      const reply = await handleFeishuCardAction(prisma, { open_id: 'reporter', action: { value: {
        action: 'feishu_set_priority', installationId: installation.id, issueId: result.issue.id, priority: 2,
      } } });
      expect(JSON.stringify(reply.card)).toContain('Incident');
      expect(await prisma.feishuThreadLink.count({ where: { issueId: result.issue.id } })).toBe(1);
      return result;
    }
    const installation = await prisma.dingTalkInstallation.create({ data: { corpId: id, corpName: 'Test' } });
    const link = await prisma.dingTalkUserLink.create({ data: { installationId: installation.id, userId: user.id, corpId: id, openDingTalkId: 'reporter' } });
    const context = await createDingTalkDelegatedContext(prisma, user);
    const result = await createWorkFromDingTalk(prisma, { user, installation, link, context }, {
      ...input, isBug: false, priority: null, stepsToReproduce: null, labelIds: [], attachments: [],
    });
    const reply = await handleDingTalkBridgeCardAction(prisma, installation, {
      kind: 'card_action', operatorOpenDingTalkId: 'reporter', action: 'dingtalk_set_priority', issueId: result.issue.id, priority: 2,
    });
    expect(JSON.stringify(reply)).toContain('Incident');
    expect(await prisma.dingTalkThreadLink.count({ where: { issueId: result.issue.id } })).toBe(1);
    return result;
  })();
  expect(created.issue).toMatchObject({ commitmentStatus: 'COMMITTED', assigneeId: user.id, severity: 'SEV2', parentId });
  const work = await prisma.issue.findUniqueOrThrow({ where: { id: created.issue.id }, include: { state: true, labels: true } });
  expect(work.state.type).toBe('STARTED');
  expect(work.labels.map((label) => label.name.toLowerCase())).toContain('incident');
  expect(await prisma.eventOutbox.count({ where: { type: 'incident.declared' } })).toBe(1);
});
