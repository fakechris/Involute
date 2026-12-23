import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateBundlePayload, type InvoluteBundlePayload } from '@turnkeyai/involute-shared/bundle-format';
import { PrismaClient } from '@prisma/client';
import { loadProjectEnvironment } from '../prisma/env.js';
import { seedDatabase } from '../prisma/seed-helpers.js';
import { startServer, type StartedServer } from './index.js';

loadProjectEnvironment();

const prisma = new PrismaClient();

const TEST_AUTH_TOKEN = 'bundle-export-test-token';

describe('Bundle Export API (/api/bundle/export & /uploads/*)', () => {
  let server: StartedServer;
  let baseUrl: string;
  let uploadsDir: string;
  let projectIdentifier: string;
  let projectId: string;
  let milestoneId: string;
  let issueAId: string;
  let issueBId: string;
  let teamId: string;
  let readyStateId: string;
  let userId: string;
  let attachmentUrl: string;
  let attachmentSha256: string;

  beforeAll(async () => {
    await seedDatabase(prisma);
    uploadsDir = mkdtempSync(join(tmpdir(), 'involute-bundle-export-uploads-'));

    server = await startServer({
      authToken: TEST_AUTH_TOKEN,
      port: 0,
      prisma,
      uploadsDir,
    });
    baseUrl = `http://127.0.0.1:${server.port}`;

    const team = await prisma.team.findFirstOrThrow({
      include: { states: true },
    });
    teamId = team.id;
    readyStateId = team.states.find((s) => s.type === 'UNSTARTED')?.id ?? team.states[0]!.id;
    await prisma.issue.deleteMany({ where: { identifier: { in: ['EXP-1', 'EXP-2', 'EXP-3', 'EXP-4'] } } });

    const user = await prisma.user.findFirstOrThrow();
    userId = user.id;

    // Build a deterministic PROJECT -> MILESTONE -> ISSUE_A & ISSUE_B subtree
    const project = await prisma.issue.create({
      data: {
        identifier: 'EXP-1',
        title: 'Export Root Project',
        description: 'Root project description',
        kind: 'PROJECT',
        commitmentStatus: 'COMMITTED',
        teamId,
        stateId: readyStateId,
        assigneeId: userId,
        repository: 'org/export-demo',
        alias: 'EXP',
        outcome: 'Full lossless export',
        scope: 'Subtree scope',
        acceptance: 'All entities match DB 100%',
      },
    });
    projectId = project.id;
    projectIdentifier = project.identifier;

    const milestone = await prisma.issue.create({
      data: {
        identifier: 'EXP-2',
        title: 'Milestone 1',
        kind: 'MILESTONE',
        commitmentStatus: 'COMMITTED',
        teamId,
        stateId: readyStateId,
        parentId: project.id,
      },
    });
    milestoneId = milestone.id;

    const issueA = await prisma.issue.create({
      data: {
        identifier: 'EXP-3',
        title: 'Issue A with custom fields',
        description: 'See ![shot](/uploads/exp-proof.png)',
        kind: 'ISSUE',
        commitmentStatus: 'COMMITTED',
        teamId,
        stateId: readyStateId,
        parentId: milestone.id,
        attributes: { related_work: 'EXP-4', owner_ref: userId },
      },
    });
    issueAId = issueA.id;

    const issueB = await prisma.issue.create({
      data: {
        identifier: 'EXP-4',
        title: 'Issue B blocked by A',
        kind: 'ISSUE',
        commitmentStatus: 'COMMITTED',
        teamId,
        stateId: readyStateId,
        parentId: milestone.id,
      },
    });
    issueBId = issueB.id;

    // Links: CONTAINS + BLOCKS + DERIVED_FROM
    await prisma.workLink.createMany({
      data: [
        { fromId: project.id, toId: milestone.id, type: 'CONTAINS' },
        { fromId: milestone.id, toId: issueA.id, type: 'CONTAINS' },
        { fromId: milestone.id, toId: issueB.id, type: 'CONTAINS' },
        { fromId: issueA.id, toId: issueB.id, type: 'BLOCKS' },
        { fromId: issueB.id, toId: issueA.id, type: 'DERIVED_FROM' },
      ],
    });

    // FieldDefinitions including WORK_REF and USER_REF
    await prisma.fieldDefinition.createMany({
      data: [
        {
          scope: 'PROJECT',
          scopeId: project.id,
          key: 'related_work',
          label: 'Related Work',
          type: 'WORK_REF',
          appliesTo: { kinds: ['ISSUE'], types: 'any' },
        },
        {
          scope: 'PROJECT',
          scopeId: project.id,
          key: 'owner_ref',
          label: 'Owner Ref',
          type: 'USER_REF',
          appliesTo: { kinds: ['ISSUE'], types: 'any' },
        },
      ],
    });

    // Comment + threaded reply
    const rootComment = await prisma.comment.create({
      data: {
        issueId: issueA.id,
        userId,
        body: 'Root comment on Issue A',
      },
    });
    await prisma.comment.create({
      data: {
        issueId: issueA.id,
        userId,
        parentCommentId: rootComment.id,
        body: 'Threaded reply on Issue A',
      },
    });

    // Attachment on disk + DB row
    const fileContent = Buffer.from('fake-png-binary-content-for-bundle-export');
    attachmentSha256 = createHash('sha256').update(fileContent).digest('hex');
    writeFileSync(join(uploadsDir, 'exp-proof.png'), fileContent);
    attachmentUrl = '/uploads/exp-proof.png';

    await prisma.attachment.create({
      data: {
        filename: 'proof.png',
        mimeType: 'image/png',
        size: fileContent.length,
        url: attachmentUrl,
        issueId: issueA.id,
        uploaderId: userId,
      },
    });

    // WorkRun + WorkEvidence for --include-runs test
    const run = await prisma.workRun.create({
      data: {
        publicId: 'RUN-EXP-1',
        workId: issueA.id,
        actorId: userId,
        status: 'COMPLETED',
        summary: 'Verified export run',
      },
    });
    await prisma.workEvidence.create({
      data: {
        workId: issueA.id,
        runId: run.id,
        actorId: userId,
        kind: 'TEST',
        url: 'https://example.com/ci/1',
        summary: 'All tests passed',
      },
    });
  });

  afterAll(async () => {
    await server?.stop();
    await prisma.$disconnect();
    if (uploadsDir) rmSync(uploadsDir, { recursive: true, force: true });
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await fetch(`${baseUrl}/api/bundle/export?root=${projectIdentifier}`);
    expect(res.status).toBe(401);
  });

  it('exports the full deterministic subtree with links, comment threads, fields, attachments, and optional runs', async () => {
    const res = await fetch(
      `${baseUrl}/api/bundle/export?root=${projectIdentifier}&includeRuns=true`,
      { headers: { authorization: `Bearer ${TEST_AUTH_TOKEN}` } },
    );
    expect(res.status).toBe(200);
    const payload = (await res.json()) as InvoluteBundlePayload;

    expect(validateBundlePayload(payload)).toEqual({ valid: true, errors: [] });
    expect(payload.manifest.scope).toMatchObject({
      kind: 'subtree',
      rootId: projectId,
      rootIdentifier: projectIdentifier,
    });
    expect(payload.issues.map((i) => i.identifier).sort()).toEqual(['EXP-1', 'EXP-2', 'EXP-3', 'EXP-4']);
    expect(payload.links).toHaveLength(5);
    expect(payload.links.some((l) => l.type === 'BLOCKS' && l.fromId === issueAId && l.toId === issueBId)).toBe(true);
    expect(payload.links.some((l) => l.type === 'DERIVED_FROM')).toBe(true);

    // Comment reply tree preserved
    expect(payload.comments).toHaveLength(2);
    const reply = payload.comments.find((c) => c.parentCommentId !== null);
    expect(reply?.body).toBe('Threaded reply on Issue A');

    // WORK_REF and USER_REF field definitions preserved
    expect(payload.fieldDefinitions.some((fd) => fd.key === 'related_work' && fd.type === 'WORK_REF')).toBe(true);
    expect(payload.fieldDefinitions.some((fd) => fd.key === 'owner_ref' && fd.type === 'USER_REF')).toBe(true);

    // Attachment metadata + sha256 + same-token download symmetry
    expect(payload.attachments).toHaveLength(1);
    const att = payload.attachments[0]!;
    expect(att.sha256).toBe(attachmentSha256);
    expect(att.originalUrl).toBe(attachmentUrl);

    const downloadRes = await fetch(`${baseUrl}${att.originalUrl}`, {
      headers: { authorization: `Bearer ${TEST_AUTH_TOKEN}` },
    });
    expect(downloadRes.status).toBe(200);
    const downloadedBytes = Buffer.from(await downloadRes.arrayBuffer());
    expect(createHash('sha256').update(downloadedBytes).digest('hex')).toBe(att.sha256);

    // Optional runs & evidence included
    expect(payload.runsEvidence?.runs).toHaveLength(1);
    expect(payload.runsEvidence?.evidence).toHaveLength(1);

    // Incremental export using manifest.exportedAt captures only subsequent mutations
    const watermark = payload.manifest.exportedAt;
    await new Promise((r) => setTimeout(r, 25));

    await prisma.issue.update({
      where: { id: issueBId },
      data: { title: 'Issue B updated after watermark' },
    });
    await prisma.comment.create({
      data: { issueId: issueBId, userId, body: 'Incremental comment' },
    });
    const deltaFile = Buffer.from('# Delta Markdown report');
    writeFileSync(join(uploadsDir, 'exp-delta.md'), deltaFile);
    await prisma.attachment.create({
      data: {
        filename: 'delta.md',
        mimeType: 'text/markdown',
        size: deltaFile.length,
        url: '/uploads/exp-delta.md',
        issueId: issueBId,
        uploaderId: userId,
      },
    });

    const incRes = await fetch(
      `${baseUrl}/api/bundle/export?root=${projectIdentifier}&since=${encodeURIComponent(watermark)}`,
      { headers: { authorization: `Bearer ${TEST_AUTH_TOKEN}` } },
    );
    expect(incRes.status).toBe(200);
    const incPayload = (await incRes.json()) as InvoluteBundlePayload;
    expect(validateBundlePayload(incPayload)).toEqual({ valid: true, errors: [] });
    expect(incPayload.manifest.since).toBe(watermark);
    // Root is always retained for context + updated Issue B (not untouched Milestone or Issue A)
    expect(incPayload.issues.map((i) => i.identifier).sort()).toEqual(['EXP-1', 'EXP-4']);
    expect(incPayload.comments).toHaveLength(1);
    expect(incPayload.comments[0]!.body).toBe('Incremental comment');
    expect(incPayload.attachments).toHaveLength(1);
    expect(incPayload.attachments[0]!.filename).toBe('delta.md');
  });
});
