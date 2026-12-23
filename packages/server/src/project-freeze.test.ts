import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadProjectEnvironment } from '../prisma/env.js';
import { seedDatabase } from '../prisma/seed-helpers.js';
import { startServer, type StartedServer } from './index.js';
import { findFrozenProjectAncestor, setProjectMigrationFreeze } from './project-freeze.js';
import { createComment, updateIssue } from './issue-service.js';
import { claimWork, proposeWork } from './claim-service.js';
import { applyMonotonicForward } from './github-webhook-state-machine.js';
import { importInvoluteBundle } from './bundle-import.js';

loadProjectEnvironment();

const prisma = new PrismaClient();
const TEST_AUTH_TOKEN = 'project-freeze-test-token';

describe('Project migration freeze guardrails and import batch ops (INV-3493)', () => {
  const tag = `frz-${Date.now().toString(36)}`;
  let server: StartedServer;
  let baseUrl: string;
  let adminId: string;
  let agentId: string;
  let sourceTeamId: string;
  let sourceTeamKey: string;
  let targetTeamId: string;
  let targetTeamKey: string;
  let projectId: string;
  let childId: string;

  async function graphql<T = any>(query: string, variables?: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${baseUrl}/graphql`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${TEST_AUTH_TOKEN}`,
      },
      body: JSON.stringify({ query, variables }),
    });
    expect(res.ok).toBe(true);
    const json = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
    if (json.errors?.length) {
      throw new Error(json.errors.map((e) => e.message).join('; '));
    }
    return json.data!;
  }

  beforeAll(async () => {
    await seedDatabase(prisma);
    server = await startServer({
      authToken: TEST_AUTH_TOKEN,
      port: 0,
      prisma,
    });
    baseUrl = `http://127.0.0.1:${server.port}`;

    const admin = await prisma.user.create({
      data: {
        name: `Freeze Admin ${tag}`,
        email: `${tag}-admin@example.com`,
        globalRole: 'ADMIN',
        actorKind: 'HUMAN',
      },
    });
    adminId = admin.id;

    const agent = await prisma.user.create({
      data: {
        name: `Freeze Agent ${tag}`,
        email: `${tag}-agent@example.com`,
        globalRole: 'USER',
        actorKind: 'AGENT',
        owner: { connect: { id: admin.id } },
      },
    });
    agentId = agent.id;

    sourceTeamKey = `FS${tag.slice(-3).toUpperCase()}`;
    targetTeamKey = `FT${tag.slice(-3).toUpperCase()}`;

    const sourceTeam = await prisma.team.create({
      data: { key: sourceTeamKey, name: `Freeze Source ${tag}` },
    });
    sourceTeamId = sourceTeam.id;

    const targetTeam = await prisma.team.create({
      data: { key: targetTeamKey, name: `Freeze Target ${tag}` },
    });
    targetTeamId = targetTeam.id;

    const stateDefs = [
      { name: 'Backlog', type: 'BACKLOG' as const, position: 0 },
      { name: 'Ready', type: 'UNSTARTED' as const, position: 1 },
      { name: 'In Progress', type: 'STARTED' as const, position: 2 },
      { name: 'In Review', type: 'REVIEW' as const, position: 3 },
      { name: 'Done', type: 'COMPLETED' as const, position: 4 },
      { name: 'Canceled', type: 'CANCELED' as const, position: 5 },
    ];
    for (const s of stateDefs) {
      await prisma.workflowState.create({ data: { ...s, teamId: sourceTeamId } });
      await prisma.workflowState.create({ data: { ...s, teamId: targetTeamId } });
    }

    await prisma.teamMembership.createMany({
      data: [
        { teamId: sourceTeamId, userId: adminId, role: 'OWNER' },
        { teamId: sourceTeamId, userId: agentId, role: 'EDITOR' },
        { teamId: targetTeamId, userId: adminId, role: 'OWNER' },
      ],
    });

    const readyState = await prisma.workflowState.findFirstOrThrow({
      where: { teamId: sourceTeamId, type: 'UNSTARTED' },
    });

    const project = await prisma.issue.create({
      data: {
        identifier: `${sourceTeamKey}-1`,
        title: `Freeze Project ${tag}`,
        kind: 'PROJECT',
        repository: `acme/${tag}`,
        commitmentStatus: 'COMMITTED',
        teamId: sourceTeamId,
        stateId: readyState.id,
        assigneeId: adminId,
      },
    });
    projectId = project.id;

    const child = await prisma.issue.create({
      data: {
        identifier: `${sourceTeamKey}-2`,
        title: `Freeze Child ${tag}`,
        kind: 'ISSUE',
        repository: `acme/${tag}`,
        commitmentStatus: 'COMMITTED',
        acceptance: 'Passes tests',
        parentId: project.id,
        teamId: sourceTeamId,
        stateId: readyState.id,
        assigneeId: adminId,
      },
    });
    childId = child.id;

    await prisma.workLink.create({
      data: {
        fromId: project.id,
        toId: child.id,
        type: 'CONTAINS',
        actorId: adminId,
      },
    });
  });

  afterAll(async () => {
    await server?.stop();
    await prisma.importMapping.deleteMany({
      where: { batch: { targetTeamId: { in: [sourceTeamId, targetTeamId] } } },
    });
    await prisma.importBatch.deleteMany({
      where: { targetTeamId: { in: [sourceTeamId, targetTeamId] } },
    });
    await prisma.issueIdentifierAlias.deleteMany({
      where: { issue: { teamId: { in: [sourceTeamId, targetTeamId] } } },
    });
    await prisma.workLink.deleteMany({
      where: { OR: [{ fromId: { in: [projectId, childId] } }, { toId: { in: [projectId, childId] } }] },
    });
    await prisma.issue.deleteMany({
      where: { teamId: { in: [sourceTeamId, targetTeamId] } },
    });
    await prisma.workflowState.deleteMany({
      where: { teamId: { in: [sourceTeamId, targetTeamId] } },
    });
    await prisma.teamMembership.deleteMany({
      where: { teamId: { in: [sourceTeamId, targetTeamId] } },
    });
    await prisma.team.deleteMany({
      where: { id: { in: [sourceTeamId, targetTeamId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [adminId, agentId] } },
    });
    await prisma.$disconnect();
  });

  it('freezes a project via GraphQL, blocks writes/comments/proposals/claims/webhooks, and unfreezes cleanly', async () => {
    const freezeData = await graphql<{
      projectMigrationFreezeSet: {
        success: boolean;
        message: string | null;
        issue: { id: string; migrationFrozenAt: string | null; migratedToOrigin: string | null; migratedToRoot: string | null } | null;
      };
    }>(
      `mutation($projectId: ID!, $frozen: Boolean!, $origin: String, $root: String) {
        projectMigrationFreezeSet(projectId: $projectId, frozen: $frozen, migratedToOrigin: $origin, migratedToRoot: $root) {
          success
          message
          issue { id migrationFrozenAt migratedToOrigin migratedToRoot }
        }
      }`,
      { projectId, frozen: true, origin: 'https://internal.example.com', root: 'YSH-1' },
    );

    expect(freezeData.projectMigrationFreezeSet.success).toBe(true);
    expect(freezeData.projectMigrationFreezeSet.issue?.migrationFrozenAt).toBeTruthy();
    expect(freezeData.projectMigrationFreezeSet.issue?.migratedToOrigin).toBe('https://internal.example.com');
    expect(freezeData.projectMigrationFreezeSet.issue?.migratedToRoot).toBe('YSH-1');

    const frozenAncestor = await findFrozenProjectAncestor(prisma, childId);
    expect(frozenAncestor?.projectId).toBe(projectId);

    // 1. updateIssue blocked
    await expect(
      updateIssue(prisma, childId, { title: 'Blocked update' }, { actorId: adminId, actorKind: 'HUMAN' }),
    ).rejects.toThrow(/frozen read-only/i);

    // 2. createComment blocked
    await expect(
      createComment(prisma, { issueId: childId, body: 'Blocked comment' }, adminId),
    ).rejects.toThrow(/frozen read-only/i);

    // 3. proposeWork blocked
    await expect(
      proposeWork(
        prisma,
        {
          team: sourceTeamKey,
          title: 'Blocked proposal',
          description: '### 1. 目标与架构定位\nx\n### 2. 核心功能与交付范围\ny\n### 3. 验收标准与验证方案\nz',
          acceptance: 'Passes',
          parentId: projectId,
        },
        { actorId: agentId, actorKind: 'AGENT' },
      ),
    ).rejects.toThrow(/frozen read-only/i);

    // 4. claimWork blocked
    await expect(
      claimWork(prisma, childId, {}, { actorId: agentId, actorKind: 'AGENT' }),
    ).rejects.toThrow(/frozen read-only/i);

    // 5. GitHub webhook state machine skips frozen issue
    const webhookRes = await applyMonotonicForward(prisma, {
      issueId: childId,
      targetStateType: 'STARTED',
      eventType: 'pull_request.opened',
      eventSourceKey: `pr:999:${tag}`,
      eventTimestamp: new Date(),
    });
    expect(webhookRes.applied).toBe(false);
    expect(webhookRes.reason).toBe('project-frozen');

    // 6. Unfreeze restores writes
    const unfreezeData = await graphql<{
      projectMigrationFreezeSet: { success: boolean; issue: { migrationFrozenAt: string | null } | null };
    }>(
      `mutation($projectId: ID!, $frozen: Boolean!) {
        projectMigrationFreezeSet(projectId: $projectId, frozen: $frozen) {
          success
          issue { migrationFrozenAt }
        }
      }`,
      { projectId, frozen: false },
    );
    expect(unfreezeData.projectMigrationFreezeSet.success).toBe(true);
    expect(unfreezeData.projectMigrationFreezeSet.issue?.migrationFrozenAt).toBeNull();

    const updated = await updateIssue(
      prisma,
      childId,
      { title: `Unfrozen Child ${tag}` },
      { actorId: adminId, actorKind: 'HUMAN' },
    );
    expect(updated.title).toBe(`Unfrozen Child ${tag}`);
  });

  it('lists import batches and rolls back an applied batch via GraphQL', async () => {
    await setProjectMigrationFreeze(prisma, {
      projectId,
      frozen: true,
      migratedToOrigin: 'https://internal.example.com',
      migratedToRoot: 'YSH-1',
    });

    // Exporting a frozen project via HTTP remains allowed
    const exportRes = await fetch(`${baseUrl}/api/bundle/export?root=${encodeURIComponent(`${sourceTeamKey}-1`)}`, {
      headers: { authorization: `Bearer ${TEST_AUTH_TOKEN}` },
    });
    expect(exportRes.ok).toBe(true);
    const bundle = await exportRes.json();
    expect(bundle.issues.length).toBe(2);

    const imported = await importInvoluteBundle({
      prisma,
      bundle,
      targetTeam: targetTeamKey,
      actorId: adminId,
      dryRun: false,
    });
    expect(imported.batchId).toBeTruthy();

    const listData = await graphql<{
      importBatches: Array<{ id: string; sourceOrigin: string; targetTeamKey: string; status: string }>;
    }>(
      `query {
        importBatches(limit: 20) {
          id
          sourceOrigin
          targetTeamKey
          status
        }
      }`,
    );
    const found = listData.importBatches.find((b) => b.id === imported.batchId);
    expect(found).toBeDefined();
    expect(found?.status).toBe('APPLIED');
    expect(found?.targetTeamKey).toBe(targetTeamKey);

    const rollbackData = await graphql<{
      importBatchRollback: { success: boolean; message: string | null; batch: { id: string; status: string } | null };
    }>(
      `mutation($batchId: ID!) {
        importBatchRollback(batchId: $batchId) {
          success
          message
          batch { id status }
        }
      }`,
      { batchId: imported.batchId },
    );
    expect(rollbackData.importBatchRollback.success).toBe(true);
    expect(rollbackData.importBatchRollback.batch?.status).toBe('ROLLED_BACK');

    await setProjectMigrationFreeze(prisma, { projectId, frozen: false });
  });
});
