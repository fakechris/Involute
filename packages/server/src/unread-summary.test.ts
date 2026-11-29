import type { Issue, Team, User } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { claimWork } from './claim-service.ts';
import { createIssue } from './issue-service.ts';
import { callMcpTool } from './mcp-tools.ts';
import { readUnreadDecisionsSummary, settleOvertakenNotifications } from './notification-service.ts';
import { testParentId } from './test-placement.ts';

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

// INV-2358: the turn-start hook read the 50 newest raw notifications on
// /mcp/readonly, so 50 newer lease notices hid 6 earlier commits entirely and
// the count stopped at 50. It now reads the server's summary.
describe('the turn-start hook reads the server summary (INV-2358)', () => {
  let team: Team;
  let agent: User;
  let items: Issue[];
  const context = () => ({
    agentScopes: ['read'],
    agentTeamId: team.id,
    authMode: 'agent-token' as const,
    isTrustedSystem: false,
    prisma,
    viewer: agent,
  });

  beforeEach(async () => {
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    agent = await prisma.user.create({ data: { email: 'hooked@agents.local', name: 'Hooked', actorKind: 'AGENT', ownerId: admin.id } });
    await prisma.teamMembership.create({ data: { teamId: team.id, userId: agent.id, role: 'EDITOR' } });
    const ready = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type: 'UNSTARTED' } });
    items = [];
    for (let index = 0; index < 8; index += 1) {
      items.push(await createIssue(prisma, { teamId: team.id, title: `Hooked ${index}`, stateId: ready.id, assigneeId: admin.id, acceptance: 'done' }));
    }
    const base = Date.now() - 2 * 60 * 60_000;
    const rows = [
      ...items.slice(0, 6).map((item, index) => ({ createdAt: new Date(base + index * 1_000), type: 'work.committed', workId: item.id })),
      ...Array.from({ length: 50 }, (_, index) => ({ createdAt: new Date(base + 60 * 60_000 + index * 1_000), type: 'work.claim_expired', workId: items[6 + (index % 2)]!.id })),
    ];
    await prisma.notification.createMany({ data: rows.map((row) => ({ ...row, teamId: team.id, userId: agent.id })) });
  });

  // The hook's fetch, answered by the read-only MCP tool itself.
  const fetchImpl = async (_url: string, init: { body: string }) => {
    const { params } = JSON.parse(init.body) as { params: { arguments: Record<string, unknown> } };
    const result = await callMcpTool(context(), 'agent_inbox', params.arguments, true);
    return { ok: true, json: async () => ({ result: { content: [{ text: JSON.stringify(result) }] } }) };
  };
  const hookEnv = { INVOLUTE_MCP_URL: 'http://involute.test/mcp', INVOLUTE_AGENT_TOKEN: 'unused' };

  it('agent_inbox on /mcp/readonly carries the full count and the six commits first', async () => {
    const inbox = (await callMcpTool(context(), 'agent_inbox', { first: 50 }, true)) as {
      notifications: unknown[];
      unread_summary: { count: number; latest: Array<{ type: string; identifiers: string[] }> };
    };
    expect(inbox.notifications).toHaveLength(50);
    expect(inbox.unread_summary.count).toBe(56);
    expect(inbox.unread_summary.latest[0]).toMatchObject({ type: 'work.committed', identifiers: items.slice(0, 6).map((item) => item.identifier).reverse() });
  });

  it('the hook names the six commits and counts 56, not 50', async () => {
    const { runInvoluteInboxHook } = await import('../../../scripts/involute-inbox-hook.mjs');
    const out = await runInvoluteInboxHook({ env: hookEnv, fetchImpl, format: 'text', repository: null });
    const names = items.slice(0, 6).map((item) => item.identifier).reverse().join(', ');
    expect(out).toContain(`Involute: 56 unread decisions (latest ${names} work.committed`);
  });

  it('a repository Involute does not track falls back to the whole inbox; a tracked one is scoped', async () => {
    const { runInvoluteInboxHook } = await import('../../../scripts/involute-inbox-hook.mjs');
    expect(await runInvoluteInboxHook({ env: hookEnv, fetchImpl, format: 'text', repository: 'someone/untracked' })).toContain('56 unread decisions');

    // The seeded project's repository is tracked, and none of these items is in it: silent.
    await testParentId(prisma, team.id, 'fakechris/Involute');
    expect(await runInvoluteInboxHook({ env: hookEnv, fetchImpl, format: 'text', repository: 'fakechris/Involute' })).toBe('');
  });
});
