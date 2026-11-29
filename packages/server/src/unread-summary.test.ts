import type { Issue, Team, User } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { claimWork } from './claim-service.ts';
import { createIssue } from './issue-service.ts';
import { callMcpTool } from './mcp-tools.ts';
import { readUnreadDecisionsSummary, settleOvertakenNotifications } from './notification-service.ts';

loadProjectEnvironment();
const prisma = new PrismaClient();

// INV-2341: a person committed six items at once; the reminder showed three
// rows by time, two of them lease expiries, so the agent saw one of the six
// and told the person the other five were still waiting. And hundreds of
// stale "committed" rows kept the unread count in the hundreds.
describe('the unread reminder shows what a person decided (INV-2341)', () => {
  let team: Team;
  let admin: User;
  let agent: User;
  let items: Issue[];
  const asAgent = () => ({ actorId: agent.id, actorKind: 'AGENT' as const, surface: 'mcp' as const });
  const asAgentContext = () => ({
    agentScopes: ['read', 'propose', 'claim', 'report'],
    agentTeamId: team.id,
    authMode: 'agent-token' as const,
    isTrustedSystem: false,
    prisma,
    viewer: agent,
  });

  async function notify(work: Issue, type: string, createdAt: Date) {
    return prisma.notification.create({ data: { createdAt, teamId: team.id, type, userId: agent.id, workId: work.id } });
  }

  beforeEach(async () => {
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    agent = await prisma.user.create({ data: { email: 'orchestrator@agents.local', name: 'Orchestrator', actorKind: 'AGENT', ownerId: admin.id } });
    await prisma.teamMembership.create({ data: { teamId: team.id, userId: agent.id, role: 'EDITOR' } });
    const ready = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type: 'UNSTARTED' } });
    items = [];
    for (let index = 0; index < 8; index += 1) {
      items.push(await createIssue(prisma, { teamId: team.id, title: `Item ${index}`, stateId: ready.id, assigneeId: admin.id, acceptance: 'done' }));
    }
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('names all six of a batch commit first, ahead of later lease expiries', async () => {
    const base = Date.now() - 60 * 60_000;
    for (let index = 0; index < 6; index += 1) await notify(items[index]!, 'work.committed', new Date(base + index * 1_000));
    await notify(items[6]!, 'work.claim_expired', new Date(base + 30 * 60_000));
    await notify(items[7]!, 'work.claim_expired', new Date(base + 31 * 60_000));

    const summary = await readUnreadDecisionsSummary(prisma, { teamId: team.id, userId: agent.id });
    expect(summary?.count).toBe(8);
    expect(summary?.latest[0]).toMatchObject({
      count: 6,
      identifier: items[5]!.identifier,
      identifiers: items.slice(0, 6).map((item) => item.identifier).reverse(),
      type: 'work.committed',
    });
    expect(summary?.latest[1]).toMatchObject({ count: 2, type: 'work.claim_expired', identifiers: [items[7]!.identifier, items[6]!.identifier] });
    expect(summary?.latest).toHaveLength(2);
  });

  it('keeps decisions made at different times apart', async () => {
    const base = Date.now() - 5 * 60 * 60_000;
    await notify(items[0]!, 'work.committed', new Date(base));
    await notify(items[1]!, 'work.committed', new Date(base + 2 * 60 * 60_000));
    const summary = await readUnreadDecisionsSummary(prisma, { teamId: team.id, userId: agent.id });
    expect(summary?.latest.map((group) => group.identifiers)).toEqual([[items[1]!.identifier], [items[0]!.identifier]]);
  });

  it('stops counting "committed" and "lease expired" once the agent claims the work again', async () => {
    const earlier = new Date(Date.now() - 60_000);
    await notify(items[0]!, 'work.committed', earlier);
    await notify(items[0]!, 'work.claim_expired', earlier);
    await notify(items[1]!, 'work.committed', earlier);
    await claimWork(prisma, items[0]!.id, {}, asAgent());

    // Any tool call settles them before the reminder is built.
    const result = (await callMcpTool(asAgentContext(), 'work_get_context', { id: items[1]!.identifier }, false)) as {
      unread_decisions?: { count: number; latest: Array<{ identifiers: string[] }> };
    };
    expect(result.unread_decisions?.count).toBe(1);
    expect(result.unread_decisions?.latest[0]?.identifiers).toEqual([items[1]!.identifier]);
  });

  it('stops counting them once the work reaches Review, Done or Canceled, and leaves other kinds alone', async () => {
    const earlier = new Date(Date.now() - 60_000);
    await notify(items[0]!, 'work.committed', earlier);
    await notify(items[1]!, 'work.claim_expired', earlier);
    await notify(items[2]!, 'work.accepted', earlier);
    await notify(items[3]!, 'work.committed', earlier);
    for (const [item, type] of [[items[0]!, 'REVIEW'], [items[1]!, 'COMPLETED'], [items[2]!, 'COMPLETED']] as const) {
      const state = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type } });
      await prisma.issue.update({ where: { id: item.id }, data: { stateId: state.id } });
    }

    expect(await settleOvertakenNotifications(prisma)).toBe(2);
    const unread = await prisma.notification.findMany({ where: { userId: agent.id, readAt: null }, include: { work: true } });
    expect(unread.map((row) => [row.work?.identifier, row.type]).sort()).toEqual([
      [items[2]!.identifier, 'work.accepted'],
      [items[3]!.identifier, 'work.committed'],
    ].sort());
  });

  it('agent_inbox(ack_before) clears everything up to a time, and the reminder goes away', async () => {
    const earlier = new Date(Date.now() - 60_000);
    await notify(items[0]!, 'work.committed', earlier);
    await notify(items[1]!, 'work.accepted', earlier);
    const inbox = (await callMcpTool(asAgentContext(), 'agent_inbox', {}, false)) as { notifications: Array<{ created_at: string }> };
    expect(inbox.notifications).toHaveLength(2);

    const acked = (await callMcpTool(asAgentContext(), 'agent_inbox', { ack_before: inbox.notifications[0]!.created_at }, false)) as {
      acked: number;
      notifications: unknown[];
    };
    expect(acked.acked).toBe(2);
    expect(acked.notifications).toEqual([]);

    // Something decided after that time is still news.
    await notify(items[2]!, 'work.committed', new Date());
    const after = (await callMcpTool(asAgentContext(), 'work_get_context', { id: items[2]!.identifier }, false)) as { unread_decisions?: { count: number } };
    expect(after.unread_decisions?.count).toBe(1);

    await expect(callMcpTool(asAgentContext(), 'agent_inbox', { ack_before: 'yesterday' }, false)).rejects.toThrow('ISO-8601');
    await expect(callMcpTool(asAgentContext(), 'agent_inbox', { ack_before: new Date().toISOString() }, true)).rejects.toThrow('read-only');
  });
});

describe('the turn-start hook line (INV-2341)', () => {
  it('leads with a person\'s decision and names the whole batch', async () => {
    const { formatUnreadDecisionsLine } = await import('../../../scripts/involute-inbox-hook.mjs');
    const line = formatUnreadDecisionsLine([
      { type: 'work.claim_expired', work_identifier: 'INV-9', created_at: '2026-11-28T16:00:00.000Z' },
      { type: 'work.committed', work_identifier: 'INV-3', created_at: '2026-11-28T15:30:02.000Z' },
      { type: 'work.committed', work_identifier: 'INV-2', created_at: '2026-11-28T15:30:01.000Z' },
      { type: 'work.committed', work_identifier: 'INV-1', created_at: '2026-11-28T15:30:00.000Z' },
      { type: 'work.committed', work_identifier: 'INV-0', created_at: '2026-11-27T09:00:00.000Z' },
    ]);
    expect(line).toBe('Involute: 5 unread decisions (latest INV-3, INV-2, INV-1 work.committed 15:30) — read agent_inbox before stating any status.');
  });
});

describe('the hook batches like the server (INV-2341)', () => {
  it('chains rows ten minutes apart into one batch', async () => {
    const { formatUnreadDecisionsLine } = await import('../../../scripts/involute-inbox-hook.mjs');
    const line = formatUnreadDecisionsLine([
      { type: 'work.committed', work_identifier: 'INV-3', created_at: '2026-11-28T12:18:00.000Z' },
      { type: 'work.committed', work_identifier: 'INV-2', created_at: '2026-11-28T12:09:00.000Z' },
      { type: 'work.committed', work_identifier: 'INV-1', created_at: '2026-11-28T12:00:00.000Z' },
    ]);
    expect(line).toContain('latest INV-3, INV-2, INV-1 work.committed');
  });
});
