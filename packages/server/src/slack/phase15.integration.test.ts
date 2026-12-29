import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
import { sealSecret } from '../secret-box.js';
import * as settings from '../llm-settings.js';
import { consumeMention } from './mention-queue.js';
import { handleSlackApiRoute } from './routes.js';
import {
  cancelWorkFromSlack,
  createWorkFromSlack,
  handleSlackEventPayload,
  type SlackEnvConfig,
} from './service.js';

const SIGNING_SECRET = 'test_phase15_signing_secret';
const TEST_SLACK_TEAM = 'T_PHASE15_WS';
const TEST_SLACK_USER_EDITOR = 'U_PHASE15_EDITOR';
const TEST_SLACK_USER_VIEWER = 'U_PHASE15_VIEWER';

const slackConfig: SlackEnvConfig = {
  appOrigin: 'https://involute.example.test',
  clientId: 'cid',
  clientSecret: 'csec',
  signingSecret: SIGNING_SECRET,
  scopes: ['commands', 'chat:write', 'files:read', 'channels:history', 'app_mentions:read'],
};

function signBody(body: string, ts = Math.floor(Date.now() / 1000)): Record<string, string> {
  const sig = `v0=${createHmac('sha256', SIGNING_SECRET).update(`v0:${ts}:${body}`).digest('hex')}`;
  return {
    'x-slack-request-timestamp': String(ts),
    'x-slack-signature': sig,
  };
}

async function invokeSlackRoute(
  payloadObj: Record<string, unknown>,
  fetcher: typeof fetch,
  path = '/api/slack/interactions',
): Promise<{ status: number; body: Record<string, unknown> }> {
  const rawBody = path === '/api/slack/events' ? JSON.stringify(payloadObj) : new URLSearchParams({ payload: JSON.stringify(payloadObj) }).toString();
  const headers = signBody(rawBody);
  const req = Readable.from([Buffer.from(rawBody, 'utf8')]) as unknown as IncomingMessage;
  req.method = 'POST';
  req.url = path;
  req.headers = headers;

  let statusCode = 200;
  let responseText = '';
  const res = {
    setHeader() {},
    end(chunk?: string) {
      if (chunk) responseText += chunk;
    },
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
  } as unknown as ServerResponse;

  await handleSlackApiRoute(
    {
      prisma,
      appOrigin: slackConfig.appOrigin,
      allowAdminFallback: false,
      authToken: 'unused',
      viewerAssertionSecret: null,
      config: slackConfig,
      fetcher,
    },
    req,
    res,
  );

  return { status: statusCode, body: JSON.parse(responseText || '{}') as Record<string, unknown> };
}

describe('Slack Phase 1.5 Postgres integration', () => {
  const createdUserIds: string[] = [];
  const createdTeamIds: string[] = [];
  const createdLabelIds: string[] = [];
  let tempUploadsDir = '';
  let prevUploadsDir: string | undefined;
  let prevSecretKey: string | undefined;

  let teamId = '';
  let projectId = '';
  let labelId = '';
  let editorUserId = '';
  let viewerUserId = '';
  let installationId = '';

  beforeAll(async () => {
    prevUploadsDir = process.env.INVOLUTE_UPLOADS_DIR;
    prevSecretKey = process.env.INVOLUTE_SECRET_KEY;
    tempUploadsDir = mkdtempSync(join(tmpdir(), 'involute-slack-p15-'));
    process.env.INVOLUTE_UPLOADS_DIR = tempUploadsDir;
    process.env.INVOLUTE_SECRET_KEY = 'a'.repeat(64);

    const suffix = Date.now().toString(36);
    const editor = await prisma.user.create({
      data: {
        email: `slack-p15-editor-${suffix}@example.test`,
        name: 'Slack Editor',
        globalRole: 'USER',
        actorKind: 'HUMAN',
      },
    });
    const viewer = await prisma.user.create({
      data: {
        email: `slack-p15-viewer-${suffix}@example.test`,
        name: 'Slack Viewer',
        globalRole: 'USER',
        actorKind: 'HUMAN',
      },
    });
    editorUserId = editor.id;
    viewerUserId = viewer.id;
    createdUserIds.push(editorUserId, viewerUserId);

    const teamKey = `SP${suffix.slice(-4).toUpperCase()}`;
    const team = await prisma.team.create({
      data: {
        key: teamKey,
        name: 'Slack Phase 1.5 Team',
        visibility: 'PUBLIC',
        states: {
          create: [
            { name: 'Backlog', type: 'BACKLOG', position: 0 },
            { name: 'Ready', type: 'UNSTARTED', position: 1 },
            { name: 'In Progress', type: 'STARTED', position: 2 },
            { name: 'Done', type: 'COMPLETED', position: 3 },
          ],
        },
        memberships: {
          create: [
            { userId: editorUserId, role: 'EDITOR' },
            { userId: viewerUserId, role: 'VIEWER' },
          ],
        },
      },
      include: { states: true },
    });
    teamId = team.id;
    createdTeamIds.push(teamId);

    const readyState = team.states.find((s) => s.type === 'UNSTARTED')!;
    const project = await prisma.issue.create({
      data: {
        teamId,
        identifier: `${teamKey}-1`,
        title: 'Slack UX Project',
        kind: 'PROJECT',
        commitmentStatus: 'COMMITTED',
        stateId: readyState.id,
      },
    });
    projectId = project.id;
    await prisma.team.update({ where: { id: teamId }, data: { nextIssueNumber: 2 } });

    const label = await prisma.issueLabel.create({
      data: { name: `slack-p15-${suffix}` },
    });
    labelId = label.id;
    createdLabelIds.push(labelId);

    const installation = await prisma.slackInstallation.create({
      data: {
        slackTeamId: TEST_SLACK_TEAM,
        slackTeamName: 'Phase 1.5 Workspace',
        botUserId: 'U_BOT_P15',
        botTokenEncrypted: sealSecret('xoxb-phase15-test-token'),
        scopes: ['commands', 'chat:write', 'files:read', 'channels:history', 'app_mentions:read'],
        status: 'ACTIVE',
        installedById: editorUserId,
      },
    });
    installationId = installation.id;

    await prisma.slackUserLink.createMany({
      data: [
        { installationId, slackTeamId: TEST_SLACK_TEAM, slackUserId: TEST_SLACK_USER_EDITOR, userId: editorUserId },
        { installationId, slackTeamId: TEST_SLACK_TEAM, slackUserId: TEST_SLACK_USER_VIEWER, userId: viewerUserId },
      ],
    });
  });

  afterAll(async () => {
    await prisma.slackInboundEvent.deleteMany({ where: { slackTeamId: TEST_SLACK_TEAM } });
    if (installationId) {
      await prisma.slackThreadLink.deleteMany({ where: { installationId } });
      await prisma.slackInstallation.deleteMany({ where: { id: installationId } });
    }
    await prisma.slackUserLink.deleteMany({ where: { slackTeamId: TEST_SLACK_TEAM } });
    await prisma.attachment.deleteMany({ where: { teamId: { in: createdTeamIds } } });
    await prisma.comment.deleteMany({ where: { issue: { teamId: { in: createdTeamIds } } } });
    await prisma.workLink.deleteMany({ where: { from: { teamId: { in: createdTeamIds } } } });
    await prisma.workAudit.deleteMany({ where: { work: { teamId: { in: createdTeamIds } } } });
    await prisma.issue.deleteMany({ where: { teamId: { in: createdTeamIds } } });
    await prisma.workflowState.deleteMany({ where: { teamId: { in: createdTeamIds } } });
    await prisma.teamMembership.deleteMany({ where: { teamId: { in: createdTeamIds } } });
    await prisma.team.deleteMany({ where: { id: { in: createdTeamIds } } });
    await prisma.issueLabel.deleteMany({ where: { id: { in: createdLabelIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });

    if (prevUploadsDir === undefined) delete process.env.INVOLUTE_UPLOADS_DIR;
    else process.env.INVOLUTE_UPLOADS_DIR = prevUploadsDir;
    if (prevSecretKey === undefined) delete process.env.INVOLUTE_SECRET_KEY;
    else process.env.INVOLUTE_SECRET_KEY = prevSecretKey;
    if (tempUploadsDir) rmSync(tempUploadsDir, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  it('creates placed bug with parentId, labels, and synced Slack image attachment, then syncs file_share thread reply', async () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const mockFetcher: typeof fetch = async (url) => {
      const target = String(url);
      if (target.includes('files.slack.com/bug-shot.png')) {
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      if (target.includes('files.slack.com/reply.log')) {
        return new Response('stacktrace line 1\nstacktrace line 2', {
          status: 200,
          headers: { 'content-type': 'text/plain' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const created = await createWorkFromSlack(prisma, {
      slackTeamId: TEST_SLACK_TEAM,
      slackUserId: TEST_SLACK_USER_EDITOR,
      teamId,
      title: 'Upload fails with screenshot',
      description: 'Observed on prod.',
      isBug: true,
      priority: 2,
      stepsToReproduce: '1. Click upload\n2. Observe 500',
      parentId: projectId,
      labelIds: [labelId],
      channelId: 'C_BUGS',
      threadTs: '1700000100.000100',
      files: [
        {
          id: 'F_SHOT_1',
          name: 'bug-shot.png',
          mimetype: 'image/png',
          size: pngBytes.length,
          url_private_download: 'https://files.slack.com/bug-shot.png',
        },
      ],
      syncAttachments: true,
      fetcher: mockFetcher,
    });

    expect(created.issue.parentId).toBe(projectId);
    expect(created.parentIdentifier).toBeTruthy();
    expect(created.uploadedAttachments).toHaveLength(1);
    expect(created.uploadedAttachments[0]!.filename).toBe('bug-shot.png');
    expect(created.issue.description).toContain('![bug-shot.png](');

    // Now simulate a Slack thread reply with `subtype: 'file_share'` and a log file.
    const replyRes = await handleSlackEventPayload(
      prisma,
      {
        type: 'event_callback',
        team_id: TEST_SLACK_TEAM,
        event_id: `Ev_file_share_${Date.now()}`,
        event: {
          type: 'message',
          subtype: 'file_share',
          channel: 'C_BUGS',
          thread_ts: '1700000100.000100',
          user: TEST_SLACK_USER_EDITOR,
          text: 'Here is the server log',
          files: [
            {
              id: 'F_LOG_1',
              name: 'reply.log',
              mimetype: 'text/plain',
              url_private_download: 'https://files.slack.com/reply.log',
            },
          ],
        },
      },
      slackConfig,
      mockFetcher,
    );

    expect(replyRes.body.synced).toBe(true);
    const comments = await prisma.comment.findMany({ where: { issueId: created.issue.id } });
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toContain('Here is the server log');
    expect(comments[0]!.body).toContain('[reply.log](');

    const attachments = await prisma.attachment.findMany({ where: { issueId: created.issue.id } });
    expect(attachments).toHaveLength(2);
    expect(attachments.some((a) => a.commentId === comments[0]!.id && a.filename === 'reply.log')).toBe(true);
  });

  it('handles @Involute Linear Asks mode -> immediate Candidate + thread sync + in-card priority & cancel with ACL', async () => {
    // Seed a milestone with a repository to verify child work inherits parent repository (CONTAINS invariant).
    const defaultState = await prisma.workflowState.findFirstOrThrow({ where: { teamId } });
    const repoMilestone = await prisma.issue.create({
      data: {
        teamId,
        stateId: defaultState.id,
        identifier: 'INV-9901',
        title: 'Slack & AI Milestone',
        kind: 'MILESTONE',
        commitmentStatus: 'COMMITTED',
        repository: 'fakechris/Involute',
        repositoryProvider: 'github',
        repositoryHost: 'github.com',
      },
    });

    const slackApiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let cancelValue = '';
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );

    let llmCallCount = 0;
    const seenToolErrorMessages: string[] = [];

    const mockFetcher: typeof fetch = async (url, init) => {
      const target = String(url);
      if (target.endsWith('/chat/completions')) {
        llmCallCount += 1;
        const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role?: string; content?: string }>;
        };
        for (const m of reqBody.messages ?? []) {
          if (m.role === 'tool' && typeof m.content === 'string' && m.content.includes('"ok":false')) {
            seenToolErrorMessages.push(m.content);
          }
        }
        // Turn 1: intentionally pass a nonexistent parent to verify self-correcting agent loop.
        if (llmCallCount === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: 'call_bad_parent',
                        type: 'function',
                        function: {
                          name: 'create_work',
                          arguments: JSON.stringify({
                            isBug: false,
                            title: 'Add dark mode toggle in Slack settings',
                            description: 'Requested in #general thread.',
                            priority: 3,
                            parentIdentifier: 'INV-NONEXISTENT',
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        // Turn 2: after reading the error tool_result, self-correct parentIdentifier and retry.
        if (llmCallCount === 2) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: 'additional',
                        type: 'function',
                        function: {
                          name: 'create_work',
                          arguments: JSON.stringify({ title: 'Additional work', parentIdentifier: repoMilestone.identifier }),
                        },
                      },
                      {
                        id: 'call_good_parent',
                        type: 'function',
                        function: {
                          name: 'create_work',
                          arguments: JSON.stringify({
                            isBug: false,
                            title: 'Add dark mode toggle in Slack settings',
                            description: 'Requested in #general thread.',
                            priority: 3,
                            parentIdentifier: repoMilestone.identifier,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        // Turn 3: final concise confirmation after tool succeeded.
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: 'Created the dark mode toggle candidate under Slack & AI Milestone.',
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (target.includes('/api/conversations.replies')) {
        return new Response(JSON.stringify({ ok: true, messages: [] }), { status: 200 });
      }
      if (target.includes('/api/chat.getPermalink')) {
        return new Response(JSON.stringify({ ok: true, permalink: 'https://slack.example/p123' }), { status: 200 });
      }
      if (target.includes('https://files.slack.com/files-pri/T1-F1/screenshot.png')) {
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      if (target.includes('/api/chat.postMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        slackApiCalls.push({ method: 'chat.postMessage', body });
        const blocks = (body.blocks ?? []) as Array<{ type?: string; elements?: Array<{ action_id?: string; value?: string }> }>;
        const actionsBlock = blocks.find((b) => b.type === 'actions');
        const cancelBtn = actionsBlock?.elements?.find((e) => e.action_id === 'involute_cancel_linked_work');
        if (cancelBtn?.value) cancelValue = cancelBtn.value;
        return new Response(JSON.stringify({ ok: true, ts: '1700000200.000200' }), { status: 200 });
      }
      if (target.includes('/api/chat.update')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        slackApiCalls.push({ method: 'chat.update', body });
        return new Response(JSON.stringify({ ok: true, ts: '1700000200.000200' }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const issuesBefore = await prisma.issue.count({ where: { teamId } });

    // Linear Asks mode: @Involute immediately creates a Candidate and links the thread.
    const mentionRes = await handleSlackEventPayload(
      prisma,
      {
        type: 'event_callback',
        team_id: TEST_SLACK_TEAM,
        event_id: `Ev_mention_${Date.now()}`,
        event: {
          type: 'app_mention',
          channel: 'C_GENERAL',
          ts: '1700000200.000100',
          user: TEST_SLACK_USER_EDITOR,
          text: '<@U_BOT_P15> Add dark mode toggle in Slack settings',
        },
      },
      slackConfig,
      mockFetcher,
      { provider: 'custom', baseUrl: 'https://llm.example/v1', apiKey: 'sk-test', model: 'gpt-4o-mini', wire: 'openai', auth: 'bearer' },
    );

    expect(mentionRes.body.created).toBe(true);
    expect(mentionRes.body.source).toBe('llm');
    expect(llmCallCount).toBe(3);
    expect(seenToolErrorMessages.some((m) => m.includes('INV-NONEXISTENT'))).toBe(true);
    expect(await prisma.issue.count({ where: { teamId } })).toBe(issuesBefore + 2);

    const createdIssue = await prisma.issue.findFirst({
      where: { teamId, title: 'Add dark mode toggle in Slack settings' },
    });
    expect(createdIssue).toBeTruthy();
    expect(createdIssue!.commitmentStatus).toBe('CANDIDATE');
    expect(createdIssue!.priority).toBe(3);
    expect(createdIssue!.parentId).toBe(repoMilestone.id);
    expect(createdIssue!.repository).toBe('fakechris/Involute');
    const cards = slackApiCalls.filter((call) => call.method === 'chat.postMessage').map((call) => JSON.stringify(call.body.blocks));
    expect(cards).toHaveLength(2);
    expect(cards[0]).not.toContain('involute_cancel_linked_work');
    expect(cards[0]).not.toContain('automatically sync');
    expect(cards[1]).toContain('automatically sync');
    expect(cancelValue).toBe(`${createdIssue!.id}:${createdIssue!.revision}:decline`);

    // Second @Involute in the same thread does NOT create a duplicate issue.
    const secondMentionRes = await handleSlackEventPayload(
      prisma,
      {
        type: 'event_callback',
        team_id: TEST_SLACK_TEAM,
        event_id: `Ev_mention_dup_${Date.now()}`,
        event: {
          type: 'app_mention',
          channel: 'C_GENERAL',
          ts: '1700000200.000250',
          thread_ts: '1700000200.000100',
          user: TEST_SLACK_USER_EDITOR,
          text: '<@U_BOT_P15> also check dark theme contrast',
        },
      },
      slackConfig,
      mockFetcher,
    );
    expect(secondMentionRes.body.alreadyLinked).toBe(true);
    expect(await prisma.issue.count({ where: { teamId } })).toBe(issuesBefore + 2);

    // Plain reply in the thread (no @Involute) with a screenshot syncs comment + file AND posts confirmation.
    const replyRes = await handleSlackEventPayload(
      prisma,
      {
        type: 'event_callback',
        team_id: TEST_SLACK_TEAM,
        event_id: `Ev_reply_file_${Date.now()}`,
        event: {
          type: 'message',
          subtype: 'file_share',
          channel: 'C_GENERAL',
          ts: '1700000200.000300',
          thread_ts: '1700000200.000100',
          user: TEST_SLACK_USER_EDITOR,
          text: 'Attach this screenshot please',
          files: [
            {
              id: 'F1',
              name: 'screenshot.png',
              mimetype: 'image/png',
              size: pngBytes.length,
              url_private_download: 'https://files.slack.com/files-pri/T1-F1/screenshot.png',
            },
          ],
        },
      },
      slackConfig,
      mockFetcher,
    );
    expect(replyRes.body.synced).toBe(true);
    const syncedAttachments = await prisma.attachment.findMany({ where: { issueId: createdIssue!.id } });
    expect(syncedAttachments).toHaveLength(1);
    expect(syncedAttachments[0]!.filename).toBe('screenshot.png');
    expect(
      slackApiCalls.some(
        (c) => c.method === 'chat.postMessage' && String(c.body.text ?? '').includes('screenshot.png'),
      ),
    ).toBe(true);

    // Authorized editor changes priority in-card from 3 -> 1.
    await invokeSlackRoute(
      {
        type: 'block_actions',
        team: { id: TEST_SLACK_TEAM },
        user: { id: TEST_SLACK_USER_EDITOR },
        channel: { id: 'C_GENERAL' },
        message: { ts: '1700000200.000200', thread_ts: '1700000200.000100' },
        actions: [
          {
            action_id: 'involute_change_priority',
            selected_option: { value: `${createdIssue!.id}:1` },
          },
        ],
      },
      mockFetcher,
    );
    const updatedAfterEditor = await prisma.issue.findUnique({ where: { id: createdIssue!.id } });
    expect(updatedAfterEditor!.priority).toBe(1);

    // Viewer-only user attempts to change priority -> must be refused (stays 1).
    await invokeSlackRoute(
      {
        type: 'block_actions',
        team: { id: TEST_SLACK_TEAM },
        user: { id: TEST_SLACK_USER_VIEWER },
        channel: { id: 'C_GENERAL' },
        message: { ts: '1700000200.000200', thread_ts: '1700000200.000100' },
        actions: [
          {
            action_id: 'involute_change_priority',
            selected_option: { value: `${createdIssue!.id}:4` },
          },
        ],
      },
      mockFetcher,
    );
    const updatedAfterViewer = await prisma.issue.findUnique({ where: { id: createdIssue!.id } });
    expect(updatedAfterViewer!.priority).toBe(1);

    const currentValue = `${createdIssue!.id}:${updatedAfterEditor!.revision}:decline`;
    expect(JSON.stringify(slackApiCalls.filter((call) => call.method === 'chat.update'))).toContain(currentValue);
    for (const value of [createdIssue!.id, cancelValue, currentValue.replace('decline', 'cancel')]) {
      await invokeSlackRoute({
        type: 'block_actions', team: { id: TEST_SLACK_TEAM }, user: { id: TEST_SLACK_USER_EDITOR },
        channel: { id: 'C_GENERAL' }, message: { ts: '1700000200.000200', thread_ts: '1700000200.000100' },
        actions: [{ action_id: 'involute_cancel_linked_work', value }],
      }, mockFetcher);
      expect(await prisma.slackThreadLink.count({ where: { issueId: createdIssue!.id } })).toBe(1);
    }

    // Viewer-only user cannot cancel via in-card Cancel button.
    await invokeSlackRoute(
      {
        type: 'block_actions',
        team: { id: TEST_SLACK_TEAM },
        user: { id: TEST_SLACK_USER_VIEWER },
        channel: { id: 'C_GENERAL' },
        message: { ts: '1700000200.000200', thread_ts: '1700000200.000100' },
        actions: [{ action_id: 'involute_cancel_linked_work', value: currentValue }],
      },
      mockFetcher,
    );
    const afterViewerCancel = await prisma.issue.findUnique({ where: { id: createdIssue!.id } });
    expect(afterViewerCancel!.commitmentStatus).toBe('CANDIDATE');

    // Authorized editor cancels via in-card Cancel button -> rejects candidate and unlinks thread.
    await invokeSlackRoute(
      {
        type: 'block_actions',
        team: { id: TEST_SLACK_TEAM },
        user: { id: TEST_SLACK_USER_EDITOR },
        channel: { id: 'C_GENERAL' },
        message: { ts: '1700000200.000200', thread_ts: '1700000200.000100' },
        actions: [{ action_id: 'involute_cancel_linked_work', value: currentValue }],
      },
      mockFetcher,
    );
    const afterEditorCancel = await prisma.issue.findUnique({ where: { id: createdIssue!.id } });
    expect(afterEditorCancel!.commitmentStatus).toBe('REJECTED');
    expect(await prisma.slackThreadLink.count({ where: { issueId: createdIssue!.id } })).toBe(0);
    expect(
      slackApiCalls.some((c) => c.method === 'chat.update' && String(c.body.text ?? '').includes('Declined') && String(c.body.text).includes('sync stopped')),
    ).toBe(true);
  });

  it('keeps the thread linked if cancellation is unavailable, then stops sync on a successful cancellation', async () => {
    const owner = { slackTeamId: TEST_SLACK_TEAM, slackUserId: TEST_SLACK_USER_EDITOR };
    const { issue } = await createWorkFromSlack(prisma, {
      ...owner, title: 'Cancel only on success', teamId, parentId: projectId, commitmentStatus: 'COMMITTED',
      channelId: 'C_TEST', threadTs: '1700000200.000900', syncAttachments: false,
    });
    const cancel = () => cancelWorkFromSlack(prisma, {
      ...owner, issueId: issue.id, expectedRevision: issue.revision, action: 'cancel', channelId: 'C_TEST', threadTs: '1700000200.000900',
    });
    const links = () => prisma.slackThreadLink.count({ where: { issueId: issue.id } });
    await expect(cancel()).rejects.toThrow(/Canceled/);
    expect(await links()).toBe(1);
    const state = await prisma.workflowState.create({ data: { teamId, type: 'CANCELED', name: 'Canceled', position: 4 } });
    expect((await cancel()).issue.stateId).toBe(state.id);
    expect(await links()).toBe(0);
  });

  it('answers @Involute status questions via get_work tool without creating unnecessary issues', async () => {
    const defaultState = await prisma.workflowState.findFirstOrThrow({ where: { teamId } });
    const milestone = await prisma.issue.create({
      data: {
        teamId,
        stateId: defaultState.id,
        identifier: 'INV-9902',
        title: 'Burndown UX Milestone',
        kind: 'MILESTONE',
        commitmentStatus: 'COMMITTED',
        description: 'Improve milestone selector discoverability.',
      },
    });

    const postedTexts: string[] = [];
    let turn = 0;
    const qaFetcher: typeof fetch = async (url, init) => {
      const target = String(url);
      if (target.endsWith('/chat/completions')) {
        turn += 1;
        if (turn === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: 'call_get_1',
                        type: 'function',
                        function: {
                          name: 'get_work',
                          arguments: JSON.stringify({ identifier: milestone.identifier }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: 'INV-9902 (Burndown UX Milestone) is currently committed and focused on selector discoverability.',
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (target.includes('/api/conversations.replies')) {
        return new Response(JSON.stringify({ ok: true, messages: [] }), { status: 200 });
      }
      if (target.includes('/api/chat.getPermalink')) {
        return new Response(JSON.stringify({ ok: true, permalink: 'https://slack.example/p9902' }), { status: 200 });
      }
      if (target.includes('/api/chat.postMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
        if (body.text) postedTexts.push(body.text);
        return new Response(JSON.stringify({ ok: true, ts: '1700000300.000200' }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const issuesBefore = await prisma.issue.count({ where: { teamId } });
    const res = await handleSlackEventPayload(
      prisma,
      {
        type: 'event_callback',
        team_id: TEST_SLACK_TEAM,
        event_id: `Ev_qa_${Date.now()}`,
        event: {
          type: 'app_mention',
          channel: 'C_GENERAL',
          ts: '1700000300.000100',
          user: TEST_SLACK_USER_EDITOR,
          text: '<@U_BOT_P15> INV-9902 进展如何？',
        },
      },
      slackConfig,
      qaFetcher,
      { provider: 'custom', baseUrl: 'https://llm.example/v1', apiKey: 'sk-test', model: 'gpt-4o-mini', wire: 'openai', auth: 'bearer' },
    );

    expect(res.body.replied).toBe(true);
    expect(turn).toBe(2);
    expect(await prisma.issue.count({ where: { teamId } })).toBe(issuesBefore);
    expect(postedTexts.some((t) => t.includes('INV-9902'))).toBe(true);
  });
  it('acknowledges encrypted mentions before processing, retries reads and creates only once across workers', async () => {
    const eventId = 'Ev_queued_mention';
    const event = { type: 'app_mention', channel: 'C_GENERAL', ts: '1700000900.000100', user: TEST_SLACK_USER_EDITOR, text: 'Add custom report filters' };
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ok: true, messages: [], ts: '1700000900.000200' })));
    const deliver = () => invokeSlackRoute({ type: 'event_callback', team_id: TEST_SLACK_TEAM, event_id: eventId, event }, fetcher, '/api/slack/events');
    const receipt = () => prisma.slackInboundEvent.findUniqueOrThrow({ where: { eventId } });
    const count = () => prisma.issue.count({ where: { teamId } });
    const before = await count();
    expect(await deliver()).toEqual({ status: 200, body: { ok: true } });
    expect((await deliver()).body.duplicate).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    const queued = await receipt();
    expect(queued.phase).toBe('queued');
    expect(queued.payloadEncrypted).not.toContain(event.text);
    expect(await count()).toBe(before);

    const configRead = vi.spyOn(prisma.llmProviderSettings, 'findUnique').mockRejectedValueOnce(new Error('settings unavailable'));
    try {
      await consumeMention(prisma, slackConfig, fetcher);
      expect(await receipt()).toMatchObject({ phase: 'queued', attempt: 1 });
      expect(await count()).toBe(before);
    } finally {
      configRead.mockRestore();
    }
    await prisma.slackInboundEvent.update({ where: { eventId }, data: { availableAt: new Date(0) } });
    const quota = vi.spyOn(settings, 'checkLlmExtractRateLimit');
    const model = vi.spyOn(settings, 'resolveEffectiveLlmConfig').mockResolvedValueOnce(
      settings.resolveEnvLlmConfig({ SLACK_LLM_BASE_URL: 'https://example.test', SLACK_LLM_API_KEY: 'test' }),
    );
    const read = vi.spyOn(prisma.issueLabel, 'findMany').mockRejectedValueOnce(new Error('unavailable'));
    try {
      await consumeMention(prisma, slackConfig, fetcher);
      expect(read).toHaveBeenCalled();
      expect(quota).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
      quota.mockRestore();
      model.mockRestore();
    }
    expect(await receipt()).toMatchObject({ phase: 'queued', attempt: 2 });
    expect(await count()).toBe(before);
    // A replacement worker finds an expired read lease after a restart.
    await prisma.slackInboundEvent.update({ where: { eventId }, data: { phase: 'reading', availableAt: new Date(0) } });
    await Promise.all([consumeMention(prisma, slackConfig, fetcher), consumeMention(prisma, slackConfig, fetcher)]);
    expect(await receipt()).toMatchObject({ phase: 'completed', attempt: 3, payloadEncrypted: null, availableAt: null });
    expect(await count()).toBe(before + 1);
    expect((await deliver()).body.duplicate).toBe(true);
    expect(await consumeMention(prisma, slackConfig, fetcher)).toBe(false);
  });

  it('does not retry an ambiguous reply or a crashed writer', async () => {
    const eventId = 'Ev_unknown_reply';
    const event = { type: 'app_mention', channel: 'C_GENERAL', ts: '1700000999.000100', user: 'unbound', text: 'Hello' };
    const fetcher = vi.fn(async () => { throw new Error('reply lost'); });
    await invokeSlackRoute({ type: 'event_callback', team_id: TEST_SLACK_TEAM, event_id: eventId, event }, fetcher, '/api/slack/events');
    await consumeMention(prisma, slackConfig, fetcher);
    const receipt = () => prisma.slackInboundEvent.findUniqueOrThrow({ where: { eventId } });
    expect(await receipt()).toMatchObject({ phase: 'uncertain', availableAt: null, payloadEncrypted: null });
    const calls = fetcher.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    await prisma.slackInboundEvent.update({ where: { eventId }, data: { phase: 'applying', availableAt: new Date(0) } });
    await consumeMention(prisma, slackConfig, fetcher);
    expect(await receipt()).toMatchObject({ phase: 'uncertain', availableAt: null, payloadEncrypted: null });
    expect(fetcher).toHaveBeenCalledTimes(calls);
  });

  it('aborts a stalled provider request and continues with the next receipt', async () => {
    const event = { type: 'app_mention', channel: 'C_GENERAL', ts: '1700000998.000100', user: 'unbound', text: 'Hello' };
    const deliver = (eventId: string) => invokeSlackRoute(
      { type: 'event_callback', team_id: TEST_SLACK_TEAM, event_id: eventId, event }, fetcher, '/api/slack/events',
    );
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(async (_, init) => {
        if (!init?.signal) throw new Error('missing deadline');
        return new Promise<Response>((_, reject) => {
          init.signal!.addEventListener('abort', () => reject(new Error('deadline exceeded')), { once: true });
          queueMicrotask(() => controller.abort());
        });
      })
      .mockImplementation(async () => new Response(JSON.stringify({ ok: true, ts: '123' })));
    const controller = new AbortController();
    await deliver('Ev_stalled');
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(controller.signal);
    try {
      await consumeMention(prisma, slackConfig, fetcher);
      expect(timeout).toHaveBeenCalledWith(30_000);
      expect(controller.signal.aborted).toBe(true);
    } finally {
      timeout.mockRestore();
    }
    await deliver('Ev_next');
    await consumeMention(prisma, slackConfig, fetcher);
    expect(await prisma.slackInboundEvent.findUnique({ where: { eventId: 'Ev_next' } })).toMatchObject({ phase: 'completed' });
  });

  it('reports a model outage without turning a question into a new candidate', async () => {
    const before = await prisma.issue.count({ where: { teamId } });
    const replies: string[] = [];
    const result = await handleSlackEventPayload(prisma, {
      type: 'event_callback', team_id: TEST_SLACK_TEAM, event_id: 'Ev_model_outage',
      event: { type: 'app_mention', channel: 'C_GENERAL', ts: '1700000990.000100', user: TEST_SLACK_USER_EDITOR, text: 'What changed?' },
    }, slackConfig, async (url, init) => {
      if (String(url).includes('llm.example')) return new Response('unavailable', { status: 503 });
      if (String(url).includes('chat.postMessage')) replies.push(String(init?.body));
      return new Response(JSON.stringify({ ok: true, messages: [], ts: '123' }));
    }, { provider: 'custom', baseUrl: 'https://llm.example/v1', apiKey: 'test', model: 'test', wire: 'openai', auth: 'bearer' });
    expect(result.body.outcome).toBe('interrupted');
    expect(replies).toHaveLength(1);
    expect(await prisma.issue.count({ where: { teamId } })).toBe(before);
  });

});
