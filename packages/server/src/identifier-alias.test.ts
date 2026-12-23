import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, seedDatabase } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { findWorkByIdOrIdentifier, getWorkContext } from './context-service.js';
import { processGitHubCreateEvent, processGitHubPrEvent } from './github-webhook-handler.js';
import { buildIdentifierPattern, setCustomRepoRoutes } from './github-repo-routes.js';
import { allocateNextIssueIdentifier, findIssueIdByIdentifierOrAlias } from './identifier-alias.js';
import { startServer, type StartedServer } from './index.ts';
import { resolveIssuePreviews } from './issue-preview.js';
import { searchIssues } from './issue-search.js';
import { createIssue } from './issue-service.js';
import { callMcpTool } from './mcp-tools.js';
import { createSession } from './session.js';

loadProjectEnvironment();

const prisma = new PrismaClient();
const TEST_AUTH_TOKEN = 'test-auth-token';

describe('IssueIdentifierAlias, ImportBatch, ImportMapping & 5-entrypoint resolution (INV-3489)', () => {
  let server: StartedServer;
  let teamId: string;
  let readyStateId: string;
  let adminUserId: string;
  let sessionCookie: string;

  beforeAll(async () => {
    await prisma.$connect();
    server = await startServer({
      authToken: TEST_AUTH_TOKEN,
      host: '127.0.0.1',
      port: 0,
      prisma,
    });
  });

  afterAll(async () => {
    setCustomRepoRoutes(null);
    await server?.stop();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.issueIdentifierAlias.deleteMany();
    await prisma.importBatch.deleteMany();
    await seedDatabase(prisma);
    const team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    teamId = team.id;
    const readyState = await prisma.workflowState.findFirstOrThrow({
      where: { teamId, type: 'UNSTARTED' },
    });
    readyStateId = readyState.id;
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    adminUserId = admin.id;
    const session = await createSession(prisma, admin.id);
    sessionCookie = `involute_session=${session.token}`;
    setCustomRepoRoutes(null);
  });

  it('persists ImportBatch + ImportMapping and enforces unique (sourceOrigin, entityType, oldId) & cascade delete', async () => {
    const batch = await prisma.importBatch.create({
      data: {
        sourceType: 'INVOLUTE',
        sourceOrigin: 'https://public.involute.test',
        targetTeamId: teamId,
        status: 'APPLIED',
        actorId: adminUserId,
        options: { mode: 'copy' },
        summary: { issuesCreated: 1 },
      },
    });

    const mapping = await prisma.importMapping.create({
      data: {
        batchId: batch.id,
        sourceOrigin: 'https://public.involute.test',
        entityType: 'ISSUE',
        oldId: 'old-uuid-1',
        newId: 'new-uuid-1',
        oldIdentifier: 'INV-1026',
        newIdentifier: 'YSH-18',
      },
    });
    expect(mapping.oldIdentifier).toBe('INV-1026');
    expect(mapping.newIdentifier).toBe('YSH-18');

    await expect(
      prisma.importMapping.create({
        data: {
          batchId: batch.id,
          sourceOrigin: 'https://public.involute.test',
          entityType: 'ISSUE',
          oldId: 'old-uuid-1',
          newId: 'new-uuid-2',
        },
      }),
    ).rejects.toThrow();

    await prisma.importBatch.delete({ where: { id: batch.id } });
    const remaining = await prisma.importMapping.findMany({ where: { batchId: batch.id } });
    expect(remaining).toHaveLength(0);
  });

  it('skips identifiers already claimed by IssueIdentifierAlias when allocating new issue numbers', async () => {
    const first = await createIssue(prisma, {
      teamId,
      stateId: readyStateId,
      title: 'Existing anchor issue',
    });

    const teamBefore = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    const occupiedIdent = `${teamBefore.key}-${teamBefore.nextIssueNumber}`;
    const expectedNextIdent = `${teamBefore.key}-${teamBefore.nextIssueNumber + 1}`;

    await prisma.issueIdentifierAlias.create({
      data: {
        identifier: occupiedIdent,
        issueId: first.id,
        sourceType: 'TEAM_MOVE',
        sourceOrigin: 'local',
      },
    });

    const allocated = await allocateNextIssueIdentifier(prisma, teamId);
    expect(allocated).toBe(expectedNextIdent);

    // Also verify createIssue skips a subsequent occupied alias automatically
    const teamAfter = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    const nextOccupied = `${teamAfter.key}-${teamAfter.nextIssueNumber}`;
    const expectedCreated = `${teamAfter.key}-${teamAfter.nextIssueNumber + 1}`;
    await prisma.issueIdentifierAlias.create({
      data: {
        identifier: nextOccupied,
        issueId: first.id,
        sourceType: 'IMPORT',
      },
    });

    const created = await createIssue(prisma, {
      teamId,
      stateId: readyStateId,
      title: 'Issue created after alias reservation',
    });
    expect(created.identifier).toBe(expectedCreated);
  });

  it('resolves historical aliases across GraphQL issue(id:), MCP work_get_context, hover previews, search, and GitHub webhook', async () => {
    const issue = await createIssue(prisma, {
      teamId,
      stateId: readyStateId,
      title: 'Migrated warehouse inventory service',
      description: 'Migrated from public instance',
      repository: 'fakechris/cangkuyi',
    });

    await prisma.issueIdentifierAlias.create({
      data: {
        identifier: 'OLD-1026',
        issueId: issue.id,
        sourceType: 'IMPORT',
        sourceOrigin: 'https://involute.lumenopen.com',
      },
    });

    // Helper lookup
    const resolved = await findIssueIdByIdentifierOrAlias(prisma, 'old-1026');
    expect(resolved).toEqual({
      id: issue.id,
      identifier: issue.identifier,
      matchedAlias: 'OLD-1026',
    });

    // 1. GraphQL issue(id:) + previousIdentifiers
    const gqlRes = await fetch(`${server.url}/graphql`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: sessionCookie,
      },
      body: JSON.stringify({
        query: `query($id: String!) { issue(id: $id) { id identifier previousIdentifiers title } }`,
        variables: { id: 'old-1026' },
      }),
    });
    const gqlJson = (await gqlRes.json()) as {
      data?: { issue?: { id: string; identifier: string; previousIdentifiers: string[]; title: string } };
    };
    expect(gqlJson.data?.issue?.id).toBe(issue.id);
    expect(gqlJson.data?.issue?.identifier).toBe(issue.identifier);
    expect(gqlJson.data?.issue?.previousIdentifiers).toEqual(['OLD-1026']);

    // 2. context-service + MCP work_get_context
    const foundWork = await findWorkByIdOrIdentifier(prisma, 'OLD-1026');
    expect(foundWork?.id).toBe(issue.id);
    const ctxBundle = await getWorkContext(prisma, 'OLD-1026');
    expect(ctxBundle.previousIdentifiers).toEqual(['OLD-1026']);

    const admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    const mcpResult = (await callMcpTool(
      { prisma, viewer: admin, authMode: 'session', isTrustedSystem: false, readonly: false },
      'work_get_context',
      { id: 'OLD-1026' },
    )) as { work: { id: string; identifier: string }; previous_identifiers: string[]; matched_identifier?: string };
    expect(mcpResult.work.id).toBe(issue.id);
    expect(mcpResult.work.identifier).toBe(issue.identifier);
    expect(mcpResult.previous_identifiers).toEqual(['OLD-1026']);
    expect(mcpResult.matched_identifier).toBe('OLD-1026');

    // 3. Hover previews
    const previews = await resolveIssuePreviews(prisma, ['OLD-1026'], undefined);
    expect(previews).toHaveLength(1);
    expect(previews[0]?.reference).toBe('OLD-1026');
    expect(previews[0]?.identifier).toBe(issue.identifier);

    // 4. Search by old identifier
    const searchHits = await searchIssues(prisma, { query: 'OLD-1026' });
    expect(searchHits.some((h) => h.issue.id === issue.id && h.matchedField === 'identifier')).toBe(true);

    // 5. GitHub webhook PR & branch events resolve historical alias
    setCustomRepoRoutes([
      {
        repository: 'fakechris/cangkuyi',
        teamKey: DEFAULT_TEAM_KEY,
        identifierPattern: buildIdentifierPattern([DEFAULT_TEAM_KEY]),
      },
    ]);

    await processGitHubCreateEvent(prisma, {
      ref: 'feat/old-1026-warehouse-fix',
      ref_type: 'branch',
      repository: { full_name: 'fakechris/cangkuyi' },
      sender: { login: 'dev' },
    });
    const afterBranch = await prisma.issue.findUniqueOrThrow({
      where: { id: issue.id },
      include: { state: true },
    });
    expect(afterBranch.state.type).toBe('STARTED');

    await processGitHubPrEvent(prisma, {
      action: 'opened',
      number: 77,
      pull_request: {
        id: 90077,
        number: 77,
        title: 'fix: [OLD-1026] warehouse stock sync',
        html_url: 'https://github.com/fakechris/cangkuyi/pull/77',
        state: 'open',
        merged: false,
        head: { ref: 'feat/old-1026-warehouse-fix', sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
        base: { ref: 'main' },
        updated_at: new Date().toISOString(),
      },
      repository: { full_name: 'fakechris/cangkuyi' },
      sender: { login: 'dev' },
    });

    const afterPr = await prisma.issue.findUniqueOrThrow({
      where: { id: issue.id },
      include: { state: true },
    });
    expect(afterPr.state.type).toBe('REVIEW');
  });
});
