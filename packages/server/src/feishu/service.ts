import { isBugWork, isIncidentWork } from '../labels.js';
import { declareImIncident } from '../im-agent/declare-incident.js';
import { consumeReceipt } from '../im-agent/receipt-queue.js';
import { recordInboundEvent } from '../im-agent/inbound-receipt.js';
import type {
  Attachment,
  FeishuChatRoute,
  FeishuInstallation,
  FeishuUserLink,
  Issue,
  PrismaClient,
  Team,
  User,
} from '@prisma/client';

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
import {
  createNotFoundError,
  getExposedError,
  createValidationError,
  TEAM_MANAGE_FORBIDDEN_MESSAGE,
} from '../errors.js';
import { createComment, createIssue, updateIssue } from '../issue-service.js';
import { checkLlmExtractRateLimit, resolveEffectiveLlmConfig } from '../llm-settings.js';
import { hasSecretKey, openSecret, sealSecret, SECRET_KEY_MISSING_MESSAGE } from '../secret-box.js';
import { runImAgent, type ImAgentCreatedWork } from '../im-agent/agent.js';
import { extractWorkDraftHeuristically, type SlackLlmConfig } from '../slack/extractor.js';
import { inferMimeType, storeUpload } from '../uploads.js';
import { writeActorFromViewer } from '../work-service.js';
import { FeishuBotClient, type FeishuFetcher } from './bot-client.js';
import {
  buildFeishuHelpCard,
  buildFeishuLinkAccountCard,
  buildFeishuWorkCard,
} from './cards.js';
import { normalizeFeishuDomain } from './client.js';
import { createFeishuDelegatedContext } from './context.js';
import { signFeishuToken, verifyFeishuToken } from './crypto.js';

const LINK_TOKEN_TTL_MS = 15 * 60_000;
const MAX_FEISHU_FILES_PER_MESSAGE = 6;
const MAX_FEISHU_FILE_BYTES = 20 * 1024 * 1024;

export const FEISHU_ADMIN_ONLY_MESSAGE =
  'Only a workspace administrator can connect or disconnect Feishu applications.';
export const FEISHU_PRIVATE_ROUTE_ACK_MESSAGE =
  'Routing a private team to a Feishu chat requires explicitly allowing private team summaries.';
export const FEISHU_LINK_CONFLICT_MESSAGE =
  'This Feishu account is already linked to a different Involute user. Disconnect the existing link first.';
export const FEISHU_LINK_INVALID_MESSAGE =
  'This Feishu link token is invalid or has expired. Mention @Involute in Feishu again to get a fresh link.';

interface FeishuLinkTokenPayload {
  kind: 'feishu-link';
  feishuAppId: string;
  feishuOpenId: string;
  feishuUnionId: string | null;
  exp: number;
}

export function getFeishuAppOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return (env.APP_ORIGIN?.trim() || 'http://localhost:4200').replace(/\/$/, '');
}

export function feishuEventsWebhookUrl(appOrigin: string): string {
  return `${appOrigin.replace(/\/$/, '')}/api/integrations/feishu/events`;
}

export function feishuCardsWebhookUrl(appOrigin: string): string {
  return `${appOrigin.replace(/\/$/, '')}/api/integrations/feishu/cards`;
}

function getLinkSigningSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.INVOLUTE_SECRET_KEY?.trim() || env.FEISHU_APP_SECRET?.trim();
  if (!secret) throw createValidationError(SECRET_KEY_MISSING_MESSAGE);
  return secret;
}

function assertWorkspaceAdmin(context: GraphQLContext): User {
  const viewer = requireAuthentication(context);
  if (viewer.actorKind !== 'HUMAN' || viewer.globalRole !== 'ADMIN') {
    throw createValidationError(FEISHU_ADMIN_ONLY_MESSAGE);
  }
  return viewer;
}

export function openFeishuInstallationSecrets(inst: FeishuInstallation): {
  appSecret: string;
  verificationToken: string | null;
  encryptKey: string | null;
} {
  if (!inst.appSecretEncrypted) {
    throw createValidationError('Feishu application is missing its encrypted App Secret.');
  }
  return {
    appSecret: openSecret(inst.appSecretEncrypted),
    verificationToken: inst.verificationTokenEncrypted ? openSecret(inst.verificationTokenEncrypted) : null,
    encryptKey: inst.encryptKeyEncrypted ? openSecret(inst.encryptKeyEncrypted) : null,
  };
}

export async function connectFeishuInstallation(
  prisma: PrismaClient,
  context: GraphQLContext,
  input: {
    appId: string;
    appSecret: string;
    domain?: string | null;
    verificationToken?: string | null;
    encryptKey?: string | null;
  },
  fetcher: FeishuFetcher = fetch,
): Promise<FeishuInstallation> {
  const viewer = assertWorkspaceAdmin(context);
  if (!hasSecretKey()) {
    throw createValidationError(SECRET_KEY_MISSING_MESSAGE);
  }
  const appId = input.appId.trim();
  const appSecret = input.appSecret.trim();
  if (!appId) throw createValidationError('Feishu App ID is required.');
  if (!appSecret) throw createValidationError('Feishu App Secret is required.');

  const domain = normalizeFeishuDomain(input.domain);
  const client = new FeishuBotClient({ appId, appSecret, domain, fetchImpl: fetcher });
  const botInfo = await client.getBotInfo();

  const verificationToken = input.verificationToken?.trim() || null;
  const encryptKey = input.encryptKey?.trim() || null;

  return prisma.feishuInstallation.upsert({
    where: { appId },
    update: {
      appName: botInfo.appName,
      domain,
      botOpenId: botInfo.openId,
      appSecretEncrypted: sealSecret(appSecret),
      verificationTokenEncrypted: verificationToken ? sealSecret(verificationToken) : null,
      encryptKeyEncrypted: encryptKey ? sealSecret(encryptKey) : null,
      status: 'ACTIVE',
      lastError: null,
      installedById: viewer.id,
    },
    create: {
      appId,
      appName: botInfo.appName,
      domain,
      botOpenId: botInfo.openId,
      appSecretEncrypted: sealSecret(appSecret),
      verificationTokenEncrypted: verificationToken ? sealSecret(verificationToken) : null,
      encryptKeyEncrypted: encryptKey ? sealSecret(encryptKey) : null,
      status: 'ACTIVE',
      lastError: null,
      installedById: viewer.id,
    },
  });
}

export async function disconnectFeishuInstallation(
  prisma: PrismaClient,
  context: GraphQLContext,
  installationId: string,
): Promise<FeishuInstallation> {
  assertWorkspaceAdmin(context);
  const existing = await prisma.feishuInstallation.findUnique({ where: { id: installationId } });
  if (!existing) throw createNotFoundError('Feishu installation not found.');
  return prisma.feishuInstallation.update({
    where: { id: installationId },
    data: {
      status: 'DISCONNECTED',
      appSecretEncrypted: null,
      verificationTokenEncrypted: null,
      encryptKeyEncrypted: null,
    },
  });
}

export async function loadFeishuSetup(
  prisma: PrismaClient,
  context: GraphQLContext,
  env: NodeJS.ProcessEnv = process.env,
) {
  const viewer = requireAuthentication(context);
  const appOrigin = getFeishuAppOrigin(env);
  const isAdmin = viewer.actorKind === 'HUMAN' && viewer.globalRole === 'ADMIN';

  const installations = await prisma.feishuInstallation.findMany({
    orderBy: { createdAt: 'asc' },
  });

  const teamWhere = buildReadableTeamWhere(context);
  const readableTeams = await prisma.team.findMany({
    ...(teamWhere ? { where: teamWhere } : {}),
    orderBy: { name: 'asc' },
  });

  const manageableTeams: Team[] = [];
  for (const team of readableTeams) {
    if (team.archivedAt) continue;
    try {
      await assertCanManageTeam(prisma, context, team.id);
      manageableTeams.push(team);
    } catch {
      // Not manageable by viewer.
    }
  }
  const manageableIds = new Set(manageableTeams.map((t) => t.id));

  const allRoutes = await prisma.feishuChatRoute.findMany({
    include: { team: true, installation: true },
    orderBy: { createdAt: 'asc' },
  });
  const chatRoutes = allRoutes.filter((r) => isAdmin || manageableIds.has(r.teamId));

  const myLinks = await prisma.feishuUserLink.findMany({
    where: { userId: viewer.id },
    include: { installation: true },
    orderBy: { createdAt: 'asc' },
  });

  return {
    secretKeyConfigured: hasSecretKey(),
    eventsWebhookUrl: feishuEventsWebhookUrl(appOrigin),
    cardsWebhookUrl: feishuCardsWebhookUrl(appOrigin),
    installations,
    manageableTeams,
    chatRoutes,
    myLinks,
  };
}

export async function upsertFeishuChatRoute(
  prisma: PrismaClient,
  context: GraphQLContext,
  input: {
    installationId: string;
    teamId: string;
    chatId: string;
    chatName: string;
    eventTypes: string[];
    allowPrivateSummary?: boolean | null;
    enabled?: boolean | null;
  },
): Promise<FeishuChatRoute> {
  const viewer = requireAuthentication(context);
  const team = await prisma.team.findUnique({ where: { id: input.teamId } });
  if (!team) throw createNotFoundError('Team not found.');
  await assertTeamNotArchived(prisma, team.id);
  try {
    await assertCanManageTeam(prisma, context, team.id);
  } catch {
    throw createValidationError(TEAM_MANAGE_FORBIDDEN_MESSAGE);
  }

  const installation = await prisma.feishuInstallation.findUnique({
    where: { id: input.installationId },
  });
  if (!installation || installation.status !== 'ACTIVE') {
    throw createValidationError('Select an active Feishu application.');
  }

  const chatId = input.chatId.trim();
  const chatName = input.chatName.trim() || chatId;
  if (!chatId) throw createValidationError('Feishu Chat ID is required.');

  const allowPrivateSummary = Boolean(input.allowPrivateSummary);
  if (team.visibility === 'PRIVATE' && !allowPrivateSummary) {
    throw createValidationError(FEISHU_PRIVATE_ROUTE_ACK_MESSAGE);
  }

  const eventTypes = [...new Set(input.eventTypes.map((e) => e.trim()).filter(Boolean))];
  const enabled = input.enabled ?? true;

  return prisma.feishuChatRoute.upsert({
    where: {
      installationId_chatId_teamId: {
        installationId: installation.id,
        chatId,
        teamId: team.id,
      },
    },
    update: { chatName, eventTypes, allowPrivateSummary, enabled },
    create: {
      installationId: installation.id,
      teamId: team.id,
      chatId,
      chatName,
      eventTypes,
      allowPrivateSummary,
      enabled,
      createdById: viewer.id,
    },
  });
}

export async function removeFeishuChatRoute(
  prisma: PrismaClient,
  context: GraphQLContext,
  routeId: string,
): Promise<void> {
  requireAuthentication(context);
  const route = await prisma.feishuChatRoute.findUnique({ where: { id: routeId } });
  if (!route) throw createNotFoundError('Feishu chat route not found.');
  try {
    await assertCanManageTeam(prisma, context, route.teamId);
  } catch {
    throw createValidationError(TEAM_MANAGE_FORBIDDEN_MESSAGE);
  }
  await prisma.feishuChatRoute.delete({ where: { id: routeId } });
}

export function createFeishuLinkUrl(
  input: {
    feishuAppId: string;
    feishuOpenId: string;
    feishuUnionId?: string | null;
    appOrigin?: string;
    nowMs?: number;
  },
  env: NodeJS.ProcessEnv = process.env,
): string {
  const token = signFeishuToken<FeishuLinkTokenPayload>(
    {
      kind: 'feishu-link',
      feishuAppId: input.feishuAppId,
      feishuOpenId: input.feishuOpenId,
      feishuUnionId: input.feishuUnionId ?? null,
      exp: (input.nowMs ?? Date.now()) + LINK_TOKEN_TTL_MS,
    },
    getLinkSigningSecret(env),
  );
  const origin = (input.appOrigin ?? getFeishuAppOrigin(env)).replace(/\/$/, '');
  return `${origin}/feishu/link?token=${encodeURIComponent(token)}`;
}

export async function inspectFeishuLinkToken(
  prisma: PrismaClient,
  context: GraphQLContext,
  token: string,
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): Promise<{ feishuAppId: string; appName: string; feishuOpenId: string }> {
  requireAuthentication(context);
  const payload = verifyFeishuToken<FeishuLinkTokenPayload>(token, getLinkSigningSecret(env), nowMs);
  if (!payload || payload.kind !== 'feishu-link') {
    throw createValidationError(FEISHU_LINK_INVALID_MESSAGE);
  }
  const inst = await prisma.feishuInstallation.findUnique({
    where: { appId: payload.feishuAppId },
  });
  if (!inst || inst.status !== 'ACTIVE') {
    throw createValidationError('This Feishu application is not connected.');
  }
  return {
    feishuAppId: inst.appId,
    appName: inst.appName,
    feishuOpenId: payload.feishuOpenId,
  };
}

export async function confirmFeishuUserLink(
  prisma: PrismaClient,
  context: GraphQLContext,
  token: string,
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): Promise<FeishuUserLink & { installation: FeishuInstallation }> {
  const viewer = requireAuthentication(context);
  if (viewer.actorKind !== 'HUMAN') {
    throw createValidationError('Only human users can link a Feishu account.');
  }
  const payload = verifyFeishuToken<FeishuLinkTokenPayload>(token, getLinkSigningSecret(env), nowMs);
  if (!payload || payload.kind !== 'feishu-link') {
    throw createValidationError(FEISHU_LINK_INVALID_MESSAGE);
  }
  const inst = await prisma.feishuInstallation.findUnique({
    where: { appId: payload.feishuAppId },
  });
  if (!inst || inst.status !== 'ACTIVE') {
    throw createValidationError('This Feishu application is not connected.');
  }

  const existingByFeishu = await prisma.feishuUserLink.findUnique({
    where: {
      feishuAppId_feishuOpenId: {
        feishuAppId: inst.appId,
        feishuOpenId: payload.feishuOpenId,
      },
    },
  });
  if (existingByFeishu && existingByFeishu.userId !== viewer.id) {
    throw createValidationError(FEISHU_LINK_CONFLICT_MESSAGE);
  }

  return prisma.feishuUserLink.upsert({
    where: {
      installationId_userId: {
        installationId: inst.id,
        userId: viewer.id,
      },
    },
    update: {
      feishuAppId: inst.appId,
      feishuOpenId: payload.feishuOpenId,
      feishuUnionId: payload.feishuUnionId,
    },
    create: {
      installationId: inst.id,
      feishuAppId: inst.appId,
      feishuOpenId: payload.feishuOpenId,
      feishuUnionId: payload.feishuUnionId,
      userId: viewer.id,
    },
    include: { installation: true },
  });
}

export async function removeFeishuUserLink(
  prisma: PrismaClient,
  context: GraphQLContext,
  linkId: string,
): Promise<void> {
  const viewer = requireAuthentication(context);
  const link = await prisma.feishuUserLink.findUnique({ where: { id: linkId } });
  if (!link) throw createNotFoundError('Feishu user link not found.');
  if (link.userId !== viewer.id && viewer.globalRole !== 'ADMIN') {
    throw createValidationError('You can only unlink your own Feishu account.');
  }
  await prisma.feishuUserLink.delete({ where: { id: linkId } });
}

export interface FeishuPrincipal {
  user: User;
  context: GraphQLContext;
  installation: FeishuInstallation;
  link: FeishuUserLink;
}

export async function resolveFeishuPrincipal(
  prisma: PrismaClient,
  feishuAppId: string,
  feishuOpenId: string,
): Promise<FeishuPrincipal | null> {
  const link = await prisma.feishuUserLink.findUnique({
    where: {
      feishuAppId_feishuOpenId: { feishuAppId, feishuOpenId },
    },
    include: { user: true, installation: true },
  });
  if (!link || link.installation.status !== 'ACTIVE') return null;
  const context = await createFeishuDelegatedContext(prisma, link.user);
  return {
    user: link.user,
    context,
    installation: link.installation,
    link,
  };
}

export interface ParsedFeishuResource {
  type: 'image' | 'file';
  fileKey: string;
  filename: string;
}

export interface ParsedFeishuMessage {
  text: string;
  resources: ParsedFeishuResource[];
}

export function stripFeishuMentionPlaceholders(text: string): string {
  return text.replace(/@_user_\d+/g, '').replace(/\s+/g, ' ').trim();
}

export function parseFeishuMessageContent(
  msgType: string | undefined,
  rawContent: string | undefined,
): ParsedFeishuMessage {
  if (!rawContent) return { text: '', resources: [] };
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawContent) as Record<string, unknown>;
  } catch {
    return { text: stripFeishuMentionPlaceholders(rawContent), resources: [] };
  }

  if (msgType === 'text') {
    const text = typeof parsed.text === 'string' ? stripFeishuMentionPlaceholders(parsed.text) : '';
    return { text, resources: [] };
  }

  if (msgType === 'image') {
    const imageKey = typeof parsed.image_key === 'string' ? parsed.image_key.trim() : '';
    return {
      text: '',
      resources: imageKey
        ? [{ type: 'image', fileKey: imageKey, filename: `feishu-image-${imageKey.slice(-8)}.png` }]
        : [],
    };
  }

  if (msgType === 'file') {
    const fileKey = typeof parsed.file_key === 'string' ? parsed.file_key.trim() : '';
    const fileName =
      typeof parsed.file_name === 'string' && parsed.file_name.trim()
        ? parsed.file_name.trim()
        : `feishu-file-${fileKey.slice(-8) || 'attachment'}`;
    return {
      text: '',
      resources: fileKey ? [{ type: 'file', fileKey, filename: fileName }] : [],
    };
  }

  if (msgType === 'post') {
    const parts: string[] = [];
    const resources: ParsedFeishuResource[] = [];
    const localeBody =
      (parsed.zh_cn as Record<string, unknown> | undefined) ??
      (parsed.en_us as Record<string, unknown> | undefined) ??
      parsed;
    if (typeof localeBody.title === 'string' && localeBody.title.trim()) {
      parts.push(localeBody.title.trim());
    }
    const contentRows = Array.isArray(localeBody.content) ? localeBody.content : [];
    for (const row of contentRows) {
      if (!Array.isArray(row)) continue;
      const lineParts: string[] = [];
      for (const node of row) {
        if (!node || typeof node !== 'object') continue;
        const n = node as Record<string, unknown>;
        if (n.tag === 'text' && typeof n.text === 'string') {
          lineParts.push(n.text);
        } else if (n.tag === 'a' && typeof n.href === 'string') {
          lineParts.push(typeof n.text === 'string' ? `[${n.text}](${n.href})` : n.href);
        } else if (n.tag === 'img' && typeof n.image_key === 'string' && n.image_key.trim()) {
          resources.push({
            type: 'image',
            fileKey: n.image_key.trim(),
            filename: `feishu-image-${n.image_key.trim().slice(-8)}.png`,
          });
        }
      }
      const line = stripFeishuMentionPlaceholders(lineParts.join(''));
      if (line) parts.push(line);
    }
    return { text: parts.join('\n').trim(), resources: resources.slice(0, MAX_FEISHU_FILES_PER_MESSAGE) };
  }

  return { text: '', resources: [] };
}

async function syncFeishuResourcesToInvolute(
  prisma: PrismaClient,
  client: FeishuBotClient,
  input: {
    messageId: string;
    resources: ParsedFeishuResource[];
    uploaderId: string;
    issueId: string;
    teamId: string;
    commentId?: string | null;
  },
): Promise<{ uploaded: Attachment[]; skipped: Array<{ name: string; reason: string }> }> {
  const uploaded: Attachment[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];

  for (const res of input.resources.slice(0, MAX_FEISHU_FILES_PER_MESSAGE)) {
    try {
      const { buffer, mimeType } = await client.getMessageResource({
        messageId: input.messageId,
        fileKey: res.fileKey,
        type: res.type,
      });
      if (buffer.byteLength > MAX_FEISHU_FILE_BYTES) {
        skipped.push({ name: res.filename, reason: 'Exceeds 20 MiB upload limit.' });
        continue;
      }
      const resolvedMime = mimeType || inferMimeType(res.filename);
      const attachment = await storeUpload(prisma, {
        filename: res.filename,
        mimeType: resolvedMime,
        content: buffer.toString('base64'),
        encoding: 'base64',
        uploaderId: input.uploaderId,
        issueId: input.issueId,
        commentId: input.commentId ?? null,
        teamId: input.teamId,
      });
      uploaded.push(attachment);
    } catch (error) {
      skipped.push({
        name: res.filename,
        reason: error instanceof Error ? error.message : 'Download failed.',
      });
    }
  }

  return { uploaded, skipped };
}

function formatFeishuAttachmentsMarkdown(attachments: Attachment[]): string {
  if (attachments.length === 0) return '';
  const lines = attachments.map((att) => {
    const isImage = att.mimeType.toLowerCase().startsWith('image/');
    return isImage ? `![${att.filename}](${att.url})` : `- [${att.filename}](${att.url})`;
  });
  return `### Attachments from Feishu\n${lines.join('\n')}`;
}

export async function createWorkFromFeishu(
  prisma: PrismaClient,
  principal: FeishuPrincipal,
  client: FeishuBotClient,
  input: {
    onCreated?: (identifier: string) => void;
    teamId: string;
    title: string;
    description?: string | null;
    acceptance?: string | null;
    isIncident?: boolean;
    severity?: string | null;
    isBug?: boolean;
    priority?: number | null;
    stepsToReproduce?: string | null;
    parentId?: string | null;
    labelIds?: string[];
    chatId: string;
    rootMessageId: string;
    groupThread?: boolean;
    messageId: string;
    resources?: ParsedFeishuResource[];
  },
): Promise<ImAgentCreatedWork> {
  await assertCanWriteTeam(prisma, principal.context, input.teamId);

  const actor = writeActorFromViewer(principal.user);
  let parentIdentifier: string | null = null;
  let inheritedRepo: {
    repository: string | null;
    repositoryProvider: string | null;
    repositoryHost: string | null;
  } = { repository: null, repositoryProvider: null, repositoryHost: null };

  if (input.parentId) {
    const parent = await prisma.issue.findUnique({
      where: { id: input.parentId },
      select: {
        id: true,
        identifier: true,
        teamId: true,
        repository: true,
        repositoryProvider: true,
        repositoryHost: true,
      },
    });
    if (parent && parent.teamId === input.teamId) {
      parentIdentifier = parent.identifier;
      inheritedRepo = {
        repository: parent.repository,
        repositoryProvider: parent.repositoryProvider,
        repositoryHost: parent.repositoryHost,
      };
    }
  }

  let issue: Issue;
  let replayed = false;
  const isBug = Boolean(input.isBug);
  if (input.isIncident) {
    ({ issue, replayed } = await declareImIncident(prisma, principal, 'feishu', [principal.installation.id, input.chatId, input.messageId], input));
    if (!replayed) input.onCreated?.(issue.identifier);
  } else if (isBug) {
    issue = await reportBug(
      prisma,
      {
        teamId: input.teamId,
        title: input.title,
        description: input.description ?? null,
        stepsToReproduce: input.stepsToReproduce?.trim() || 'Reported from Feishu.',
        priority: input.priority && input.priority >= 1 && input.priority <= 4 ? input.priority : 2,
        parentId: input.parentId ?? null,
        labelIds: input.labelIds ?? [],
      },
      actor,
    );
    input.onCreated?.(issue.identifier);
    if (input.acceptance?.trim()) {
      issue = await updateIssue(prisma, issue.id, { acceptance: input.acceptance.trim() }, actor);
    }
  } else {
    issue = await createIssue(
      prisma,
      {
        teamId: input.teamId,
        title: input.title,
        description: input.description ?? null,
        acceptance: input.acceptance?.trim() || null,
        priority: input.priority ?? 0,
        parentId: input.parentId ?? null,
        labelIds: input.labelIds ?? [],
        commitmentStatus: 'CANDIDATE',
        source: 'feishu',
        repository: inheritedRepo.repository,
        repositoryProvider: inheritedRepo.repositoryProvider,
        repositoryHost: inheritedRepo.repositoryHost,
      },
      actor,
    );
    input.onCreated?.(issue.identifier);
  }

  let uploadedAttachments: Attachment[] = [];
  let skippedAttachments: Array<{ name: string; reason: string }> = [];
  if (!replayed && input.resources && input.resources.length > 0) {
    const synced = await syncFeishuResourcesToInvolute(prisma, client, {
      messageId: input.messageId,
      resources: input.resources,
      uploaderId: principal.user.id,
      issueId: issue.id,
      teamId: issue.teamId,
    });
    uploadedAttachments = synced.uploaded;
    skippedAttachments = synced.skipped;
    if (uploadedAttachments.length > 0) {
      const md = formatFeishuAttachmentsMarkdown(uploadedAttachments);
      const nextDesc = issue.description ? `${issue.description}\n\n${md}` : md;
      issue = await prisma.issue.update({
        where: { id: issue.id },
        data: { description: nextDesc },
      });
    }
  }

  if (!replayed) {
    await prisma.feishuThreadLink.upsert({
      where: {
        installationId_chatId_rootMessageId: {
          installationId: principal.installation.id,
          chatId: input.chatId,
          rootMessageId: input.rootMessageId,
        },
      },
      update: { issueId: issue.id, syncComments: true, groupThread: input.groupThread === true },
      create: {
        groupThread: input.groupThread === true,
        installationId: principal.installation.id,
        chatId: input.chatId,
        rootMessageId: input.rootMessageId,
        issueId: issue.id,
        syncComments: true,
        createdById: principal.user.id,
      },
    });
  }

  const state = await prisma.workflowState.findUnique({
    where: { id: issue.stateId },
    select: { name: true },
  });

  return {
    issue,
    replayed,
    statusName: state?.name ?? 'Triage',
    isBug,
    parentIdentifier,
    assigneeName: issue.assigneeId
      ? (await prisma.user.findUnique({ where: { id: issue.assigneeId }, select: { name: true } }))?.name ?? null
      : null,
    uploadedAttachments,
    skippedAttachments,
  };
}

export interface FeishuMessageReceiveEvent {
  schema?: string;
  header?: {
    event_id?: string;
    event_type?: string;
    app_id?: string;
    token?: string;
  };
  event?: {
    sender?: {
      sender_type?: string;
      sender_id?: {
        open_id?: string;
        union_id?: string;
        user_id?: string;
      };
    };
    message?: {
      message_id?: string;
      root_id?: string;
      parent_id?: string;
      chat_id?: string;
      chat_type?: string;
      message_type?: string;
      content?: string;
      mentions?: Array<{
        key?: string;
        id?: { open_id?: string; union_id?: string };
        name?: string;
      }>;
    };
  };
}

interface FeishuMessageOptions {
  appOrigin?: string;
  env?: NodeJS.ProcessEnv;
  fetcher?: FeishuFetcher;
}

export async function receiveFeishuMessage(prisma: PrismaClient, payload: FeishuMessageReceiveEvent, installationId: string, env = process.env) {
  const eventId = payload.header?.event_id?.trim();
  const appId = payload.header?.app_id?.trim();
  if (!eventId || !appId) return null;
  // Never queue the verification token or unneeded callback headers.
  const payloadEncrypted = sealSecret(JSON.stringify({ eventId, appId, installationId, event: payload.event }), env);
  return recordInboundEvent(prisma.feishuInboundEvent.create({
    data: {
      eventId, feishuAppId: appId, eventType: 'im.message.receive_v1',
      payloadEncrypted, phase: 'queued', availableAt: new Date(),
    },
  }));
}

export async function consumeFeishuMessage(prisma: PrismaClient, options: FeishuMessageOptions) {
  const queue = prisma.feishuInboundEvent;
  const row = await queue.findFirst({
    where: { eventType: 'im.message.receive_v1', availableAt: { lte: new Date() } },
    orderBy: { availableAt: 'asc' },
  });
  if (!row) return false;
  return consumeReceipt(queue, row, async (beforeEffects) => {
    const stored = JSON.parse(openSecret(row.payloadEncrypted ?? '', options.env));
    if (stored.eventId !== row.eventId || stored.appId !== row.feishuAppId) throw new Error('Receipt mismatch');
    const result = await processFeishuMessage(row.feishuAppId, stored.installationId, prisma, { event: stored.event }, options, beforeEffects);
    if (result.status === 'thread-sync-error' || result.status === 'unconfirmed') throw new Error('Message outcome unconfirmed');
  });
}

async function processFeishuMessage(
  appId: string,
  installationId: string,
  prisma: PrismaClient,
  payload: FeishuMessageReceiveEvent,
  options: FeishuMessageOptions,
  beforeEffects: () => Promise<void>,
): Promise<{ status: string; createdIdentifiers?: string[] }> {
  const env = options.env ?? process.env;
  const appOrigin = options.appOrigin ?? getFeishuAppOrigin(env);
  const fetcher = options.fetcher ?? fetch;

  const senderType = payload.event?.sender?.sender_type;
  if (senderType === 'app') {
    return { status: 'ignored-bot-message' };
  }

  const message = payload.event?.message;
  const senderOpenId = payload.event?.sender?.sender_id?.open_id?.trim();
  const senderUnionId = payload.event?.sender?.sender_id?.union_id?.trim() || null;
  if (!message?.message_id || !message.chat_id || !senderOpenId) {
    return { status: 'ignored-incomplete-message' };
  }

  const installation = await prisma.feishuInstallation.findUnique({ where: { appId } });
  if (!installation || installation.id !== installationId || installation.status !== 'ACTIVE' || !installation.appSecretEncrypted) {
    return { status: 'ignored-inactive-app' };
  }

  const secrets = openFeishuInstallationSecrets(installation);
  const client = new FeishuBotClient({
    appId: installation.appId,
    appSecret: secrets.appSecret,
    domain: installation.domain,
    fetchImpl: fetcher,
  });

  const chatId = message.chat_id;
  const messageId = message.message_id;
  const rootMessageId = message.root_id?.trim() || message.parent_id?.trim() || messageId;
  const isP2p = message.chat_type === 'p2p';
  const mentions = message.mentions ?? [];
  const mentionsBot =
    mentions.some(
      (m) =>
        (installation.botOpenId && m.id?.open_id === installation.botOpenId) ||
        (m.name && m.name.toLowerCase().includes('involute')),
    ) || (isP2p && !message.root_id);

  const existingLink = await prisma.feishuThreadLink.findFirst({
    where: {
      installationId: installation.id,
      chatId,
      rootMessageId: { in: [rootMessageId, ...(message.parent_id ? [message.parent_id] : [])] },
    },
    include: { issue: { select: { id: true, identifier: true, title: true, teamId: true } } },
  });

  if (!mentionsBot && !existingLink) {
    return { status: 'ignored-unmentioned' };
  }

  const principal = await resolveFeishuPrincipal(prisma, installation.appId, senderOpenId);
  if (!principal) {
    if (mentionsBot || isP2p) {
      await beforeEffects();
      const linkUrl = createFeishuLinkUrl(
        {
          feishuAppId: installation.appId,
          feishuOpenId: senderOpenId,
          feishuUnionId: senderUnionId,
          appOrigin,
        },
        env,
      );
      await client.replyMessage({
        messageId,
        msgType: 'interactive',
        content: buildFeishuLinkAccountCard({ appName: installation.appName, linkUrl }),
        replyInThread: !isP2p,
      });
    }
    return { status: 'unlinked-user' };
  }

  // Existing links predate the group flag. Use the verified incoming event
  // to classify only the exact installation, chat and original thread.
  const confirmGroup = async () => {
    if (existingLink && !existingLink.groupThread && message.chat_type === 'group') {
      await prisma.feishuThreadLink.updateMany({
        where: {
          id: existingLink.id, installationId: installation.id, issueId: existingLink.issue.id,
          chatId, rootMessageId: existingLink.rootMessageId, groupThread: false,
        },
        data: { groupThread: true },
      });
    }
  };
  const parsed = parseFeishuMessageContent(message.message_type, message.content);

  // Branch A: Follow-up reply or screenshot inside an already-linked thread (without re-mentioning @Involute).
  if (existingLink && !mentionsBot) {
    if (!parsed.text && parsed.resources.length === 0) {
      return { status: 'ignored-empty-thread-reply' };
    }
    try {
      await assertCanWriteIssue(prisma, principal.context, existingLink.issue.id);
    } catch (error) {
      if (!getExposedError(error)) throw error;
      await beforeEffects();
      await client.replyMessage({
        messageId,
        msgType: 'text',
        content: { text: '当前账号无法向关联工单添加评论。' },
        replyInThread: !isP2p,
      });
      return { status: 'thread-sync-forbidden' };
    }
    await beforeEffects();
    await confirmGroup();
    try {
      const comment = await createComment(
        prisma,
        {
          issueId: existingLink.issue.id,
          body: parsed.text || '(Uploaded attachment from Feishu)',
        },
        principal.user.id,
      );

      if (parsed.resources.length > 0) {
        const synced = await syncFeishuResourcesToInvolute(prisma, client, {
          messageId,
          resources: parsed.resources,
          uploaderId: principal.user.id,
          issueId: existingLink.issue.id,
          teamId: existingLink.issue.teamId,
          commentId: comment.id,
        });
        if (synced.uploaded.length > 0) {
          const md = formatFeishuAttachmentsMarkdown(synced.uploaded);
          const nextBody = parsed.text ? `${parsed.text}\n\n${md}` : md;
          await prisma.comment.update({ where: { id: comment.id }, data: { body: nextBody } });
          const names = synced.uploaded.map((a) => a.filename).join(', ');
          await client.replyMessage({
            messageId,
            msgType: 'text',
            content: { text: `📎 已同步 ${names} 到 ${existingLink.issue.identifier}` },
            replyInThread: !isP2p,
          });
        }
      }
      return { status: 'synced-thread-reply' };
    } catch {
      await client.replyMessage({
        messageId,
        msgType: 'text',
        content: { text: '同步结果尚未确认，请先查看关联工单。' },
        replyInThread: !isP2p,
      });
      return { status: 'thread-sync-error' };
    }
  }

  // Branch B: Mentioned @Involute or direct message.
  const trimmed = parsed.text.trim();
  if (/^(help|帮助|\?|？)$/i.test(trimmed)) {
    await beforeEffects();
    await client.replyMessage({
      messageId,
      msgType: 'interactive',
      content: buildFeishuHelpCard({ appName: installation.appName }),
      replyInThread: !isP2p,
    });
    return { status: 'help-sent' };
  }

  // Gather readable teams, candidate parents, and labels scoped to the linked user.
  const readableWhere = buildReadableTeamWhere(principal.context);
  const teams = await prisma.team.findMany({
    where: readableWhere ? { AND: [readableWhere, { archivedAt: null }] } : { archivedAt: null },
    select: { id: true, key: true, name: true },
    orderBy: { name: 'asc' },
  });
  if (teams.length === 0) {
    await beforeEffects();
    await client.replyMessage({
      messageId,
      msgType: 'text',
      content: { text: '你的 Involute 账号当前没有可写入的团队，请联系管理员添加团队成员权限。' },
      replyInThread: !isP2p,
    });
    return { status: 'no-teams' };
  }

  const teamIds = teams.map((t) => t.id);
  const [parents, labels] = await Promise.all([
    prisma.issue.findMany({
      where: {
        teamId: { in: teamIds },
        kind: { in: ['PROJECT', 'MILESTONE', 'EPIC'] },
        commitmentStatus: { not: 'REJECTED' },
      },
      select: { id: true, identifier: true, title: true, kind: true, teamId: true },
      orderBy: { createdAt: 'desc' },
      take: 40,
    }),
    prisma.issueLabel.findMany({
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 60,
    }),
  ]);

  const llmResolved = await resolveEffectiveLlmConfig(prisma, env, { retryReadFailures: true });
  const llmConfig: SlackLlmConfig | null =
    llmResolved.enabled &&
    llmResolved.apiKey &&
    llmResolved.model &&
    llmResolved.baseUrl
      ? {
          provider: llmResolved.provider,
          apiKey: llmResolved.apiKey,
          model: llmResolved.model,
          baseUrl: llmResolved.baseUrl,
          wire: llmResolved.wire,
          auth: llmResolved.auth,
        }
      : null;

  await beforeEffects();
  await confirmGroup();
  const rateOk =
    principal.user.globalRole !== 'GUEST' &&
    checkLlmExtractRateLimit(principal.user.id, installation.appId).allowed;

  if (llmConfig && rateOk) {
    const agentResult = await runImAgent({
      channel: 'feishu',
      prisma,
      principal: { user: principal.user, context: principal.context },
      appOrigin,
      messageText: trimmed || '(User sent an attachment)',
      attachmentNames: parsed.resources.map((r) => r.filename),
      teams,
      parents,
      labels,
      linkedIssue: existingLink?.issue ?? null,
      llmConfig,
      fetcher,
      createWork: async (args) =>
        createWorkFromFeishu(prisma, principal, client, {
          onCreated: args.onCreated,
          teamId: args.teamId,
          title: args.title,
          description: args.description,
          acceptance: args.acceptance ?? null,
          isBug: args.isBug,
          isIncident: Boolean(args.isIncident),
          severity: args.severity ?? null,
          priority: args.priority,
          stepsToReproduce: args.stepsToReproduce,
          parentId: args.parentId,
          labelIds: args.labelIds,
          chatId,
          rootMessageId,
          groupThread: message.chat_type === 'group',
          messageId,
          resources: parsed.resources,
        }),
    });

    if (!agentResult.ok) {
      await client.replyMessage({ messageId, msgType: 'text', content: { text: agentResult.replyText }, replyInThread: !isP2p });
      return { status: agentResult.error, createdIdentifiers: agentResult.createdIdentifiers };
    }
    if (agentResult.createdItems.length > 0) {
      for (const created of agentResult.createdItems) {
        await client.replyMessage({
          messageId,
          msgType: 'interactive',
          content: buildFeishuWorkCard({
            issue: created.issue,
            statusName: created.statusName,
            isBug: created.isBug,
            isIncident: Boolean(created.isIncident),
            parentIdentifier: created.parentIdentifier,
            assigneeName: created.assigneeName,
            appOrigin,
            installationId: installation.id,
            uploadedAttachments: created.uploadedAttachments,
            skippedAttachments: created.skippedAttachments,
          }),
          replyInThread: !isP2p,
        });
      }
      if (agentResult.requiresDecision) {
        await client.replyMessage({
          messageId, msgType: 'text', content: { text: agentResult.replyText }, replyInThread: !isP2p,
        });
      }
      return {
        status: 'agent-created',
        createdIdentifiers: agentResult.createdItems.map((c) => c.issue.identifier),
      };
    }

    if (agentResult.replyText) {
      await client.replyMessage({
        messageId,
        msgType: 'text',
        content: { text: agentResult.replyText },
        replyInThread: !isP2p,
      });
      return { status: 'agent-replied' };
    }
  }

  if (existingLink) {
    await client.replyMessage({
      messageId, msgType: 'text', content: { text: '当前无法处理这条请求。原话题关联保持不变，未新建工单。如需另建工单，请发起新话题。' }, replyInThread: !isP2p,
    });
    return { status: 'already-linked' };
  }

  // Fallback: heuristic extraction so Feishu mentions never silently fail when LLM is unconfigured.
  const heuristic = extractWorkDraftHeuristically({
    messageText: trimmed || 'Feishu request',
    teams,
    parents,
    labels,
  });
  const created = await createWorkFromFeishu(prisma, principal, client, {
    teamId: heuristic.teamId ?? teams[0]!.id,
    title: heuristic.title,
    description: heuristic.description,
    isBug: heuristic.isBug,
    priority: heuristic.priority,
    stepsToReproduce: heuristic.stepsToReproduce,
    parentId: heuristic.parentId,
    labelIds: heuristic.labelIds,
    chatId,
    rootMessageId,
    groupThread: message.chat_type === 'group',
    messageId,
    resources: parsed.resources,
  });

  await client.replyMessage({
    messageId,
    msgType: 'interactive',
    content: buildFeishuWorkCard({
      issue: created.issue,
      statusName: created.statusName,
      isBug: created.isBug,
      isIncident: await isIncidentWork(prisma, created.issue.id),
      parentIdentifier: created.parentIdentifier,
      assigneeName: created.assigneeName,
      appOrigin,
      installationId: installation.id,
      uploadedAttachments: created.uploadedAttachments,
      skippedAttachments: created.skippedAttachments,
    }),
    replyInThread: !isP2p,
  });

  return { status: 'heuristic-created', createdIdentifiers: [created.issue.identifier] };
}

export interface FeishuCardActionPayload {
  schema?: string;
  open_id?: string;
  header?: { app_id?: string; token?: string };
  action?: { value?: Record<string, unknown> };
  event?: {
    operator?: { open_id?: string };
    action?: { value?: Record<string, unknown> };
  };
}

export async function handleFeishuCardAction(
  prisma: PrismaClient,
  payload: FeishuCardActionPayload,
  verifiedInstallationId: string,
  options: { appOrigin?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<{ toast?: { type: 'success' | 'error'; content: string }; card?: Record<string, unknown> }> {
  const env = options.env ?? process.env;
  const appOrigin = options.appOrigin ?? getFeishuAppOrigin(env);
  const value = (payload.event ? payload.event.action?.value : payload.action?.value) ?? {};
  const action = typeof value.action === 'string' ? value.action : '';
  const installationId = typeof value.installationId === 'string' ? value.installationId : '';
  const issueId = typeof value.issueId === 'string' ? value.issueId : '';
  const operator = payload.event ? payload.event.operator?.open_id : payload.open_id;
  const expectedRevision = value.expectedRevision;
  const fail = (content: string) => ({ toast: { type: 'error' as const, content } });
  const stale = () => fail('卡片已过期，请打开工单查看最新状态。');
  const changingPriority = action === 'feishu_set_priority';
  if (!installationId || installationId !== verifiedInstallationId ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(issueId) ||
      typeof operator !== 'string' || !operator.trim() ||
      (!changingPriority && action !== 'feishu_cancel_linked_work')) {
    return fail('无效的卡片操作参数。');
  }
  if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision)) return stale();
  const priority = value.priority;
  if (changingPriority && (typeof priority !== 'number' || !Number.isInteger(priority) || priority < 0 || priority > 4)) {
    return fail('无效的优先级数值。');
  }
  const installation = await prisma.feishuInstallation.findUnique({ where: { id: verifiedInstallationId } });
  if (!installation || installation.status !== 'ACTIVE' ||
      (payload.header?.app_id !== undefined && payload.header.app_id !== installation.appId)) {
    return fail('该飞书应用未启用。');
  }
  const principal = await resolveFeishuPrincipal(prisma, installation.appId, operator.trim());
  if (!principal || principal.installation.id !== installation.id || principal.user.deactivatedAt) {
    return fail('请先绑定你的 Involute 账号后再操作。');
  }
  try {
    await assertCanWriteIssue(prisma, principal.context, issueId);
  } catch (error) {
    if (!getExposedError(error)) throw error;
    return fail('你没有修改此工单的权限。');
  }

  const actor = writeActorFromViewer(principal.user, 'feishu');
  try {
    return await prisma.$transaction(async (tx) => {
      const issue = await tx.issue.findUnique({ where: { id: issueId }, include: { state: true } });
      if (!issue || issue.revision !== expectedRevision || issue.commitmentStatus === 'REJECTED' ||
          issue.state.type === 'COMPLETED' || issue.state.type === 'CANCELED') return stale();

      const decline = !changingPriority && issue.commitmentStatus === 'CANDIDATE';
      let updated: Issue;
      if (changingPriority) {
        updated = await updateIssue(tx, issueId, { priority: priority as number, expectedRevision }, actor);
      } else if (decline) {
        updated = await rejectWork(tx, issueId, {
          expectedRevision, resolution: 'OBSOLETE', reason: 'Declined from Feishu card.',
        }, actor);
      } else {
        const canceledState = await tx.workflowState.findFirst({
          where: { teamId: issue.teamId, type: 'CANCELED' }, orderBy: { position: 'asc' },
        });
        if (!canceledState) return fail('当前团队未配置取消状态。');
        updated = await updateIssue(tx, issueId, {
          expectedRevision, stateId: canceledState.id, resolution: 'OBSOLETE', reason: 'Canceled from Feishu card.',
        }, actor);
      }
      const state = await tx.workflowState.findUniqueOrThrow({ where: { id: updated.stateId } });
      return {
        toast: { type: 'success' as const, content: changingPriority
          ? `已更新 ${updated.identifier} 优先级。`
          : `${decline ? '已拒绝' : '已取消'} ${updated.identifier}。` },
        card: buildFeishuWorkCard({
          issue: updated, statusName: state.name, isBug: await isBugWork(tx, issueId),
          isIncident: await isIncidentWork(tx, issueId), parentIdentifier: null, assigneeName: null,
          appOrigin, installationId, canceled: !changingPriority && !decline,
        }),
      };
    });
  } catch (error) {
    if (!getExposedError(error)) throw error;
    return fail('操作未完成，请打开工单核对最新状态和权限。');
  }
}
