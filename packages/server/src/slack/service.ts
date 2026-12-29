import { isIncidentWork } from '../labels.js';
import { declareImIncident } from '../im-agent/declare-incident.js';
import { recordInboundEvent } from '../im-agent/inbound-receipt.js';
import type { Attachment, Issue, PrismaClient, SlackChannelRoute, SlackInstallation, SlackUserLink, Team, User } from '@prisma/client';

import {
  assertCanManageTeam,
  assertCanWriteIssue,
  assertCanWriteTeam,
  assertTeamNotArchived,
  buildReadableTeamWhere,
} from '../access-control.js';
import { requireAuthentication, type GraphQLContext } from '../auth.js';
import { reportBug } from '../bug-report.js';
import { rejectWork } from '../claim-service.js';
import { createNotFoundError, createValidationError, TEAM_MANAGE_FORBIDDEN_MESSAGE } from '../errors.js';
import { createComment, createIssue, updateIssue } from '../issue-service.js';
import { hasSecretKey, openSecret, sealSecret, SECRET_KEY_MISSING_MESSAGE } from '../secret-box.js';
import { writeActorFromViewer } from '../work-service.js';
import { formatAttachmentsMarkdown, sanitizeSlackFiles, syncSlackFilesToInvolute } from './attachments.js';
import {
  buildCreateWorkModal,
  buildMentionDraftBlocks,
  buildWorkCreatedBlocks,
  type SlackAssigneeOption,
  type SlackLabelOption,
  type SlackParentOption,
} from './blocks.js';
import {
  buildSlackAuthorizeUrl,
  DEFAULT_SLACK_SCOPES,
  exchangeSlackOAuthCode,
  getSlackPermalink,
  getSlackThreadReplies,
  openSlackModal,
  postSlackMessage,
  unfurlSlackLinks,
  type SlackFetcher,
  type SlackFileMeta,
  type SlackMessageRecord,
} from './client.js';
import { createSlackDelegatedContext } from './context.js';
import { signSlackToken, verifySlackToken } from './crypto.js';
import { checkLlmExtractRateLimit, resolveEffectiveLlmConfig } from '../llm-settings.js';
import { runSlackAgent } from './agent.js';
import { extractWorkDraftHeuristically, type SlackLlmConfig } from './extractor.js';
import { slackRichTextToMarkdown } from './rich-text.js';

export { buildCreateWorkModal, buildMentionDraftBlocks, buildWorkCreatedBlocks } from './blocks.js';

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

const DRAFT_TOKEN_TTL_MS = 30 * 60_000;

export interface SlackDraftTokenPayload {
  kind: 'draft';
  slackTeamId: string;
  slackUserId: string;
  channelId: string;
  threadTs: string;
  messageTs: string;
  isBug: boolean;
  teamId: string;
  parentId: string | null;
  priority: number | null;
  labelIds: string[];
  title: string;
  description: string;
  stepsToReproduce: string | null;
  exp: number;
}

export function signSlackDraftToken(
  payload: Omit<SlackDraftTokenPayload, 'kind' | 'exp'>,
  signingSecret: string,
  nowMs = Date.now(),
): string {
  const compact: SlackDraftTokenPayload = {
    kind: 'draft',
    slackTeamId: payload.slackTeamId,
    slackUserId: payload.slackUserId,
    channelId: payload.channelId,
    threadTs: payload.threadTs,
    messageTs: payload.messageTs,
    isBug: payload.isBug,
    teamId: payload.teamId,
    parentId: payload.parentId,
    priority: payload.priority,
    labelIds: payload.labelIds.slice(0, 5),
    title: payload.title.slice(0, 140),
    description: payload.description.slice(0, 500),
    stepsToReproduce: payload.stepsToReproduce ? payload.stepsToReproduce.slice(0, 300) : null,
    exp: nowMs + DRAFT_TOKEN_TTL_MS,
  };
  return signSlackToken(compact, signingSecret);
}

export function verifySlackDraftToken(
  token: string,
  signingSecret: string,
  nowMs = Date.now(),
): SlackDraftTokenPayload | null {
  const parsed = verifySlackToken<SlackDraftTokenPayload>(token, signingSecret, nowMs);
  if (!parsed || parsed.kind !== 'draft') return null;
  return parsed;
}

export async function loadSlackModalOptions(
  prisma: PrismaClient,
  teamId: string,
): Promise<{
  parents: SlackParentOption[];
  assignees: SlackAssigneeOption[];
  labels: SlackLabelOption[];
}> {
  const [parents, memberships, admins, labels] = await Promise.all([
    prisma.issue.findMany({
      where: {
        teamId,
        kind: { in: ['PROJECT', 'MILESTONE', 'EPIC'] },
        commitmentStatus: { not: 'REJECTED' },
      },
      orderBy: [{ kind: 'asc' }, { updatedAt: 'desc' }],
      take: 100,
      select: { id: true, identifier: true, title: true, kind: true },
    }),
    prisma.teamMembership.findMany({
      where: { teamId, user: { actorKind: 'HUMAN', deactivatedAt: null } },
      select: { user: { select: { id: true, name: true, email: true } } },
      take: 100,
    }),
    prisma.user.findMany({
      where: { globalRole: 'ADMIN', actorKind: 'HUMAN', deactivatedAt: null },
      select: { id: true, name: true, email: true },
      take: 50,
    }),
    prisma.issueLabel.findMany({
      orderBy: { name: 'asc' },
      take: 100,
      select: { id: true, name: true },
    }),
  ]);

  const assigneeMap = new Map<string, SlackAssigneeOption>();
  for (const m of memberships) assigneeMap.set(m.user.id, m.user);
  for (const a of admins) assigneeMap.set(a.id, a);
  const assignees = [...assigneeMap.values()].sort((a, b) => a.name.localeCompare(b.name));

  return { parents, assignees, labels };
}

export async function collectSlackThreadContext(
  botToken: string,
  input: {
    channelId?: string | null;
    threadTs?: string | null;
    messageTs?: string | null;
    fallbackMessage?: SlackMessageRecord | null;
  },
  fetcher: SlackFetcher = fetch,
): Promise<{
  files: SlackFileMeta[];
  threadTranscript: string | null;
  permalink: string | null;
}> {
  const rawFiles: SlackFileMeta[] = [];
  if (input.fallbackMessage?.files) {
    rawFiles.push(...input.fallbackMessage.files);
  }

  let threadTranscript: string | null = null;
  if (input.channelId && input.threadTs) {
    try {
      const replies = await getSlackThreadReplies(
        botToken,
        { channel: input.channelId, ts: input.threadTs, limit: 20 },
        fetcher,
      );
      const lines: string[] = [];
      for (const msg of replies) {
        if (msg.files) rawFiles.push(...msg.files);
        if (msg.bot_id) continue;
        const body =
          slackRichTextToMarkdown(msg.blocks) ||
          (typeof msg.text === 'string' ? msg.text.trim() : '');
        if (!body) continue;
        const speaker = msg.user ? `<@${msg.user}>` : 'Slack user';
        lines.push(`- ${speaker}: ${body.replace(/\n+/g, ' ').slice(0, 300)}`);
      }
      if (lines.length > 1) {
        threadTranscript = lines.slice(0, 15).join('\n');
      }
    } catch {
      // Missing history scope or non-thread message — degrade cleanly.
    }
  }

  const permalink =
    input.channelId && (input.messageTs || input.threadTs)
      ? await getSlackPermalink(
          botToken,
          { channel: input.channelId, messageTs: input.messageTs || input.threadTs! },
          fetcher,
        )
      : null;

  return {
    files: sanitizeSlackFiles(rawFiles),
    threadTranscript,
    permalink,
  };
}

export async function createWorkFromSlack(
  prisma: PrismaClient,
  input: {
    onCreated?: (identifier: string) => void;
    slackTeamId: string;
    slackUserId: string;
    teamId: string;
    title: string;
    description?: string | null;
    acceptance?: string | null;
    messageTs?: string;
    isIncident?: boolean;
    severity?: string | null;
    isBug?: boolean;
    priority?: number | null;
    stepsToReproduce?: string | null;
    parentId?: string | null | undefined;
    assigneeId?: string | null | undefined;
    labelIds?: string[] | null | undefined;
    commitmentStatus?: 'CANDIDATE' | 'COMMITTED' | undefined;
    channelId?: string | null | undefined;
    threadTs?: string | null | undefined;
    permalink?: string | null | undefined;
    files?: SlackFileMeta[] | undefined;
    syncAttachments?: boolean | undefined;
    includeThreadHistory?: boolean | undefined;
    threadTranscript?: string | null | undefined;
    fetcher?: SlackFetcher | undefined;
  },
): Promise<{
  replayed: boolean;
  issue: Issue;
  installation: SlackInstallation;
  statusName: string;
  parentIdentifier: string | null;
  assigneeName: string | null;
  uploadedAttachments: Attachment[];
  skippedAttachments: Array<{ name: string; reason: string }>;
}> {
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

  let parentIdentifier: string | null = null;
  let parentRepository: string | null = null;
  let parentRepositoryProvider: string | null = null;
  let parentRepositoryHost: string | null = null;
  if (input.parentId) {
    const parent = await prisma.issue.findUnique({
      where: { id: input.parentId },
      select: {
        id: true,
        teamId: true,
        identifier: true,
        repository: true,
        repositoryProvider: true,
        repositoryHost: true,
      },
    });
    if (!parent || parent.teamId !== input.teamId) {
      throw createValidationError('Selected Project / Milestone does not belong to the chosen team.');
    }
    parentIdentifier = parent.identifier;
    parentRepository = parent.repository ?? null;
    parentRepositoryProvider = parent.repositoryProvider ?? null;
    parentRepositoryHost = parent.repositoryHost ?? null;
  }

  const descriptionParts = [input.description?.trim() || ''];
  if (input.includeThreadHistory && input.threadTranscript?.trim()) {
    descriptionParts.push(`### Slack Thread History\n${input.threadTranscript.trim()}`);
  }
  if (input.permalink?.trim()) {
    descriptionParts.push(`Source Slack message: ${input.permalink.trim()}`);
  }
  const composedDescription = descriptionParts.filter(Boolean).join('\n\n') || null;
  const resolvedAssigneeId = input.assigneeId === undefined ? principal.user.id : input.assigneeId;

  let issue: Issue;
  let replayed = false;
  if (input.isIncident) {
    // A permalink or a copied transcript alone is not an impact statement.
    const message = input.channelId && input.messageTs ? [input.slackTeamId, input.channelId, input.messageTs] : null;
    ({ issue, replayed } = await declareImIncident(prisma, principal, 'slack', message, {
      ...input, description: input.description?.trim() ? composedDescription : null,
    }));
  } else if (input.isBug) {
    issue = await reportBug(
      prisma,
      {
        teamId: input.teamId,
        title: trimmedTitle,
        description: composedDescription,
        priority: input.priority ?? null,
        stepsToReproduce: input.stepsToReproduce ?? null,
        parentId: input.parentId ?? null,
        repository: parentRepository,
        repositoryProvider: parentRepositoryProvider,
        repositoryHost: parentRepositoryHost,
        labelIds: input.labelIds ?? null,
      },
      actor,
    );
  } else {
    issue = await createIssue(
      prisma,
      {
        teamId: input.teamId,
        title: trimmedTitle,
        description: composedDescription,
        acceptance: input.acceptance?.trim() || null,
        priority: input.priority ?? 0,
        commitmentStatus: input.commitmentStatus ?? 'CANDIDATE',
        source: 'slack',
        parentId: input.parentId ?? null,
        repository: parentRepository,
        repositoryProvider: parentRepositoryProvider,
        repositoryHost: parentRepositoryHost,
        assigneeId: resolvedAssigneeId,
        labelIds: input.labelIds ?? null,
      },
      actor,
    );
  }
  if (!replayed) input.onCreated?.(issue.identifier);
  if (input.isBug) {
    const bugPatch: Record<string, unknown> = {};
    if (input.assigneeId && issue.assigneeId !== input.assigneeId) {
      bugPatch.assigneeId = input.assigneeId;
    }
    if (input.acceptance?.trim()) {
      bugPatch.acceptance = input.acceptance.trim();
    }
    if (Object.keys(bugPatch).length > 0) {
      issue = await updateIssue(prisma, issue.id, bugPatch, actor);
    }
  }

  let uploadedAttachments: Attachment[] = [];
  let skippedAttachments: Array<{ name: string; reason: string }> = [];

  if (!replayed && input.syncAttachments !== false && principal.installation.botTokenEncrypted) {
    const botToken = openSecret(principal.installation.botTokenEncrypted);
    let filesToSync = sanitizeSlackFiles(input.files ?? []);
    if (filesToSync.length === 0 && input.channelId && input.threadTs) {
      const collected = await collectSlackThreadContext(
        botToken,
        { channelId: input.channelId, threadTs: input.threadTs },
        input.fetcher,
      );
      filesToSync = collected.files;
    }
    if (filesToSync.length > 0) {
      const syncResult = await syncSlackFilesToInvolute(
        prisma,
        {
          botToken,
          files: filesToSync,
          uploaderId: principal.user.id,
          issueId: issue.id,
          teamId: issue.teamId,
        },
        input.fetcher,
      );
      uploadedAttachments = syncResult.uploaded;
      skippedAttachments = syncResult.skipped;
      if (uploadedAttachments.length > 0) {
        const attachmentsMd = formatAttachmentsMarkdown(uploadedAttachments);
        const nextDescription = [issue.description ?? '', attachmentsMd].filter(Boolean).join('\n\n');
        issue = await prisma.issue.update({
          where: { id: issue.id },
          data: { description: nextDescription },
        });
      }
    }
  }

  if (!replayed && input.channelId && input.threadTs) {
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

  const [stateRow, assigneeRow] = await Promise.all([
    prisma.workflowState.findUnique({ where: { id: issue.stateId }, select: { name: true } }),
    issue.assigneeId
      ? prisma.user.findUnique({ where: { id: issue.assigneeId }, select: { name: true } })
      : Promise.resolve(null),
  ]);

  return {
    issue,
    replayed,
    installation: principal.installation,
    statusName: stateRow?.name ?? 'Ready',
    parentIdentifier,
    assigneeName: assigneeRow?.name ?? null,
    uploadedAttachments,
    skippedAttachments,
  };
}

export async function updateIssuePriorityFromSlack(
  prisma: PrismaClient,
  input: {
    slackTeamId: string;
    slackUserId: string;
    issueId: string;
    priority: number;
  },
): Promise<{
  issue: Issue;
  installation: SlackInstallation;
  statusName: string;
  isBug: boolean;
  isIncident: boolean;
  parentIdentifier: string | null;
  assigneeName: string | null;
  attachmentsCount: number;
}> {
  const principal = await resolveBoundSlackContext(prisma, input.slackTeamId, input.slackUserId);
  if (!principal) {
    throw createValidationError('Connect your Involute account before updating work from Slack.');
  }
  await assertCanWriteIssue(prisma, principal.context, input.issueId);
  const actor = writeActorFromViewer(principal.user, 'slack');
  const updated = await updateIssue(prisma, input.issueId, { priority: input.priority }, actor);

  const [details, attachmentsCount] = await Promise.all([
    prisma.issue.findUnique({
      where: { id: updated.id },
      include: {
        state: { select: { name: true } },
        assignee: { select: { name: true } },
        parent: { select: { identifier: true } },
        labels: { select: { name: true } },
      },
    }),
    prisma.attachment.count({ where: { issueId: updated.id } }),
  ]);

  return {
    issue: updated,
    installation: principal.installation,
    statusName: details?.state.name ?? 'Ready',
    isIncident: Boolean(details?.labels.some((l) => l.name.toLowerCase() === 'incident')),
    isBug: Boolean(details?.labels.some((l) => l.name.toLowerCase() === 'bug')),
    parentIdentifier: details?.parent?.identifier ?? null,
    assigneeName: details?.assignee?.name ?? null,
    attachmentsCount,
  };
}

export async function cancelWorkFromSlack(
  prisma: PrismaClient,
  input: {
    slackTeamId: string;
    slackUserId: string;
    channelId: string;
    threadTs: string;
    expectedRevision: number;
    action: 'decline' | 'cancel';
    issueId: string;
  },
): Promise<{
  issue: Issue;
  installation: SlackInstallation;
}> {
  const principal = await resolveBoundSlackContext(prisma, input.slackTeamId, input.slackUserId);
  if (!principal) {
    throw createValidationError('Connect your Involute account before cancelling work from Slack.');
  }
  await assertCanWriteIssue(prisma, principal.context, input.issueId);
  const actor = writeActorFromViewer(principal.user, 'slack');
  // Changing the decision and stopping sync are one operation. A refused
  // transition or failed unlink must leave the original thread intact.
  return prisma.$transaction(async (tx) => {
    const existing = await tx.issue.findUnique({ where: { id: input.issueId }, include: { state: true } });
    if (!existing) throw createNotFoundError('Work item not found.');
    const expectedStatus = input.action === 'decline' ? 'CANDIDATE' : 'COMMITTED';
    const link = await tx.slackThreadLink.deleteMany({
      where: { installationId: principal.installation.id, issueId: existing.id, channelId: input.channelId, threadTs: input.threadTs },
    });
    if (link.count !== 1 || existing.commitmentStatus !== expectedStatus || existing.revision !== input.expectedRevision) {
      throw createValidationError('This card is out of date. Open the current work in Involute.');
    }
    let issue: Issue = existing;
    const decision = { expectedRevision: input.expectedRevision, resolution: 'WONT_DO', reason: input.action === 'decline' ? 'Declined from Slack' : 'Canceled from Slack' } as const;
    if (existing.commitmentStatus === 'CANDIDATE') {
      issue = await rejectWork(tx, existing.id, decision, actor);
    } else if (existing.state.type !== 'CANCELED') {
      if (existing.state.type === 'COMPLETED') throw createValidationError('Completed work cannot be canceled from Slack.');
      const canceled = await tx.workflowState.findFirst({
        where: { teamId: existing.teamId, type: 'CANCELED' },
        orderBy: { position: 'asc' },
      });
      if (!canceled) throw createValidationError('This team has no Canceled state.');
      issue = await updateIssue(tx, existing.id, { ...decision, stateId: canceled.id }, actor);
    }
    await tx.slackThreadLink.deleteMany({
      where: { installationId: principal.installation.id, issueId: existing.id },
    });
    return { issue, installation: principal.installation };
  });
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
  if (/^(help|\?)$/i.test(rawText)) {
    return {
      response_type: 'ephemeral',
      text: [
        '*Involute Slack commands & usage*',
        '• `@Involute <message>` can create work immediately without a preview. Without AI or when rate limited, even a question in an unlinked thread can create work.',
        '• The assistant can ask for missing details. Review decisions open in Involute. For a separate request, start a new thread.',
        '• Once linked, replies and files from people with write access sync to the work. Decline rejects a candidate. Cancel moves committed work to Canceled. Either stops sync for that work across this Slack workspace.',
        '• `/involute [title]` — Open the dialog to create a work item manually.',
        '• `/involute bug [title]` — Open the dialog to report a bug with priority and steps.',
        '• *Message menu (`⋮`)* — Turn any Slack message and its thread/attachments into an Involute work item.',
        '• `/involute help` — Show this help message.',
      ].join('\n'),
    };
  }

  const isBug = /^bug\b/i.test(rawText);
  const initialTitle = isBug ? rawText.replace(/^bug\b/i, '').trim() : rawText;

  if (input.triggerId && principal.installation.botTokenEncrypted) {
    const botToken = openSecret(principal.installation.botTokenEncrypted);
    const defaultTeam = teams[0]!;
    const modalOptions = await loadSlackModalOptions(prisma, defaultTeam.id);
    await openSlackModal(
      botToken,
      {
        triggerId: input.triggerId,
        view: buildCreateWorkModal({
          teams,
          selectedTeamId: defaultTeam.id,
          parents: modalOptions.parents,
          assignees: modalOptions.assignees,
          labels: modalOptions.labels,
          isBug,
          initialTitle,
          initialAssigneeId: principal.user.id,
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
  llmConfig?: SlackLlmConfig,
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
    const receipt = await recordInboundEvent(prisma.slackInboundEvent.create({
      data: { eventId, slackTeamId, eventType },
    }));
    if (receipt === 'duplicate') {
      return { status: 200, body: { ok: true, duplicate: true } };
    }
  }

  return processReceivedSlackEvent(prisma, slackTeamId, eventType, event, config, fetcher, llmConfig);
}

/** Internal dispatcher for events already recorded by the HTTP handler or the mention worker. */
export async function processReceivedSlackEvent(
  prisma: PrismaClient,
  slackTeamId: string,
  eventType: string,
  event: Record<string, unknown>,
  config: SlackEnvConfig,
  fetcher: SlackFetcher = fetch,
  llmConfig?: SlackLlmConfig,
  beforeEffects?: () => Promise<void>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (eventType === 'app_uninstalled' || eventType === 'tokens_revoked') {
    if (slackTeamId) {
      await handleSlackUninstallEvent(prisma, slackTeamId);
    }
    return { status: 200, body: { ok: true } };
  }

  if (eventType === 'app_mention') {
    if (event.bot_id) {
      return { status: 200, body: { ok: true } };
    }
    const channelId = typeof event.channel === 'string' ? event.channel : '';
    const messageTs = typeof event.ts === 'string' ? event.ts : '';
    const threadTs = typeof event.thread_ts === 'string' && event.thread_ts ? event.thread_ts : messageTs;
    const slackUserId = typeof event.user === 'string' ? event.user : '';
    const messageText =
      slackRichTextToMarkdown(event.blocks) ||
      (typeof event.text === 'string' ? event.text.trim() : '');
    if (!channelId || !messageTs || !slackUserId) {
      return { status: 200, body: { ok: true } };
    }

    const installation = await prisma.slackInstallation.findUnique({ where: { slackTeamId } });
    if (!installation || installation.status !== 'ACTIVE' || !installation.botTokenEncrypted) {
      return { status: 200, body: { ok: true } };
    }
    const botToken = openSecret(installation.botTokenEncrypted);

    const principal = await resolveBoundSlackContext(prisma, slackTeamId, slackUserId);
    if (!principal) {
      if (config.signingSecret) {
        await beforeEffects?.();
        const linkUrl = mintSlackLinkUrl({
          appOrigin: config.appOrigin,
          signingSecret: config.signingSecret,
          slackTeamId,
          slackUserId,
        });
        await postSlackMessage(
          botToken,
          {
            channel: channelId,
            threadTs,
            text: `Connect your Involute account first so @Involute runs with your permissions: ${linkUrl}`,
          },
          fetcher,
        ).catch((error) => { if (beforeEffects) throw error; });
      }
      return { status: 200, body: { ok: true, ignored: 'unbound' } };
    }

    const existingThreadLink = await prisma.slackThreadLink.findUnique({
      where: {
        installationId_channelId_threadTs: {
          installationId: installation.id,
          channelId,
          threadTs,
        },
      },
    });

    const teams = await listWritableTeamsForUser(prisma, principal.user);
    if (teams.length === 0) {
      await beforeEffects?.();
      await postSlackMessage(
        botToken,
        {
          channel: channelId,
          threadTs,
          text: 'You do not have write access to any active Involute team.',
        },
        fetcher,
      ).catch((error) => { if (beforeEffects) throw error; });
      return { status: 200, body: { ok: true, ignored: 'no-writable-team' } };
    }

    const resolvedLlm = llmConfig
      ? { enabled: true, ...llmConfig }
      : await resolveEffectiveLlmConfig(prisma, process.env, { retryReadFailures: Boolean(beforeEffects) });

    // Only authenticated workspace Members/Admins with writable teams may invoke
    // the external LLM, and calls are bounded by per-user + per-workspace buckets
    // so the provider key cannot be drained.
    const canUseExternalLlm =
      resolvedLlm.enabled &&
      Boolean(resolvedLlm.baseUrl && resolvedLlm.apiKey) &&
      principal.user.globalRole !== 'GUEST';

    // Without an active LLM, avoid creating duplicate work in an already-linked thread;
    // the `message` event handler syncs plain replies automatically.
    if (existingThreadLink && !canUseExternalLlm) {
      return { status: 200, body: { ok: true, alreadyLinked: true, issueId: existingThreadLink.issueId } };
    }

    const teamIds = teams.map((t) => t.id);
    const [parents, labels, threadContext, linkedIssue] = await Promise.all([
      prisma.issue.findMany({
        where: {
          teamId: { in: teamIds },
          kind: { in: ['PROJECT', 'MILESTONE', 'EPIC'] },
          commitmentStatus: { not: 'REJECTED' },
        },
        orderBy: [{ updatedAt: 'desc' }],
        take: 60,
        select: { id: true, identifier: true, title: true, kind: true, teamId: true },
      }),
      prisma.issueLabel.findMany({
        orderBy: { name: 'asc' },
        take: 60,
        select: { id: true, name: true },
      }),
      collectSlackThreadContext(
        botToken,
        {
          channelId,
          threadTs,
          messageTs,
          fallbackMessage: {
            ts: messageTs,
            thread_ts: threadTs,
            user: slackUserId,
            text: messageText,
            files: sanitizeSlackFiles(event.files),
          },
        },
        fetcher,
      ),
      existingThreadLink
        ? prisma.issue.findUnique({
            where: { id: existingThreadLink.issueId },
            select: { id: true, identifier: true, title: true },
          })
        : Promise.resolve(null),
    ]);

    // Acquiring quota changes state too. An expired reader must never consume a token.
    await beforeEffects?.();
    const admitted = canUseExternalLlm && checkLlmExtractRateLimit(principal.user.id, slackTeamId).allowed;
    if (existingThreadLink && !admitted) {
      return { status: 200, body: { ok: true, alreadyLinked: true, issueId: existingThreadLink.issueId } };
    }
    if (admitted) {
      const effectiveLlmConfig: SlackLlmConfig = {
        provider: resolvedLlm.provider,
        baseUrl: resolvedLlm.baseUrl,
        apiKey: resolvedLlm.apiKey,
        model: resolvedLlm.model,
        wire: resolvedLlm.wire,
        auth: resolvedLlm.auth,
      };

      const agentRes = await runSlackAgent({
        channel: 'slack',
        prisma,
        principal,
        appOrigin: config.appOrigin,
        messageText,
        threadTranscript: threadContext.threadTranscript,
        attachmentNames: threadContext.files.map((f) => f.name ?? 'attachment'),
        teams,
        parents,
        labels,
        linkedIssue,
        llmConfig: effectiveLlmConfig,
        fetcher,
        createWork: async (args) => {
          const result = await createWorkFromSlack(prisma, {
            onCreated: args.onCreated,
            slackTeamId,
            slackUserId,
            teamId: args.teamId,
            title: args.title,
            description: args.description,
            acceptance: args.acceptance ?? null,
            isBug: args.isBug,
            messageTs,
            isIncident: Boolean(args.isIncident),
            severity: args.severity ?? null,
            priority: args.priority,
            stepsToReproduce: args.stepsToReproduce,
            parentId: args.parentId,
            labelIds: args.labelIds,
            commitmentStatus: 'CANDIDATE',
            channelId,
            threadTs,
            permalink: threadContext.permalink,
            files: threadContext.files,
            syncAttachments: true,
            fetcher,
          });
          return { ...result, isBug: args.isBug };
        },
      });

      if (!agentRes.ok) {
        await postSlackMessage(botToken, { channel: channelId, threadTs, text: agentRes.replyText.slice(0, 3000) }, fetcher);
        return { status: 200, body: { ok: true, replied: true, outcome: agentRes.error, createdIdentifiers: agentRes.createdIdentifiers } };
      }
      if (agentRes.createdItems.length > 0) {
        const binding = await prisma.slackThreadLink.findUnique({
          where: { installationId_channelId_threadTs: { installationId: installation.id, channelId, threadTs } },
          select: { issueId: true, syncComments: true },
        });
        for (let i = 0; i < agentRes.createdItems.length; i += 1) {
          const item = agentRes.createdItems[i]!;
          const linked = binding?.issueId === item.issue.id;
          const issueUrl = `${config.appOrigin}/issues/${item.issue.identifier}`;
          const cardBlocks = buildWorkCreatedBlocks({
            issueId: item.issue.id,
            identifier: item.issue.identifier,
            title: item.issue.title,
            issueUrl,
            isBug: item.isBug,
            isIncident: Boolean(item.isIncident),
            statusName: item.issue.commitmentStatus === 'CANDIDATE' ? 'Candidate' : item.statusName,
            priority: item.issue.priority,
            parentIdentifier: item.parentIdentifier,
            assigneeName: item.assigneeName,
            attachmentsCount: item.uploadedAttachments.length,
            skippedAttachmentsCount: item.skippedAttachments.length,
            extractionSource: 'llm',
            threadSyncEnabled: linked && binding.syncComments,
            cancellation: linked ? { revision: item.issue.revision, candidate: item.issue.commitmentStatus === 'CANDIDATE' } : undefined,
          });
          const blocks =
            i === 0 && agentRes.replyText.trim()
              ? [
                  {
                    type: 'section',
                    text: { type: 'mrkdwn', text: agentRes.replyText.trim().slice(0, 1500) },
                  },
                  ...cardBlocks,
                ]
              : cardBlocks;
          await postSlackMessage(
            botToken,
            {
              channel: channelId,
              threadTs,
              text: `Created ${item.issue.identifier}: ${item.issue.title}`,
              blocks,
            },
            fetcher,
          );
        }
        const first = agentRes.createdItems[0]!;
        return {
          status: 200,
          body: {
            ok: true,
            created: true,
            issueId: first.issue.id,
            identifier: first.issue.identifier,
            source: 'llm',
            steps: agentRes.steps,
            toolCalls: agentRes.toolCallsExecuted,
          },
        };
      }

      if (agentRes.replyText.trim()) {
        await postSlackMessage(
          botToken,
          {
            channel: channelId,
            threadTs,
            text: agentRes.replyText.trim().slice(0, 3000),
          },
          fetcher,
        );
      }
      return {
        status: 200,
        body: {
          ok: true,
          replied: true,
          source: 'llm',
          steps: agentRes.steps,
          toolCalls: agentRes.toolCallsExecuted,
        },
      };

    }

    const draft = extractWorkDraftHeuristically({
      messageText,
      threadTranscript: threadContext.threadTranscript,
      attachmentNames: threadContext.files.map((f) => f.name ?? 'attachment'),
      teams,
      parents,
      labels,
    });

    let created: Awaited<ReturnType<typeof createWorkFromSlack>>;
    try {
      created = await createWorkFromSlack(prisma, {
        slackTeamId,
        slackUserId,
        teamId: draft.teamId,
        title: draft.title,
        description: draft.description,
        isBug: draft.isBug,
        priority: draft.priority ?? (draft.isBug ? 3 : 0),
        stepsToReproduce: draft.isBug
          ? draft.stepsToReproduce?.trim() || draft.description?.trim() || 'Reported via Slack thread.'
          : null,
        parentId: draft.parentId,
        labelIds: draft.labelIds,
        commitmentStatus: 'CANDIDATE',
        channelId,
        threadTs,
        permalink: threadContext.permalink,
        files: threadContext.files,
        syncAttachments: true,
        fetcher,
      });
    } catch (error) {
      await postSlackMessage(
        botToken,
        {
          channel: channelId,
          threadTs,
          text: `Could not create Involute work item: ${error instanceof Error ? error.message : 'Unknown error'}`,
        },
        fetcher,
      ).catch((error) => { if (beforeEffects) throw error; });
      return { status: 200, body: { ok: true, error: error instanceof Error ? error.message : 'Unknown error' } };
    }

    const issueUrl = `${config.appOrigin}/issues/${created.issue.identifier}`;
    await postSlackMessage(
      botToken,
      {
        channel: channelId,
        threadTs,
        text: `Created ${created.issue.identifier}: ${created.issue.title}`,
        blocks: buildWorkCreatedBlocks({
          issueId: created.issue.id,
          identifier: created.issue.identifier,
          title: created.issue.title,
          issueUrl,
          isBug: draft.isBug,
          isIncident: await isIncidentWork(prisma, created.issue.id),
          statusName: created.issue.commitmentStatus === 'CANDIDATE' ? 'Candidate' : created.statusName,
          priority: created.issue.priority,
          parentIdentifier: created.parentIdentifier,
          assigneeName: created.assigneeName,
          attachmentsCount: created.uploadedAttachments.length,
          skippedAttachmentsCount: created.skippedAttachments.length,
          extractionSource: 'heuristic',
          threadSyncEnabled: true,
          cancellation: { revision: created.issue.revision, candidate: created.issue.commitmentStatus === 'CANDIDATE' },
        }),
      },
      fetcher,
    );

    return {
      status: 200,
      body: {
        ok: true,
        created: true,
        issueId: created.issue.id,
        identifier: created.issue.identifier,
        source: 'heuristic',
      },
    };
  }

  if (eventType === 'message') {
    // Allow normal messages and `file_share` (screenshots/files posted in threads); ignore bots and other subtypes.
    const subtype = typeof event.subtype === 'string' ? event.subtype : undefined;
    if (event.bot_id || (subtype && subtype !== 'file_share')) {
      return { status: 200, body: { ok: true } };
    }
    const channelId = typeof event.channel === 'string' ? event.channel : '';
    const threadTs = typeof event.thread_ts === 'string' ? event.thread_ts : '';
    const slackUserId = typeof event.user === 'string' ? event.user : '';
    const messageFiles = sanitizeSlackFiles(event.files);
    const richMarkdown = slackRichTextToMarkdown(event.blocks);
    const messageText =
      richMarkdown ||
      (typeof event.text === 'string' ? event.text.trim() : '') ||
      (messageFiles.length > 0 ? 'Shared attachment(s) from Slack.' : '');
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
      const comment = await createComment(
        prisma,
        { issueId: threadLink.issueId, body: messageText },
        principal.user.id,
      );
      if (messageFiles.length > 0 && installation.botTokenEncrypted) {
        const issue = await prisma.issue.findUnique({
          where: { id: threadLink.issueId },
          select: { teamId: true, identifier: true },
        });
        if (issue) {
          const botToken = openSecret(installation.botTokenEncrypted);
          const syncResult = await syncSlackFilesToInvolute(
            prisma,
            {
              botToken,
              files: messageFiles,
              uploaderId: principal.user.id,
              issueId: threadLink.issueId,
              commentId: comment.id,
              teamId: issue.teamId,
            },
            fetcher,
          );
          if (syncResult.uploaded.length > 0) {
            const md = formatAttachmentsMarkdown(syncResult.uploaded);
            await prisma.comment.update({
              where: { id: comment.id },
              data: { body: `${comment.body}\n\n${md}` },
            });
            const issueUrl = `${config.appOrigin}/issues/${issue.identifier}`;
            const names = syncResult.uploaded.map((a) => a.filename).join(', ');
            await postSlackMessage(
              botToken,
              {
                channel: channelId,
                threadTs,
                text: `Synced ${names} to ${issue.identifier}`,
                blocks: [
                  {
                    type: 'context',
                    elements: [
                      {
                        type: 'mrkdwn',
                        text: `📎 Synced *${names}* to <${issueUrl}|${issue.identifier}>.`,
                      },
                    ],
                  },
                ],
              },
              fetcher,
            ).catch(() => undefined);
          }
        }
      }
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
