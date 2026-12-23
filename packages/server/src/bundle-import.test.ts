import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { InvoluteBundlePayload } from '@turnkeyai/involute-shared/bundle-format';
import { loadProjectEnvironment } from '../prisma/env.js';
import { seedDatabase } from '../prisma/seed-helpers.js';
import { importInvoluteBundle, rollbackImportBatch } from './bundle-import.js';
import { startServer, type StartedServer } from './index.js';

loadProjectEnvironment();

const prisma = new PrismaClient();
const TEST_AUTH_TOKEN = 'bundle-import-test-token';

describe('Privileged Bundle Import & Rollback (INV-3492)', () => {
  let server: StartedServer;
  let baseUrl: string;
  let uploadsDir: string;
  let sourceTeamId: string;
  let targetTeamId: string;
  let targetParentId: string;
  let existingTargetIssueId: string;
  let adminUserId: string;

  beforeAll(async () => {
    await seedDatabase(prisma);
    uploadsDir = mkdtempSync(join(tmpdir(), 'involute-bundle-import-uploads-'));
    process.env.INVOLUTE_UPLOADS_DIR = uploadsDir;

    server = await startServer({
      authToken: TEST_AUTH_TOKEN,
      port: 0,
      prisma,
      uploadsDir,
    });
    baseUrl = `http://127.0.0.1:${server.port}`;

    const admin = await prisma.user.findFirstOrThrow();
    adminUserId = admin.id;

    // Clean up prior test teams/users if re-running
    await prisma.team.deleteMany({ where: { key: { in: ['SRCB', 'YSH'] } } });
    await prisma.user.deleteMany({ where: { email: 'ghost-author@legacy.example.com' } });

    const sourceTeam = await prisma.team.create({
      data: {
        key: 'SRCB',
        name: 'Source Bundle Team',
        states: {
          create: [
            { name: 'Ready', type: 'UNSTARTED', position: 0 },
            { name: 'In Progress', type: 'STARTED', position: 1 },
            { name: 'Done', type: 'COMPLETED', position: 2 },
            { name: 'Canceled', type: 'CANCELED', position: 3 },
          ],
        },
      },
      include: { states: true },
    });
    sourceTeamId = sourceTeam.id;

    const targetTeam = await prisma.team.create({
      data: {
        key: 'YSH',
        name: 'Target Non-Empty Team',
        nextIssueNumber: 3,
        states: {
          create: [
            { name: 'Ready', type: 'UNSTARTED', position: 0 },
            { name: 'In Progress', type: 'STARTED', position: 1 },
            { name: 'Done', type: 'COMPLETED', position: 2 },
            { name: 'Canceled', type: 'CANCELED', position: 3 },
          ],
        },
      },
      include: { states: true },
    });
    targetTeamId = targetTeam.id;
    const targetReadyId = targetTeam.states.find((s) => s.type === 'UNSTARTED')!.id;

    // Pre-existing issues in target team YSH (YSH-1 parent project + YSH-2 active issue)
    const targetParent = await prisma.issue.create({
      data: {
        identifier: 'YSH-1',
        title: 'Target Host Project',
        kind: 'PROJECT',
        commitmentStatus: 'COMMITTED',
        teamId: targetTeamId,
        stateId: targetReadyId,
      },
    });
    targetParentId = targetParent.id;

    const existingIssue = await prisma.issue.create({
      data: {
        identifier: 'YSH-2',
        title: 'Pre-existing Active Issue',
        kind: 'ISSUE',
        commitmentStatus: 'COMMITTED',
        teamId: targetTeamId,
        stateId: targetReadyId,
        parentId: targetParent.id,
      },
    });
    existingTargetIssueId = existingIssue.id;
  });

  afterAll(async () => {
    await server?.stop();
    await prisma.team.deleteMany({ where: { key: { in: ['SRCB', 'YSH'] } } });
    await prisma.user.deleteMany({ where: { email: 'ghost-author@legacy.example.com' } });
    await prisma.$disconnect();
    if (uploadsDir) rmSync(uploadsDir, { recursive: true, force: true });
  });

  function makeSampleBundle(overrides?: Partial<InvoluteBundlePayload>): InvoluteBundlePayload {
    return {
      manifest: {
        schemaVersion: 1,
        sourceOrigin: 'https://old-involute.example.com',
        exportedAt: '2026-12-20T10:00:00.000Z',
        since: null,
        includeRuns: true,
        scope: {
          kind: 'subtree',
          rootId: 'old-ms-1',
          rootIdentifier: 'SRCB-10',
          teamId: sourceTeamId,
          teamKey: 'SRCB',
        },
        counts: {
          teams: 1,
          states: 4,
          labels: 1,
          users: 1,
          fieldDefinitions: 2,
          issues: 3,
          links: 2,
          comments: 2,
          attachments: 1,
          runs: 1,
          evidence: 1,
        },
        checksums: {},
      },
      teams: [{ id: sourceTeamId, key: 'SRCB', name: 'Source Bundle Team' }],
      states: [
        { id: 'st-ready', teamId: sourceTeamId, name: 'Ready', type: 'UNSTARTED', position: 0 },
        { id: 'st-prog', teamId: sourceTeamId, name: 'In Progress', type: 'STARTED', position: 1 },
        { id: 'st-done', teamId: sourceTeamId, name: 'Done', type: 'COMPLETED', position: 2 },
        { id: 'st-canc', teamId: sourceTeamId, name: 'Canceled', type: 'CANCELED', position: 3 },
      ],
      labels: [{ id: 'lbl-1', name: 'migration-tag' }],
      users: [
        {
          id: 'old-ghost-user',
          name: 'Legacy Ghost Author',
          email: 'ghost-author@legacy.example.com',
          actorKind: 'HUMAN',
          handle: 'ghost',
          avatarUrl: null,
        },
      ],
      fieldDefinitions: [
        {
          id: 'fd-work',
          scope: 'TEAM',
          scopeId: sourceTeamId,
          key: 'dep_work',
          label: 'Dep Work',
          description: null,
          type: 'WORK_REF',
          options: null,
          appliesTo: { kinds: ['ISSUE'], types: 'any' },
          required: false,
          defaultValue: null,
          searchable: true,
          active: true,
          version: 1,
          previousKey: null,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 'fd-user',
          scope: 'TEAM',
          scopeId: sourceTeamId,
          key: 'reviewer_ref',
          label: 'Reviewer Ref',
          description: null,
          type: 'USER_REF',
          options: null,
          appliesTo: { kinds: ['ISSUE'], types: 'any' },
          required: false,
          defaultValue: null,
          searchable: true,
          active: true,
          version: 1,
          previousKey: null,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      issues: [
        {
          id: 'old-ms-1',
          identifier: 'SRCB-10',
          previousIdentifiers: [],
          title: 'Migrated Milestone',
          description: 'Milestone root with external https://example.com/keep and upload /uploads/old-shot.png',
          priority: 2,
          kind: 'MILESTONE',
          commitmentStatus: 'COMMITTED',
          stateId: 'st-prog',
          stateName: 'In Progress',
          stateType: 'STARTED',
          teamId: sourceTeamId,
          parentId: null,
          assigneeId: 'old-ghost-user',
          labelIds: ['lbl-1'],
          outcome: 'Migrated outcome',
          scope: 'Migrated scope',
          constraints: null,
          acceptance: 'Migrated acceptance',
          verification: null,
          resolution: null,
          severity: null,
          reproducibility: null,
          foundInSha: null,
          impactStartedAt: null,
          detectedAt: null,
          mitigatedAt: null,
          resolvedAt: null,
          repository: null,
          repositoryProvider: null,
          repositoryHost: null,
          alias: null,
          supersededById: null,
          attributes: null,
          source: null,
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-02T00:00:00.000Z',
        },
        {
          id: 'old-iss-done',
          identifier: 'SRCB-11',
          previousIdentifiers: [],
          title: 'Already Done Issue',
          description: 'See ![shot](/uploads/old-shot.png)',
          priority: 2,
          kind: 'ISSUE',
          commitmentStatus: 'COMMITTED',
          stateId: 'st-done',
          stateName: 'Done',
          stateType: 'COMPLETED',
          teamId: sourceTeamId,
          parentId: 'old-ms-1',
          assigneeId: 'old-ghost-user',
          labelIds: [],
          outcome: null,
          scope: null,
          constraints: null,
          acceptance: 'Done acceptance',
          verification: null,
          resolution: 'COMPLETED',
          severity: null,
          reproducibility: null,
          foundInSha: null,
          impactStartedAt: null,
          detectedAt: null,
          mitigatedAt: null,
          resolvedAt: null,
          repository: null,
          repositoryProvider: null,
          repositoryHost: null,
          alias: null,
          supersededById: null,
          attributes: { dep_work: 'old-iss-canc', reviewer_ref: 'old-ghost-user' },
          source: null,
          createdAt: '2026-11-03T00:00:00.000Z',
          updatedAt: '2026-11-04T00:00:00.000Z',
        },
        {
          id: 'old-iss-canc',
          identifier: 'YSH-2', // Intentionally collides with active YSH-2 in target!
          previousIdentifiers: [],
          title: 'Canceled Issue With Collision Identifier',
          description: null,
          priority: 3,
          kind: 'ISSUE',
          commitmentStatus: 'COMMITTED',
          stateId: 'st-canc',
          stateName: 'Canceled',
          stateType: 'CANCELED',
          teamId: sourceTeamId,
          parentId: 'old-ms-1',
          assigneeId: null,
          labelIds: [],
          outcome: null,
          scope: null,
          constraints: null,
          acceptance: null,
          verification: null,
          resolution: 'WONT_DO',
          severity: null,
          reproducibility: null,
          foundInSha: null,
          impactStartedAt: null,
          detectedAt: null,
          mitigatedAt: null,
          resolvedAt: null,
          repository: null,
          repositoryProvider: null,
          repositoryHost: null,
          alias: null,
          supersededById: 'old-iss-done',
          attributes: null,
          source: null,
          createdAt: '2026-11-05T00:00:00.000Z',
          updatedAt: '2026-11-06T00:00:00.000Z',
        },
      ],
      links: [
        { id: 'lnk-1', fromId: 'old-iss-done', toId: 'old-iss-canc', type: 'BLOCKS', createdAt: '2026-11-05T00:00:00.000Z' },
        { id: 'lnk-2', fromId: 'old-iss-canc', toId: 'old-iss-done', type: 'DERIVED_FROM', createdAt: '2026-11-05T00:00:00.000Z' },
      ],
      comments: [
        {
          id: 'cmt-1',
          issueId: 'old-iss-done',
          parentCommentId: null,
          body: 'Root comment with /uploads/old-shot.png',
          userId: 'old-ghost-user',
          authorName: 'Legacy Ghost Author',
          authorEmail: 'ghost-author@legacy.example.com',
          authorActorKind: 'HUMAN',
          createdAt: '2026-11-04T01:00:00.000Z',
          updatedAt: '2026-11-04T01:00:00.000Z',
        },
        {
          id: 'cmt-2',
          issueId: 'old-iss-done',
          parentCommentId: 'cmt-1',
          body: 'Reply in thread',
          userId: 'old-ghost-user',
          authorName: 'Legacy Ghost Author',
          authorEmail: 'ghost-author@legacy.example.com',
          authorActorKind: 'HUMAN',
          createdAt: '2026-11-04T02:00:00.000Z',
          updatedAt: '2026-11-04T02:00:00.000Z',
        },
      ],
      attachments: [
        {
          id: 'att-1',
          filename: 'shot.png',
          mimeType: 'image/png',
          size: 16,
          originalUrl: '/uploads/old-shot.png',
          bundlePath: 'attachments/att-1-shot.png',
          sha256: null,
          issueId: 'old-iss-done',
          commentId: null,
          uploaderId: 'old-ghost-user',
          createdAt: '2026-11-04T00:00:00.000Z',
        },
      ],
      runsEvidence: {
        runs: [
          {
            id: 'old-run-1',
            publicId: 'RUN-99',
            issueId: 'old-iss-done',
            actorId: 'old-ghost-user',
            status: 'RUNNING', // Must NOT stay RUNNING after import
            phase: 'implementing',
            summary: 'Old active run',
            externalUrl: null,
            commitSha: null,
            prNumber: null,
            startedAt: '2026-11-03T12:00:00.000Z',
            completedAt: null,
            updatedAt: '2026-11-03T13:00:00.000Z',
          },
        ],
        evidence: [
          {
            id: 'old-ev-1',
            issueId: 'old-iss-done',
            runId: 'old-run-1',
            actorId: 'old-ghost-user',
            kind: 'SCREENSHOT',
            url: '/uploads/old-shot.png',
            summary: 'Screenshot proof',
            createdAt: '2026-11-03T13:00:00.000Z',
            retractedAt: null,
          },
        ],
      },
      ...overrides,
    };
  }

  it('supports dry-run preview, full import under YSH-1, delta catch-up, and safe rollback', async () => {
    const bundle = makeSampleBundle();
    const attachmentsByPath = {
      'attachments/att-1-shot.png': Buffer.from('fake-png-content').toString('base64'),
    };

    // 1. Dry-run writes nothing to DB
    const dry = await importInvoluteBundle({
      prisma,
      bundle,
      attachmentsByPath,
      targetTeam: 'YSH',
      under: 'YSH-1',
      dryRun: true,
      actorId: adminUserId,
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.batchId).toBeNull();
    expect(dry.counts.issuesCreated).toBe(3);
    expect(await prisma.issue.count({ where: { teamId: targetTeamId } })).toBe(2);

    // 2. Full import via HTTP endpoint POST /api/bundle/import
    const httpRes = await fetch(`${baseUrl}/api/bundle/import`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TEST_AUTH_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        bundle,
        attachmentsByPath,
        targetTeam: 'YSH',
        under: 'YSH-1',
        mode: 'full',
      }),
    });
    expect(httpRes.status).toBe(200);
    const applied = (await httpRes.json()) as Awaited<ReturnType<typeof importInvoluteBundle>>;
    expect(applied.batchId).toBeTruthy();
    expect(applied.counts.issuesCreated).toBe(3);
    expect(applied.counts.linksCreated).toBe(2);
    expect(applied.counts.commentsCreated).toBe(2);
    expect(applied.counts.attachmentsUploaded).toBe(1);
    expect(applied.counts.deactivatedUsersCreated).toBe(1);
    // SRCB-10 & SRCB-11 registered aliases, YSH-2 collision produced warning without overwriting active YSH-2!
    expect(applied.counts.aliasesRegistered).toBe(2);
    expect(applied.warnings.some((w) => w.includes('YSH-2'))).toBe(true);

    // Active YSH-2 untouched
    const activeYsh2 = await prisma.issue.findUniqueOrThrow({ where: { id: existingTargetIssueId } });
    expect(activeYsh2.title).toBe('Pre-existing Active Issue');

    // Verify Done & Canceled restored, alias created, attachments rewritten, external URL preserved
    const newDoneId = applied.identifierMap['SRCB-11']!;
    const doneIssue = await prisma.issue.findUniqueOrThrow({
      where: { identifier: newDoneId },
      include: {
        state: true,
        comments: { orderBy: { createdAt: 'asc' } },
        attachments: true,
        runs: true,
        evidence: true,
        audits: true,
      },
    });
    expect(doneIssue.state.type).toBe('COMPLETED');
    expect(doneIssue.resolution).toBe('COMPLETED');
    expect(doneIssue.createdAt.toISOString()).toBe('2026-11-03T00:00:00.000Z');
    expect(doneIssue.attachments).toHaveLength(1);
    const newUploadUrl = doneIssue.attachments[0]!.url;
    expect(newUploadUrl).toMatch(/^\/uploads\/.+\.png$/);
    expect(doneIssue.description).toContain(newUploadUrl);
    expect(doneIssue.description).not.toContain('/uploads/old-shot.png');

    // Threaded comments & deactivated historical author
    expect(doneIssue.comments).toHaveLength(2);
    expect(doneIssue.comments[0]!.body).toContain(newUploadUrl);
    expect(doneIssue.comments[1]!.parentCommentId).toBe(doneIssue.comments[0]!.id);
    const ghost = await prisma.user.findUniqueOrThrow({ where: { email: 'ghost-author@legacy.example.com' } });
    expect(ghost.deactivatedAt).not.toBeNull();
    expect(ghost.handle).toBeNull();

    // WORK_REF & USER_REF remapped + FieldValueIndex populated
    const newCancIdentifier = applied.identifierMap['YSH-2']!;
    const cancIssue = await prisma.issue.findUniqueOrThrow({ where: { identifier: newCancIdentifier } });
    expect(cancIssue.stateId).toBeTruthy();
    expect(cancIssue.supersededById).toBe(doneIssue.id);
    expect((doneIssue.attributes as Record<string, unknown>).dep_work).toBe(cancIssue.id);
    expect((doneIssue.attributes as Record<string, unknown>).reviewer_ref).toBe(ghost.id);
    const indexRows = await prisma.fieldValueIndex.findMany({ where: { issueId: doneIssue.id } });
    expect(indexRows.length).toBeGreaterThanOrEqual(2);

    // Runs imported as read-only (never RUNNING) + evidence URL rewritten + audit surface
    expect(doneIssue.runs[0]!.status).toBe('COMPLETED');
    expect(doneIssue.evidence[0]!.url).toBe(newUploadUrl);
    expect(doneIssue.audits.some((a) => a.surface === 'bundle-import')).toBe(true);

    // IssueIdentifierAlias resolves SRCB-11 -> doneIssue
    const alias = await prisma.issueIdentifierAlias.findUnique({ where: { identifier: 'SRCB-11' } });
    expect(alias?.issueId).toBe(doneIssue.id);

    // 3. Delta catch-up updates existing issue & appends new comment without duplicating issues
    const deltaBundle = makeSampleBundle({
      issues: [
        {
          ...bundle.issues[1]!,
          title: 'Already Done Issue (Delta Updated)',
          updatedAt: '2026-12-21T00:00:00.000Z',
        },
      ],
      links: [],
      comments: [
        ...bundle.comments,
        {
          id: 'cmt-3',
          issueId: 'old-iss-done',
          parentCommentId: null,
          body: 'Delta new comment',
          userId: 'old-ghost-user',
          authorName: 'Legacy Ghost Author',
          authorEmail: 'ghost-author@legacy.example.com',
          authorActorKind: 'HUMAN',
          createdAt: '2026-12-21T01:00:00.000Z',
          updatedAt: '2026-12-21T01:00:00.000Z',
        },
      ],
      attachments: [],
      runsEvidence: undefined,
    });
    deltaBundle.manifest.counts.issues = 1;
    deltaBundle.manifest.counts.links = 0;
    deltaBundle.manifest.counts.comments = 3;
    deltaBundle.manifest.counts.attachments = 0;

    const deltaRes = await importInvoluteBundle({
      prisma,
      bundle: deltaBundle,
      targetTeam: 'YSH',
      under: 'YSH-1',
      mode: 'delta',
      actorId: adminUserId,
    });
    expect(deltaRes.counts.issuesCreated).toBe(0);
    expect(deltaRes.counts.issuesUpdated).toBe(1);
    expect(deltaRes.counts.commentsCreated).toBe(1);
    const updatedDone = await prisma.issue.findUniqueOrThrow({
      where: { id: doneIssue.id },
      include: { comments: true },
    });
    expect(updatedDone.title).toBe('Already Done Issue (Delta Updated)');
    expect(updatedDone.comments).toHaveLength(3);

    // 4. Rollback refuses if a post-import business write exists (cmt-3 was added after batch 1 completed!)
    await expect(
      rollbackImportBatch({ prisma, batchId: applied.batchId! }),
    ).rejects.toThrow(/subsequent business writes detected/);

    // Roll back delta batch first (removes cmt-3), then roll back original batch cleanly
    const rbDelta = await rollbackImportBatch({ prisma, batchId: deltaRes.batchId! });
    expect(rbDelta.status).toBe('ROLLED_BACK');
    expect(rbDelta.deleted.comments).toBe(1);

    // Reset doneIssue updatedAt back to before batch 1 completed so batch 1 rollback guard passes cleanly
    await prisma.issue.update({
      where: { id: doneIssue.id },
      data: { updatedAt: new Date('2026-11-04T00:00:00.000Z') },
    });
    const rbFull = await rollbackImportBatch({ prisma, batchId: applied.batchId! });
    expect(rbFull.status).toBe('ROLLED_BACK');
    expect(rbFull.deleted.issues).toBe(3);

    // Pre-existing YSH-1 and YSH-2 remain completely intact!
    const remaining = await prisma.issue.findMany({
      where: { teamId: targetTeamId },
      orderBy: { identifier: 'asc' },
    });
    expect(remaining.map((i) => i.identifier)).toEqual(['YSH-1', 'YSH-2']);
  });
});
