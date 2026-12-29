import { randomUUID } from 'node:crypto';
import { isBugWork, isIncidentWork } from '../labels.js';
import { declareImIncident } from '../im-agent/declare-incident.js';
import { recordInboundEvent } from '../im-agent/inbound-receipt.js';
import type {
  Attachment,
  DingTalkChatRoute,
  DingTalkInstallation,
  DingTalkUserLink,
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
import {
  buildDingTalkHelpCard,
  buildDingTalkLinkAccountCard,
  buildDingTalkReplyCard,
  buildDingTalkWorkCard,
  type DingTalkA2uiCardBundle,
} from './bridge-cards.js';
import { createDingTalkDelegatedContext } from './bridge-context.js';
import {
  generateDingTalkBridgeSecret,
  signDingTalkToken,
  verifyDingTalkToken,
} from './bridge-crypto.js';

const LINK_TOKEN_TTL_MS = 15 * 60_000;
const MAX_DINGTALK_FILES_PER_MESSAGE = 6;
const MAX_DINGTALK_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TRANSCRIPT_MESSAGES = 20;

export const DINGTALK_ADMIN_ONLY_MESSAGE =
  'Only a workspace administrator can connect, rotate, or disconnect DingTalk bridges.';
export const DINGTALK_PRIVATE_ROUTE_ACK_MESSAGE =
  'Routing a private team to a DingTalk chat requires explicitly allowing private team summaries.';
export const DINGTALK_LINK_CONFLICT_MESSAGE =
  'This DingTalk account is already linked to a different Involute user. Disconnect the existing link first.';
export const DINGTALK_LINK_INVALID_MESSAGE =
  'This DingTalk link token is invalid or has expired. Mention the bot in DingTalk again to get a fresh link.';

interface DingTalkLinkTokenPayload {
  kind: 'dingtalk-link';
  corpId: string;
  openDingTalkId: string;
  dingTalkUserId: string | null;
  dingTalkUnionId: string | null;
  exp: number;
}

export function getDingTalkAppOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return (env.APP_ORIGIN?.trim() || 'http://localhost:4200').replace(/\/$/, '');
}

export function dingTalkBridgeEventsUrl(appOrigin: string): string {
  return `${appOrigin.replace(/\/$/, '')}/api/integrations/dingtalk/bridge/events`;
}

function getLinkSigningSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.INVOLUTE_SECRET_KEY?.trim() || env.DINGTALK_APP_SECRET?.trim();
  if (!secret) throw createValidationError(SECRET_KEY_MISSING_MESSAGE);
  return secret;
}

function assertWorkspaceAdmin(context: GraphQLContext): User {
  const viewer = requireAuthentication(context);
  if (viewer.actorKind !== 'HUMAN' || viewer.globalRole !== 'ADMIN') {
    throw createValidationError(DINGTALK_ADMIN_ONLY_MESSAGE);
  }
  return viewer;
}

export function openDingTalkBridgeSecret(inst: DingTalkInstallation): string {
  if (!inst.bridgeSecretEncrypted) {
    throw createValidationError('DingTalk bridge installation is missing its encrypted secret.');
  }
  return openSecret(inst.bridgeSecretEncrypted);
}

export async function connectDingTalkInstallation(
  prisma: PrismaClient,
  context: GraphQLContext,
  input: {
    corpId: string;
    corpName?: string | null;
    botName?: string | null;
    dwsProfile?: string | null;
    botOpenDingTalkId?: string | null;
    allowedChatIds?: string[] | null;
  },
): Promise<{ installation: DingTalkInstallation; bridgeSecret: string | null }> {
  const viewer = assertWorkspaceAdmin(context);
  if (!hasSecretKey()) {
    throw createValidationError(SECRET_KEY_MISSING_MESSAGE);
  }

  const corpId = input.corpId.trim();
  if (!corpId) throw createValidationError('DingTalk Corp ID is required.');
  const corpName = input.corpName?.trim() || corpId;
  const botName = input.botName?.trim() || '旺财';
  const dwsProfile = input.dwsProfile?.trim() || null;
  const botOpenDingTalkId = input.botOpenDingTalkId?.trim() || null;
  const allowedChatIds = [
    ...new Set((input.allowedChatIds ?? []).map((id) => id.trim()).filter(Boolean)),
  ];

  const existing = await prisma.dingTalkInstallation.findUnique({ where: { corpId } });
  const freshSecret =
    !existing || !existing.bridgeSecretEncrypted || existing.status !== 'ACTIVE'
      ? generateDingTalkBridgeSecret()
      : null;

  const installation = await prisma.dingTalkInstallation.upsert({
    where: { corpId },
    update: {
      corpName,
      botName,
      dwsProfile,
      ...(botOpenDingTalkId !== null ? { botOpenDingTalkId } : {}),
      allowedChatIds,
      ...(freshSecret ? { bridgeSecretEncrypted: sealSecret(freshSecret) } : {}),
      status: 'ACTIVE',
      lastError: null,
      installedById: viewer.id,
    },
    create: {
      corpId,
      corpName,
      botName,
      dwsProfile,
      botOpenDingTalkId,
      mode: 'DWS_BRIDGE',
      bridgeSecretEncrypted: sealSecret(freshSecret ?? generateDingTalkBridgeSecret()),
      allowedChatIds,
      status: 'ACTIVE',
      installedById: viewer.id,
    },
  });

  return { installation, bridgeSecret: freshSecret };
}

export async function rotateDingTalkBridgeSecret(
  prisma: PrismaClient,
  context: GraphQLContext,
  installationId: string,
): Promise<{ installation: DingTalkInstallation; bridgeSecret: string }> {
  assertWorkspaceAdmin(context);
  if (!hasSecretKey()) {
    throw createValidationError(SECRET_KEY_MISSING_MESSAGE);
  }
  const existing = await prisma.dingTalkInstallation.findUnique({ where: { id: installationId } });
  if (!existing) throw createNotFoundError('DingTalk bridge installation not found.');
  const freshSecret = generateDingTalkBridgeSecret();
  const installation = await prisma.dingTalkInstallation.update({
    where: { id: installationId },
    data: {
      bridgeSecretEncrypted: sealSecret(freshSecret),
      status: 'ACTIVE',
      lastError: null,
    },
  });
  return { installation, bridgeSecret: freshSecret };
}

export async function disconnectDingTalkInstallation(
  prisma: PrismaClient,
  context: GraphQLContext,
  installationId: string,
): Promise<DingTalkInstallation> {
  assertWorkspaceAdmin(context);
  const existing = await prisma.dingTalkInstallation.findUnique({ where: { id: installationId } });
  if (!existing) throw createNotFoundError('DingTalk bridge installation not found.');
  return prisma.dingTalkInstallation.update({
    where: { id: installationId },
    data: {
      status: 'DISCONNECTED',
      bridgeSecretEncrypted: null,
      lastError: null,
    },
  });
}

export interface DingTalkSetupView {
  secretKeyConfigured: boolean;
  bridgeEventsUrl: string;
  installations: DingTalkInstallation[];
  manageableTeams: Team[];
  chatRoutes: Array<
    DingTalkChatRoute & { team: Team; installation: DingTalkInstallation }
  >;
  myLinks: Array<DingTalkUserLink & { installation: DingTalkInstallation }>;
}

export async function getDingTalkSetup(
  prisma: PrismaClient,
  context: GraphQLContext,
  options: { appOrigin?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<DingTalkSetupView> {
  const viewer = requireAuthentication(context);
  const env = options.env ?? process.env;
  const appOrigin = options.appOrigin ?? getDingTalkAppOrigin(env);
  const isAdmin = viewer.actorKind === 'HUMAN' && viewer.globalRole === 'ADMIN';

  const installations = await prisma.dingTalkInstallation.findMany({
    orderBy: { createdAt: 'asc' },
  });

  const allTeams = await prisma.team.findMany({
    where: { archivedAt: null },
    orderBy: { key: 'asc' },
  });
  let manageableTeams: Team[];
  if (isAdmin) {
    manageableTeams = allTeams;
  } else {
    const ownedMemberships = await prisma.teamMembership.findMany({
      where: { userId: viewer.id, role: 'OWNER' },
      select: { teamId: true },
    });
    const ownedIds = new Set(ownedMemberships.map((m) => m.teamId));
    manageableTeams = allTeams.filter((t) => ownedIds.has(t.id));
  }
  const manageableIds = new Set(manageableTeams.map((t) => t.id));

  const allRoutes = await prisma.dingTalkChatRoute.findMany({
    include: { team: true, installation: true },
    orderBy: { createdAt: 'asc' },
  });
  const chatRoutes = allRoutes.filter((r) => isAdmin || manageableIds.has(r.teamId));

  const myLinks = await prisma.dingTalkUserLink.findMany({
    where: { userId: viewer.id },
    include: { installation: true },
    orderBy: { createdAt: 'asc' },
  });

  return {
    secretKeyConfigured: hasSecretKey(),
    bridgeEventsUrl: dingTalkBridgeEventsUrl(appOrigin),
    installations,
    manageableTeams,
    chatRoutes,
    myLinks,
  };
}

export async function upsertDingTalkChatRoute(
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
): Promise<DingTalkChatRoute> {
  const viewer = requireAuthentication(context);
  const team = await prisma.team.findUnique({ where: { id: input.teamId } });
  if (!team) throw createNotFoundError('Team not found.');
  await assertTeamNotArchived(prisma, team.id);
  try {
    await assertCanManageTeam(prisma, context, team.id);
  } catch {
    throw createValidationError(TEAM_MANAGE_FORBIDDEN_MESSAGE);
  }

  const installation = await prisma.dingTalkInstallation.findUnique({
    where: { id: input.installationId },
  });
  if (!installation || installation.status !== 'ACTIVE') {
    throw createValidationError('Select an active DingTalk bridge connection.');
  }

  const chatId = input.chatId.trim();
  const chatName = input.chatName.trim() || chatId;
  if (!chatId) throw createValidationError('DingTalk Chat ID is required.');

  const allowPrivateSummary = Boolean(input.allowPrivateSummary);
  if (team.visibility === 'PRIVATE' && !allowPrivateSummary) {
    throw createValidationError(DINGTALK_PRIVATE_ROUTE_ACK_MESSAGE);
  }

  const eventTypes = [...new Set(input.eventTypes.map((e) => e.trim()).filter(Boolean))];
  const enabled = input.enabled ?? true;

  return prisma.dingTalkChatRoute.upsert({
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

export async function removeDingTalkChatRoute(
  prisma: PrismaClient,
  context: GraphQLContext,
  routeId: string,
): Promise<void> {
  requireAuthentication(context);
  const route = await prisma.dingTalkChatRoute.findUnique({ where: { id: routeId } });
  if (!route) throw createNotFoundError('DingTalk chat route not found.');
  try {
    await assertCanManageTeam(prisma, context, route.teamId);
  } catch {
    throw createValidationError(TEAM_MANAGE_FORBIDDEN_MESSAGE);
  }
  await prisma.dingTalkChatRoute.delete({ where: { id: routeId } });
}

export function createDingTalkLinkUrl(
  input: {
    corpId: string;
    openDingTalkId: string;
    dingTalkUserId?: string | null;
    dingTalkUnionId?: string | null;
    appOrigin?: string;
  },
  env: NodeJS.ProcessEnv = process.env,
): string {
  const secret = getLinkSigningSecret(env);
  const payload: DingTalkLinkTokenPayload = {
    kind: 'dingtalk-link',
    corpId: input.corpId,
    openDingTalkId: input.openDingTalkId,
    dingTalkUserId: input.dingTalkUserId ?? null,
    dingTalkUnionId: input.dingTalkUnionId ?? null,
    exp: Date.now() + LINK_TOKEN_TTL_MS,
  };
  const token = signDingTalkToken(payload as unknown as Record<string, unknown>, secret);
  const origin = (input.appOrigin ?? getDingTalkAppOrigin(env)).replace(/\/$/, '');
  return `${origin}/dingtalk/link?token=${encodeURIComponent(token)}`;
}

export async function previewDingTalkLinkToken(
  prisma: PrismaClient,
  context: GraphQLContext,
  token: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{
  corpId: string;
  corpName: string;
  botName: string;
  openDingTalkId: string;
}> {
  requireAuthentication(context);
  const secret = getLinkSigningSecret(env);
  const payload = verifyDingTalkToken<DingTalkLinkTokenPayload & Record<string, unknown>>(token, secret);
  if (!payload || payload.kind !== 'dingtalk-link' || !payload.corpId || !payload.openDingTalkId) {
    throw createValidationError(DINGTALK_LINK_INVALID_MESSAGE);
  }
  const inst = await prisma.dingTalkInstallation.findUnique({ where: { corpId: payload.corpId } });
  if (!inst || inst.status !== 'ACTIVE') {
    throw createValidationError('This DingTalk bridge is no longer active.');
  }
  return {
    corpId: inst.corpId,
    corpName: inst.corpName,
    botName: inst.botName,
    openDingTalkId: payload.openDingTalkId,
  };
}

export async function confirmDingTalkUserLink(
  prisma: PrismaClient,
  context: GraphQLContext,
  token: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<DingTalkUserLink & { installation: DingTalkInstallation }> {
  const viewer = requireAuthentication(context);
  if (viewer.actorKind !== 'HUMAN') {
    throw createValidationError('Only a signed-in human user can link a DingTalk account.');
  }
  const secret = getLinkSigningSecret(env);
  const payload = verifyDingTalkToken<DingTalkLinkTokenPayload & Record<string, unknown>>(token, secret);
  if (!payload || payload.kind !== 'dingtalk-link' || !payload.corpId || !payload.openDingTalkId) {
    throw createValidationError(DINGTALK_LINK_INVALID_MESSAGE);
  }

  const inst = await prisma.dingTalkInstallation.findUnique({ where: { corpId: payload.corpId } });
  if (!inst || inst.status !== 'ACTIVE') {
    throw createValidationError('This DingTalk bridge is no longer active.');
  }

  const existingByMember = await prisma.dingTalkUserLink.findUnique({
    where: {
      corpId_openDingTalkId: {
        corpId: inst.corpId,
        openDingTalkId: payload.openDingTalkId,
      },
    },
  });
  if (existingByMember && existingByMember.userId !== viewer.id) {
    throw createValidationError(DINGTALK_LINK_CONFLICT_MESSAGE);
  }

  const existingByUser = await prisma.dingTalkUserLink.findUnique({
    where: {
      installationId_userId: {
        installationId: inst.id,
        userId: viewer.id,
      },
    },
  });

  if (existingByUser) {
    return prisma.dingTalkUserLink.update({
      where: { id: existingByUser.id },
      data: {
        openDingTalkId: payload.openDingTalkId,
        dingTalkUserId: payload.dingTalkUserId ?? null,
        dingTalkUnionId: payload.dingTalkUnionId ?? null,
      },
      include: { installation: true },
    });
  }

  return prisma.dingTalkUserLink.create({
    data: {
      installationId: inst.id,
      corpId: inst.corpId,
      openDingTalkId: payload.openDingTalkId,
      dingTalkUserId: payload.dingTalkUserId ?? null,
      dingTalkUnionId: payload.dingTalkUnionId ?? null,
      userId: viewer.id,
    },
    include: { installation: true },
  });
}

export async function removeDingTalkUserLink(
  prisma: PrismaClient,
  context: GraphQLContext,
  linkId: string,
): Promise<void> {
  const viewer = requireAuthentication(context);
  const link = await prisma.dingTalkUserLink.findUnique({ where: { id: linkId } });
  if (!link) throw createNotFoundError('DingTalk link not found.');
  const isAdmin = viewer.actorKind === 'HUMAN' && viewer.globalRole === 'ADMIN';
  if (link.userId !== viewer.id && !isAdmin) {
    throw createValidationError('You can only disconnect your own DingTalk account.');
  }
  await prisma.dingTalkUserLink.delete({ where: { id: linkId } });
}

interface DingTalkPrincipal {
  user: User;
  context: GraphQLContext;
  link: DingTalkUserLink;
  installation: DingTalkInstallation;
}

async function resolveDingTalkPrincipal(
  prisma: PrismaClient,
  corpId: string,
  openDingTalkId: string,
): Promise<DingTalkPrincipal | null> {
  const link = await prisma.dingTalkUserLink.findUnique({
    where: { corpId_openDingTalkId: { corpId, openDingTalkId } },
    include: { user: true, installation: true },
  });
  if (!link || link.installation.status !== 'ACTIVE' || link.user.deactivatedAt) {
    return null;
  }
  const context = await createDingTalkDelegatedContext(prisma, link.user);
  return {
    user: link.user,
    context,
    link,
    installation: link.installation,
  };
}

export interface DingTalkHistoryMessage {
  messageId?: string;
  sender?: string;
  senderId?: string;
  createTime?: string;
  messageType?: string;
  text?: string;
}

export interface DingTalkBridgeAttachmentInput {
  filename: string;
  mimeType?: string;
  contentBase64: string;
}

export interface DingTalkBridgeHeartbeatPayload {
  kind: 'heartbeat';
  dwsProfile?: string | null;
  botOpenDingTalkId?: string | null;
  profileExpiresAt?: string | null;
}

export interface DingTalkBridgeMessagePayload {
  kind: 'message';
  eventId: string;
  chatId: string;
  chatName?: string | null;
  chatType: 'group' | 'direct';
  messageId: string;
  rootMessageId?: string | null;
  senderOpenDingTalkId: string;
  senderUserId?: string | null;
  senderUnionId?: string | null;
  senderName?: string | null;
  text: string;
  mentionsBot?: boolean;
  /** True for opt-in self-test triggers (e.g. 1-person test group). */
  forceTrigger?: boolean;
  quotedMessage?: DingTalkHistoryMessage | null;
  forwardMessages?: DingTalkHistoryMessage[];
  /** Recent messages in the same DingTalk group fetched via `dws chat +chat-messages`. */
  recentMessages?: DingTalkHistoryMessage[];
  attachments?: DingTalkBridgeAttachmentInput[];
}

export interface DingTalkBridgeCardActionPayload {
  kind: 'card_action';
  eventId: string;
  chatId: string;
  expectedRevision: number;
  operatorOpenDingTalkId: string;
  action: string;
  issueId: string;
  priority?: number;
  cardBizId?: string | null;
  surfaceId?: string | null;
}

export interface DingTalkBridgeCardBoundPayload {
  kind: 'card_bound';
  expectedRevision: number;
  issueId: string;
  chatId: string;
  rootMessageId: string;
  cardBizId: string;
  cardSurfaceId?: string | null;
}

export type DingTalkBridgeReply =
  | { status: string; action: 'noop'; createdIdentifiers?: string[] }
  | {
      status: string;
      action: 'reply_text';
      text: string;
      createdIdentifiers?: string[];
    }
  | {
      status: string;
      action: 'reply_a2ui';
      cards: Array<DingTalkA2uiCardBundle & { issueId?: string; expectedRevision?: number; rootMessageId?: string }>;
      createdIdentifiers?: string[];
    }
  | {
      status: string;
      action: 'update_a2ui';
      toast: { type: 'success' | 'error'; content: string };
      card?: DingTalkA2uiCardBundle;
    };

/**
 * Format recent DingTalk group messages, quoted message, and forwarded transcript
 * into a concise chronological transcript for the shared Agent Loop.
 */
export function buildDingTalkTranscript(input: {
  currentMessageId: string;
  recentMessages?: DingTalkHistoryMessage[] | null | undefined;
  quotedMessage?: DingTalkHistoryMessage | null | undefined;
  forwardMessages?: DingTalkHistoryMessage[] | null | undefined;
}): string | null {
  const sections: string[] = [];

  const recent = (input.recentMessages ?? [])
    .filter((m) => m.messageId !== input.currentMessageId && (m.text?.trim() ?? '').length > 0)
    .slice(0, MAX_TRANSCRIPT_MESSAGES);

  if (recent.length > 0) {
    // `+chat-messages` returns newest-first by default; reverse when timestamps descend.
    const ordered = [...recent];
    if (
      ordered.length >= 2 &&
      ordered[0]?.createTime &&
      ordered[ordered.length - 1]?.createTime &&
      ordered[0].createTime > ordered[ordered.length - 1]!.createTime!
    ) {
      ordered.reverse();
    }
    const lines = ordered.map((m) => {
      const who = m.sender?.trim() || m.senderId?.trim() || 'member';
      const ts = m.createTime?.trim() ? `[${m.createTime.trim()}] ` : '';
      return `- ${ts}${who}: ${m.text!.trim()}`;
    });
    sections.push(`Recent group conversation:\n${lines.join('\n')}`);
  }

  if (input.quotedMessage?.text?.trim()) {
    const q = input.quotedMessage;
    const who = q.sender?.trim() || q.senderId?.trim() || 'member';
    sections.push(`Quoted message (${who}):\n${q.text!.trim()}`);
  }

  const forwarded = (input.forwardMessages ?? []).filter((m) => (m.text?.trim() ?? '').length > 0);
  if (forwarded.length > 0) {
    const lines = forwarded.slice(0, MAX_TRANSCRIPT_MESSAGES).map((m) => {
      const who = m.sender?.trim() || m.senderId?.trim() || 'member';
      const ts = m.createTime?.trim() ? `[${m.createTime.trim()}] ` : '';
      return `- ${ts}${who}: ${m.text!.trim()}`;
    });
    sections.push(`Forwarded messages:\n${lines.join('\n')}`);
  }

  return sections.length > 0 ? sections.join('\n\n') : null;
}

function stripBotMention(text: string, botName: string): string {
  let cleaned = text.trim();
  const escapedBot = botName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  cleaned = cleaned
    .replace(new RegExp(`^@${escapedBot}(?:\\([^)]*\\))?[\\s,:：]*`, 'i'), '')
    .replace(/^@involute(?:\([^)]*\))?[\s,:：]*/i, '')
    .replace(/^\/(?:inv|involute)\s+/i, '')
    .trim();
  return cleaned;
}

function detectBotMention(text: string, botName: string): boolean {
  const escapedBot = botName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (
    new RegExp(`@${escapedBot}(?:\\b|\\(|\\s|$)`, 'i').test(text) ||
    /@involute(?:\b|\(|\s|$)/i.test(text) ||
    /^\/(?:inv|involute)\b/i.test(text.trim())
  );
}

async function storeBridgeAttachments(
  prisma: PrismaClient,
  principal: DingTalkPrincipal,
  input: {
    issueId: string;
    teamId: string;
    commentId?: string | null;
    attachments: DingTalkBridgeAttachmentInput[];
  },
): Promise<{
  uploaded: Attachment[];
  skipped: Array<{ name: string; reason: string }>;
}> {
  const uploaded: Attachment[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];

  for (const item of input.attachments.slice(0, MAX_DINGTALK_FILES_PER_MESSAGE)) {
    const filename = item.filename.trim() || 'dingtalk-attachment';
    try {
      const buf = Buffer.from(item.contentBase64, 'base64');
      if (buf.byteLength === 0) {
        skipped.push({ name: filename, reason: 'empty file' });
        continue;
      }
      if (buf.byteLength > MAX_DINGTALK_FILE_BYTES) {
        skipped.push({ name: filename, reason: 'exceeds 10 MB limit' });
        continue;
      }
      const mimeType = item.mimeType?.trim() || inferMimeType(filename);
      const record = await storeUpload(prisma, {
        filename,
        mimeType,
        content: item.contentBase64,
        encoding: 'base64',
        uploaderId: principal.user.id,
        issueId: input.issueId,
        commentId: input.commentId ?? null,
        teamId: input.teamId,
      });
      uploaded.push(record);
    } catch (err) {
      skipped.push({
        name: filename,
        reason: err instanceof Error ? err.message : 'upload failed',
      });
    }
  }

  return { uploaded, skipped };
}

async function resolveReadableDingTalkContext(
  prisma: PrismaClient,
  principal: DingTalkPrincipal,
  chatId: string,
): Promise<{
  teams: Array<Pick<Team, 'id' | 'key' | 'name'>>;
  parents: Array<{ id: string; identifier: string; title: string; kind: string; teamId: string }>;
  labels: Array<{ id: string; name: string }>;
}> {
  const teamWhere = buildReadableTeamWhere(principal.context);
  const allReadableTeams = await prisma.team.findMany({
    where: { ...teamWhere, archivedAt: null },
    select: { id: true, key: true, name: true },
    orderBy: { key: 'asc' },
  });

  // Prioritize teams routed to this DingTalk chat first.
  const routes = await prisma.dingTalkChatRoute.findMany({
    where: { installationId: principal.installation.id, chatId, enabled: true },
    select: { teamId: true },
  });
  const routedSet = new Set(routes.map((r) => r.teamId));
  const teams = [
    ...allReadableTeams.filter((t) => routedSet.has(t.id)),
    ...allReadableTeams.filter((t) => !routedSet.has(t.id)),
  ];

  const teamIds = teams.map((t) => t.id);
  const parents =
    teamIds.length > 0
      ? await prisma.issue.findMany({
          where: {
            teamId: { in: teamIds },
            kind: { in: ['PROJECT', 'MILESTONE', 'EPIC'] },
            commitmentStatus: 'COMMITTED',
          },
          select: { id: true, identifier: true, title: true, kind: true, teamId: true },
          orderBy: { updatedAt: 'desc' },
          take: 40,
        })
      : [];

  const labels = await prisma.issueLabel.findMany({
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
    take: 60,
  });

  return { teams, parents, labels };
}

export async function createWorkFromDingTalk(
  prisma: PrismaClient,
  principal: DingTalkPrincipal,
  args: {
    sourceMessageId?: string | undefined;
    recordWork?: ((id: string) => Promise<void>) | undefined;
    onCreated?: (identifier: string) => void;
    teamId: string;
    title: string;
    description: string | null;
    acceptance?: string | null;
    outcome?: string | null;
    scope?: string | null;
    constraints?: string | null;
    verification?: string | null;
    kind?: Issue['kind'] | null;
    isBug: boolean;
    isIncident?: boolean;
    severity?: string | null;
    priority: number | null;
    stepsToReproduce: string | null;
    parentId: string | null;
    assigneeId?: string | null;
    labelIds: string[];
    chatId: string;
    rootMessageId: string;
    attachments: DingTalkBridgeAttachmentInput[];
  },
): Promise<ImAgentCreatedWork> {
  await assertCanWriteTeam(prisma, principal.context, args.teamId);
  const actor = writeActorFromViewer(principal.user, 'dingtalk');
  if (args.sourceMessageId) actor.sourceMessageId = args.sourceMessageId;

  let effectiveParentId = args.parentId;
  if (!effectiveParentId && !args.isIncident) {
    const defaultProject = await prisma.issue.findFirst({
      where: { teamId: args.teamId, kind: 'PROJECT', commitmentStatus: 'COMMITTED' },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    effectiveParentId = defaultProject?.id ?? null;
  }

  let parentIdentifier: string | null = null;
  let parentRepo: {
    repository: string | null;
    repositoryProvider: string | null;
    repositoryHost: string | null;
  } | null = null;
  if (effectiveParentId) {
    const parent = await prisma.issue.findUnique({
      where: { id: effectiveParentId },
      select: {
        identifier: true,
        repository: true,
        repositoryProvider: true,
        repositoryHost: true,
      },
    });
    parentIdentifier = parent?.identifier ?? null;
    parentRepo = parent
      ? {
          repository: parent.repository,
          repositoryProvider: parent.repositoryProvider,
          repositoryHost: parent.repositoryHost,
        }
      : null;
  }

  let issue: Issue;
  let replayed = false;
  if (args.isIncident) {
    ({ issue, replayed } = await declareImIncident(prisma, principal, 'dingtalk', [principal.installation.id, args.chatId, args.rootMessageId], args));
  } else if (args.isBug) {
    const priority = args.priority && args.priority >= 1 && args.priority <= 4 ? args.priority : 2;
    issue = await reportBug(
      prisma,
      {
        teamId: args.teamId,
        title: args.title,
        description: args.description,
        priority,
        stepsToReproduce: args.stepsToReproduce?.trim() || 'Reported from DingTalk.',
        parentId: effectiveParentId,
        labelIds: args.labelIds,
      },
      actor,
    );
  } else {
    issue = await createIssue(
      prisma,
      {
        teamId: args.teamId,
        title: args.title,
        description: args.description,
        acceptance: args.acceptance ?? null,
        outcome: args.outcome ?? null,
        scope: args.scope ?? null,
        constraints: args.constraints ?? null,
        verification: args.verification ?? null,
        kind: args.kind ?? 'ISSUE',
        priority: args.priority ?? 0,
        parentId: effectiveParentId,
        assigneeId: args.assigneeId ?? null,
        labelIds: args.labelIds,
        commitmentStatus: 'CANDIDATE',
        ...(parentRepo?.repository
          ? {
              repository: parentRepo.repository,
              repositoryProvider: parentRepo.repositoryProvider,
              repositoryHost: parentRepo.repositoryHost,
            }
          : {}),
      },
      actor,
    );
  }

  if (!replayed) args.onCreated?.(issue.identifier);
  await args.recordWork?.(issue.id);
  const { uploaded, skipped } = await storeBridgeAttachments(prisma, principal, {
    issueId: issue.id,
    teamId: args.teamId,
    attachments: replayed ? [] : args.attachments,
  });

  const cardSurfaceId = 'inv-' + randomUUID();
  if (!replayed) {
    await prisma.dingTalkThreadLink.upsert({
      where: {
        installationId_chatId_rootMessageId: {
          installationId: principal.installation.id,
          chatId: args.chatId,
          rootMessageId: args.rootMessageId,
        },
      },
      update: { issueId: issue.id, syncComments: true, cardSurfaceId, cardBizId: null, cardRevision: null },
      create: {
        cardSurfaceId,
        installationId: principal.installation.id,
        chatId: args.chatId,
        rootMessageId: args.rootMessageId,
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
  const assignee = issue.assigneeId
    ? await prisma.user.findUnique({ where: { id: issue.assigneeId }, select: { name: true } })
    : null;

  return {
    issue,
    replayed,
    cardSurfaceId,
    statusName: state?.name ?? 'Ready',
    isBug: args.isBug,
    parentIdentifier,
    assigneeName: assignee?.name ?? null,
    uploadedAttachments: uploaded,
    skippedAttachments: skipped,
  };
}

export async function handleDingTalkBridgeHeartbeat(
  prisma: PrismaClient,
  installation: DingTalkInstallation,
  payload: DingTalkBridgeHeartbeatPayload,
): Promise<{
  ok: true;
  corpId: string;
  botName: string;
  dwsProfile: string | null;
  allowedChatIds: string[];
  linkedChatIds: string[];
}> {
  const parsedExpiry =
    payload.profileExpiresAt && !Number.isNaN(Date.parse(payload.profileExpiresAt))
      ? new Date(payload.profileExpiresAt)
      : undefined;

  const updated = await prisma.dingTalkInstallation.update({
    where: { id: installation.id },
    data: {
      lastHeartbeatAt: new Date(),
      lastError: null,
      ...(payload.dwsProfile?.trim() ? { dwsProfile: payload.dwsProfile.trim() } : {}),
      ...(payload.botOpenDingTalkId?.trim()
        ? { botOpenDingTalkId: payload.botOpenDingTalkId.trim() }
        : {}),
      ...(parsedExpiry ? { profileExpiresAt: parsedExpiry } : {}),
    },
  });

  const routes = await prisma.dingTalkChatRoute.findMany({
    where: { installationId: installation.id, enabled: true },
    select: { chatId: true },
  });

  return {
    ok: true,
    corpId: updated.corpId,
    botName: updated.botName,
    dwsProfile: updated.dwsProfile,
    allowedChatIds: updated.allowedChatIds,
    linkedChatIds: [...new Set(routes.map((r) => r.chatId))],
  };
}

export async function recordDingTalkThreadCard(
  prisma: PrismaClient,
  installation: DingTalkInstallation,
  payload: DingTalkBridgeCardBoundPayload,
): Promise<{ ok: true; updated: number }> {
  const { chatId, rootMessageId, issueId, cardBizId, cardSurfaceId, expectedRevision } = payload;
  if (!validId(issueId) || !present(chatId, rootMessageId, cardBizId, cardSurfaceId) ||
      !validRevision(expectedRevision) || !allowedChat(installation, chatId)) return { ok: true, updated: 0 };
  // Reserve each provider ID permanently, including after its thread moves to another issue.
  // Roll back the tentative binding when another thread already owns that ID.
  const duplicate = new Error('Card already bound');
  try {
    return await prisma.$transaction(async (tx) => {
      const res = await tx.dingTalkThreadLink.updateMany({
        where: {
          installationId: installation.id, chatId, rootMessageId, issueId,
          cardSurfaceId: cardSurfaceId!, cardBizId: null, issue: { revision: expectedRevision },
        },
        data: { cardBizId, cardRevision: expectedRevision },
      });
      if (res.count) {
        const receipt = await tx.dingTalkInboundEvent.createMany({
          data: [{ eventId: 'bound:' + installation.id + ':' + cardBizId, corpId: installation.corpId, eventType: 'bridge.card_bound' }],
          skipDuplicates: true,
        });
        if (!receipt.count) throw duplicate;
      }
      return { ok: true as const, updated: res.count };
    });
  } catch (error) {
    if (error !== duplicate) throw error;
    return { ok: true, updated: 0 };
  }
}

export async function handleDingTalkBridgeMessage(
  prisma: PrismaClient,
  installation: DingTalkInstallation,
  payload: DingTalkBridgeMessagePayload,
  options: {
    appOrigin?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    fetcher?: typeof fetch | undefined;
    sourceMessageId?: string;
    beforeWrite?: () => Promise<void>;
    recordWork?: ((id: string) => Promise<void>) | undefined;
  } = {},
): Promise<DingTalkBridgeReply> {
  const env = options.env ?? process.env;
  const appOrigin = options.appOrigin ?? getDingTalkAppOrigin(env);
  const fetcher = options.fetcher ?? fetch;

  if (!payload.eventId?.trim() || !payload.chatId?.trim() || !payload.senderOpenDingTalkId?.trim()) {
    return { status: 'ignored-incomplete', action: 'noop' };
  }

  // Enforce optional chat allowlist (e.g. lock bridge to 1-person test group during rollout).
  if (
    installation.allowedChatIds.length > 0 &&
    !installation.allowedChatIds.includes(payload.chatId)
  ) {
    return { status: 'ignored-chat-not-allowed', action: 'noop' };
  }

  const eventId = payload.eventId.trim();
  const duplicate: DingTalkBridgeReply = { status: 'duplicate', action: 'noop' };
  let admitted = false;
  async function reserve() {
    if (options.beforeWrite) {
      await options.beforeWrite();
      admitted = true;
      return true;
    }
    const receipt = await recordInboundEvent(prisma.dingTalkInboundEvent.create({
      data: { eventId, corpId: installation.corpId, eventType: 'bridge.message' },
    }));
    admitted = receipt === 'received';
    return admitted;
  }

  try {
    // Avoid repeated reads on redelivery. The unique insert below arbitrates concurrent callers.
    if (await prisma.dingTalkInboundEvent.findUnique({ where: { eventId }, select: { id: true } })) return duplicate;
    const reply = await prepareDingTalkReply(prisma, installation, payload, appOrigin, env, fetcher, reserve, options.recordWork, options.sourceMessageId);
    if (reply.status === 'duplicate' || admitted) return reply;
    // Read-only replies also need a single winner before the bridge sends a card.
    return await reserve() ? reply : duplicate;
  } catch (error) {
    if (admitted) throw error;
    return { status: 'retry-before-write', action: 'noop' };
  }
}

async function prepareDingTalkReply(
  prisma: PrismaClient,
  installation: DingTalkInstallation,
  payload: DingTalkBridgeMessagePayload,
  appOrigin: string,
  env: NodeJS.ProcessEnv,
  fetcher: typeof fetch,
  reserve: () => Promise<boolean>,
  recordWork?: (id: string) => Promise<void>,
  sourceMessageId?: string,
): Promise<DingTalkBridgeReply> {
  const chatId = payload.chatId.trim();
  const messageId = payload.messageId.trim();
  const quotedId = payload.quotedMessage?.messageId?.trim() || null;
  const rootMessageId = payload.rootMessageId?.trim() || quotedId || messageId;
  const isDirect = payload.chatType === 'direct';
  const mentionsBot =
    Boolean(payload.mentionsBot) ||
    Boolean(payload.forceTrigger) ||
    detectBotMention(payload.text ?? '', installation.botName) ||
    isDirect;

  const candidateRootIds = [rootMessageId, ...(quotedId ? [quotedId] : [])];
  const existingLink = await prisma.dingTalkThreadLink.findFirst({
    where: {
      installationId: installation.id,
      chatId,
      rootMessageId: { in: candidateRootIds },
    },
    include: { issue: { select: { id: true, identifier: true, title: true, teamId: true } } },
  });

  if (!mentionsBot && !existingLink) {
    return { status: 'ignored-unmentioned', action: 'noop' };
  }

  const principal = await resolveDingTalkPrincipal(
    prisma,
    installation.corpId,
    payload.senderOpenDingTalkId.trim(),
  );
  if (!principal) {
    if (mentionsBot) {
      const linkUrl = createDingTalkLinkUrl(
        {
          corpId: installation.corpId,
          openDingTalkId: payload.senderOpenDingTalkId.trim(),
          dingTalkUserId: payload.senderUserId ?? null,
          dingTalkUnionId: payload.senderUnionId ?? null,
          appOrigin,
        },
        env,
      );
      return {
        status: 'unlinked-user',
        action: 'reply_a2ui',
        cards: [
          buildDingTalkLinkAccountCard({
            botName: installation.botName,
            corpName: installation.corpName,
            linkUrl,
          }),
        ],
      };
    }
    return { status: 'unlinked-user', action: 'noop' };
  }

  const attachments = payload.attachments ?? [];

  // Branch A: Follow-up reply / screenshot quoting an already-linked work item (without re-mentioning).
  if (existingLink && !mentionsBot) {
    const trimmedReply = (payload.text ?? '').trim();
    if (!trimmedReply && attachments.length === 0) {
      return { status: 'ignored-empty-thread-reply', action: 'noop' };
    }
    try {
      await assertCanWriteIssue(prisma, principal.context, existingLink.issue.id);
    } catch (error) {
      if (!getExposedError(error)) throw error;
      return { status: 'thread-sync-forbidden', action: 'noop' };
    }

    if (!await reserve()) return { status: 'duplicate', action: 'noop' };
    await recordWork?.(existingLink.issue.id);
    const comment = await createComment(
      prisma,
      {
        issueId: existingLink.issue.id,
        body: trimmedReply || '(Uploaded attachment from DingTalk)',
      },
      principal.user.id,
    );

    const { uploaded, skipped } = await storeBridgeAttachments(prisma, principal, {
      issueId: existingLink.issue.id,
      teamId: existingLink.issue.teamId,
      commentId: comment.id,
      attachments,
    });

    const summaryNote =
      uploaded.length > 0
        ? `已同步评论和 ${uploaded.length} 个附件到 ${existingLink.issue.identifier}。`
        : `已同步评论到 ${existingLink.issue.identifier}。`;
    const skippedNote =
      skipped.length > 0
        ? `（跳过 ${skipped.map((s) => `${s.name}: ${s.reason}`).join(', ')}）`
        : '';

    return {
      status: 'thread-synced',
      action: 'reply_text',
      text: `${summaryNote}${skippedNote}`,
    };
  }

  // Branch B: @botName / direct chat / help / Agent Loop with full group history transcript!
  const cleanedText = stripBotMention(payload.text ?? '', installation.botName);
  if (/^(help|帮助|\?)$/i.test(cleanedText)) {
    return {
      status: 'help-replied',
      action: 'reply_a2ui',
      cards: [buildDingTalkHelpCard({ botName: installation.botName })],
    };
  }

  const { teams, parents, labels } = await resolveReadableDingTalkContext(prisma, principal, chatId);
  if (teams.length === 0) {
    return {
      status: 'no-readable-teams',
      action: 'reply_text',
      text: '你当前在 Involute 中没有可访问的团队，请联系管理员添加团队权限。',
    };
  }

  const threadTranscript = buildDingTalkTranscript({
    currentMessageId: messageId,
    recentMessages: payload.recentMessages,
    quotedMessage: payload.quotedMessage,
    forwardMessages: payload.forwardMessages,
  });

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

  if (!await reserve()) return { status: 'duplicate', action: 'noop' };
  const rateOk =
    principal.user.globalRole !== 'GUEST' &&
    checkLlmExtractRateLimit(principal.user.id, installation.corpId).allowed;

  if (llmConfig && rateOk) {

    const agentResult = await runImAgent({
      channel: 'dingtalk',
      recordWork,
      sourceMessageId,
      prisma,
      principal: { user: principal.user, context: principal.context },
      appOrigin,
      messageText: cleanedText || payload.text || 'DingTalk request',
      threadTranscript,
      attachmentNames: attachments.map((a) => a.filename),
      teams,
      parents,
      labels,
      linkedIssue: existingLink?.issue ?? null,
      llmConfig,
      fetcher,
      createWork: (args) =>
        createWorkFromDingTalk(prisma, principal, {
          ...args,
          recordWork,
          sourceMessageId,
          chatId,
          rootMessageId: messageId,
          attachments,
        }),
    });

    if (!agentResult.ok) {
      return {
        status: agentResult.error, action: 'reply_text', text: agentResult.replyText,
        createdIdentifiers: agentResult.createdIdentifiers,
      };
    }
    if (agentResult.createdItems.length > 0) {
      const cards = agentResult.createdItems.map((created, idx) => ({
        ...buildDingTalkWorkCard({
          issue: created.issue,
          surfaceId: created.cardSurfaceId,
          statusName: created.statusName,
          isBug: created.isBug,
          isIncident: Boolean(created.isIncident),
          parentIdentifier: created.parentIdentifier,
          assigneeName: created.assigneeName,
          appOrigin,
          uploadedAttachments: created.uploadedAttachments,
          skippedAttachments: created.skippedAttachments,
          replyNote: idx === 0 ? agentResult.replyText : null,
        }),
        issueId: created.issue.id,
        expectedRevision: created.issue.revision,
        rootMessageId: messageId,
      }));
      return {
        status: 'agent-created',
        action: 'reply_a2ui',
        cards,
        createdIdentifiers: agentResult.createdItems.map((c) => c.issue.identifier),
      };
    }

    if (agentResult.replyText) {
      return {
        status: 'agent-replied',
        action: 'reply_a2ui',
        cards: [
          buildDingTalkReplyCard({
            botName: installation.botName,
            replyText: agentResult.replyText,
          }),
        ],
      };
    }
  }

  if (existingLink) {
    return { status: 'already-linked', action: 'reply_text', text: '当前无法处理这条请求。原话题关联保持不变，未新建工单。如需另建工单，请发起新话题。' };
  }

  // Fallback: heuristic extraction when LLM is unconfigured or unavailable.
  const heuristic = extractWorkDraftHeuristically({
    messageText: cleanedText || payload.text || 'DingTalk request',
    threadTranscript,
    teams,
    parents,
    labels,
  });
  const created = await createWorkFromDingTalk(prisma, principal, {
    recordWork,
    sourceMessageId,
    teamId: heuristic.teamId ?? teams[0]!.id,
    title: heuristic.title,
    description: heuristic.description,
    isBug: heuristic.isBug,
    priority: heuristic.priority,
    stepsToReproduce: heuristic.stepsToReproduce,
    parentId: heuristic.parentId,
    labelIds: heuristic.labelIds,
    chatId,
    rootMessageId: messageId,
    attachments,
  });

  return {
    status: 'heuristic-created',
    action: 'reply_a2ui',
    cards: [
      {
        ...buildDingTalkWorkCard({
          issue: created.issue,
          surfaceId: created.cardSurfaceId,
          statusName: created.statusName,
          isBug: created.isBug,
          isIncident: await isIncidentWork(prisma, created.issue.id),
          parentIdentifier: created.parentIdentifier,
          assigneeName: created.assigneeName,
          appOrigin,
          uploadedAttachments: created.uploadedAttachments,
          skippedAttachments: created.skippedAttachments,
        }),
        issueId: created.issue.id,
        expectedRevision: created.issue.revision,
        rootMessageId: messageId,
      },
    ],
    createdIdentifiers: [created.issue.identifier],
  };
}

function present(...values: unknown[]): boolean {
  return values.every((value) => typeof value === 'string' && value.trim().length > 0);
}

function validRevision(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 2147483647;
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

function allowedChat(installation: DingTalkInstallation, chatId: string): boolean {
  return installation.status === 'ACTIVE' && (!installation.allowedChatIds.length || installation.allowedChatIds.includes(chatId));
}

export async function handleDingTalkBridgeCardAction(
  prisma: PrismaClient,
  installation: DingTalkInstallation,
  payload: DingTalkBridgeCardActionPayload,
  options: { appOrigin?: string | undefined; env?: NodeJS.ProcessEnv | undefined } = {},
): Promise<DingTalkBridgeReply> {
  const { eventId, operatorOpenDingTalkId, issueId, chatId, action, cardBizId, surfaceId, expectedRevision, priority } = payload;
  const refuse = (status: string, content: string): DingTalkBridgeReply => ({
    status, action: 'update_a2ui', toast: { type: 'error', content },
  });
  if (!validId(issueId) || !present(eventId, operatorOpenDingTalkId, chatId, cardBizId, surfaceId) ||
      !allowedChat(installation, chatId) || !validRevision(expectedRevision) ||
      (action !== 'dingtalk_set_priority' && action !== 'dingtalk_cancel_linked_work')) {
    return refuse('invalid-card-action', '无效的卡片操作参数。');
  }
  const changingPriority = action === 'dingtalk_set_priority';
  if (changingPriority && (typeof priority !== 'number' || !Number.isInteger(priority) || priority < 0 || priority > 4)) {
    return refuse('invalid-priority', '无效的优先级数值。');
  }
  const principal = await resolveDingTalkPrincipal(prisma, installation.corpId, operatorOpenDingTalkId);
  if (!principal || principal.installation.id !== installation.id || !allowedChat(principal.installation, chatId)) return refuse('unlinked-operator', '请先绑定你的 Involute 账号后再操作。');
  try {
    await assertCanWriteIssue(prisma, principal.context, issueId);
  } catch (error) {
    if (!getExposedError(error)) throw error;
    return refuse('forbidden-card-action', '你没有修改此工单的权限。');
  }
  const actor = writeActorFromViewer(principal.user, 'dingtalk');
  const stale = () => refuse('stale-card', '卡片已过期，请在 Involute 查看最新状态。');
  const appOrigin = options.appOrigin ?? getDingTalkAppOrigin(options.env ?? process.env);
  return prisma.$transaction(async (tx): Promise<DingTalkBridgeReply> => {
    // Hold the exact binding until the event receipt and the work change commit together.
    const links = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "DingTalkThreadLink" WHERE "installationId" = ${installation.id}::uuid
      AND "chatId" = ${chatId} AND "issueId" = ${issueId}::uuid
      AND "cardBizId" = ${cardBizId} AND "cardSurfaceId" = ${surfaceId}
      AND "cardRevision" = ${expectedRevision} FOR UPDATE`;
    if (links.length !== 1) return stale();
    const issue = await tx.issue.findUnique({ where: { id: issueId }, include: { state: true } });
    if (!issue || issue.revision !== expectedRevision || issue.commitmentStatus === 'REJECTED' ||
        issue.state.type === 'CANCELED' || issue.state.type === 'COMPLETED') return stale();
    const decline = !changingPriority && issue.commitmentStatus === 'CANDIDATE';
    const canceled = !changingPriority && !decline ? await tx.workflowState.findFirst({
      where: { teamId: issue.teamId, type: 'CANCELED' }, orderBy: { position: 'asc' },
    }) : null;
    if (!changingPriority && !decline && !canceled) return refuse('no-canceled-state', '当前团队未配置取消状态。');
    const receipt = await tx.dingTalkInboundEvent.createMany({
      data: [{ eventId: 'card:' + installation.id + ':' + eventId, corpId: installation.corpId, eventType: 'bridge.card_action' }],
      skipDuplicates: true,
    });
    if (!receipt.count) return { status: 'duplicate', action: 'noop' };
    const decision = { expectedRevision, resolution: 'OBSOLETE', reason: decline ? 'Declined from DingTalk card.' : 'Canceled from DingTalk card.' } as const;
    const updated = changingPriority
      ? await updateIssue(tx, issueId, { priority: priority!, expectedRevision }, actor)
      : decline
        ? await rejectWork(tx, issueId, decision, actor)
        : await updateIssue(tx, issueId, { ...decision, stateId: canceled!.id }, actor);
    // A rendered version is single-use, even when the requested priority was already set.
    await tx.dingTalkThreadLink.update({ where: { id: links[0]!.id }, data: { cardRevision: null } });
    const state = await tx.workflowState.findUniqueOrThrow({ where: { id: updated.stateId } });
    return {
      status: changingPriority ? 'priority-updated' : decline ? 'work-declined' : 'work-canceled',
      action: 'update_a2ui',
      toast: { type: 'success', content: changingPriority ? `已更新 ${issue.identifier} 优先级。` : `${decline ? '已拒绝' : '已取消'} ${issue.identifier}。` },
      card: buildDingTalkWorkCard({
        issue: updated, statusName: decline ? 'Declined' : state.name,
        isBug: await isBugWork(tx, issueId), isIncident: await isIncidentWork(tx, issueId),
        parentIdentifier: null, assigneeName: null, appOrigin, surfaceId: surfaceId!,
      }),
    };
  });
}
