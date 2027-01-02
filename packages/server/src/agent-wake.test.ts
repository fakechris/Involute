import type { PrismaClient, Team, User } from '@prisma/client';
import { PrismaClient as PrismaClientConstructor } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { hashAgentToken } from './agent-credentials.ts';
import { WAKE_FAILURE_SHOWN_MS, parseWakeReport, recordWakeReport } from './agent-wake.ts';
import { loadAttention } from './attention-service.ts';
import { startServer, type StartedServer } from './index.ts';
import { testParentId } from './test-placement.ts';

// INV-4028: a runner that cannot wake an agent's session says so, and the
// agent's owner sees it in Needs you until a wake run succeeds.
loadProjectEnvironment();
const prisma: PrismaClient = new PrismaClientConstructor();
const AGENT_TOKEN = 'inv_agent_wake_report_test';
const REPO = 'acme/alpha';

describe('agent wake reports (INV-4028)', () => {
  let team: Team;
  let admin: User;
  let owner: User;
  let stranger: User;
  let agent: User;
  let server: StartedServer;

  beforeAll(async () => { await prisma.$connect(); });
  afterAll(async () => { await resetAndSeed(prisma); await prisma.$disconnect(); });
  beforeEach(async () => {
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    owner = await prisma.user.create({ data: { actorKind: 'HUMAN', email: 'owner@wake.test', name: 'Owner' } });
    stranger = await prisma.user.create({ data: { actorKind: 'HUMAN', email: 'stranger@wake.test', name: 'Stranger' } });
    for (const person of [owner, stranger]) await prisma.teamMembership.create({ data: { role: 'EDITOR', teamId: team.id, userId: person.id } });
    agent = await prisma.user.create({ data: { name: 'Mia', handle: 'mia', email: 'mia@wake.test', actorKind: 'AGENT', ownerId: owner.id } });
    await prisma.teamMembership.create({ data: { role: 'EDITOR', teamId: team.id, userId: agent.id } });
    await prisma.agentCredential.create({ data: { name: 'mia', scopes: ['read', 'propose', 'update', 'claim', 'report'], tokenHash: hashAgentToken(AGENT_TOKEN), teamId: team.id, userId: agent.id } });
    await testParentId(prisma, team.id, REPO);
    server = await startServer({ allowAdminFallback: true, prisma, authToken: 'unused-static-token', port: 0 });
  });
  afterEach(async () => { await server.stop(); });

  async function inbox(args: Record<string, unknown>, path = '/mcp') {
    const response = await fetch(`${server.url}${path}`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${AGENT_TOKEN}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agent_inbox', arguments: args } }),
    });
    const body = await response.json() as { error?: { message: string }; result?: { isError?: boolean; content: Array<{ text: string }> } };
    if (body.error) return { error: body.error.message };
    const text = body.result!.content[0]!.text;
    return body.result!.isError ? { error: text } : JSON.parse(text);
  }
  const unreachable = async (viewer: User) => (await loadAttention(prisma, viewer, undefined)).filter((entry) => entry.kind === 'AGENT_UNREACHABLE');
  const failing = (failures = 2) => ({ repository: REPO, wake_report: { registration: 'mia-alpha', status: 'failing', failures, reason: 'wake command exited 3' } });

  it('puts one item in the owner\'s Needs you, and takes it away when a wake run succeeds', async () => {
    expect((await inbox(failing())).wake_report).toMatchObject({ status: 'failing' });
    const [entry] = await unreachable(owner);
    expect(entry).toMatchObject({ actions: ['OPEN'], kind: 'AGENT_UNREACHABLE', workId: null });
    expect(entry!.reason).toContain('@mia');
    expect(entry!.reason).toContain(REPO);
    expect(entry!.reason).toContain('wake command exited 3');
    // An Admin sees it too; someone else on the team does not.
    expect(await unreachable(admin)).toHaveLength(1);
    expect(await unreachable(stranger)).toEqual([]);

    expect((await inbox({ repository: REPO, wake_report: { registration: 'mia-alpha', status: 'ok' } })).wake_report).toEqual({ status: 'ok' });
    expect(await unreachable(owner)).toEqual([]);
  });

  it('keeps one item for one failure streak, however often the runner reports', async () => {
    const first = await inbox(failing(2));
    const again = await inbox(failing(5));
    expect(again.wake_report.since).toBe(first.wake_report.since);
    const items = await unreachable(owner);
    expect(items).toHaveLength(1);
    expect(items[0]!.reason).toContain('5');
    expect(await prisma.agentWakeFailure.count()).toBe(1);
  });

  it('stops showing a failure the runner no longer refreshes', async () => {
    await recordWakeReport(prisma, {
      actorId: agent.id, teamId: team.id, repository: REPO,
      report: { registration: 'mia-alpha', status: 'failing', failures: 2, reason: null },
      now: new Date(Date.now() - WAKE_FAILURE_SHOWN_MS - 60_000),
    });
    expect(await unreachable(owner)).toEqual([]);
  });

  it('refuses a report without a project, before two failures, or on the read-only endpoint', async () => {
    expect((await inbox({ wake_report: { registration: 'mia-alpha', status: 'failing', failures: 2 } })).error).toContain('repository');
    expect((await inbox({ repository: REPO, wake_report: { registration: 'mia-alpha', status: 'failing', failures: 1 } })).error).toContain('2 failed wake runs');
    expect((await inbox({ repository: REPO, wake_report: { registration: 'Bad Name', status: 'ok' } })).error).toContain('registration');
    expect((await inbox(failing(), '/mcp/readonly')).error).toContain('read-only');
    expect(await prisma.agentWakeFailure.count()).toBe(0);
  });

  it('parses a report', () => {
    expect(parseWakeReport({ registration: 'a', status: 'ok' })).toEqual({ registration: 'a', status: 'ok', failures: 0, reason: null });
    expect(() => parseWakeReport('failing')).toThrow(/object/);
    expect(() => parseWakeReport({ registration: 'a', status: 'down' })).toThrow(/failing/);
  });
});
