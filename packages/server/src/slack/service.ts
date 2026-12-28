import type { Issue, PrismaClient, SlackChannelRoute, SlackInstallation, SlackUserLink, Team, User } from '@prisma/client';

import {
  assertCanManageTeam,
  assertCanWriteIssue,
  assertCanWriteTeam,
  assertTeamNotArchived,
  buildReadableTeamWhere,
} from '../access-control.js';
import { requireAuthentication, type GraphQLContext } from '../auth.js';
import { reportBug } from '../bug-report.js';
import { createNotFoundError, createValidationError, TEAM_MANAGE_FORBIDDEN_MESSAGE } from '../errors.js';
import { createComment, createIssue } from '../issue-service.js';
import { hasSecretKey, openSecret, sealSecret, SECRET_KEY_MISSING_MESSAGE } from '../secret-box.js';
import { writeActorFromViewer } from '../work-service.js';
import {
  buildSlackAuthorizeUrl,
  DEFAULT_SLACK_SCOPES,
  exchangeSlackOAuthCode,
  openSlackModal,
  postSlackMessage,
  unfurlSlackLinks,
  type SlackFetcher,
} from './client.js';
import { createSlackDelegatedContext } from './context.js';
import { signSlackToken, verifySlackToken } from './crypto.js';

const INSTALL_STATE_TTL_MS = 60 * 60_000;
const LINK_TOKEN_TTL_MS = 15 * 60_000;

export const SLACK_ADMIN_ONLY_MESSAGE = 'Only a workspace administrator can connect or disconnect Slack workspaces.';
export const SLACK_NOT_CONFIGURED_MESSAGE =
  'Slack OAuth is not configured on this server. Set SLACK_CLIENT_ID, SLACK_CLIENT_SECRET, and SLACK_SIGNING_SECRET.';
export const SLACK_PRIVATE_ROUTE_ACK_MESSAGE =
  'Routing a private team to a Slack channel requires explicitly allowing private team summaries.';
export const SLACK_LINK_CONFLICT_MESSAGE =
  'This Slack member is already linked to a different Involute account. Disconnect the existing link first.';
export const SLACK_LINK_INVALID_MESSAGE =
  'This Slack link token is invalid or has expired. Run /involute in Slack again to get a fresh link.';

export interface SlackEnvConfig {
  appOrigin: string;
  clientId: string | null;
  clientSecret: string | null;
  signingSecret: string | null;
  scopes: readonly string[];
}

export function getSlackEnvConfig(env: NodeJS.ProcessEnv = process.env): SlackEnvConfig {
  const scopes = (env.SLACK_SCOPES ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    appOrigin: (env.APP_ORIGIN?.trim() || 'http://localhost:4200').replace(/\/$/, ''),
    clientId: env.SLACK_CLIENT_ID?.trim() || null,
    clientSecret: env.SLACK_CLIENT_SECRET?.trim() || null,
    signingSecret: env.SLACK_SIGNING_SECRET?.trim() || null,
    scopes: scopes.length > 0 ? scopes : DEFAULT_SLACK_SCOPES,
  };
}

interface SlackInstallStatePayload {
  kind: 'install';
  userId: string;
  exp: number;
}

interface SlackLinkTokenPayload {
  kind: 'link';
  slackTeamId: string;
  slackUserId: string;
  exp: number;
}

function stateSigningSecret(config: SlackEnvConfig): string {
  const secret = config.signingSecret || config.clientSecret;
  if (!secret) throw createValidationError(SLACK_NOT_CONFIGURED_MESSAGE);
  return secret;
}

export function slackCallbackUrl(appOrigin: string): string {
  return `${appOrigin.replace(/\/$/, '')}/auth/slack/callback`;
}

export function startSlackInstall(
  context: GraphQLContext,
  config: SlackEnvConfig = getSlackEnvConfig(),
  nowMs = Date.now(),
): { url: string } {
  const viewer = requireAuthentication(context);
  if (viewer.actorKind !== 'HUMAN' || viewer.globalRole !== 'ADMIN') {
    throw createValidationError(SLACK_ADMIN_ONLY_MESSAGE);
  }
  if (!hasSecretKey()) {
    throw createValidationError(SECRET_KEY_MISSING_MESSAGE);
  }
  if (!config.clientId || !config.clientSecret || !config.signingSecret) {
    throw createValidationError(SLACK_NOT_CONFIGURED_MESSAGE);
  }
  const state = signSlackToken<SlackInstallStatePayload>(
    { kind: 'install', userId: viewer.id, exp: nowMs + INSTALL_STATE_TTL_MS },
    stateSigningSecret(config),
  );
  return {
    url: buildSlackAuthorizeUrl({
      clientId: config.clientId,
      redirectUri: slackCallbackUrl(config.appOrigin),
      scopes: config.scopes,
      state,
    }),
  };
}

export async function completeSlackInstall(
  prisma: PrismaClient,
  input: {
    code: string;
    state: string | null;
    viewer: User;
    config?: SlackEnvConfig | undefined;
    fetcher?: SlackFetcher | undefined;
    nowMs?: number | undefined;
  },
): Promise<SlackInstallation> {
  const config = input.config ?? getSlackEnvConfig();
  if (input.viewer.actorKind !== 'HUMAN' || input.viewer.globalRole !== 'ADMIN') {
    throw createValidationError(SLACK_ADMIN_ONLY_MESSAGE);
  }
  if (!hasSecretKey()) {
    throw createValidationError(SECRET_KEY_MISSING_MESSAGE);
  }
  if (!config.clientId || !config.clientSecret || !config.signingSecret) {
    throw createValidationError(SLACK_NOT_CONFIGURED_MESSAGE);
  }
  const parsed = verifySlackToken<SlackInstallStatePayload>(
    input.state,
    stateSigningSecret(config),
    input.nowMs,
  );
  if (!parsed || parsed.kind !== 'install' || parsed.userId !== input.viewer.id) {
    throw createValidationError('The Slack installation state is invalid or expired. Start again from Settings → Slack.');
  }
  if (!input.code.trim()) {
    throw createValidationError('Slack did not return an authorization code.');
  }

  const oauth = await exchangeSlackOAuthCode(
    {
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      code: input.code.trim(),
      redirectUri: slackCallbackUrl(config.appOrigin),
    },
    input.fetcher,
  );

  return prisma.slackInstallation.upsert({
    where: { slackTeamId: oauth.teamId },
    create: {
      slackTeamId: oauth.teamId,
      slackTeamName: oauth.teamName,
      botUserId: oauth.botUserId,
      botTokenEncrypted: sealSecret(oauth.accessToken),
      scopes: oauth.scopes,
      status: 'ACTIVE',
      lastError: null,
      installedById: input.viewer.id,
    },
    update: {
      slackTeamName: oauth.teamName,
      botUserId: oauth.botUserId,
      botTokenEncrypted: sealSecret(oauth.accessToken),
      scopes: oauth.scopes,
      status: 'ACTIVE',
      lastError: null,
      installedById: input.viewer.id,
    },
  });
}

export async function disconnectSlackInstallation(
  prisma: PrismaClient,
  context: GraphQLContext,
  installationId: string,
): Promise<SlackInstallation> {
  const viewer = requireAuthentication(context);
  if (viewer.actorKind !== 'HUMAN' || viewer.globalRole !== 'ADMIN') {
    throw createValidationError(SLACK_ADMIN_ONLY_MESSAGE);
  }
  const existing = await prisma.slackInstallation.findUnique({ where: { id: installationId } });
  if (!existing) throw createNotFoundError('Slack workspace installation not found.');
  return prisma.slackInstallation.update({
    where: { id: installationId },
    data: {
      status: 'DISCONNECTED',
      botTokenEncrypted: null,
      lastError: 'Disconnected by administrator.',
    },
  });
}

export async function handleSlackUninstallEvent(
  prisma: PrismaClient,
  slackTeamId: string,
): Promise<void> {
  await prisma.slackInstallation.updateMany({
    where: { slackTeamId },
    data: {
      status: 'DISCONNECTED',
      botTokenEncrypted: null,
      lastError: 'App uninstalled or token revoked in Slack.',
    },
  });
}

export function mintSlackLinkUrl(input: {
  appOrigin: string;
  signingSecret: string;
  slackTeamId: string;
  slackUserId: string;
  nowMs?: number;
}): string {
  const token = signSlackToken<SlackLinkTokenPayload>(
    {
      kind: 'link',
      slackTeamId: input.slackTeamId,
      slackUserId: input.slackUserId,
      exp: (input.nowMs ?? Date.now()) + LINK_TOKEN_TTL_MS,
    },
    input.signingSecret,
  );
  return `${input.appOrigin.replace(/\/$/, '')}/slack/link?${new URLSearchParams({ token }).toString()}`;
}

export async function inspectSlackLinkToken(
  prisma: PrismaClient,
  token: string,
  config: SlackEnvConfig = getSlackEnvConfig(),
  nowMs = Date.now(),
): Promise<{ slackTeamId: string; slackTeamName: string; slackUserId: string }> {
  const secret = config.signingSecret;
  const parsed = secret ? verifySlackToken<SlackLinkTokenPayload>(token, secret, nowMs) : null;
  if (!parsed || parsed.kind !== 'link') {
    throw createValidationError(SLACK_LINK_INVALID_MESSAGE);
  }
  const installation = await prisma.slackInstallation.findUnique({
    where: { slackTeamId: parsed.slackTeamId },
  });
  if (!installation || installation.status !== 'ACTIVE') {
    throw createValidationError('That Slack workspace is no longer connected to Involute.');
  }
  return {
    slackTeamId: installation.slackTeamId,
    slackTeamName: installation.slackTeamName,
    slackUserId: parsed.slackUserId,
  };
}

export async function confirmSlackUserLink(
  prisma: PrismaClient,
  context: GraphQLContext,
  token: string,
  config: SlackEnvConfig = getSlackEnvConfig(),
  nowMs = Date.now(),
): Promise<SlackUserLink & { installation: SlackInstallation }> {
  const viewer = requireAuthentication(context);
  if (viewer.actorKind !== 'HUMAN') {
    throw createValidationError('Only a signed-in person can link a Slack account.');
  }
  const secret = config.signingSecret;
  const parsed = secret ? verifySlackToken<SlackLinkTokenPayload>(token, secret, nowMs) : null;
  if (!parsed || parsed.kind !== 'link') {
    throw createValidationError(SLACK_LINK_INVALID_MESSAGE);
  }
  const installation = await prisma.slackInstallation.findUnique({
    where: { slackTeamId: parsed.slackTeamId },
  });
  if (!installation || installation.status !== 'ACTIVE') {
    throw createValidationError('That Slack workspace is no longer connected to Involute.');
  }

  const existingBySlack = await prisma.slackUserLink.findUnique({
    where: { slackTeamId_slackUserId: { slackTeamId: parsed.slackTeamId, slackUserId: parsed.slackUserId } },
  });
  if (existingBySlack && existingBySlack.userId !== viewer.id) {
    throw createValidationError(SLACK_LINK_CONFLICT_MESSAGE);
  }

  return prisma.slackUserLink.upsert({
    where: { installationId_userId: { installationId: installation.id, userId: viewer.id } },
    create: {
      installationId: installation.id,
      slackTeamId: installation.slackTeamId,
      slackUserId: parsed.slackUserId,
      userId: viewer.id,
    },
    update: {
      slackUserId: parsed.slackUserId,
    },
    include: { installation: true },
  });
}

export async function removeSlackUserLink(
  prisma: PrismaClient,
  context: GraphQLContext,
  linkId: string,
): Promise<boolean> {
  const viewer = requireAuthentication(context);
  const existing = await prisma.slackUserLink.findUnique({ where: { id: linkId } });
  if (!existing) throw createNotFoundError('Slack account link not found.');
  if (existing.userId !== viewer.id && viewer.globalRole !== 'ADMIN') {
    throw createValidationError('You can only disconnect your own Slack account link.');
  }
  await prisma.slackUserLink.delete({ where: { id: linkId } });
  return true;
}

export async function upsertSlackChannelRoute(
  prisma: PrismaClient,
  context: GraphQLContext,
  input: {
    installationId: string;
    teamId: string;
    projectId?: string | null | undefined;
    channelId: string;
    channelName: string;
    eventTypes: string[];
    filterQuery?: string | null | undefined;
    allowPrivateSummary?: boolean;
    enabled?: boolean;
  },
): Promise<SlackChannelRoute & { installation: SlackInstallation; team: Team }> {
  const viewer = requireAuthentication(context);
  await assertCanManageTeam(prisma, context, input.teamId);

  const [installation, team] = await Promise.all([
    prisma.slackInstallation.findUnique({ where: { id: input.installationId } }),
    prisma.team.findUnique({ where: { id: input.teamId } }),
  ]);
  if (!installation || installation.status !== 'ACTIVE') {
    throw createValidationError('Select an active Slack workspace installation.');
  }
  if (!team) throw createNotFoundError('Team not found.');

  const allowPrivateSummary = Boolean(input.allowPrivateSummary);
  if (team.visibility === 'PRIVATE' && !allowPrivateSummary) {
    throw createValidationError(SLACK_PRIVATE_ROUTE_ACK_MESSAGE);
  }

  const channelId = input.channelId.trim();
  const channelName = input.channelName.trim() || channelId;
  if (!channelId) {
    throw createValidationError('Channel ID is required.');
  }

  const eventTypes = Array.from(new Set(input.eventTypes.map((e) => e.trim()).filter(Boolean)));

  return prisma.slackChannelRoute.upsert({
    where: {
      installationId_channelId_teamId: {
        installationId: installation.id,
        channelId,
        teamId: team.id,
      },
    },
    create: {
      installationId: installation.id,
      teamId: team.id,
      projectId: input.projectId?.trim() || null,
      channelId,
      channelName,
      eventTypes,
      filterQuery: input.filterQuery?.trim() || null,
      allowPrivateSummary,
      enabled: input.enabled ?? true,
      createdById: viewer.id,
    },
    update: {
      projectId: input.projectId?.trim() || null,
      channelName,
      eventTypes,
      filterQuery: input.filterQuery?.trim() || null,
      allowPrivateSummary,
      enabled: input.enabled ?? true,
    },
    include: { installation: true, team: true },
  });
}

export async function removeSlackChannelRoute(
  prisma: PrismaClient,
  context: GraphQLContext,
  routeId: string,
): Promise<boolean> {
  const existing = await prisma.slackChannelRoute.findUnique({ where: { id: routeId } });
  if (!existing) throw createNotFoundError('Slack channel route not found.');
  try {
    await assertCanManageTeam(prisma, context, existing.teamId);
  } catch {
    throw createValidationError(TEAM_MANAGE_FORBIDDEN_MESSAGE);
  }
  await prisma.slackChannelRoute.delete({ where: { id: routeId } });
  return true;
}

export async function loadSlackSetup(
  prisma: PrismaClient,
  context: GraphQLContext,
  config: SlackEnvConfig = getSlackEnvConfig(),
) {
  const viewer = requireAuthentication(context);
  const isAdmin = viewer.globalRole === 'ADMIN';
  const readableTeamWhere = buildReadableTeamWhere(context);

  const [installations, routes, myLinks, manageableTeams] = await Promise.all([
    prisma.slackInstallation.findMany({
      orderBy: [{ status: 'asc' }, { slackTeamName: 'asc' }],
      include: {
        installedBy: { select: { id: true, name: true, email: true } },
        _count: { select: { channelRoutes: true, userLinks: true } },
      },
    }),
    prisma.slackChannelRoute.findMany({
      ...(readableTeamWhere ? { where: { team: readableTeamWhere } } : {}),
      orderBy: [{ createdAt: 'desc' }],
      include: {
        installation: { select: { id: true, slackTeamId: true, slackTeamName: true, status: true } },
        team: { select: { id: true, key: true, name: true, visibility: true } },
      },
    }),
    prisma.slackUserLink.findMany({
      where: { userId: viewer.id },
      orderBy: { createdAt: 'desc' },
      include: {
        installation: { select: { id: true, slackTeamId: true, slackTeamName: true, status: true } },
      },
    }),
    prisma.team.findMany({
      where: isAdmin
        ? { archivedAt: null }
        : {
            archivedAt: null,
            memberships: { some: { userId: viewer.id, role: 'OWNER' } },
          },
      orderBy: { key: 'asc' },
      select: { id: true, key: true, name: true, visibility: true },
    }),
  ]);

  const base = config.appOrigin.replace(/\/$/, '');
  return {
    configured: Boolean(config.clientId && config.clientSecret && config.signingSecret),
    secretKeyConfigured: hasSecretKey(),
    canInstallWorkspace: isAdmin,
    eventsUrl: `${base}/api/slack/events`,
    interactionsUrl: `${base}/api/slack/interactions`,
    commandsUrl: `${base}/api/slack/commands`,
    callbackUrl: `${base}/auth/slack/callback`,
    installations,
    routes,
    myLinks,
    manageableTeams,
  };
}

export interface BoundSlackPrincipal {
  installation: SlackInstallation;
  user: User;
  context: GraphQLContext;
}

/**
 * Resolve an inbound Slack actor to their explicitly linked Involute user and
 * build a strictly non-trusted (`isTrustedSystem: false`) context.
 */
export async function resolveBoundSlackContext(
  prisma: PrismaClient,
  slackTeamId: string,
  slackUserId: string,
): Promise<BoundSlackPrincipal | null> {
  const installation = await prisma.slackInstallation.findUnique({
    where: { slackTeamId },
  });
  if (!installation || installation.status !== 'ACTIVE' || !installation.botTokenEncrypted) {
    return null;
  }

  const link = await prisma.slackUserLink.findUnique({
    where: { slackTeamId_slackUserId: { slackTeamId, slackUserId } },
    include: { user: true },
  });
  if (!link || link.user.actorKind !== 'HUMAN' || link.user.deactivatedAt) {
    return null;
  }

  const context = await createSlackDelegatedContext(prisma, link.user);
  return { installation, user: link.user, context };
}

export async function listWritableTeamsForUser(
  prisma: PrismaClient,
  user: User,
): Promise<Array<Pick<Team, 'id' | 'key' | 'name' | 'visibility'>>> {
  if (user.globalRole === 'ADMIN') {
    return prisma.team.findMany({
      where: { archivedAt: null },
      orderBy: { key: 'asc' },
      select: { id: true, key: true, name: true, visibility: true },
    });
  }
  return prisma.team.findMany({
    where: {
      archivedAt: null,
      memberships: {
        some: { userId: user.id, role: { in: ['OWNER', 'EDITOR'] } },
      },
    },
    orderBy: { key: 'asc' },
    select: { id: true, key: true, name: true, visibility: true },
  });
}

export async function createWorkFromSlack(
  prisma: PrismaClient,
  input: {
    slackTeamId: string;
    slackUserId: string;
    teamId: string;
    title: string;
    description?: string | null;
    isBug?: boolean;
    priority?: number | null;
    stepsToReproduce?: string | null;
    commitmentStatus?: 'CANDIDATE' | 'COMMITTED';
    channelId?: string | null;
    threadTs?: string | null;
    permalink?: string | null;
  },
): Promise<{ issue: Issue; installation: SlackInstallation }> {
  const principal = await resolveBoundSlackContext(prisma, input.slackTeamId, input.slackUserId);
  if (!principal) {
    throw createValidationError('Connect your Involute account before creating work from Slack.');
  }

  await assertCanWriteTeam(prisma, principal.context, input.teamId);
  await assertTeamNotArchived(prisma, input.teamId);

  const actor = writeActorFromViewer(principal.user, 'slack');
  const trimmedTitle = input.title.trim();
  if (!trimmedTitle) {
    throw createValidationError('Title is required.');
  }

  const descriptionParts = [input.description?.trim() || ''];
  if (input.permalink?.trim()) {
    descriptionParts.push(`Source Slack message: ${input.permalink.trim()}`);
  }
  const composedDescription = descriptionParts.filter(Boolean).join('\n\n') || null;

  const issue = input.isBug
    ? await reportBug(
        prisma,
        {
          teamId: input.teamId,
          title: trimmedTitle,
          description: composedDescription,
          priority: input.priority ?? null,
          stepsToReproduce: input.stepsToReproduce ?? null,
        },
        actor,
      )
    : await createIssue(
        prisma,
        {
          teamId: input.teamId,
          title: trimmedTitle,
          description: composedDescription,
          priority: input.priority ?? 0,
          commitmentStatus: input.commitmentStatus ?? 'CANDIDATE',
          source: 'slack',
          assigneeId: principal.user.id,
        },
        actor,
      );

  if (input.channelId && input.threadTs) {
    await prisma.slackThreadLink.upsert({
      where: {
        installationId_channelId_threadTs: {
          installationId: principal.installation.id,
          channelId: input.channelId,
          threadTs: input.threadTs,
        },
      },
      create: {
        installationId: principal.installation.id,
        channelId: input.channelId,
        threadTs: input.threadTs,
        issueId: issue.id,
        syncComments: true,
        createdById: principal.user.id,
      },
      update: {
        issueId: issue.id,
      },
    });
  }

  return { issue, installation: principal.installation };
}

export function buildCreateWorkModal(input: {
  teams: Array<Pick<Team, 'id' | 'key' | 'name'>>;
  isBug: boolean;
  initialTitle?: string;
  initialDescription?: string;
  channelId?: string | null;
  threadTs?: string | null;
  permalink?: string | null;
}): Record<string, unknown> {
  const metadata = JSON.stringify({
    isBug: input.isBug,
    channelId: input.channelId ?? null,
    threadTs: input.threadTs ?? null,
    permalink: input.permalink ?? null,
  });

  const blocks: unknown[] = [
    {
      type: 'input',
      block_id: 'team_block',
      label: { type: 'plain_text', text: 'Team' },
      element: {
        type: 'static_select',
        action_id: 'team_id',
        options: input.teams.slice(0, 100).map((t) => ({
          text: { type: 'plain_text', text: `${t.key} — ${t.name}`.slice(0, 75) },
          value: t.id,
        })),
      },
    },
    {
      type: 'input',
      block_id: 'title_block',
      label: { type: 'plain_text', text: 'Title' },
      element: {
        type: 'plain_text_input',
        action_id: 'title',
        ...(input.initialTitle ? { initial_value: input.initialTitle.slice(0, 150) } : {}),
      },
    },
    {
      type: 'input',
      block_id: 'description_block',
      optional: true,
      label: { type: 'plain_text', text: 'Description' },
      element: {
        type: 'plain_text_input',
        action_id: 'description',
        multiline: true,
        ...(input.initialDescription ? { initial_value: input.initialDescription.slice(0, 2500) } : {}),
      },
    },
  ];

  if (input.isBug) {
    blocks.push(
      {
        type: 'input',
        block_id: 'priority_block',
        label: { type: 'plain_text', text: 'Priority (sets bug SLA)' },
        element: {
          type: 'static_select',
          action_id: 'priority',
          options: [
            { text: { type: 'plain_text', text: 'Urgent (24h SLA)' }, value: '1' },
            { text: { type: 'plain_text', text: 'High (48h SLA)' }, value: '2' },
            { text: { type: 'plain_text', text: 'Medium (7d SLA)' }, value: '3' },
            { text: { type: 'plain_text', text: 'Low (7d SLA)' }, value: '4' },
          ],
        },
      },
      {
        type: 'input',
        block_id: 'steps_block',
        label: { type: 'plain_text', text: 'Steps to reproduce' },
        element: {
          type: 'plain_text_input',
          action_id: 'steps',
          multiline: true,
        },
      },
    );
  }

  return {
    type: 'modal',
    callback_id: input.isBug ? 'involute_report_bug_submit' : 'involute_create_work_submit',
    private_metadata: metadata,
    title: { type: 'plain_text', text: input.isBug ? 'Report bug' : 'Create Involute work' },
    submit: { type: 'plain_text', text: input.isBug ? 'Report bug' : 'Create' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks,
  };
}

export async function handleSlackSlashCommand(
  prisma: PrismaClient,
  input: {
    teamId: string;
    userId: string;
    channelId: string;
    text: string;
    triggerId?: string | undefined;
  },
  config: SlackEnvConfig = getSlackEnvConfig(),
  fetcher: SlackFetcher = fetch,
): Promise<{ response_type: 'ephemeral'; text: string }> {
  const principal = await resolveBoundSlackContext(prisma, input.teamId, input.userId);
  if (!principal) {
    if (!config.signingSecret) {
      return { response_type: 'ephemeral', text: 'Slack linking is not configured on this Involute server.' };
    }
    const linkUrl = mintSlackLinkUrl({
      appOrigin: config.appOrigin,
      signingSecret: config.signingSecret,
      slackTeamId: input.teamId,
      slackUserId: input.userId,
    });
    return {
      response_type: 'ephemeral',
      text: `Connect your Involute account first so actions run with your permissions: ${linkUrl}`,
    };
  }

  const teams = await listWritableTeamsForUser(prisma, principal.user);
  if (teams.length === 0) {
    return {
      response_type: 'ephemeral',
      text: 'You do not have write access to any active Involute team.',
    };
  }

  const rawText = input.text.trim();
  const isBug = /^bug\b/i.test(rawText);
  const initialTitle = isBug ? rawText.replace(/^bug\b/i, '').trim() : rawText;

  if (input.triggerId && principal.installation.botTokenEncrypted) {
    const botToken = openSecret(principal.installation.botTokenEncrypted);
    await openSlackModal(
      botToken,
      {
        triggerId: input.triggerId,
        view: buildCreateWorkModal({
          teams,
          isBug,
          initialTitle,
          channelId: input.channelId,
        }),
      },
      fetcher,
    );
    return { response_type: 'ephemeral', text: 'Opened Involute dialog.' };
  }

  return {
    response_type: 'ephemeral',
    text: `Ready for ${teams.map((t) => t.key).join(', ')}. Open Involute at ${config.appOrigin}.`,
  };
}

export async function handleSlackEventPayload(
  prisma: PrismaClient,
  payload: Record<string, unknown>,
  config: SlackEnvConfig = getSlackEnvConfig(),
  fetcher: SlackFetcher = fetch,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (payload.type === 'url_verification' && typeof payload.challenge === 'string') {
    return { status: 200, body: { challenge: payload.challenge } };
  }

  if (payload.type !== 'event_callback' || typeof payload.event !== 'object' || !payload.event) {
    return { status: 200, body: { ok: true } };
  }

  const slackTeamId = typeof payload.team_id === 'string' ? payload.team_id : '';
  const eventId = typeof payload.event_id === 'string' ? payload.event_id : '';
  const event = payload.event as Record<string, unknown>;
  const eventType = typeof event.type === 'string' ? event.type : '';

  if (eventId) {
    try {
      await prisma.slackInboundEvent.create({
        data: { eventId, slackTeamId, eventType },
      });
    } catch {
      // Duplicate Slack delivery retry — acknowledge cleanly.
      return { status: 200, body: { ok: true, duplicate: true } };
    }
  }

  if (eventType === 'app_uninstalled' || eventType === 'tokens_revoked') {
    if (slackTeamId) {
      await handleSlackUninstallEvent(prisma, slackTeamId);
    }
    return { status: 200, body: { ok: true } };
  }

  if (eventType === 'message') {
    // Ignore bot messages and message subtypes to prevent sync loops.
    if (event.bot_id || event.subtype) {
      return { status: 200, body: { ok: true } };
    }
    const channelId = typeof event.channel === 'string' ? event.channel : '';
    const threadTs = typeof event.thread_ts === 'string' ? event.thread_ts : '';
    const slackUserId = typeof event.user === 'string' ? event.user : '';
    const messageText = typeof event.text === 'string' ? event.text.trim() : '';
    if (!channelId || !threadTs || !slackUserId || !messageText) {
      return { status: 200, body: { ok: true } };
    }

    const installation = await prisma.slackInstallation.findUnique({ where: { slackTeamId } });
    if (!installation || installation.status !== 'ACTIVE') {
      return { status: 200, body: { ok: true } };
    }

    const threadLink = await prisma.slackThreadLink.findUnique({
      where: {
        installationId_channelId_threadTs: {
          installationId: installation.id,
          channelId,
          threadTs,
        },
      },
    });
    if (!threadLink || !threadLink.syncComments) {
      return { status: 200, body: { ok: true } };
    }

    const principal = await resolveBoundSlackContext(prisma, slackTeamId, slackUserId);
    if (!principal) {
      // Never spoof an unbound Slack user as another user or bot.
      return { status: 200, body: { ok: true, ignored: 'unbound' } };
    }

    try {
      await assertCanWriteIssue(prisma, principal.context, threadLink.issueId);
      await createComment(
        prisma,
        { issueId: threadLink.issueId, body: messageText },
        principal.user.id,
      );
    } catch {
      return { status: 200, body: { ok: true, ignored: 'forbidden' } };
    }
    return { status: 200, body: { ok: true, synced: true } };
  }

  if (eventType === 'link_shared') {
    const channelId = typeof event.channel === 'string' ? event.channel : '';
    const messageTs = typeof event.message_ts === 'string' ? event.message_ts : '';
    const links = Array.isArray(event.links) ? (event.links as Array<{ url?: string }>) : [];
    if (!channelId || !messageTs || links.length === 0) {
      return { status: 200, body: { ok: true } };
    }

    const installation = await prisma.slackInstallation.findUnique({ where: { slackTeamId } });
    if (!installation || installation.status !== 'ACTIVE' || !installation.botTokenEncrypted) {
      return { status: 200, body: { ok: true } };
    }

    const activeRoutes = await prisma.slackChannelRoute.findMany({
      where: { installationId: installation.id, channelId, enabled: true },
      select: { teamId: true, allowPrivateSummary: true },
    });
    const allowedPrivateTeamIds = new Set(
      activeRoutes.filter((r) => r.allowPrivateSummary).map((r) => r.teamId),
    );

    const unfurls: Record<string, unknown> = {};
    for (const item of links) {
      const url = typeof item.url === 'string' ? item.url : '';
      const match = url.match(/\/(?:issues|work)\/([A-Za-z]+-\d+)/i);
      if (!match) continue;
      const identifier = match[1]!.toUpperCase();
      const issue = await prisma.issue.findFirst({
        where: { identifier },
        include: {
          team: { select: { id: true, visibility: true } },
          state: { select: { name: true } },
        },
      });
      if (!issue) continue;

      // Never leak private team issue titles into unauthorized channels.
      const canUnfurl =
        issue.team.visibility === 'PUBLIC' || allowedPrivateTeamIds.has(issue.team.id);
      if (!canUnfurl) continue;

      unfurls[url] = {
        text: `*${issue.identifier}* · ${issue.title}\nStatus: ${issue.state.name}`,
      };
    }

    if (Object.keys(unfurls).length > 0) {
      const botToken = openSecret(installation.botTokenEncrypted);
      await unfurlSlackLinks(botToken, { channel: channelId, ts: messageTs, unfurls }, fetcher);
    }
    return { status: 200, body: { ok: true, unfurled: Object.keys(unfurls).length } };
  }

  return { status: 200, body: { ok: true } };
}

/**
 * Deliver low-sensitivity summary notifications to matching Slack channels.
 * Private teams are only delivered when `allowPrivateSummary` is explicitly true.
 */
export async function deliverSlackChannelNotifications(
  prisma: PrismaClient,
  event: {
    type: string;
    teamId: string;
    workId?: string | null;
    identifier?: string | null;
    title?: string | null;
    summary?: string | null;
  },
  options: { appOrigin?: string; fetcher?: SlackFetcher } = {},
): Promise<number> {
  const routes = await prisma.slackChannelRoute.findMany({
    where: {
      teamId: event.teamId,
      enabled: true,
      installation: { status: 'ACTIVE', botTokenEncrypted: { not: null } },
    },
    include: {
      installation: true,
      team: { select: { visibility: true } },
    },
  });

  const appOrigin = (options.appOrigin ?? getSlackEnvConfig().appOrigin).replace(/\/$/, '');
  let sent = 0;

  for (const route of routes) {
    if (route.team.visibility === 'PRIVATE' && !route.allowPrivateSummary) {
      continue;
    }
    if (route.eventTypes.length > 0 && !route.eventTypes.includes(event.type)) {
      continue;
    }
    if (!route.installation.botTokenEncrypted) continue;

    const botToken = openSecret(route.installation.botTokenEncrypted);
    const link = event.identifier ? `${appOrigin}/issues/${event.identifier}` : appOrigin;
    const headline = event.identifier
      ? `*${event.identifier}* · ${event.title ?? event.type}`
      : event.title ?? event.type;
    const text = [headline, event.summary ? event.summary : null, `<${link}|Open in Involute>`]
      .filter(Boolean)
      .join('\n');

    await postSlackMessage(botToken, { channel: route.channelId, text }, options.fetcher);
    sent += 1;
  }

  return sent;
}
