import type { IncomingMessage, ServerResponse } from 'node:http';

import type { PrismaClient } from '@prisma/client';

import { resolveRequestAuthentication } from '../auth.js';
import { openSecret } from '../secret-box.js';
import { postSlackMessage, type SlackFetcher } from './client.js';
import { verifySlackSignature } from './crypto.js';
import {
  buildCreateWorkModal,
  completeSlackInstall,
  createWorkFromSlack,
  getSlackEnvConfig,
  handleSlackEventPayload,
  handleSlackSlashCommand,
  listWritableTeamsForUser,
  mintSlackLinkUrl,
  resolveBoundSlackContext,
  type SlackEnvConfig,
} from './service.js';
import { openSlackModal } from './client.js';

export interface SlackRouteOptions {
  prisma: PrismaClient;
  appOrigin: string;
  allowAdminFallback: boolean;
  authToken: string;
  viewerAssertionSecret: string | null;
  config?: SlackEnvConfig;
  fetcher?: SlackFetcher;
}

function redirect(response: ServerResponse, location: string): void {
  response.statusCode = 302;
  response.setHeader('location', location);
  response.end();
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(body));
}

async function readRawBody(request: IncomingMessage, maxBytes = 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Slack request payload too large.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function handleSlackAuthRoute(
  options: SlackRouteOptions,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<boolean> {
  const url = new URL(request.url ?? '/', options.appOrigin || 'http://localhost:4200');
  if (request.method !== 'GET' || url.pathname !== '/auth/slack/callback') {
    return false;
  }

  const origin = (options.appOrigin || url.origin).replace(/\/$/, '');
  const back = (params: Record<string, string>) =>
    `${origin}/settings?${new URLSearchParams({ tab: 'slack', ...params }).toString()}`;

  const slackError = url.searchParams.get('error');
  if (slackError) {
    redirect(response, back({ slack_error: `Slack authorization was cancelled (${slackError}).` }));
    return true;
  }

  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(key, value);
  }
  const authentication = await resolveRequestAuthentication({
    allowAdminFallback: options.allowAdminFallback,
    authToken: options.authToken,
    prisma: options.prisma,
    request: new Request(url, { headers }),
    viewerAssertionSecret: options.viewerAssertionSecret,
  });

  if (!authentication.viewer) {
    redirect(response, back({ slack_error: 'Sign in to Involute first, then connect Slack from Settings → Slack.' }));
    return true;
  }

  try {
    const config = options.config ?? { ...getSlackEnvConfig(), appOrigin: origin };
    const installation = await completeSlackInstall(options.prisma, {
      code: url.searchParams.get('code') ?? '',
      state: url.searchParams.get('state'),
      viewer: authentication.viewer,
      config,
      fetcher: options.fetcher,
    });
    redirect(response, back({ slack: 'connected', workspace: installation.slackTeamName }));
  } catch (error) {
    redirect(
      response,
      back({
        slack_error: error instanceof Error ? error.message : 'Slack workspace could not be connected.',
      }),
    );
  }
  return true;
}

export async function handleSlackApiRoute(
  options: SlackRouteOptions,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<boolean> {
  const url = new URL(request.url ?? '/', options.appOrigin || 'http://localhost:4200');
  const isEvents = url.pathname === '/api/slack/events';
  const isCommands = url.pathname === '/api/slack/commands';
  const isInteractions = url.pathname === '/api/slack/interactions';
  if (request.method !== 'POST' || (!isEvents && !isCommands && !isInteractions)) {
    return false;
  }

  const origin = (options.appOrigin || url.origin).replace(/\/$/, '');
  const config = options.config ?? { ...getSlackEnvConfig(), appOrigin: origin };
  if (!config.signingSecret) {
    sendJson(response, 503, { error: 'Slack signing secret is not configured.' });
    return true;
  }

  const rawBody = await readRawBody(request);
  const timestampHeader = typeof request.headers['x-slack-request-timestamp'] === 'string'
    ? request.headers['x-slack-request-timestamp']
    : null;
  const signatureHeader = typeof request.headers['x-slack-signature'] === 'string'
    ? request.headers['x-slack-signature']
    : null;

  if (
    !verifySlackSignature({
      rawBody,
      timestampHeader,
      signatureHeader,
      signingSecret: config.signingSecret,
    })
  ) {
    sendJson(response, 401, { error: 'Invalid Slack signature.' });
    return true;
  }

  if (isEvents) {
    const payload = JSON.parse(rawBody) as Record<string, unknown>;
    const result = await handleSlackEventPayload(options.prisma, payload, config, options.fetcher);
    sendJson(response, result.status, result.body);
    return true;
  }

  if (isCommands) {
    const form = new URLSearchParams(rawBody);
    const result = await handleSlackSlashCommand(
      options.prisma,
      {
        teamId: form.get('team_id') ?? '',
        userId: form.get('user_id') ?? '',
        channelId: form.get('channel_id') ?? '',
        text: form.get('text') ?? '',
        triggerId: form.get('trigger_id') ?? undefined,
      },
      config,
      options.fetcher,
    );
    sendJson(response, 200, result);
    return true;
  }

  // /api/slack/interactions
  const form = new URLSearchParams(rawBody);
  const rawPayload = form.get('payload');
  if (!rawPayload) {
    sendJson(response, 400, { error: 'Missing Slack interaction payload.' });
    return true;
  }
  const interaction = JSON.parse(rawPayload) as Record<string, unknown>;
  const slackTeamId = (interaction.team as { id?: string } | undefined)?.id ?? '';
  const slackUserId = (interaction.user as { id?: string } | undefined)?.id ?? '';

  if (interaction.type === 'message_action') {
    const principal = await resolveBoundSlackContext(options.prisma, slackTeamId, slackUserId);
    if (!principal) {
      const linkUrl = mintSlackLinkUrl({
        appOrigin: origin,
        signingSecret: config.signingSecret,
        slackTeamId,
        slackUserId,
      });
      sendJson(response, 200, {
        response_type: 'ephemeral',
        text: `Connect your Involute account first: ${linkUrl}`,
      });
      return true;
    }
    const teams = await listWritableTeamsForUser(options.prisma, principal.user);
    if (teams.length === 0) {
      sendJson(response, 200, {
        response_type: 'ephemeral',
        text: 'You do not have write access to any active Involute team.',
      });
      return true;
    }
    const callbackId = typeof interaction.callback_id === 'string' ? interaction.callback_id : '';
    const isBug = callbackId === 'involute_report_bug';
    const message = (interaction.message as { text?: string; ts?: string; thread_ts?: string } | undefined) ?? {};
    const channelId = (interaction.channel as { id?: string } | undefined)?.id ?? null;
    const triggerId = typeof interaction.trigger_id === 'string' ? interaction.trigger_id : '';
    if (triggerId && principal.installation.botTokenEncrypted) {
      const botToken = openSecret(principal.installation.botTokenEncrypted);
      await openSlackModal(
        botToken,
        {
          triggerId,
          view: buildCreateWorkModal({
            teams,
            isBug,
            initialTitle: (message.text ?? '').split('\n')[0]?.slice(0, 120) ?? '',
            initialDescription: message.text ?? '',
            channelId,
            threadTs: message.thread_ts ?? message.ts ?? null,
          }),
        },
        options.fetcher,
      );
    }
    sendJson(response, 200, { ok: true });
    return true;
  }

  if (interaction.type === 'view_submission') {
    const view = (interaction.view as {
      private_metadata?: string;
      state?: { values?: Record<string, Record<string, { value?: string; selected_option?: { value?: string } }>> };
    } | undefined) ?? {};
    const meta = view.private_metadata
      ? (JSON.parse(view.private_metadata) as { isBug?: boolean; channelId?: string | null; threadTs?: string | null; permalink?: string | null })
      : {};
    const values = view.state?.values ?? {};
    const teamId = values.team_block?.team_id?.selected_option?.value ?? '';
    const title = values.title_block?.title?.value ?? '';
    const description = values.description_block?.description?.value ?? '';
    const priorityStr = values.priority_block?.priority?.selected_option?.value;
    const stepsToReproduce = values.steps_block?.steps?.value ?? '';

    try {
      const { issue, installation } = await createWorkFromSlack(options.prisma, {
        slackTeamId,
        slackUserId,
        teamId,
        title,
        description,
        isBug: Boolean(meta.isBug),
        priority: priorityStr ? Number(priorityStr) : null,
        stepsToReproduce,
        channelId: meta.channelId ?? null,
        threadTs: meta.threadTs ?? null,
        permalink: meta.permalink ?? null,
      });

      if (meta.channelId && installation.botTokenEncrypted) {
        const botToken = openSecret(installation.botTokenEncrypted);
        await postSlackMessage(
          botToken,
          {
            channel: meta.channelId,
            threadTs: meta.threadTs ?? undefined,
            text: `Created *${issue.identifier}*: ${issue.title}\n<${origin}/issues/${issue.identifier}|Open in Involute>`,
          },
          options.fetcher,
        ).catch(() => undefined);
      }

      sendJson(response, 200, { response_action: 'clear' });
    } catch (error) {
      sendJson(response, 200, {
        response_action: 'errors',
        errors: {
          title_block: error instanceof Error ? error.message : 'Could not create work item.',
        },
      });
    }
    return true;
  }

  sendJson(response, 200, { ok: true });
  return true;
}
