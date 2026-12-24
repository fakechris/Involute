import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadProjectEnvironment } from '../prisma/env.js';
import { seedDatabase } from '../prisma/seed-helpers.js';
import { claimReferencedUploads } from './claim-uploads.js';
import { startServer, type StartedServer } from './index.js';
import { storeUpload } from './uploads.js';

loadProjectEnvironment();

const prisma = new PrismaClient();
const TEST_AUTH_TOKEN = 'uploads-dedup-test-token';

describe('Same-team SHA-256 attachment deduplication', () => {
  const tag = `dedup-${Date.now().toString(36)}`;
  let uploadsDir: string;
  let prevUploadsDir: string | undefined;
  let server: StartedServer;
  let userAId: string;
  let userBId: string;
  let teamAId: string;
  let teamBId: string;
  let issueA1Id: string;
  let issueA2Id: string;
  let issueB1Id: string;

  beforeAll(async () => {
    await seedDatabase(prisma);
    prevUploadsDir = process.env.INVOLUTE_UPLOADS_DIR;
    uploadsDir = mkdtempSync(join(tmpdir(), 'involute-uploads-dedup-'));
    process.env.INVOLUTE_UPLOADS_DIR = uploadsDir;

    server = await startServer({
      authToken: TEST_AUTH_TOKEN,
      port: 0,
      prisma,
    });

    const userA = await prisma.user.create({
      data: { name: `User A ${tag}`, email: `${tag}-a@example.com`, globalRole: 'USER', actorKind: 'HUMAN' },
    });
    const userB = await prisma.user.create({
      data: { name: `User B ${tag}`, email: `${tag}-b@example.com`, globalRole: 'USER', actorKind: 'HUMAN' },
    });
    userAId = userA.id;
    userBId = userB.id;

    const teamA = await prisma.team.create({
      data: { key: `DA${tag.slice(-3).toUpperCase()}`, name: `Dedup A ${tag}` },
    });
    const teamB = await prisma.team.create({
      data: { key: `DB${tag.slice(-3).toUpperCase()}`, name: `Dedup B ${tag}` },
    });
    teamAId = teamA.id;
    teamBId = teamB.id;

    const stateA = await prisma.workflowState.create({
      data: { name: 'Ready', type: 'UNSTARTED', position: 0, teamId: teamAId },
    });
    const stateB = await prisma.workflowState.create({
      data: { name: 'Ready', type: 'UNSTARTED', position: 0, teamId: teamBId },
    });

    await prisma.teamMembership.createMany({
      data: [
        { teamId: teamAId, userId: userAId, role: 'EDITOR' },
        { teamId: teamBId, userId: userBId, role: 'EDITOR' },
      ],
    });

    const issueA1 = await prisma.issue.create({
      data: { identifier: `${teamA.key}-1`, title: `A1 ${tag}`, teamId: teamAId, stateId: stateA.id, commitmentStatus: 'COMMITTED' },
    });
    const issueA2 = await prisma.issue.create({
      data: { identifier: `${teamA.key}-2`, title: `A2 ${tag}`, teamId: teamAId, stateId: stateA.id, commitmentStatus: 'COMMITTED' },
    });
    const issueB1 = await prisma.issue.create({
      data: { identifier: `${teamB.key}-1`, title: `B1 ${tag}`, teamId: teamBId, stateId: stateB.id, commitmentStatus: 'COMMITTED' },
    });
    issueA1Id = issueA1.id;
    issueA2Id = issueA2.id;
    issueB1Id = issueB1.id;
  });

  afterAll(async () => {
    await server?.stop();
    await prisma.attachment.deleteMany({
      where: {
        OR: [
          { teamId: { in: [teamAId, teamBId] } },
          { issueId: { in: [issueA1Id, issueA2Id, issueB1Id] } },
          { uploaderId: { in: [userAId, userBId] } },
        ],
      },
    });
    await prisma.issue.deleteMany({ where: { id: { in: [issueA1Id, issueA2Id, issueB1Id] } } });
    await prisma.workflowState.deleteMany({ where: { teamId: { in: [teamAId, teamBId] } } });
    await prisma.teamMembership.deleteMany({ where: { teamId: { in: [teamAId, teamBId] } } });
    await prisma.team.deleteMany({ where: { id: { in: [teamAId, teamBId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userAId, userBId] } } });
    if (prevUploadsDir === undefined) {
      delete process.env.INVOLUTE_UPLOADS_DIR;
    } else {
      process.env.INVOLUTE_UPLOADS_DIR = prevUploadsDir;
    }
    rmSync(uploadsDir, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  it('deduplicates identical files across issues in the same team while isolating different teams', async () => {
    const content = `shared-spec-content-${tag}`;
    const expectedSha = createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex');

    const att1 = await storeUpload(prisma, {
      filename: 'spec-v1.md',
      mimeType: 'text/markdown',
      content,
      encoding: 'utf-8',
      uploaderId: userAId,
      issueId: issueA1Id,
    });
    const filesAfterFirst = readdirSync(uploadsDir);
    expect(att1.sha256).toBe(expectedSha);
    expect(att1.teamId).toBe(teamAId);
    expect(filesAfterFirst.length).toBe(1);

    // Same team, different issue, identical bytes -> reuses existing URL with no extra disk file
    const att2 = await storeUpload(prisma, {
      filename: 'spec-copy.md',
      mimeType: 'text/markdown',
      content,
      encoding: 'utf-8',
      uploaderId: userAId,
      issueId: issueA2Id,
    });
    expect(att2.id).not.toBe(att1.id);
    expect(att2.url).toBe(att1.url);
    expect(att2.sha256).toBe(expectedSha);
    expect(att2.teamId).toBe(teamAId);
    expect(att2.filename).toBe('spec-copy.md');
    expect(readdirSync(uploadsDir).length).toBe(1);

    // Different team, identical bytes -> stored separately (no cross-team sharing)
    const attOtherTeam = await storeUpload(prisma, {
      filename: 'spec-b.md',
      mimeType: 'text/markdown',
      content,
      encoding: 'utf-8',
      uploaderId: userBId,
      issueId: issueB1Id,
    });
    expect(attOtherTeam.url).not.toBe(att1.url);
    expect(attOtherTeam.teamId).toBe(teamBId);
    expect(readdirSync(uploadsDir).length).toBe(2);

    // Deleting att2 keeps the shared disk file intact for att1
    await storeUpload(prisma, {
      mode: 'delete',
      attachmentId: att2.id,
      issueId: issueA2Id,
      uploaderId: userAId,
    });
    expect(existsSync(join(uploadsDir, basename(att1.url)))).toBe(true);

    // Deleting att1 (last reference) removes the disk file
    await storeUpload(prisma, {
      mode: 'delete',
      attachmentId: att1.id,
      issueId: issueA1Id,
      uploaderId: userAId,
    });
    expect(existsSync(join(uploadsDir, basename(att1.url)))).toBe(false);
    expect(existsSync(join(uploadsDir, basename(attOtherTeam.url)))).toBe(true);
  });

  it('uses copy-on-write when overwriting or appending a shared attachment', async () => {
    const baseText = `cow-base-${tag}`;
    const a1 = await storeUpload(prisma, {
      filename: 'notes.txt',
      mimeType: 'text/plain',
      content: baseText,
      encoding: 'utf-8',
      uploaderId: userAId,
      issueId: issueA1Id,
    });
    const a2 = await storeUpload(prisma, {
      filename: 'notes.txt',
      mimeType: 'text/plain',
      content: baseText,
      encoding: 'utf-8',
      uploaderId: userAId,
      issueId: issueA2Id,
    });
    expect(a2.url).toBe(a1.url);

    // Appending on a2 must not mutate a1's backing file
    const a2Updated = await storeUpload(prisma, {
      mode: 'append',
      attachmentId: a2.id,
      issueId: issueA2Id,
      content: '\nappended-line',
      encoding: 'utf-8',
      uploaderId: userAId,
    });
    expect(a2Updated.url).not.toBe(a1.url);
    expect(readFileSync(join(uploadsDir, basename(a1.url)), 'utf8')).toBe(baseText);
    expect(readFileSync(join(uploadsDir, basename(a2Updated.url)), 'utf8')).toBe(`${baseText}\nappended-line`);
  });

  it('backfills teamId on claimed standalone uploads so later same-team uploads deduplicate', async () => {
    const body = `standalone-image-bytes-${tag}`;
    const standalone = await storeUpload(prisma, {
      filename: 'diagram.txt',
      mimeType: 'text/plain',
      content: body,
      encoding: 'utf-8',
      uploaderId: userAId,
    });
    expect(standalone.teamId).toBeNull();

    const claimed = await claimReferencedUploads(
      prisma,
      { actorId: userAId, actorKind: 'HUMAN' },
      issueA1Id,
      `See [diagram](${standalone.url})`,
    );
    expect(claimed).toBe(1);

    const refreshed = await prisma.attachment.findUniqueOrThrow({ where: { id: standalone.id } });
    expect(refreshed.teamId).toBe(teamAId);

    const second = await storeUpload(prisma, {
      filename: 'diagram-copy.txt',
      mimeType: 'text/plain',
      content: body,
      encoding: 'utf-8',
      uploaderId: userAId,
      issueId: issueA2Id,
    });
    expect(second.url).toBe(standalone.url);

    // Download endpoint still serves the shared URL
    const res = await fetch(`http://127.0.0.1:${server.port}${second.url}`, {
      headers: { authorization: `Bearer ${TEST_AUTH_TOKEN}`, connection: 'close' },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(body);
  });
});
