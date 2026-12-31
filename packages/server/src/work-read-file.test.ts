import type { PrismaClient, Team, User } from '@prisma/client';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PrismaClient as PrismaClientConstructor } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, seedDatabase } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { startServer, type StartedServer } from './index.ts';
import { hashAgentToken } from './agent-credentials.ts';
import { testParentId } from './test-placement.ts';
import { listMcpTools } from './mcp-tools.ts';
import { storeUpload } from './uploads.ts';

loadProjectEnvironment();

const prisma: PrismaClient = new PrismaClientConstructor();
const AGENT_TOKEN = 'inv_agent_read_file_test';
let server: StartedServer;

describe('work_read_file (INV-3979)', () => {
  let team: Team;
  let human: User;
  let agent: User;

  let uploadsDir: string;
  beforeAll(async () => {
    await prisma.$connect();
    // Files land in a scratch directory, not the repository's uploads/.
    uploadsDir = await mkdtemp(join(tmpdir(), 'involute-attach-test-'));
    process.env.INVOLUTE_UPLOADS_DIR = uploadsDir;
  });
  afterAll(async () => {
    delete process.env.INVOLUTE_UPLOADS_DIR;
    await rm(uploadsDir, { force: true, recursive: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await prisma.attachment.deleteMany();
    await prisma.comment.deleteMany();
    await prisma.issue.deleteMany();
    await prisma.workflowState.deleteMany();
    await prisma.team.deleteMany();
    await prisma.actorAudit.deleteMany();
    await prisma.user.deleteMany();
    await seedDatabase(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    human = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    agent = await prisma.user.create({ data: { name: 'Researcher', email: 'researcher@agents.local', actorKind: 'AGENT', ownerId: human.id } });
    await prisma.teamMembership.create({ data: { role: 'EDITOR', teamId: team.id, userId: agent.id } });
    await prisma.agentCredential.create({ data: { name: 'researcher', scopes: ['read'], tokenHash: hashAgentToken(AGENT_TOKEN), teamId: team.id, userId: agent.id } });
    server = await startServer({ allowAdminFallback: true, prisma, authToken: 'unused-static-token', port: 0, uploadsDir });
  });
  afterEach(async () => { await server.stop(); });

  async function read(args: Record<string, unknown>, grouped = false) {
    const params = grouped
      ? { name: 'work_attach_file', arguments: { action: 'read', ...args } }
      : { name: 'work_read_file', arguments: args };
    const response = await fetch(server.url + (grouped ? '/mcp' : '/mcp/readonly'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + AGENT_TOKEN },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
    });
    const body = await response.json() as { error?: { message: string }; result?: { content: Array<{ text: string }> } };
    if (body.error) throw new Error(body.error.message);
    const [first, image] = body.result!.content;
    return { ...JSON.parse(first!.text), image };
  }

  async function fixture(filename: string, bytes: Buffer) {
    const work_id = await testParentId(prisma, team.id);
    const file = await storeUpload(prisma, {
      issueId: work_id, uploaderId: human.id, filename, content: bytes.toString('base64'), encoding: 'base64',
    });
    return { work_id, attachment_id: file.id };
  }

  it('exposes only the read action on the read-only endpoint and rejects private work outside the team', async () => {
    const tools = listMcpTools(true);
    expect(tools.find(tool => tool.name === 'work_read_file')?.annotations.readOnlyHint).toBe(true);
    expect(tools.some(tool => tool.name === 'work_attach_file')).toBe(false);
    const secret = await prisma.team.create({ data: { key: 'SEC', name: 'Secret', visibility: 'PRIVATE' } });
    await prisma.workflowState.create({ data: { name: 'Ready', type: 'UNSTARTED', position: 0, teamId: secret.id } });
    const work_id = await testParentId(prisma, secret.id, 'secret/repo');
    const file = await storeUpload(prisma, {
      issueId: work_id, uploaderId: human.id, filename: 'private.txt', content: 'secret', encoding: 'utf-8',
    });
    await expect(read({ work_id })).rejects.toThrow();
    await expect(read({ work_id, attachment_id: file.id }, true)).rejects.toThrow();
  });

  it('lists and reads UTF-8 with a read-only credential, preserving split characters', async () => {
    const args = await fixture('handoff.md', Buffer.from('ab交接'));
    expect((await read({ work_id: args.work_id })).attachments).toMatchObject([{ id: args.attachment_id }]);
    const first = await read({ ...args, limit: 4 });
    expect(first).toMatchObject({ content: 'ab', next_offset: 2 });
    expect(await read({ ...args, offset: first.next_offset }, true)).toMatchObject({ content: '交接', next_offset: null });
  });

  it('reads comment files from disk beyond the search index limit', async () => {
    const work_id = await testParentId(prisma, team.id);
    const comment = await prisma.comment.create({ data: { issueId: work_id, userId: human.id, body: 'See log' } });
    const file = await storeUpload(prisma, {
      commentId: comment.id, uploaderId: human.id, filename: 'long.log', content: 'a'.repeat(100000) + 'end', encoding: 'utf-8',
    });
    expect(await read({ work_id, attachment_id: file.id, offset: 100000 })).toMatchObject({ content: 'end', next_offset: null });
  });

  it('returns native image content on both endpoints without duplicating the image in text', async () => {
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
    const args = await fixture('pixel.png', bytes);
    for (const grouped of [true, false]) {
      const result = await read(args, grouped);
      expect(result.image).toEqual({ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') });
      expect(result.content).toBeUndefined();
    }
  });

  it('reassembles binary chunks and rejects invalid ranges and unrelated work', async () => {
    const bytes = Buffer.from([0, 255, 13, 1, 2]);
    const args = await fixture('file.pdf', bytes);
    const first = await read({ ...args, limit: 2, format: 'base64' });
    const last = await read({ ...args, offset: first.next_offset });
    expect(last.next_offset).toBeNull();
    expect(Buffer.concat([first, last].map(part => Buffer.from(part.content, 'base64')))).toEqual(bytes);
    for (const invalid of [{ offset: -1 }, { offset: 6 }, { limit: 65537 }, { limit: 0 }]) {
      await expect(read({ ...args, ...invalid })).rejects.toThrow();
    }
    const other = await testParentId(prisma, team.id, 'other/repo');
    await expect(read({ ...args, work_id: other })).rejects.toThrow(/unavailable/);
    await prisma.attachment.update({ where: { id: args.attachment_id }, data: { url: '/uploads/../secret' } });
    await expect(read(args)).rejects.toThrow(/unavailable/);
  });
});
