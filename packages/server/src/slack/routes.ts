import { isIncidentWork } from '../labels.js';
import { enqueueMention } from './mention-queue.js';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { PrismaClient } from '@prisma/client';

import { resolveRequestAuthentication } from '../auth.js';
import { openSecret } from '../secret-box.js';
import { sanitizeSlackFiles } from './attachments.js';
import type { SlackModalMetadata } from './blocks.js';
import {
  openSlackModal,
  postSlackMessage,
  updateSlackMessage,
  updateSlackModal,
  type SlackFetcher,
  type SlackFileMeta,
} from './client.js';
import { verifySlackSignature } from './crypto.js';
import { extractSlackInputMarkdown, slackRichTextToMarkdown } from './rich-text.js';
import {
  buildCreateWorkModal,
  buildWorkCreatedBlocks,
  cancelWorkFromSlack,
  collectSlackThreadContext,
  completeSlackInstall,
  createWorkFromSlack,
  getSlackEnvConfig,
  handleSlackEventPayload,
  handleSlackSlashCommand,
  listWritableTeamsForUser,
  loadSlackModalOptions,
  mintSlackLinkUrl,
  resolveBoundSlackContext,
  updateIssuePriorityFromSlack,
  verifySlackDraftToken,
  type SlackEnvConfig,
} from './service.js';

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
    const event = payload.event;
    if (payload.type === 'event_callback' && event && typeof event === 'object' && 'type' in event && event.type === 'app_mention') {
      if (typeof payload.event_id !== 'string' || !payload.event_id.trim() || typeof payload.team_id !== 'string' || !payload.team_id.trim()) {
        sendJson(response, 400, { error: 'Missing event or workspace ID.' });
        return true;
      }
      const receipt = await enqueueMention(options.prisma, payload.event_id, payload.team_id, event);
      sendJson(response, 200, receipt === 'duplicate' ? { ok: true, duplicate: true } : { ok: true });
      return true;
    }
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
    const isBug = callbackId === 'involute_report_bug' || callbackId === 'report_involute_bug';
    const message = (interaction.message as {
      text?: string;
      ts?: string;
      thread_ts?: string;
      blocks?: unknown[];
      files?: SlackFileMeta[];
    } | undefined) ?? {};
    const channelId = (interaction.channel as { id?: string } | undefined)?.id ?? null;
    const triggerId = typeof interaction.trigger_id === 'string' ? interaction.trigger_id : '';
    const threadTs = message.thread_ts ?? message.ts ?? null;
    const messageTs = message.ts ?? null;
    const messageMarkdown = slackRichTextToMarkdown(message.blocks) || (message.text ?? '').trim();

    if (triggerId && principal.installation.botTokenEncrypted) {
      const botToken = openSecret(principal.installation.botTokenEncrypted);
      const defaultTeam = teams[0]!;
      const [modalOptions, threadContext] = await Promise.all([
        loadSlackModalOptions(options.prisma, defaultTeam.id),
        collectSlackThreadContext(
          botToken,
          {
            channelId,
            threadTs,
            messageTs,
            fallbackMessage: {
              ts: messageTs ?? undefined,
              thread_ts: threadTs ?? undefined,
              text: messageMarkdown,
              files: sanitizeSlackFiles(message.files),
            },
          },
          options.fetcher,
        ),
      ]);

      await openSlackModal(
        botToken,
        {
          triggerId,
          view: buildCreateWorkModal({
            teams,
            selectedTeamId: defaultTeam.id,
            parents: modalOptions.parents,
            assignees: modalOptions.assignees,
            labels: modalOptions.labels,
            isBug,
            initialTitle: messageMarkdown.split('\n')[0]?.slice(0, 120) ?? '',
            initialDescription: messageMarkdown,
            initialAssigneeId: principal.user.id,
            channelId,
            threadTs,
            messageTs,
            permalink: threadContext.permalink,
            sourceFiles: threadContext.files,
            threadTranscript: threadContext.threadTranscript,
          }),
        },
        options.fetcher,
      );
    }
    sendJson(response, 200, { ok: true });
    return true;
  }

  if (interaction.type === 'block_actions') {
    const actions = Array.isArray(interaction.actions)
      ? (interaction.actions as Array<{
          action_id?: string;
          value?: string;
          selected_option?: { value?: string };
        }>)
      : [];
    const action = actions[0];
    if (!action?.action_id) {
      sendJson(response, 200, { ok: true });
      return true;
    }

    // 1. Dynamic modal refresh when Team changes inside Create/Bug modal.
    if (action.action_id === 'team_id' && interaction.view) {
      const principal = await resolveBoundSlackContext(options.prisma, slackTeamId, slackUserId);
      const selectedTeamId = action.selected_option?.value ?? '';
      const view = interaction.view as {
        id?: string;
        hash?: string;
        private_metadata?: string;
        state?: {
          values?: Record<
            string,
            Record<
              string,
              {
                value?: string;
                rich_text_value?: unknown;
                selected_option?: { value?: string };
                selected_options?: Array<{ value?: string }>;
              }
            >
          >;
        };
      };
      if (principal && selectedTeamId && view.id && principal.installation.botTokenEncrypted) {
        const teams = await listWritableTeamsForUser(options.prisma, principal.user);
        if (teams.some((t) => t.id === selectedTeamId)) {
          const meta = view.private_metadata
            ? (JSON.parse(view.private_metadata) as SlackModalMetadata)
            : { isBug: false };
          const values = view.state?.values ?? {};
          const modalOptions = await loadSlackModalOptions(options.prisma, selectedTeamId);
          const botToken = openSecret(principal.installation.botTokenEncrypted);
          await updateSlackModal(
            botToken,
            {
              viewId: view.id,
              hash: view.hash,
              view: buildCreateWorkModal({
                teams,
                selectedTeamId,
                parents: modalOptions.parents,
                assignees: modalOptions.assignees,
                labels: modalOptions.labels,
                isBug: Boolean(meta.isBug),
                initialTitle: values.title_block?.title?.value ?? '',
                initialDescription: extractSlackInputMarkdown(values.description_block?.description),
                initialSteps: extractSlackInputMarkdown(values.steps_block?.steps) || null,
                initialPriority: values.priority_block?.priority?.selected_option?.value
                  ? Number(values.priority_block.priority.selected_option.value)
                  : null,
                initialAssigneeId: principal.user.id,
                initialLabelIds: (values.labels_block?.label_ids?.selected_options ?? [])
                  .map((o) => o.value)
                  .filter((v): v is string => Boolean(v)),
                channelId: meta.channelId ?? null,
                threadTs: meta.threadTs ?? null,
                messageTs: meta.messageTs ?? null,
                permalink: meta.permalink ?? null,
                sourceFiles: meta.sourceFiles,
                threadTranscript: meta.threadTranscript ?? null,
              }),
            },
            options.fetcher,
          ).catch(() => undefined);
        }
      }
      sendJson(response, 200, { ok: true });
      return true;
    }

    // 2. @Involute draft Cancel button.
    if (action.action_id === 'involute_draft_cancel') {
      const channelId = (interaction.channel as { id?: string } | undefined)?.id ?? '';
      const messageTs = (interaction.message as { ts?: string } | undefined)?.ts ?? '';
      const installation = await options.prisma.slackInstallation.findUnique({ where: { slackTeamId } });
      if (channelId && messageTs && installation?.botTokenEncrypted) {
        const botToken = openSecret(installation.botTokenEncrypted);
        await updateSlackMessage(
          botToken,
          {
            channel: channelId,
            ts: messageTs,
            text: 'Draft cancelled.',
            blocks: [
              {
                type: 'context',
                elements: [{ type: 'mrkdwn', text: '❌ Draft cancelled — nothing was created in Involute.' }],
              },
            ],
          },
          options.fetcher,
        ).catch(() => undefined);
      }
      sendJson(response, 200, { ok: true });
      return true;
    }

    // 3. @Involute draft Confirm & Create button.
    if (action.action_id === 'involute_draft_confirm' && action.value) {
      const draft = verifySlackDraftToken(action.value, config.signingSecret);
      const channelId = (interaction.channel as { id?: string } | undefined)?.id ?? draft?.channelId ?? '';
      const messageTs = (interaction.message as { ts?: string } | undefined)?.ts ?? '';
      if (!draft || draft.slackTeamId !== slackTeamId) {
        sendJson(response, 200, {
          response_type: 'ephemeral',
          text: 'This draft has expired. Mention @Involute again to generate a fresh draft.',
        });
        return true;
      }
      try {
        const created = await createWorkFromSlack(options.prisma, {
          slackTeamId,
          slackUserId,
          teamId: draft.teamId,
          title: draft.title,
          description: draft.description,
          isBug: draft.isBug,
          priority: draft.priority,
          stepsToReproduce: draft.stepsToReproduce,
          parentId: draft.parentId,
          labelIds: draft.labelIds,
          channelId: draft.channelId,
          threadTs: draft.threadTs,
          syncAttachments: true,
          fetcher: options.fetcher,
        });
        if (channelId && messageTs && created.installation.botTokenEncrypted) {
          const botToken = openSecret(created.installation.botTokenEncrypted);
          const issueUrl = `${origin}/issues/${created.issue.identifier}`;
          await updateSlackMessage(
            botToken,
            {
              channel: channelId,
              ts: messageTs,
              text: `Created ${created.issue.identifier}: ${created.issue.title}`,
              blocks: buildWorkCreatedBlocks({
                issueId: created.issue.id,
                identifier: created.issue.identifier,
                title: created.issue.title,
                issueUrl,
                isBug: draft.isBug,
                isIncident: await isIncidentWork(options.prisma, created.issue.id),
                statusName: created.statusName,
                priority: created.issue.priority,
                parentIdentifier: created.parentIdentifier,
                assigneeName: created.assigneeName,
                attachmentsCount: created.uploadedAttachments.length,
                skippedAttachmentsCount: created.skippedAttachments.length,
              }),
            },
            options.fetcher,
          ).catch(() => undefined);
        }
      } catch (error) {
        const installation = await options.prisma.slackInstallation.findUnique({ where: { slackTeamId } });
        if (channelId && installation?.botTokenEncrypted) {
          const botToken = openSecret(installation.botTokenEncrypted);
          await postSlackMessage(
            botToken,
            {
              channel: channelId,
              threadTs: draft.threadTs,
              text: `Could not create work item: ${error instanceof Error ? error.message : 'Unknown error'}`,
            },
            options.fetcher,
          ).catch(() => undefined);
        }
      }
      sendJson(response, 200, { ok: true });
      return true;
    }

    // 4. @Involute draft Edit in Modal button.
    if (action.action_id === 'involute_draft_edit' && action.value) {
      const draft = verifySlackDraftToken(action.value, config.signingSecret);
      const triggerId = typeof interaction.trigger_id === 'string' ? interaction.trigger_id : '';
      const principal = await resolveBoundSlackContext(options.prisma, slackTeamId, slackUserId);
      if (draft && triggerId && principal?.installation.botTokenEncrypted) {
        const teams = await listWritableTeamsForUser(options.prisma, principal.user);
        const selectedTeam = teams.find((t) => t.id === draft.teamId) ?? teams[0];
        if (selectedTeam) {
          const botToken = openSecret(principal.installation.botTokenEncrypted);
          const [modalOptions, threadContext] = await Promise.all([
            loadSlackModalOptions(options.prisma, selectedTeam.id),
            collectSlackThreadContext(
              botToken,
              { channelId: draft.channelId, threadTs: draft.threadTs, messageTs: draft.messageTs },
              options.fetcher,
            ),
          ]);
          await openSlackModal(
            botToken,
            {
              triggerId,
              view: buildCreateWorkModal({
                teams,
                selectedTeamId: selectedTeam.id,
                parents: modalOptions.parents,
                assignees: modalOptions.assignees,
                labels: modalOptions.labels,
                isBug: draft.isBug,
                initialTitle: draft.title,
                initialDescription: draft.description,
                initialSteps: draft.stepsToReproduce,
                initialPriority: draft.priority,
                initialParentId: draft.parentId,
                initialAssigneeId: principal.user.id,
                initialLabelIds: draft.labelIds,
                channelId: draft.channelId,
                threadTs: draft.threadTs,
                messageTs: draft.messageTs,
                permalink: threadContext.permalink,
                sourceFiles: threadContext.files,
                threadTranscript: threadContext.threadTranscript,
              }),
            },
            options.fetcher,
          ).catch(() => undefined);
        }
      }
      sendJson(response, 200, { ok: true });
      return true;
    }

    // 4b. Linear Asks in-card Cancel button (rejects candidate / cancels issue and unlinks thread).
    if (action.action_id === 'involute_cancel_linked_work' && action.value) {
      const [issueId, revision, operation, ...extra] = action.value.split(':');
      const channelId = (interaction.channel as { id?: string } | undefined)?.id ?? '';
      const message = interaction.message as { ts?: string; thread_ts?: string } | undefined;
      const messageTs = message?.ts;
      const threadTs = message?.thread_ts;
      // Legacy cards carry only an ID. They cannot authorize the work's current revision.
      if (!issueId || !channelId || !threadTs || !revision || !/^\d+$/.test(revision) || extra.length ||
          (operation !== 'decline' && operation !== 'cancel')) {
        sendJson(response, 200, { ok: true });
        return true;
      }
      try {
        const cancelled = await cancelWorkFromSlack(options.prisma, {
          slackTeamId, slackUserId, issueId, channelId, threadTs,
          expectedRevision: Number(revision), action: operation,
        });
        if (channelId && messageTs && cancelled.installation.botTokenEncrypted) {
          const botToken = openSecret(cancelled.installation.botTokenEncrypted);
          const outcome = cancelled.issue.commitmentStatus === 'REJECTED' ? 'Declined' : 'Canceled';
          const receipt = `${outcome} ${cancelled.issue.identifier}. Thread sync stopped for this work in this Slack workspace.`;
          await updateSlackMessage(
            botToken,
            {
              channel: channelId,
              ts: messageTs,
              text: receipt,
              blocks: [
                {
                  type: 'context',
                  elements: [
                    {
                      type: 'mrkdwn',
                      text: `${outcome} <${origin}/issue/${cancelled.issue.id}|${cancelled.issue.identifier}>. Thread sync stopped for this work in this Slack workspace.`,
                    },
                  ],
                },
              ],
            },
            options.fetcher,
          ).catch(() => undefined);
        }
      } catch {
        // Ignore unauthorized cancel clicks so Slack acknowledges cleanly.
      }
      sendJson(response, 200, { ok: true });
      return true;
    }

    // 5. In-card Priority quick-change selector.
    if (action.action_id === 'involute_change_priority' && action.selected_option?.value) {
      const [issueId, priorityRaw] = action.selected_option.value.split(':');
      const priority = Number(priorityRaw);
      const channelId = (interaction.channel as { id?: string } | undefined)?.id ?? '';
      const messageTs = (interaction.message as { ts?: string } | undefined)?.ts ?? '';
      if (issueId && Number.isInteger(priority) && priority >= 1 && priority <= 4) {
        try {
          const updated = await updateIssuePriorityFromSlack(options.prisma, {
            slackTeamId,
            slackUserId,
            issueId,
            priority,
          });
          if (channelId && messageTs && updated.installation.botTokenEncrypted) {
            const botToken = openSecret(updated.installation.botTokenEncrypted);
            const issueUrl = `${origin}/issues/${updated.issue.identifier}`;
            const threadTs = (interaction.message as { thread_ts?: string } | undefined)?.thread_ts;
            const linked = threadTs && await options.prisma.slackThreadLink.findFirst({
              where: { installationId: updated.installation.id, channelId, threadTs, issueId },
              select: { id: true },
            });
            await updateSlackMessage(
              botToken,
              {
                channel: channelId,
                ts: messageTs,
                text: `${updated.issue.identifier}: ${updated.issue.title}`,
                blocks: buildWorkCreatedBlocks({
                  issueId: updated.issue.id,
                  identifier: updated.issue.identifier,
                  title: updated.issue.title,
                  issueUrl,
                  isBug: updated.isBug,
                  isIncident: updated.isIncident,
                  cancellation: linked ? { revision: updated.issue.revision, candidate: updated.issue.commitmentStatus === 'CANDIDATE' } : undefined,
                  statusName: updated.statusName,
                  priority: updated.issue.priority,
                  parentIdentifier: updated.parentIdentifier,
                  assigneeName: updated.assigneeName,
                  attachmentsCount: updated.attachmentsCount,
                }),
              },
              options.fetcher,
            ).catch(() => undefined);
          }
        } catch {
          // Silently ignore unauthorized priority updates so Slack acknowledges cleanly.
        }
      }
      sendJson(response, 200, { ok: true });
      return true;
    }

    sendJson(response, 200, { ok: true });
    return true;
  }

  if (interaction.type === 'view_submission') {
    const view = (interaction.view as {
      private_metadata?: string;
      state?: {
        values?: Record<
          string,
          Record<
            string,
            {
              value?: string;
              rich_text_value?: unknown;
              selected_option?: { value?: string };
              selected_options?: Array<{ value?: string }>;
            }
          >
        >;
      };
    } | undefined) ?? {};
    const meta = view.private_metadata
      ? (JSON.parse(view.private_metadata) as SlackModalMetadata)
      : { isBug: false };
    const values = view.state?.values ?? {};
    const teamId = values.team_block?.team_id?.selected_option?.value ?? '';
    const title = values.title_block?.title?.value ?? '';
    const description = extractSlackInputMarkdown(values.description_block?.description);
    const priorityStr = values.priority_block?.priority?.selected_option?.value;
    const stepsToReproduce = extractSlackInputMarkdown(values.steps_block?.steps);
    const parentId = values.parent_block?.parent_id?.selected_option?.value ?? null;
    const assigneeId = values.assignee_block?.assignee_id?.selected_option?.value ?? undefined;
    const labelIds = (values.labels_block?.label_ids?.selected_options ?? [])
      .map((o) => o.value)
      .filter((v): v is string => Boolean(v));
    const syncSelected = new Set(
      (values.sync_block?.sync_options?.selected_options ?? [])
        .map((o) => o.value)
        .filter((v): v is string => Boolean(v)),
    );
    const hasSyncBlock = Boolean(values.sync_block);
    const syncAttachments = hasSyncBlock ? syncSelected.has('sync_attachments') : true;
    const includeThreadHistory = hasSyncBlock ? syncSelected.has('include_thread') : false;

    try {
      const created = await createWorkFromSlack(options.prisma, {
        slackTeamId,
        slackUserId,
        teamId,
        title,
        description,
        isBug: Boolean(meta.isBug),
        priority: priorityStr ? Number(priorityStr) : null,
        stepsToReproduce,
        parentId,
        assigneeId,
        labelIds,
        channelId: meta.channelId ?? null,
        threadTs: meta.threadTs ?? null,
        permalink: meta.permalink ?? null,
        files: meta.sourceFiles,
        syncAttachments,
        includeThreadHistory,
        threadTranscript: meta.threadTranscript ?? null,
        fetcher: options.fetcher,
      });

      if (meta.channelId && created.installation.botTokenEncrypted) {
        const botToken = openSecret(created.installation.botTokenEncrypted);
        const issueUrl = `${origin}/issues/${created.issue.identifier}`;
        await postSlackMessage(
          botToken,
          {
            channel: meta.channelId,
            threadTs: meta.threadTs ?? undefined,
            text: `Created *${created.issue.identifier}*: ${created.issue.title}\n<${issueUrl}|Open in Involute>`,
            blocks: buildWorkCreatedBlocks({
              issueId: created.issue.id,
              identifier: created.issue.identifier,
              title: created.issue.title,
              issueUrl,
              isBug: Boolean(meta.isBug),
              isIncident: await isIncidentWork(options.prisma, created.issue.id),
              statusName: created.statusName,
              priority: created.issue.priority,
              parentIdentifier: created.parentIdentifier,
              assigneeName: created.assigneeName,
              attachmentsCount: created.uploadedAttachments.length,
              skippedAttachmentsCount: created.skippedAttachments.length,
            }),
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
