import { createHmac } from 'node:crypto';
import { PrismaClient, type Team, type User } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProjectEnvironment } from '../../prisma/env.ts';
import { testParentId } from '../test-placement.js';
import { DEFAULT_TEAM_KEY, resetAndSeed } from '../../prisma/seed-helpers.ts';
import type { GraphQLContext } from '../auth.ts';
import { createIssue } from '../issue-service.ts';
import { EMPTY_SHARE_SCOPE } from '../project-sharing.ts';
import { openSecret } from '../secret-box.ts';
import { writeActorFromViewer } from '../work-service.ts';
import { signSlackToken, verifySlackSignature, verifySlackToken } from './crypto.ts';
import {
  SLACK_ADMIN_ONLY_MESSAGE,
  SLACK_LINK_CONFLICT_MESSAGE,
  SLACK_PRIVATE_ROUTE_ACK_MESSAGE,
  completeSlackInstall,
  confirmSlackUserLink,
  createWorkFromSlack,
  updateIssuePriorityFromSlack,
  deliverSlackChannelNotifications,
  disconnectSlackInstallation,
  handleSlackEventPayload,
  handleSlackSlashCommand,
  mintSlackLinkUrl,
  removeSlackUserLink,
  resolveBoundSlackContext,
  startSlackInstall,
  upsertSlackChannelRoute,
  type SlackEnvConfig,
} from './service.ts';

loadProjectEnvironment();
process.env.INVOLUTE_SECRET_KEY = process.env.INVOLUTE_SECRET_KEY || 'test-slack-secret-key-0123456789';

const prisma = new PrismaClient();

const TEST_CONFIG: SlackEnvConfig = {
  appOrigin: 'https://involute.example.com',
  clientId: 'slack-client-id',
  clientSecret: 'slack-client-secret',
  signingSecret: 'slack-signing-secret',
  scopes: ['commands', 'chat:write', 'links:read', 'links:write'],
};

function makeContext(viewer: User): GraphQLContext {
  return {
    authMode: 'session',
    isTrustedSystem: false,
    prisma,
    shareScope: EMPTY_SHARE_SCOPE,
    viewer,
  };
}

function mockJsonFetch(body: unknown) {
  return (async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch;
}

describe('Slack HMAC signing & short-lived tokens (INV-3838)', () => {
  it('verifies valid X-Slack-Signature and rejects invalid or replayed requests', () => {
    const nowMs = 1_700_000_000_000;
    const ts = String(Math.floor(nowMs / 1000));
    const rawBody = JSON.stringify({ type: 'url_verification', challenge: 'abc' });
    const sig = `v0=${createHmac('sha256', 'my-secret').update(`v0:${ts}:${rawBody}`).digest('hex')}`;

    expect(
      verifySlackSignature({
        rawBody,
        timestampHeader: ts,
        signatureHeader: sig,
        signingSecret: 'my-secret',
        nowMs,
      }),
    ).toBe(true);

    // Wrong signature
    expect(
      verifySlackSignature({
        rawBody,
        timestampHeader: ts,
        signatureHeader: 'v0=0000',
        signingSecret: 'my-secret',
        nowMs,
      }),
    ).toBe(false);

    // Stale (> 5 minutes old)
    expect(
      verifySlackSignature({
        rawBody,
        timestampHeader: String(Math.floor(nowMs / 1000) - 301),
        signatureHeader: sig,
        signingSecret: 'my-secret',
        nowMs,
      }),
    ).toBe(false);
  });

  it('signs and verifies short-lived tokens and rejects tampering or expiry', () => {
    const nowMs = 1_700_000_000_000;
    const token = signSlackToken({ kind: 'link', slackTeamId: 'T1', slackUserId: 'U1', exp: nowMs + 60_000 }, 'sec');
    expect(verifySlackToken<{ kind: string; exp: number }>(token, 'sec', nowMs)).toMatchObject({ kind: 'link' });
    expect(verifySlackToken(token, 'wrong-sec', nowMs)).toBeNull();
    expect(verifySlackToken(token, 'sec', nowMs + 60_001)).toBeNull();
    expect(verifySlackToken(`${token}x`, 'sec', nowMs)).toBeNull();
  });
});

describe('Multi-workspace Slack integration (INV-3838)', () => {
  let admin: User;
  let member: User;
  let outsider: User;
  let publicTeam: Team;
  let privateTeam: Team;

  beforeEach(async () => {
    await prisma.slackInboundEvent.deleteMany();
    await prisma.slackThreadLink.deleteMany();
    await prisma.slackChannelRoute.deleteMany();
    await prisma.slackUserLink.deleteMany();
    await prisma.slackInstallation.deleteMany();
    await resetAndSeed(prisma);

    publicTeam = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    await prisma.team.update({ where: { id: publicTeam.id }, data: { visibility: 'PUBLIC' } });
    privateTeam = await prisma.team.create({
      data: {
        key: 'SEC',
        name: 'Private Security Team',
        visibility: 'PRIVATE',
        states: {
          create: [
            { name: 'Ready', type: 'UNSTARTED', position: 0 },
            { name: 'In Progress', type: 'STARTED', position: 1 },
          ],
        },
      },
    });

    admin = await prisma.user.create({
      data: { name: 'Admin Person', email: 'slack-admin@example.com', globalRole: 'ADMIN', actorKind: 'HUMAN' },
    });
    member = await prisma.user.create({
      data: { name: 'Team Editor', email: 'slack-member@example.com', globalRole: 'USER', actorKind: 'HUMAN' },
    });
    outsider = await prisma.user.create({
      data: { name: 'Outside Viewer', email: 'slack-outsider@example.com', globalRole: 'USER', actorKind: 'HUMAN' },
    });

    await prisma.teamMembership.createMany({
      data: [
        { teamId: publicTeam.id, userId: member.id, role: 'EDITOR' },
        { teamId: privateTeam.id, userId: admin.id, role: 'OWNER' },
        { teamId: publicTeam.id, userId: outsider.id, role: 'VIEWER' },
      ],
    });
  });

  afterAll(async () => {
    await prisma.slackInboundEvent.deleteMany();
    await prisma.slackThreadLink.deleteMany();
    await prisma.slackChannelRoute.deleteMany();
    await prisma.slackUserLink.deleteMany();
    await prisma.slackInstallation.deleteMany();
    await prisma.$disconnect();
  });

  async function installWorkspace(teamId: string, teamName: string, token: string) {
    const { url } = startSlackInstall(makeContext(admin), TEST_CONFIG);
    const state = new URL(url).searchParams.get('state');
    return completeSlackInstall(prisma, {
      code: 'oauth-code',
      state,
      viewer: admin,
      config: TEST_CONFIG,
      fetcher: mockJsonFetch({
        ok: true,
        access_token: token,
        bot_user_id: `B_${teamId}`,
        scope: 'commands,chat:write',
        team: { id: teamId, name: teamName },
      }),
    });
  }

  it('connects multiple Slack workspaces with sealed bot tokens and restricts install to admins', async () => {
    expect(() => startSlackInstall(makeContext(member), TEST_CONFIG)).toThrow(SLACK_ADMIN_ONLY_MESSAGE);

    const ws1 = await installWorkspace('T_ALPHA', 'Alpha Workspace', 'xoxb-alpha-token');
    const ws2 = await installWorkspace('T_BETA', 'Beta Workspace', 'xoxb-beta-token');

    expect(ws1.slackTeamId).toBe('T_ALPHA');
    expect(ws2.slackTeamId).toBe('T_BETA');
    expect(ws1.botTokenEncrypted).not.toContain('xoxb-alpha-token');
    expect(openSecret(ws1.botTokenEncrypted!)).toBe('xoxb-alpha-token');
    expect(openSecret(ws2.botTokenEncrypted!)).toBe('xoxb-beta-token');

    // Uninstall wipes sealed token and marks DISCONNECTED
    await handleSlackEventPayload(
      prisma,
      { type: 'event_callback', team_id: 'T_BETA', event_id: 'EvUninstall1', event: { type: 'app_uninstalled' } },
      TEST_CONFIG,
    );
    const reloaded = await prisma.slackInstallation.findUniqueOrThrow({ where: { id: ws2.id } });
    expect(reloaded.status).toBe('DISCONNECTED');
    expect(reloaded.botTokenEncrypted).toBeNull();

    // Admin disconnect works for remaining workspace
    const disconnected = await disconnectSlackInstallation(prisma, makeContext(admin), ws1.id);
    expect(disconnected.status).toBe('DISCONNECTED');
    expect(disconnected.botTokenEncrypted).toBeNull();
  });

  it('enforces explicit personal linking without email auto-match and prevents takeover', async () => {
    await installWorkspace('T_ALPHA', 'Alpha Workspace', 'xoxb-alpha-token');

    // Unbound slash command prompts with signed personal link URL
    const prompt = await handleSlackSlashCommand(
      prisma,
      { teamId: 'T_ALPHA', userId: 'U_MEMBER', channelId: 'C1', text: 'Fix login' },
      TEST_CONFIG,
    );
    expect(prompt.response_type).toBe('ephemeral');
    expect(prompt.text).toContain('/slack/link?token=');

    const linkUrl = mintSlackLinkUrl({
      appOrigin: TEST_CONFIG.appOrigin,
      signingSecret: TEST_CONFIG.signingSecret!,
      slackTeamId: 'T_ALPHA',
      slackUserId: 'U_MEMBER',
    });
    const token = new URL(linkUrl).searchParams.get('token')!;

    const link = await confirmSlackUserLink(prisma, makeContext(member), token, TEST_CONFIG);
    expect(link.userId).toBe(member.id);

    // Different Involute user cannot hijack the same Slack member link
    await expect(confirmSlackUserLink(prisma, makeContext(outsider), token, TEST_CONFIG)).rejects.toThrow(
      SLACK_LINK_CONFLICT_MESSAGE,
    );

    // Delegated context is ALWAYS non-trusted
    const principal = await resolveBoundSlackContext(prisma, 'T_ALPHA', 'U_MEMBER');
    expect(principal).not.toBeNull();
    expect(principal!.context.isTrustedSystem).toBe(false);
    expect(principal!.context.authMode).toBe('slack-delegated');
    expect(principal!.user.id).toBe(member.id);

    // `/involute help` returns ephemeral usage instructions without opening a modal.
    let modalOpened = false;
    const helpRes = await handleSlackSlashCommand(
      prisma,
      { teamId: 'T_ALPHA', userId: 'U_MEMBER', channelId: 'C1', text: 'help', triggerId: 'trig_help' },
      TEST_CONFIG,
      async () => {
        modalOpened = true;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    );
    expect(helpRes.response_type).toBe('ephemeral');
    expect(helpRes.text).toContain('@Involute');
    expect(helpRes.text).toContain('without a preview');
    expect(helpRes.text).toContain('new thread');
    expect(helpRes.text).toContain('Decline');
    expect(helpRes.text).toContain('Cancel');
    expect(helpRes.text).toContain('/involute help');
    expect(modalOpened).toBe(false);

    await removeSlackUserLink(prisma, makeContext(member), link.id);
    expect(await resolveBoundSlackContext(prisma, 'T_ALPHA', 'U_MEMBER')).toBeNull();
  });

  it('creates work and bugs strictly under bound member permissions and syncs linked thread comments', async () => {
    await installWorkspace('T_ALPHA', 'Alpha Workspace', 'xoxb-alpha-token');

    const memberToken = new URL(
      mintSlackLinkUrl({
        appOrigin: TEST_CONFIG.appOrigin,
        signingSecret: TEST_CONFIG.signingSecret!,
        slackTeamId: 'T_ALPHA',
        slackUserId: 'U_MEMBER',
      }),
    ).searchParams.get('token')!;
    await confirmSlackUserLink(prisma, makeContext(member), memberToken, TEST_CONFIG);

    const outsiderToken = new URL(
      mintSlackLinkUrl({
        appOrigin: TEST_CONFIG.appOrigin,
        signingSecret: TEST_CONFIG.signingSecret!,
        slackTeamId: 'T_ALPHA',
        slackUserId: 'U_OUTSIDER',
      }),
    ).searchParams.get('token')!;
    await confirmSlackUserLink(prisma, makeContext(outsider), outsiderToken, TEST_CONFIG);

    // Member (EDITOR on publicTeam) can create work and link thread
    const { issue } = await createWorkFromSlack(prisma, {
      slackTeamId: 'T_ALPHA',
      slackUserId: 'U_MEMBER',
      teamId: publicTeam.id,
      title: 'Created from Slack thread',
      description: 'Context from Slack',
      channelId: 'C_ENG',
      threadTs: '1700000000.000100',
    });
    expect(issue.teamId).toBe(publicTeam.id);

    const parentId = await testParentId(prisma, publicTeam.id);
    const download = vi.fn(async () => new Response('test log', { headers: { 'content-type': 'text/plain' } }));
    const declaration = {
      files: [{ id: 'test-log', name: 'log.txt', mimetype: 'text/plain', url_private: 'https://files.slack.com/files-pri/test/log.txt' }],
      fetcher: download,
      messageTs: '1700000000.000102', channelId: 'C_ENG',
      slackTeamId: 'T_ALPHA', slackUserId: 'U_MEMBER', teamId: publicTeam.id, parentId,
      title: 'Service outage', description: 'All orders fail.', isIncident: true, severity: 'SEV1',
    };
    const { issue: incident } = await createWorkFromSlack(prisma, declaration);
    expect((await createWorkFromSlack(prisma, declaration)).issue.id).toBe(incident.id);
    expect(download).toHaveBeenCalledTimes(1);
    expect(await prisma.attachment.count({ where: { issueId: incident.id } })).toBe(1);
    expect((await updateIssuePriorityFromSlack(prisma, { ...declaration, issueId: incident.id, priority: 1 })).isIncident).toBe(true);
    expect(incident).toMatchObject({ commitmentStatus: 'COMMITTED', assigneeId: member.id, severity: 'SEV1', parentId });
    const details = await prisma.issue.findUniqueOrThrow({ where: { id: incident.id }, include: { state: true, labels: true } });
    expect(details.state.type).toBe('STARTED');
    expect(details.labels.map((label) => label.name.toLowerCase())).toContain('incident');
    expect(await prisma.eventOutbox.count({ where: { type: 'incident.declared' } })).toBe(1);

    // Member CANNOT write to privateTeam (no membership)
    await expect(
      createWorkFromSlack(prisma, {
        slackTeamId: 'T_ALPHA',
        slackUserId: 'U_MEMBER',
        teamId: privateTeam.id,
        title: 'Unauthorized private write',
      }),
    ).rejects.toThrow();

    // Outsider (VIEWER on publicTeam) CANNOT create work
    await expect(
      createWorkFromSlack(prisma, {
        slackTeamId: 'T_ALPHA',
        slackUserId: 'U_OUTSIDER',
        teamId: publicTeam.id,
        title: 'Viewer write attempt',
      }),
    ).rejects.toThrow();

    // Bug creation enforces priority & steps
    await expect(
      createWorkFromSlack(prisma, {
        slackTeamId: 'T_ALPHA',
        slackUserId: 'U_MEMBER',
        teamId: publicTeam.id,
        title: 'Broken checkout',
        isBug: true,
        priority: 2,
        stepsToReproduce: '',
      }),
    ).rejects.toThrow();

    // Linked thread reply from bound member syncs comment once (deduplicated by event_id)
    const replyPayload = {
      type: 'event_callback',
      team_id: 'T_ALPHA',
      event_id: 'EvReply1',
      event: {
        type: 'message',
        channel: 'C_ENG',
        thread_ts: '1700000000.000100',
        user: 'U_MEMBER',
        text: 'Follow-up details from Slack',
      },
    };
    const receipt = vi.spyOn(prisma.slackInboundEvent, 'create').mockRejectedValueOnce(new Error('receipt unavailable'));
    try {
      await expect(handleSlackEventPayload(prisma, replyPayload, TEST_CONFIG)).rejects.toThrow('receipt unavailable');
    } finally {
      receipt.mockRestore();
    }
    const first = await handleSlackEventPayload(prisma, replyPayload, TEST_CONFIG);
    const second = await handleSlackEventPayload(prisma, replyPayload, TEST_CONFIG);
    expect(first.body).toMatchObject({ ok: true, synced: true });
    expect(second.body).toMatchObject({ ok: true, duplicate: true });

    // Unbound user reply is ignored, never spoofed
    const unboundRes = await handleSlackEventPayload(
      prisma,
      {
        type: 'event_callback',
        team_id: 'T_ALPHA',
        event_id: 'EvReplyUnbound',
        event: {
          type: 'message',
          channel: 'C_ENG',
          thread_ts: '1700000000.000100',
          user: 'U_STRANGER',
          text: 'Should not sync',
        },
      },
      TEST_CONFIG,
    );
    expect(unboundRes.body).toMatchObject({ ok: true, ignored: 'unbound' });

    const comments = await prisma.comment.findMany({ where: { issueId: issue.id } });
    expect(comments).toHaveLength(1);
    expect(comments[0]!.userId).toBe(member.id);
    expect(comments[0]!.body).toBe('Follow-up details from Slack');
  });

  it('guards private team channel routing and prevents private link_shared unfurl leakage', async () => {
    const ws = await installWorkspace('T_ALPHA', 'Alpha Workspace', 'xoxb-alpha-token');

    // Private team route refused without explicit allowPrivateSummary
    await expect(
      upsertSlackChannelRoute(prisma, makeContext(admin), {
        installationId: ws.id,
        teamId: privateTeam.id,
        channelId: 'C_PRIVATE',
        channelName: '#sec-alerts',
        eventTypes: ['bug.reported'],
        allowPrivateSummary: false,
      }),
    ).rejects.toThrow(SLACK_PRIVATE_ROUTE_ACK_MESSAGE);

    // Private issue must NOT unfurl in an unauthorized channel
    const secretIssue = await createIssue(
      prisma,
      { teamId: privateTeam.id, title: 'Top secret vulnerability', commitmentStatus: 'COMMITTED' },
      writeActorFromViewer(admin, 'graphql'),
    );

    const unfurlCalls: unknown[] = [];
    const trackingFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      unfurlCalls.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    await handleSlackEventPayload(
      prisma,
      {
        type: 'event_callback',
        team_id: 'T_ALPHA',
        event_id: 'EvUnfurlLeak',
        event: {
          type: 'link_shared',
          channel: 'C_PUBLIC_RANDOM',
          message_ts: '1700000001.000100',
          links: [{ url: `https://involute.example.com/issues/${secretIssue.identifier}` }],
        },
      },
      TEST_CONFIG,
      trackingFetch,
    );
    expect(unfurlCalls).toHaveLength(0);

    // Explicit opt-in route enables both channel delivery and authorized unfurl
    await upsertSlackChannelRoute(prisma, makeContext(admin), {
      installationId: ws.id,
      teamId: privateTeam.id,
      channelId: 'C_PRIVATE',
      channelName: '#sec-alerts',
      eventTypes: ['bug.reported'],
      allowPrivateSummary: true,
    });

    const sent = await deliverSlackChannelNotifications(
      prisma,
      {
        type: 'bug.reported',
        teamId: privateTeam.id,
        identifier: secretIssue.identifier,
        title: secretIssue.title,
        summary: 'Priority: High',
      },
      { appOrigin: TEST_CONFIG.appOrigin, fetcher: trackingFetch },
    );
    expect(sent).toBe(1);

    await handleSlackEventPayload(
      prisma,
      {
        type: 'event_callback',
        team_id: 'T_ALPHA',
        event_id: 'EvUnfurlAuthorized',
        event: {
          type: 'link_shared',
          channel: 'C_PRIVATE',
          message_ts: '1700000002.000100',
          links: [{ url: `https://involute.example.com/issues/${secretIssue.identifier}` }],
        },
      },
      TEST_CONFIG,
      trackingFetch,
    );
    expect(unfurlCalls).toHaveLength(2);
  });
});
