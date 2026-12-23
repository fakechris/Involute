import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Issue, Team } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { createIssue } from './issue-service.ts';
import { sealSecret } from './secret-box.ts';
import { handleGitLabWebhook, processStoredGitLabEvent } from './gitlab-webhook-handler.ts';

loadProjectEnvironment();
const prisma = new PrismaClient();
const env = { INVOLUTE_SECRET_KEY: 'test-key-for-gitlab-webhook' } as NodeJS.ProcessEnv;
const host = 'github.91jinrong.com';
const repository = 'caiwu/cangkuyi';
const webhookSecret = 'connection-webhook-secret';
let team: Team;
let issue: Issue;

function request(body: string, event: string, token = webhookSecret, deliveryId: string | undefined = randomUUID()) {
  const req = new EventEmitter() as IncomingMessage;
  req.method = 'POST';
  req.url = '/api/webhooks/gitlab';
  req.headers = {
    'x-gitlab-token': token,
    'x-gitlab-event': event,
    ...(deliveryId === undefined ? {} : { 'x-gitlab-event-uuid': deliveryId }),
  };
  process.nextTick(() => {
    req.emit('data', Buffer.from(body));
    req.emit('end');
  });
  return req;
}

function response() {
  const end = vi.fn();
  const res = { statusCode: 0, headersSent: false, setHeader: vi.fn(), end } as unknown as ServerResponse;
  return { res, end };
}

function mrPayload(issueIdentifier: string, overrides: Record<string, unknown> = {}) {
  return {
    object_kind: 'merge_request',
    project: { id: 77, path_with_namespace: repository, web_url: `https://${host}/${repository}` },
    object_attributes: {
      id: 500,
      iid: 4,
      title: 'Fix cangkuyi',
      state: 'opened',
      action: 'open',
      url: `https://${host}/${repository}/-/merge_requests/4`,
      source_branch: `feat/${issueIdentifier}-fix`,
      target_branch: 'main',
      updated_at: '2026-12-21T01:00:00.000Z',
      ...overrides,
    },
    user: { username: 'cangkuyi-bot' },
  };
}

async function stateOf(issueId: string) {
  const current = await prisma.issue.findUniqueOrThrow({ where: { id: issueId }, include: { state: true } });
  return { type: current.state.type, stateSourcePrId: current.stateSourcePrId };
}

async function ingest(payload: unknown, event = 'Merge Request Hook', token = webhookSecret) {
  const { res, end } = response();
  await handleGitLabWebhook({ prisma, env }, request(JSON.stringify(payload), event, token), res);
  expect(res.statusCode).toBe(200);
  const output = JSON.parse(end.mock.calls[0]![0]);
  const receipt = await prisma.inboundGitHubDelivery.findUniqueOrThrow({ where: { id: output.receipt_id } });
  await prisma.$transaction((tx) => processStoredGitLabEvent(tx, receipt));
  return receipt;
}

describe('GitLab webhooks (INV-3494)', () => {
  beforeEach(async () => {
    await prisma.gitLabConnection.deleteMany();
    await prisma.inboundGitHubDelivery.deleteMany();
    await prisma.syncWatermark.deleteMany();
    await prisma.syncDeadLetter.deleteMany();
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    await prisma.gitLabConnection.create({
      data: {
        teamId: team.id,
        baseUrl: `https://${host}`,
        host,
        accountLogin: 'cangkuyi-bot',
        tokenEncrypted: sealSecret('glpat-test', env),
        webhookSecretEncrypted: sealSecret(webhookSecret, env),
      },
    });
    const project = await createIssue(prisma, {
      teamId: team.id,
      kind: 'PROJECT',
      title: 'Cangkuyi',
      repository,
      repositoryProvider: 'gitlab',
      repositoryHost: host,
    });
    issue = await createIssue(prisma, {
      teamId: team.id,
      title: 'Fix cangkuyi',
      parentId: project.id,
      repository,
      repositoryProvider: 'gitlab',
      repositoryHost: host,
    });
  });

  afterAll(async () => {
    await prisma.gitLabConnection.deleteMany();
    await prisma.inboundGitHubDelivery.deleteMany();
    await prisma.$disconnect();
  });

  it('refuses a wrong token and stores an accepted delivery as a gitlab receipt', async () => {
    const denied = response();
    await handleGitLabWebhook({ prisma, env }, request(JSON.stringify(mrPayload(issue.identifier)), 'Merge Request Hook', 'wrong'), denied.res);
    expect(denied.res.statusCode).toBe(401);
    expect(await prisma.inboundGitHubDelivery.count()).toBe(0);

    const accepted = response();
    const payload = mrPayload(issue.identifier);
    await handleGitLabWebhook({ prisma, env }, request(JSON.stringify(payload), 'Merge Request Hook'), accepted.res);
    expect(accepted.res.statusCode).toBe(200);
    const receipt = await prisma.inboundGitHubDelivery.findFirstOrThrow();
    expect(receipt).toMatchObject({ provider: 'gitlab', eventType: 'merge_request', repository, status: 'PENDING' });
    // The HTTP handler only stores the receipt; nothing moved yet.
    expect((await stateOf(issue.id)).type).not.toBe('REVIEW');
  });

  it('moves the work to In Review on MR open, records evidence, then records the merge', async () => {
    await ingest(mrPayload(issue.identifier));
    expect(await stateOf(issue.id)).toEqual({ type: 'REVIEW', stateSourcePrId: 'gitlab:500' });
    const openEvidence = await prisma.workEvidence.findFirstOrThrow({ where: { workId: issue.id, url: `https://${host}/${repository}/-/merge_requests/4` } });
    expect(openEvidence).toMatchObject({ kind: 'PR', summary: 'GitLab MR !4: Fix cangkuyi' });
    const audits = await prisma.workAudit.findMany({ where: { workId: issue.id } });
    expect(audits.some((audit) => audit.surface === 'gitlab-webhook')).toBe(true);

    const mergeSha = 'b'.repeat(40);
    await ingest(mrPayload(issue.identifier, {
      state: 'merged',
      action: 'merge',
      merge_commit_sha: mergeSha,
      updated_at: '2026-12-21T02:00:00.000Z',
    }));
    expect(await stateOf(issue.id)).toEqual({ type: 'REVIEW', stateSourcePrId: null });
    const mergedEvidence = await prisma.workEvidence.findMany({ where: { workId: issue.id, kind: 'PR' } });
    expect(mergedEvidence.map((item) => item.summary)).toContain('GitLab MR !4: Fix cangkuyi (Merged in bbbbbbb)');
  });

  it('rolls back to In Progress when the MR is closed without merging', async () => {
    await ingest(mrPayload(issue.identifier));
    expect((await stateOf(issue.id)).type).toBe('REVIEW');
    await ingest(mrPayload(issue.identifier, {
      state: 'closed',
      action: 'close',
      updated_at: '2026-12-21T03:00:00.000Z',
    }));
    expect((await stateOf(issue.id)).type).toBe('STARTED');
  });

  it('moves the work to In Progress when a branch is created for it', async () => {
    const payload = {
      object_kind: 'push',
      ref: `refs/heads/feat/${issue.identifier}-fix`,
      before: '0'.repeat(40),
      after: 'a'.repeat(40),
      project: { id: 77, path_with_namespace: repository, web_url: `https://${host}/${repository}` },
      user_username: 'cangkuyi-bot',
    };
    const receipt = await ingest(payload, 'Push Hook');
    expect(receipt.eventType).toBe('push');
    expect((await stateOf(issue.id)).type).toBe('STARTED');
  });

  it('falls back to the matched connection host when the payload omits project.web_url', async () => {
    const payload = mrPayload(issue.identifier);
    const withoutUrl = {
      ...payload,
      project: { id: 77, path_with_namespace: repository },
    };
    await ingest(withoutUrl);
    expect((await stateOf(issue.id)).type).toBe('REVIEW');
  });

  it('ignores an MR that names an issue of another team, and a missing issue', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const before = await stateOf(issue.id);
    await ingest(mrPayload('OTH-1'));
    await ingest(mrPayload('INV-999999'));
    expect(await stateOf(issue.id)).toEqual(before);
    expect(await prisma.workEvidence.count({ where: { workId: issue.id } })).toBe(0);
    log.mockRestore();
  });
});
