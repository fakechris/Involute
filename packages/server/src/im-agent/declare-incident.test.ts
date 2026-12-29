import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { loadProjectEnvironment } from '../../prisma/env.js';
import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../../prisma/seed-helpers.js';
import { createDingTalkDelegatedContext } from '../dingtalk/bridge-context.js';
import { createWorkFromDingTalk, handleDingTalkBridgeCardAction, recordDingTalkThreadCard } from '../dingtalk/bridge-service.js';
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
      const click = (patch = {}) => handleFeishuCardAction(prisma, { open_id: 'reporter', action: { value: {
        action: 'feishu_set_priority', installationId: installation.id, issueId: result.issue.id,
        priority: 2, expectedRevision: result.issue.revision, ...patch,
      } } }, installation.id);
      expect((await click({ expectedRevision: undefined })).toast?.type).toBe('error');
      expect((await click({ installationId: randomUUID() })).toast?.type).toBe('error');
      const reply = await click();
      const staleCancel = await click({ action: 'feishu_cancel_linked_work' });
      expect(staleCancel.toast).toMatchObject({ type: 'error', content: expect.stringContaining('已过期') });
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
    const binding = {
      kind: 'card_bound' as const, issueId: result.issue.id, chatId: input.chatId, rootMessageId: input.rootMessageId,
      expectedRevision: result.issue.revision, cardBizId: 'card', cardSurfaceId: result.cardSurfaceId!,
    };
    const bind = (patch = {}) => recordDingTalkThreadCard(prisma, installation, { ...binding, ...patch });
    expect((await bind({ issueId: parentId })).updated).toBe(0);
    expect((await bind({ cardSurfaceId: 'other' })).updated).toBe(0);
    expect((await bind({ expectedRevision: 99 })).updated).toBe(0);
    expect((await bind()).updated).toBe(1);
    expect((await bind({ cardBizId: 'different' })).updated).toBe(0);
    const event = {
      kind: 'card_action' as const, eventId: randomUUID(), chatId: input.chatId,
      surfaceId: binding.cardSurfaceId, cardBizId: binding.cardBizId, expectedRevision: result.issue.revision,
      operatorOpenDingTalkId: 'reporter', action: 'dingtalk_set_priority', issueId: result.issue.id, priority: 2,
    };
    const click = (patch = {}) => handleDingTalkBridgeCardAction(prisma, installation, { ...event, ...patch });
    for (const patch of [{ issueId: parentId }, { chatId: 'other' }, { surfaceId: 'other' }, { cardBizId: 'other' },
      { operatorOpenDingTalkId: 'unbound' }, { expectedRevision: result.issue.revision + 1 }]) {
      expect((await click(patch)).status).not.toBe('priority-updated');
    }
    const outsider = await prisma.user.create({ data: { name: 'Outside', email: 'outside@example.test' } });
    await prisma.dingTalkUserLink.create({ data: { installationId: installation.id, userId: outsider.id, corpId: id, openDingTalkId: 'outside' } });
    expect((await click({ operatorOpenDingTalkId: 'outside' })).status).toBe('forbidden-card-action');
    expect((await click({ eventId: '' })).status).toBe('invalid-card-action');
    expect((await handleDingTalkBridgeCardAction(prisma, { ...installation, allowedChatIds: ['elsewhere'] }, event)).status).toBe('invalid-card-action');
    const replies = await Promise.all([click(), click()]);
    expect(replies.filter((reply) => reply.status === 'priority-updated')).toHaveLength(1);
    expect(JSON.stringify(replies)).toContain('Incident');
    expect((await click({ eventId: randomUUID(), priority: 4 })).status).not.toBe('priority-updated');
    expect((await prisma.issue.findUniqueOrThrow({ where: { id: result.issue.id } })).priority).toBe(2);
    expect(await prisma.dingTalkThreadLink.count({ where: { issueId: result.issue.id } })).toBe(1);
    return result;
  })();
  expect(created.issue).toMatchObject({ commitmentStatus: 'COMMITTED', assigneeId: user.id, severity: 'SEV2', parentId });
  const work = await prisma.issue.findUniqueOrThrow({ where: { id: created.issue.id }, include: { state: true, labels: true } });
  expect(work.state.type).toBe('STARTED');
  expect(work.labels.map((label) => label.name.toLowerCase())).toContain('incident');
  expect(await prisma.eventOutbox.count({ where: { type: 'incident.declared' } })).toBe(1);
  if (channel === 'feishu') {
    const installation = await prisma.feishuInstallation.findUniqueOrThrow({ where: { appId: id } });
    const currentCancel = await handleFeishuCardAction(prisma, { open_id: 'reporter', action: { value: {
      action: 'feishu_cancel_linked_work', installationId: installation.id, issueId: work.id, expectedRevision: work.revision,
    } } }, installation.id);
    expect(currentCancel.toast?.type).toBe('success');
    expect(JSON.stringify(currentCancel.card)).toContain('Canceled');
    expect(await prisma.issue.findUniqueOrThrow({ where: { id: work.id }, include: { state: true } }))
      .toMatchObject({ state: { type: 'CANCELED' } });
  }
});

it.each([true, false])('consumes only the bound DingTalk decision for a bug=%s', async (isBug) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
  const team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
  const parentId = await testParentId(prisma, team.id);
  const corpId = randomUUID();
  const installation = await prisma.dingTalkInstallation.create({ data: { corpId, corpName: 'Test' } });
  const link = await prisma.dingTalkUserLink.create({ data: { installationId: installation.id, userId: user.id, corpId, openDingTalkId: 'reporter' } });
  const context = await createDingTalkDelegatedContext(prisma, user);
  const eventId = randomUUID();
  const originalCard = randomUUID();
  for (const rootMessageId of ['first', 'second']) {
    const { issue, cardSurfaceId } = await createWorkFromDingTalk(prisma, { user, installation, link, context }, {
      teamId: team.id, title: 'Cannot submit ' + rootMessageId, description: 'Submit fails', parentId,
      chatId: 'room', rootMessageId, isBug, priority: 2, stepsToReproduce: 'Click Submit', labelIds: [], attachments: [],
    });
    const ids = { issueId: issue.id, chatId: 'room', expectedRevision: issue.revision, cardBizId: rootMessageId === 'first' ? originalCard : randomUUID() };
    const bind = (cardBizId: string) => recordDingTalkThreadCard(prisma, installation, {
      ...ids, cardBizId, kind: 'card_bound', rootMessageId, cardSurfaceId: cardSurfaceId!,
    });
    if (rootMessageId === 'second') expect((await bind(originalCard)).updated).toBe(0);
    const bindings = await Promise.all([bind(ids.cardBizId), bind(ids.cardBizId)]);
    expect(bindings.map((entry) => entry.updated).sort()).toEqual([0, 1]);
    const click = (id: string) => handleDingTalkBridgeCardAction(prisma, installation, {
      ...ids, kind: 'card_action', surfaceId: cardSurfaceId!, eventId: id,
      action: 'dingtalk_cancel_linked_work', operatorOpenDingTalkId: 'reporter',
    });
    if (rootMessageId === 'second') expect((await click(eventId)).status).toBe('duplicate');
    expect((await click(rootMessageId === 'first' ? eventId : randomUUID())).status).toBe(isBug ? 'work-canceled' : 'work-declined');
    expect((await click(randomUUID())).status).toBe('stale-card');
    const after = await prisma.issue.findUniqueOrThrow({ where: { id: issue.id }, include: { state: true } });
    expect(isBug ? after.state.type : after.commitmentStatus).toBe(isBug ? 'CANCELED' : 'REJECTED');
  }
});

it.each([true, false])('distinguishes Feishu cancel from decline for a bug=%s', async (isBug) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
  const team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
  const parentId = await testParentId(prisma, team.id);
  const appId = randomUUID();
  const installation = await prisma.feishuInstallation.create({ data: { appId, appName: 'Test' } });
  await prisma.feishuUserLink.create({ data: {
    installationId: installation.id, userId: user.id, feishuAppId: appId, feishuOpenId: 'reporter',
  } });
  const principal = await resolveFeishuPrincipal(prisma, appId, 'reporter');
  const client = new FeishuBotClient({ appId, appSecret: 'unused' });
  const { issue } = await createWorkFromFeishu(prisma, principal!, client, {
    teamId: team.id, title: 'Cannot submit', description: 'Submit fails', parentId,
    chatId: 'room', rootMessageId: 'thread', messageId: 'message', isBug, priority: 2, stepsToReproduce: 'Click Submit',
  });
  const click = () => handleFeishuCardAction(prisma, {
    header: { app_id: appId }, event: { operator: { open_id: 'reporter' }, action: { value: {
      action: 'feishu_cancel_linked_work', installationId: installation.id, issueId: issue.id, expectedRevision: issue.revision,
    } } },
  }, installation.id);
  const reply = await click();
  expect(reply.toast?.type).toBe('success');
  expect(JSON.stringify(reply.card)).toContain(isBug ? 'Canceled' : 'Declined');
  expect(JSON.stringify(reply.card)).toContain(isBug ? '该工单已取消。' : '该候选已拒绝。');
  expect(JSON.stringify(reply.card)).not.toContain(isBug ? '拒绝' : '取消');
  expect(JSON.stringify(reply.card)).not.toContain('feishu_cancel_linked_work');
  expect((await click()).toast?.type).toBe('error');
  const after = await prisma.issue.findUniqueOrThrow({ where: { id: issue.id }, include: { state: true } });
  expect(isBug ? after.state.type : after.commitmentStatus).toBe(isBug ? 'CANCELED' : 'REJECTED');
});
