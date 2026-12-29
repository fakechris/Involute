import type {
  Attachment,
  CommitmentStatus,
  Issue,
  Prisma,
  PrismaClient,
  SlackInstallation,
  Team,
  User,
  WorkKind,
  WorkLinkType,
} from '@prisma/client';

import {
  assertCanReadIssue,
  assertCanWriteIssue,
  buildReadableDeletionWhere,
  buildReadableIssueWhere,
  buildVisibleUsersWhere,
} from '../access-control.js';
import { answerAgentRequestAsHuman } from '../agent-request-service.js';
import { loadAttention, summarizeAttention, type AttentionKind } from '../attention-service.js';
import type { GraphQLContext } from '../auth.js';
import { loadBugMetrics } from '../bug-metrics.js';
import { commitWork, rejectWork } from '../claim-service.js';
import { commitBlockers } from '../commit-blockers.js';
import { listReadyWork, searchWork } from '../context-service.js';
import { acceptContractAmendment, rejectContractAmendment } from '../contract-amendment.js';
import { resolveDefinitionsFor } from '../field-definitions.js';
import { loadIncidentSummary } from '../incident-metrics.js';
import { createComment, updateIssue, type UpdateIssueInput } from '../issue-service.js';
import { isTypeLabel } from '../labels.js';
import { createWorkLink, deleteWorkLink } from '../link-service.js';
import {
  sendLlmAgentTurn,
  type LlmAgentMessage,
} from '../llm-settings.js';
import { reviewWork } from '../run-service-review.js';
import { loadMilestoneBurndown } from '../scope-query.js';
import type { SlackFetcher } from '../slack/client.js';
import { stripSlackMentionPrefix, type SlackLlmConfig } from '../slack/extractor.js';
import { restoreWork } from '../work-restore.js';
import { writeActorFromViewer } from '../work-service.js';
import { uncommitWork } from '../work-uncommit.js';
import { buildImAgentSystemPrompt, IM_AGENT_TOOLS, type ImAgentChannel } from './tools.js';

export { IM_AGENT_TOOLS, type ImAgentChannel } from './tools.js';

const MAX_AGENT_STEPS = 8;
const MAX_CREATED_ITEMS_PER_MENTION = 3;
const MAX_THREAD_CONTEXT_CHARS = 8000;

export interface ImAgentCreatedWork {
  issue: Issue;
  installation?: SlackInstallation;
  statusName: string;
  isBug: boolean;
  parentIdentifier: string | null;
  assigneeName: string | null;
  uploadedAttachments: Attachment[];
  skippedAttachments: Array<{ name: string; reason: string }>;
}

export interface ImAgentCreateWorkArgs {
  teamId: string;
  title: string;
  description: string | null;
  acceptance: string | null;
  outcome?: string | null;
  scope?: string | null;
  constraints?: string | null;
  verification?: string | null;
  kind?: WorkKind | null;
  isBug: boolean;
  isIncident?: boolean;
  severity?: string | null;
  priority: number | null;
  stepsToReproduce: string | null;
  parentId: string | null;
  assigneeId?: string | null;
  initialState?: string | null;
  labelIds: string[];
  blockedByIds?: string[];
  blocksIds?: string[];
}

export interface RunImAgentInput {
  channel?: ImAgentChannel;
  prisma: PrismaClient;
  principal: {
    user: User;
    context: GraphQLContext;
    installation?: SlackInstallation;
  };
  appOrigin: string;
  messageText: string;
  threadTranscript?: string | null;
  attachmentNames?: string[];
  teams: Array<Pick<Team, 'id' | 'key' | 'name'>>;
  parents: Array<{ id: string; identifier: string; title: string; kind: string; teamId: string }>;
  labels: Array<{ id: string; name: string }>;
  linkedIssue?: { id: string; identifier: string; title: string } | null;
  llmConfig: SlackLlmConfig;
  createWork: (args: ImAgentCreateWorkArgs) => Promise<ImAgentCreatedWork>;
  fetcher?: SlackFetcher;
}

export type RunImAgentResult =
  | {
      ok: true;
      replyText: string;
      createdItems: ImAgentCreatedWork[];
      steps: number;
      toolCallsExecuted: number;
    }
  | {
      ok: false;
      error: string;
    };

function clampPriority(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (Number.isInteger(n) && n >= 1 && n <= 4) return n;
  return null;
}

function normalizeLabelIds(
  requestedNames: unknown,
  allowedLabels: Array<{ id: string; name: string }>,
  excludeTypeLabels: boolean,
): string[] {
  if (!Array.isArray(requestedNames)) return [];
  const byLower = new Map(allowedLabels.map((l) => [l.name.toLowerCase(), l] as const));
  const ids: string[] = [];
  const seenIds = new Set<string>();
  let seenType = false;
  for (const raw of requestedNames) {
    if (typeof raw !== 'string') continue;
    const match = byLower.get(raw.trim().toLowerCase());
    if (!match || seenIds.has(match.id)) continue;
    if (isTypeLabel(match.name)) {
      if (excludeTypeLabels || seenType) continue;
      seenType = true;
    }
    seenIds.add(match.id);
    ids.push(match.id);
    if (ids.length >= 6) break;
  }
  return ids;
}

async function resolveWorkByIdOrIdentifier(
  prisma: PrismaClient,
  idOrIdentifier: string,
): Promise<Issue | null> {
  const trimmed = idOrIdentifier.trim();
  if (!trimmed) return null;
  const byIdent = await prisma.issue.findFirst({
    where: { identifier: { equals: trimmed, mode: 'insensitive' } },
  });
  if (byIdent) return byIdent;
  return prisma.issue.findUnique({ where: { id: trimmed } }).catch(() => null);
}

async function resolveAssignee(
  prisma: PrismaClient,
  principal: RunImAgentInput['principal'],
  rawAssignee: unknown,
): Promise<{ ok: true; userId: string | null } | { ok: false; error: string }> {
  if (typeof rawAssignee !== 'string' || !rawAssignee.trim()) {
    return { ok: false, error: 'assignee must be a non-empty name, email, "me", or "unassigned".' };
  }
  const needle = rawAssignee.trim();
  const lower = needle.toLowerCase();
  if (lower === 'unassigned' || lower === 'none' || lower === 'clear') {
    return { ok: true, userId: null };
  }
  if (lower === 'me' || lower === 'self' || lower === '我') {
    return { ok: true, userId: principal.user.id };
  }

  const users = await prisma.user.findMany({
    where: {
      AND: buildVisibleUsersWhere(principal.context) ?? {},
      deactivatedAt: null,
      OR: [
        { email: { equals: needle, mode: 'insensitive' } },
        { name: { equals: needle, mode: 'insensitive' } },
        { name: { contains: needle, mode: 'insensitive' } },
      ],
    },
    select: { id: true, name: true, email: true },
    take: 5,
  });

  if (users.length === 0) {
    return {
      ok: false,
      error: `Assignee "${needle}" was not found. Call list_catalog(kind: "members") to inspect valid team members.`,
    };
  }
  const exact = users.find(
    (u) => u.email.toLowerCase() === lower || u.name.toLowerCase() === lower,
  );
  if (exact) return { ok: true, userId: exact.id };
  if (users.length === 1) return { ok: true, userId: users[0]!.id };
  return {
    ok: false,
    error: `Assignee "${needle}" matched multiple users (${users.map((u) => `${u.name} <${u.email}>`).join(', ')}). Specify an exact email or full name.`,
  };
}

async function resolveWorkflowState(
  prisma: PrismaClient,
  teamId: string,
  rawState: string,
): Promise<{ ok: true; stateId: string; stateName: string; stateType: string } | { ok: false; error: string }> {
  const states = await prisma.workflowState.findMany({
    where: { teamId },
    orderBy: { position: 'asc' },
    select: { id: true, name: true, type: true },
  });
  const lower = rawState.trim().toLowerCase();
  const aliasTypeMap: Record<string, string> = {
    backlog: 'BACKLOG',
    ready: 'UNSTARTED',
    unstarted: 'UNSTARTED',
    'in progress': 'STARTED',
    started: 'STARTED',
    'in review': 'REVIEW',
    review: 'REVIEW',
    done: 'COMPLETED',
    completed: 'COMPLETED',
    canceled: 'CANCELED',
    cancelled: 'CANCELED',
  };
  const exactName = states.find((s) => s.name.toLowerCase() === lower);
  if (exactName) {
    return { ok: true, stateId: exactName.id, stateName: exactName.name, stateType: exactName.type };
  }
  const mappedType = aliasTypeMap[lower] ?? rawState.trim().toUpperCase();
  const byType = states.find((s) => s.type === mappedType);
  if (byType) {
    return { ok: true, stateId: byType.id, stateName: byType.name, stateType: byType.type };
  }
  return {
    ok: false,
    error: `State "${rawState}" not found in this team. Available states: ${states.map((s) => s.name).join(', ')}.`,
  };
}

async function resolveCycle(
  prisma: PrismaClient,
  teamId: string,
  rawCycle: string,
): Promise<{ ok: true; cycleId: string | null } | { ok: false; error: string }> {
  const trimmed = rawCycle.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'none' || lower === 'clear' || lower === '') {
    return { ok: true, cycleId: null };
  }
  const cycles = await prisma.cycle.findMany({
    where: { teamId },
    orderBy: { startsAt: 'desc' },
    select: { id: true, name: true },
    take: 25,
  });
  const match = cycles.find(
    (c) => c.id === trimmed || c.name.toLowerCase() === lower || c.name.toLowerCase().includes(lower),
  );
  if (!match) {
    return {
      ok: false,
      error: `Cycle "${trimmed}" not found. Available cycles: ${cycles.map((c) => c.name).join(', ') || '(none)'}.`,
    };
  }
  return { ok: true, cycleId: match.id };
}

/**
 * Shared, channel-neutral, permission-scoped Tool-Calling Agent Loop for
 * Slack, Feishu/Lark, and DingTalk `@Involute` / `@旺财` (INV-3893).
 *
 * Every tool executes strictly under the bound human user's `principal.context`
 * (`isTrustedSystem: false`) and returns structured errors/blockers so the LLM
 * can self-correct or ask clarifying questions.
 */
export async function runImAgent(input: RunImAgentInput): Promise<RunImAgentResult> {
  if (!input.llmConfig.baseUrl || !input.llmConfig.apiKey) {
    return { ok: false, error: 'LLM is not configured.' };
  }

  const channel: ImAgentChannel = input.channel ?? 'slack';
  const cleaned =
    channel === 'slack' ? stripSlackMentionPrefix(input.messageText) : input.messageText.trim();
  const systemPrompt = buildImAgentSystemPrompt(channel);

  const initialPayload = {
    channel,
    currentUser: {
      name: input.principal.user.name,
      email: input.principal.user.email,
    },
    userMessage: cleaned,
    threadContext: input.threadTranscript?.slice(0, MAX_THREAD_CONTEXT_CHARS) ?? null,
    attachmentsInThread: input.attachmentNames ?? [],
    linkedIssue: input.linkedIssue ?? null,
    allowedTeams: input.teams.map((t) => ({ key: t.key, name: t.name })),
    recentParents: input.parents.slice(0, 35).map((p) => ({
      identifier: p.identifier,
      kind: p.kind,
      title: p.title,
    })),
    allowedLabels: input.labels.slice(0, 40).map((l) => l.name),
  };

  const messages: LlmAgentMessage[] = [
    { role: 'user', content: JSON.stringify(initialPayload) },
  ];

  const createdItems: ImAgentCreatedWork[] = [];
  let toolCallsExecuted = 0;
  let lastText = '';

  const actor = writeActorFromViewer(input.principal.user, channel);

  const executeTool = async (
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ content: string; isError: boolean }> => {
    try {
      // 1. search_work
      if (name === 'search_work') {
        const query = typeof args.query === 'string' && args.query.trim() ? args.query.trim() : undefined;
        const rawIql = typeof args.iql === 'string' && args.iql.trim() ? args.iql.trim() : '';
        const teamKey =
          typeof args.teamKey === 'string' && args.teamKey.trim()
            ? args.teamKey.trim().toUpperCase()
            : undefined;
        const commitmentStatus =
          args.commitmentStatus === 'CANDIDATE' ||
          args.commitmentStatus === 'COMMITTED' ||
          args.commitmentStatus === 'REJECTED'
            ? (args.commitmentStatus as CommitmentStatus)
            : undefined;
        const repository =
          typeof args.repository === 'string' && args.repository.trim()
            ? args.repository.trim()
            : undefined;
        const stateFilter =
          typeof args.state === 'string' && args.state.trim() ? args.state.trim() : undefined;
        const assigneeFilter =
          typeof args.assignee === 'string' && args.assignee.trim()
            ? args.assignee.trim()
            : undefined;

        const iqlParts: string[] = [];
        if (rawIql) iqlParts.push(rawIql);
        if (stateFilter) {
          const upper = stateFilter.toUpperCase();
          if (['BACKLOG', 'UNSTARTED', 'STARTED', 'REVIEW', 'COMPLETED', 'CANCELED'].includes(upper)) {
            iqlParts.push(`state-type:${upper}`);
          } else {
            iqlParts.push(`state:"${stateFilter.replace(/"/g, '')}"`);
          }
        }
        if (assigneeFilter) {
          const lower = assigneeFilter.toLowerCase();
          if (lower === 'me' || lower === 'self' || lower === '我') {
            iqlParts.push('assignee:me');
          } else if (lower === 'unassigned' || lower === 'none') {
            iqlParts.push('-has:assignee');
          } else {
            iqlParts.push(`assignee:"${assigneeFilter.replace(/"/g, '')}"`);
          }
        }

        const iql = iqlParts.length > 0 ? iqlParts.join(' ') : undefined;
        if (!query && !iql && !teamKey && !commitmentStatus && !repository) {
          return {
            content: JSON.stringify({
              ok: false,
              error: 'Provide at least one filter: query, iql, teamKey, commitmentStatus, repository, state, or assignee.',
            }),
            isError: true,
          };
        }

        const limitRaw = typeof args.limit === 'number' ? args.limit : 8;
        const first = Math.max(1, Math.min(15, Math.floor(limitRaw)));
        const readableWhere = buildReadableIssueWhere(input.principal.context);
        const rows = await searchWork(
          input.prisma,
          {
            ...(query ? { query } : {}),
            ...(iql ? { iql } : {}),
            ...(teamKey ? { teamKey } : {}),
            ...(commitmentStatus ? { commitmentStatus } : {}),
            ...(repository ? { repository } : {}),
            first,
            viewerId: input.principal.user.id,
          },
          readableWhere,
        );

        const stateIds = [...new Set(rows.map((r) => r.stateId).filter(Boolean))];
        const stateMap = new Map<string, string>();
        if (stateIds.length > 0 && input.prisma.workflowState?.findMany) {
          const states = await input.prisma.workflowState.findMany({
            where: { id: { in: stateIds } },
            select: { id: true, name: true },
          });
          for (const s of states) stateMap.set(s.id, s.name);
        }

        return {
          content: JSON.stringify({
            ok: true,
            count: rows.length,
            results: rows.map((r) => ({
              identifier: r.identifier,
              title: r.title,
              kind: r.kind,
              commitmentStatus: r.commitmentStatus,
              state: stateMap.get(r.stateId) ?? null,
              priority: r.priority,
              repository: r.repository,
              url: `${input.appOrigin}/issues/${r.identifier}`,
            })),
          }),
          isError: false,
        };
      }

      // 2. get_work
      if (name === 'get_work') {
        const identifier = typeof args.identifier === 'string' ? args.identifier.trim() : '';
        const issue = await resolveWorkByIdOrIdentifier(input.prisma, identifier);
        if (!issue) {
          return {
            content: JSON.stringify({ ok: false, error: `Work item "${identifier}" not found.` }),
            isError: true,
          };
        }
        await assertCanReadIssue(input.prisma, input.principal.context, issue.id);
        const details = await input.prisma.issue.findUnique({
          where: { id: issue.id },
          include: {
            state: { select: { name: true, type: true } },
            assignee: { select: { name: true, email: true } },
            parent: { select: { identifier: true, title: true } },
            cycle: { select: { id: true, name: true } },
            labels: { select: { name: true } },
            children: {
              select: { identifier: true, title: true, kind: true, commitmentStatus: true },
              take: 15,
            },
            outgoingLinks: {
              include: { to: { select: { identifier: true, title: true } } },
              take: 15,
            },
            incomingLinks: {
              include: { from: { select: { identifier: true, title: true } } },
              take: 15,
            },
            claim: {
              include: { actor: { select: { name: true, actorKind: true } } },
            },
            runs: {
              orderBy: { createdAt: 'desc' },
              take: 5,
              select: {
                id: true,
                status: true,
                phase: true,
                summary: true,
                commitSha: true,
                pullRequestNumber: true,
                createdAt: true,
              },
            },
            evidence: {
              orderBy: { createdAt: 'desc' },
              take: 8,
              select: { kind: true, url: true, summary: true },
            },
            attachments: {
              orderBy: { createdAt: 'desc' },
              take: 10,
              select: { filename: true, mimeType: true, size: true, url: true },
            },
            contractAmendments: {
              where: { status: 'PENDING' },
              orderBy: { createdAt: 'desc' },
              take: 5,
              select: { id: true, reason: true, changes: true, status: true },
            },
            comments: {
              orderBy: { createdAt: 'desc' },
              take: 8,
              include: { user: { select: { name: true } } },
            },
          },
        });

        let blockers: Awaited<ReturnType<typeof commitBlockers>> = [];
        if (issue.commitmentStatus === 'CANDIDATE') {
          try {
            blockers = await commitBlockers(input.prisma, issue);
          } catch {
            blockers = [];
          }
        }

        return {
          content: JSON.stringify({
            ok: true,
            work: {
              identifier: issue.identifier,
              title: issue.title,
              kind: issue.kind,
              commitmentStatus: issue.commitmentStatus,
              revision: issue.revision,
              state: details?.state?.name ?? null,
              stateType: details?.state?.type ?? null,
              priority: issue.priority,
              severity: issue.severity ?? null,
              repository: issue.repository,
              parent: details?.parent ?? null,
              cycle: details?.cycle ?? null,
              assignee: details?.assignee?.name ?? null,
              labels: details?.labels?.map((l) => l.name) ?? [],
              description: (issue.description ?? '').slice(0, 2000),
              acceptance: issue.acceptance ?? null,
              outcome: issue.outcome ?? null,
              scope: issue.scope ?? null,
              constraints: issue.constraints ?? null,
              verification: issue.verification ?? null,
              attributes: issue.attributes ?? {},
              commitBlockers: blockers,
              children: details?.children ?? [],
              links: {
                outgoing: (details?.outgoingLinks ?? []).map((l) => ({
                  type: l.type,
                  target: l.to.identifier,
                  title: l.to.title,
                })),
                incoming: (details?.incomingLinks ?? []).map((l) => ({
                  type: l.type,
                  source: l.from.identifier,
                  title: l.from.title,
                })),
              },
              claim: details?.claim
                ? {
                    actor: details.claim.actor.name,
                    leaseUntil: details.claim.leaseUntil,
                  }
                : null,
              recentRuns: details?.runs ?? [],
              evidence: details?.evidence ?? [],
              attachments: details?.attachments ?? [],
              pendingAmendments: details?.contractAmendments ?? [],
              recentComments: (details?.comments ?? []).map((c) => ({
                author: c.user?.name ?? 'User',
                body: c.body.slice(0, 400),
              })),
              url: `${input.appOrigin}/issues/${issue.identifier}`,
            },
          }),
          isError: false,
        };
      }

      // 3. list_attention
      if (name === 'list_attention') {
        const teamKey =
          typeof args.teamKey === 'string' && args.teamKey.trim()
            ? args.teamKey.trim().toUpperCase()
            : null;
        const kinds = Array.isArray(args.kinds)
          ? (args.kinds.filter((k): k is AttentionKind => typeof k === 'string') as AttentionKind[])
          : undefined;
        const limitRaw = typeof args.limit === 'number' ? args.limit : 12;
        const limit = Math.max(1, Math.min(20, Math.floor(limitRaw)));
        const readableWhere = buildReadableIssueWhere(input.principal.context);
        const allItems = await loadAttention(
          input.prisma,
          input.principal.user,
          readableWhere,
          { ...(teamKey ? { teamKey } : {}), ...(kinds?.length ? { kinds } : {}) },
          new Date(),
          input.principal.context.locale ?? 'en',
        );
        const summary = summarizeAttention(allItems);
        const slice = allItems.slice(0, limit);
        const workIds = [...new Set(slice.map((i) => i.workId).filter((id): id is string => Boolean(id)))];
        const workMap = new Map<string, { identifier: string; title: string }>();
        if (workIds.length > 0) {
          const issues = await input.prisma.issue.findMany({
            where: { id: { in: workIds } },
            select: { id: true, identifier: true, title: true },
          });
          for (const w of issues) workMap.set(w.id, { identifier: w.identifier, title: w.title });
        }
        return {
          content: JSON.stringify({
            ok: true,
            total: summary.total,
            byKind: summary.byKind.filter((b) => b.count > 0),
            items: slice.map((item) => {
              const work = item.workId ? workMap.get(item.workId) : null;
              return {
                id: item.id,
                kind: item.kind,
                subjectId: item.subjectId,
                workIdentifier: work?.identifier ?? null,
                workTitle: work?.title ?? null,
                reason: item.reason,
                overdue: item.overdue,
                since: item.since.toISOString(),
                actions: item.actions,
              };
            }),
          }),
          isError: false,
        };
      }

      // 4. list_catalog
      if (name === 'list_catalog') {
        const requestedKey =
          typeof args.teamKey === 'string' && args.teamKey.trim()
            ? args.teamKey.trim().toUpperCase()
            : '';
        const team =
          (requestedKey ? input.teams.find((t) => t.key.toUpperCase() === requestedKey) : undefined) ??
          input.teams[0];
        if (!team) {
          return {
            content: JSON.stringify({ ok: false, error: 'No readable team found.' }),
            isError: true,
          };
        }
        const kind = typeof args.kind === 'string' ? args.kind : 'all';
        const want = (k: string) => kind === 'all' || kind === k;

        const out: Record<string, unknown> = { ok: true, team: { key: team.key, name: team.name } };

        if (want('members')) {
          const memberships = await input.prisma.teamMembership.findMany({
            where: { teamId: team.id, user: { deactivatedAt: null } },
            include: { user: { select: { name: true, email: true, actorKind: true } } },
            take: 50,
          });
          out.members = memberships.map((m) => ({
            name: m.user.name,
            email: m.user.email,
            role: m.role,
            actorKind: m.user.actorKind,
          }));
        }

        if (want('agents')) {
          const agents = await input.prisma.user.findMany({
            where: { AND: buildVisibleUsersWhere(input.principal.context) ?? {}, actorKind: 'AGENT', deactivatedAt: null },
            select: { name: true, handle: true, email: true },
            take: 30,
          });
          out.agents = agents;
        }

        if (want('states')) {
          const states = await input.prisma.workflowState.findMany({
            where: { teamId: team.id },
            orderBy: { position: 'asc' },
            select: { name: true, type: true },
          });
          out.states = states;
        }

        if (want('cycles')) {
          const cycles = await input.prisma.cycle.findMany({
            where: { teamId: team.id },
            orderBy: { startsAt: 'desc' },
            select: { id: true, name: true, startsAt: true, endsAt: true },
            take: 15,
          });
          out.cycles = cycles;
        }

        if (want('fields')) {
          const defs = await resolveDefinitionsFor(input.prisma, {
            teamId: team.id,
            kind: 'ISSUE',
            parentId: null,
            typeName: null,
          });
          out.fields = defs.map((d) => ({
            key: d.key,
            label: d.label,
            type: d.type,
            required: d.required,
            options: d.options,
          }));
        }

        return { content: JSON.stringify(out), isError: false };
      }

      // 5. get_metrics
      if (name === 'get_metrics') {
        const kind = typeof args.kind === 'string' ? args.kind : '';
        const teamKey =
          typeof args.teamKey === 'string' && args.teamKey.trim()
            ? args.teamKey.trim().toUpperCase()
            : undefined;
        const readableWhere = buildReadableIssueWhere(input.principal.context);
        const teamScope: Prisma.IssueWhereInput = teamKey ? { team: { is: { key: teamKey } } } : {};

        if (kind === 'ready') {
          const limitRaw = typeof args.limit === 'number' ? args.limit : 10;
          const first = Math.max(1, Math.min(20, Math.floor(limitRaw)));
          const repository =
            typeof args.repository === 'string' && args.repository.trim()
              ? args.repository.trim()
              : undefined;
          const ready = await listReadyWork(
            input.prisma,
            {
              ...(teamKey ? { teamKey } : {}),
              ...(repository ? { repository } : {}),
              first,
              viewerId: input.principal.user.id,
            },
            readableWhere,
          );
          return {
            content: JSON.stringify({
              ok: true,
              kind: 'ready',
              hasNextPage: ready.hasNextPage,
              items: ready.nodes.map((n) => ({
                identifier: n.identifier,
                title: n.title,
                priority: n.priority,
                repository: n.repository,
                url: `${input.appOrigin}/issues/${n.identifier}`,
              })),
            }),
            isError: false,
          };
        }

        if (kind === 'burndown') {
          const milestoneIdent =
            typeof args.milestoneIdentifier === 'string' ? args.milestoneIdentifier.trim() : '';
          if (!milestoneIdent) {
            return {
              content: JSON.stringify({
                ok: false,
                error: 'milestoneIdentifier is required when kind is "burndown".',
              }),
              isError: true,
            };
          }
          const milestone = await resolveWorkByIdOrIdentifier(input.prisma, milestoneIdent);
          if (!milestone) {
            return {
              content: JSON.stringify({
                ok: false,
                error: `Milestone "${milestoneIdent}" not found.`,
              }),
              isError: true,
            };
          }
          await assertCanReadIssue(input.prisma, input.principal.context, milestone.id);
          const today = new Date().toISOString().slice(0, 10);
          const twoWeeksAgo = new Date(Date.now() - 14 * 86400_000).toISOString().slice(0, 10);
          const from = typeof args.from === 'string' && args.from.trim() ? args.from.trim() : twoWeeksAgo;
          const to = typeof args.to === 'string' && args.to.trim() ? args.to.trim() : today;
          const timeZone =
            typeof args.timeZone === 'string' && args.timeZone.trim() ? args.timeZone.trim() : 'UTC';
          const result = await loadMilestoneBurndown(
            input.prisma,
            readableWhere ?? {},
            { milestoneId: milestone.id, from, to, timeZone },
            buildReadableDeletionWhere(input.principal.context) ?? {},
          );
          const latest = result.points.at(-1) ?? null;
          return {
            content: JSON.stringify({
              ok: true,
              kind: 'burndown',
              milestone: result.milestone,
              from,
              to,
              timeZone,
              latestSnapshot: latest,
              pointCount: result.points.length,
            }),
            isError: false,
          };
        }

        if (kind === 'bugs') {
          const metrics = await loadBugMetrics(
            input.prisma,
            { AND: [teamScope, readableWhere ?? {}] },
          );
          return {
            content: JSON.stringify({ ok: true, kind: 'bugs', metrics }),
            isError: false,
          };
        }

        if (kind === 'incidents') {
          const summary = await loadIncidentSummary(
            input.prisma,
            { AND: [teamScope, readableWhere ?? {}] },
          );
          return {
            content: JSON.stringify({ ok: true, kind: 'incidents', summary }),
            isError: false,
          };
        }

        return {
          content: JSON.stringify({
            ok: false,
            error: `Unsupported metrics kind "${kind}". Use ready, burndown, bugs, or incidents.`,
          }),
          isError: true,
        };
      }

      // 6. create_work
      if (name === 'create_work') {
        if (createdItems.length >= MAX_CREATED_ITEMS_PER_MENTION) {
          return {
            content: JSON.stringify({
              ok: false,
              error: `Limit reached: at most ${MAX_CREATED_ITEMS_PER_MENTION} work items can be created in one turn.`,
            }),
            isError: true,
          };
        }
        const title = typeof args.title === 'string' ? args.title.trim().slice(0, 140) : '';
        if (!title) {
          return { content: JSON.stringify({ ok: false, error: 'title is required.' }), isError: true };
        }
        const isBug = args.isBug === true;
        const isIncident = args.isIncident === true;
        const description = typeof args.description === 'string' ? args.description.trim() : '';
        const acceptance =
          typeof args.acceptance === 'string' && args.acceptance.trim()
            ? args.acceptance.trim()
            : null;
        const outcome =
          typeof args.outcome === 'string' && args.outcome.trim() ? args.outcome.trim() : null;
        const scope =
          typeof args.scope === 'string' && args.scope.trim() ? args.scope.trim() : null;
        const constraints =
          typeof args.constraints === 'string' && args.constraints.trim()
            ? args.constraints.trim()
            : null;
        const verification =
          typeof args.verification === 'string' && args.verification.trim()
            ? args.verification.trim()
            : null;
        const kind =
          args.kind === 'ISSUE' ||
          args.kind === 'MILESTONE' ||
          args.kind === 'EPIC' ||
          args.kind === 'DECISION' ||
          args.kind === 'PROJECT'
            ? (args.kind as WorkKind)
            : 'ISSUE';
        const severity =
          args.severity === 'SEV1' || args.severity === 'SEV2' || args.severity === 'SEV3'
            ? args.severity
            : null;
        const initialState =
          args.initialState === 'BACKLOG' ||
          args.initialState === 'UNSTARTED' ||
          args.initialState === 'STARTED' ||
          args.initialState === 'REVIEW'
            ? args.initialState
            : null;

        const priority = clampPriority(args.priority) ?? (isBug ? 3 : 0);
        const stepsToReproduce = isBug
          ? typeof args.stepsToReproduce === 'string' && args.stepsToReproduce.trim()
            ? args.stepsToReproduce.trim()
            : description || `Reported via ${channel}.`
          : null;

        let parentId: string | null = null;
        let parentTeamId: string | null = null;
        if (typeof args.parentIdentifier === 'string' && args.parentIdentifier.trim()) {
          const parentIssue = await resolveWorkByIdOrIdentifier(input.prisma, args.parentIdentifier);
          if (!parentIssue) {
            return {
              content: JSON.stringify({
                ok: false,
                error: `Parent "${args.parentIdentifier}" was not found. Use search_work to find a valid parent identifier or omit parentIdentifier.`,
              }),
              isError: true,
            };
          }
          parentId = parentIssue.id;
          parentTeamId = parentIssue.teamId;
        }

        let assigneeId: string | null | undefined;
        if (typeof args.assignee === 'string' && args.assignee.trim()) {
          const resolved = await resolveAssignee(input.prisma, input.principal, args.assignee);
          if (!resolved.ok) {
            return { content: JSON.stringify(resolved), isError: true };
          }
          assigneeId = resolved.userId;
        }

        const requestedTeamKey =
          typeof args.teamKey === 'string' ? args.teamKey.trim().toUpperCase() : '';
        const team =
          (parentTeamId ? input.teams.find((t) => t.id === parentTeamId) : undefined) ??
          (requestedTeamKey
            ? input.teams.find((t) => t.key.toUpperCase() === requestedTeamKey)
            : undefined) ??
          input.teams[0]!;

        const labelIds = normalizeLabelIds(args.labelNames, input.labels, isBug || isIncident);

        const created = await input.createWork({
          teamId: team.id,
          title,
          description: description || null,
          acceptance,
          outcome,
          scope,
          constraints,
          verification,
          kind,
          isBug,
          isIncident,
          severity,
          priority,
          stepsToReproduce,
          parentId,
          ...(assigneeId !== undefined ? { assigneeId } : {}),
          initialState,
          labelIds,
        });

        // Apply optional contract/kind/severity/assignee fields if channel createWork didn't set them.
        const extraPatch: UpdateIssueInput = {};
        if (outcome && !created.issue.outcome) extraPatch.outcome = outcome;
        if (scope && !created.issue.scope) extraPatch.scope = scope;
        if (constraints && !created.issue.constraints) extraPatch.constraints = constraints;
        if (verification && !created.issue.verification) extraPatch.verification = verification;
        if (kind !== 'ISSUE' && created.issue.kind !== kind) extraPatch.kind = kind;
        if (severity && created.issue.severity !== severity) extraPatch.severity = severity;
        if (assigneeId !== undefined && created.issue.assigneeId !== assigneeId) {
          extraPatch.assigneeId = assigneeId;
        }
        if (Object.keys(extraPatch).length > 0) {
          await updateIssue(input.prisma, created.issue.id, extraPatch, actor).catch(() => undefined);
        }

        // Create optional BLOCKS relations requested on create_work.
        const linkErrors: string[] = [];
        if (Array.isArray(args.blockedBy)) {
          for (const rawId of args.blockedBy) {
            if (typeof rawId !== 'string' || !rawId.trim()) continue;
            const blocker = await resolveWorkByIdOrIdentifier(input.prisma, rawId);
            if (!blocker) {
              linkErrors.push(`blockedBy "${rawId}" not found`);
              continue;
            }
            try {
              await assertCanWriteIssue(input.prisma, input.principal.context, blocker.id);
              await createWorkLink(input.prisma, {
                fromId: blocker.id,
                toId: created.issue.id,
                type: 'BLOCKS',
                actor,
              });
            } catch (e) {
              linkErrors.push(e instanceof Error ? e.message : `failed linking ${rawId}`);
            }
          }
        }
        if (Array.isArray(args.blocks)) {
          for (const rawId of args.blocks) {
            if (typeof rawId !== 'string' || !rawId.trim()) continue;
            const target = await resolveWorkByIdOrIdentifier(input.prisma, rawId);
            if (!target) {
              linkErrors.push(`blocks "${rawId}" not found`);
              continue;
            }
            try {
              await assertCanWriteIssue(input.prisma, input.principal.context, target.id);
              await createWorkLink(input.prisma, {
                fromId: created.issue.id,
                toId: target.id,
                type: 'BLOCKS',
                actor,
              });
            } catch (e) {
              linkErrors.push(e instanceof Error ? e.message : `failed linking ${rawId}`);
            }
          }
        }

        createdItems.push(created);

        return {
          content: JSON.stringify({
            ok: true,
            identifier: created.issue.identifier,
            title: created.issue.title,
            kind: created.issue.kind,
            commitmentStatus: created.issue.commitmentStatus,
            status: created.issue.commitmentStatus === 'CANDIDATE' ? 'Candidate' : created.statusName,
            priority: created.issue.priority,
            parentIdentifier: created.parentIdentifier,
            attachmentsSynced: created.uploadedAttachments.length,
            ...(linkErrors.length > 0 ? { linkWarnings: linkErrors } : {}),
            url: `${input.appOrigin}/issues/${created.issue.identifier}`,
          }),
          isError: false,
        };
      }

      // 7. update_work
      if (name === 'update_work') {
        const identifier = typeof args.identifier === 'string' ? args.identifier.trim() : '';
        const issue = await resolveWorkByIdOrIdentifier(input.prisma, identifier);
        if (!issue) {
          return {
            content: JSON.stringify({ ok: false, error: `Work item "${identifier}" not found.` }),
            isError: true,
          };
        }
        await assertCanWriteIssue(input.prisma, input.principal.context, issue.id);

        const patch: UpdateIssueInput = {};
        if (typeof args.title === 'string' && args.title.trim()) patch.title = args.title.trim();
        if (typeof args.description === 'string') patch.description = args.description.trim();
        if (typeof args.acceptance === 'string') patch.acceptance = args.acceptance.trim();
        if (typeof args.outcome === 'string') patch.outcome = args.outcome.trim();
        if (typeof args.scope === 'string') patch.scope = args.scope.trim();
        if (typeof args.constraints === 'string') patch.constraints = args.constraints.trim();
        if (typeof args.verification === 'string') patch.verification = args.verification.trim();
        if (typeof args.resolution === 'string' && args.resolution.trim()) {
          patch.resolution = args.resolution.trim();
        }
        if (typeof args.reason === 'string' && args.reason.trim()) {
          patch.reason = args.reason.trim();
        }
        if (
          args.kind === 'ISSUE' ||
          args.kind === 'MILESTONE' ||
          args.kind === 'EPIC' ||
          args.kind === 'DECISION' ||
          args.kind === 'PROJECT'
        ) {
          patch.kind = args.kind as WorkKind;
        }
        if (typeof args.severity === 'string') {
          const sev = args.severity.trim().toUpperCase();
          patch.severity = sev === '' ? null : sev;
        }
        if (args.attributes && typeof args.attributes === 'object' && !Array.isArray(args.attributes)) {
          patch.attributes = args.attributes as NonNullable<UpdateIssueInput['attributes']>;
        }

        const prio = clampPriority(args.priority);
        if (prio !== null) patch.priority = prio;

        if (typeof args.state === 'string' && args.state.trim()) {
          const resolved = await resolveWorkflowState(input.prisma, issue.teamId, args.state);
          if (!resolved.ok) {
            return { content: JSON.stringify(resolved), isError: true };
          }
          patch.stateId = resolved.stateId;
        }

        if (typeof args.assignee === 'string' && args.assignee.trim()) {
          const resolved = await resolveAssignee(input.prisma, input.principal, args.assignee);
          if (!resolved.ok) {
            return { content: JSON.stringify(resolved), isError: true };
          }
          patch.assigneeId = resolved.userId;
        }

        if (typeof args.cycle === 'string') {
          const resolved = await resolveCycle(input.prisma, issue.teamId, args.cycle);
          if (!resolved.ok) {
            return { content: JSON.stringify(resolved), isError: true };
          }
          patch.cycleId = resolved.cycleId;
        }

        if (Array.isArray(args.labelNames)) {
          patch.labelIds = normalizeLabelIds(args.labelNames, input.labels, false);
        } else if (Array.isArray(args.addLabels) || Array.isArray(args.removeLabels)) {
          const withLabels = await input.prisma.issue.findUnique({
            where: { id: issue.id },
            include: { labels: { select: { id: true, name: true } } },
          });
          const current = new Map((withLabels?.labels ?? []).map((l) => [l.id, l.name]));
          const removeLower = new Set(
            (Array.isArray(args.removeLabels) ? args.removeLabels : [])
              .filter((x): x is string => typeof x === 'string')
              .map((s) => s.trim().toLowerCase()),
          );
          for (const [lid, lname] of current.entries()) {
            if (removeLower.has(lname.toLowerCase())) current.delete(lid);
          }
          const addIds = normalizeLabelIds(args.addLabels, input.labels, false);
          for (const lid of addIds) current.set(lid, lid);
          patch.labelIds = [...current.keys()];
        }

        if (typeof args.parentIdentifier === 'string' && args.parentIdentifier.trim()) {
          const parentIssue = await resolveWorkByIdOrIdentifier(input.prisma, args.parentIdentifier);
          if (!parentIssue) {
            return {
              content: JSON.stringify({
                ok: false,
                error: `Parent "${args.parentIdentifier}" was not found.`,
              }),
              isError: true,
            };
          }
          patch.parentId = parentIssue.id;
          if (parentIssue.repository) {
            patch.repository = parentIssue.repository;
            patch.repositoryProvider = parentIssue.repositoryProvider;
            patch.repositoryHost = parentIssue.repositoryHost;
          }
        }

        const updated = await updateIssue(input.prisma, issue.id, patch, actor);
        return {
          content: JSON.stringify({
            ok: true,
            identifier: updated.identifier,
            title: updated.title,
            acceptance: updated.acceptance ?? null,
            priority: updated.priority,
            url: `${input.appOrigin}/issues/${updated.identifier}`,
          }),
          isError: false,
        };
      }

      // 8. add_comment
      if (name === 'add_comment') {
        const identifier = typeof args.identifier === 'string' ? args.identifier.trim() : '';
        const body = typeof args.body === 'string' ? args.body.trim() : '';
        if (!body) {
          return { content: JSON.stringify({ ok: false, error: 'body is required.' }), isError: true };
        }
        const issue = await resolveWorkByIdOrIdentifier(input.prisma, identifier);
        if (!issue) {
          return {
            content: JSON.stringify({ ok: false, error: `Work item "${identifier}" not found.` }),
            isError: true,
          };
        }
        await assertCanWriteIssue(input.prisma, input.principal.context, issue.id);
        await createComment(input.prisma, { issueId: issue.id, body }, input.principal.user.id);
        return {
          content: JSON.stringify({
            ok: true,
            identifier: issue.identifier,
            url: `${input.appOrigin}/issues/${issue.identifier}`,
          }),
          isError: false,
        };
      }

      // 9. manage_links
      if (name === 'manage_links') {
        const action = args.action === 'link' || args.action === 'unlink' ? args.action : null;
        const type =
          args.type === 'BLOCKS' ||
          args.type === 'RELATED_TO' ||
          args.type === 'DUPLICATE_OF' ||
          args.type === 'DERIVED_FROM' ||
          args.type === 'DISCOVERED_DURING'
            ? (args.type as WorkLinkType)
            : null;
        if (!action || !type) {
          return {
            content: JSON.stringify({ ok: false, error: 'action (link|unlink) and valid relation type are required.' }),
            isError: true,
          };
        }
        const fromIssue = await resolveWorkByIdOrIdentifier(
          input.prisma,
          typeof args.fromIdentifier === 'string' ? args.fromIdentifier : '',
        );
        const toIssue = await resolveWorkByIdOrIdentifier(
          input.prisma,
          typeof args.toIdentifier === 'string' ? args.toIdentifier : '',
        );
        if (!fromIssue || !toIssue) {
          return {
            content: JSON.stringify({
              ok: false,
              error: `Work item not found (${!fromIssue ? String(args.fromIdentifier) : String(args.toIdentifier)}).`,
            }),
            isError: true,
          };
        }
        await assertCanWriteIssue(input.prisma, input.principal.context, fromIssue.id);
        await assertCanWriteIssue(input.prisma, input.principal.context, toIssue.id);

        if (action === 'link') {
          const link = await createWorkLink(input.prisma, {
            fromId: fromIssue.id,
            toId: toIssue.id,
            type,
            actor,
          });
          return {
            content: JSON.stringify({
              ok: true,
              action: 'link',
              linkId: link.id,
              from: fromIssue.identifier,
              to: toIssue.identifier,
              type,
            }),
            isError: false,
          };
        }

        const existing = await input.prisma.workLink.findUnique({
          where: {
            fromId_toId_type: {
              fromId: fromIssue.id,
              toId: toIssue.id,
              type,
            },
          },
          select: { id: true },
        });
        if (!existing) {
          return {
            content: JSON.stringify({
              ok: true,
              action: 'unlink',
              removed: false,
              note: 'Link did not exist.',
            }),
            isError: false,
          };
        }
        await deleteWorkLink(input.prisma, existing.id, actor);
        return {
          content: JSON.stringify({
            ok: true,
            action: 'unlink',
            removed: true,
            from: fromIssue.identifier,
            to: toIssue.identifier,
            type,
          }),
          isError: false,
        };
      }

      // 10. decide_candidate (commit / reject / restore / uncommit)
      if (name === 'decide_candidate') {
        const action =
          args.action === 'commit' ||
          args.action === 'reject' ||
          args.action === 'restore' ||
          args.action === 'uncommit'
            ? args.action
            : null;
        const identifier = typeof args.identifier === 'string' ? args.identifier.trim() : '';
        if (!action || !identifier) {
          return {
            content: JSON.stringify({ ok: false, error: 'action and identifier are required.' }),
            isError: true,
          };
        }
        const issue = await resolveWorkByIdOrIdentifier(input.prisma, identifier);
        if (!issue) {
          return {
            content: JSON.stringify({ ok: false, error: `Work item "${identifier}" not found.` }),
            isError: true,
          };
        }
        await assertCanWriteIssue(input.prisma, input.principal.context, issue.id);

        if (action === 'commit') {
          let parentId: string | undefined;
          if (typeof args.parentIdentifier === 'string' && args.parentIdentifier.trim()) {
            const p = await resolveWorkByIdOrIdentifier(input.prisma, args.parentIdentifier);
            if (!p) {
              return {
                content: JSON.stringify({
                  ok: false,
                  error: `Parent "${args.parentIdentifier}" not found.`,
                }),
                isError: true,
              };
            }
            parentId = p.id;
          }
          let assigneeId: string | null | undefined;
          if (typeof args.assignee === 'string' && args.assignee.trim()) {
            const resolved = await resolveAssignee(input.prisma, input.principal, args.assignee);
            if (!resolved.ok) return { content: JSON.stringify(resolved), isError: true };
            assigneeId = resolved.userId;
          }
          let stateId: string | undefined;
          if (typeof args.state === 'string' && args.state.trim()) {
            const resolved = await resolveWorkflowState(input.prisma, issue.teamId, args.state);
            if (!resolved.ok) return { content: JSON.stringify(resolved), isError: true };
            stateId = resolved.stateId;
          }
          const priority = clampPriority(args.priority);
          const acceptance =
            typeof args.acceptance === 'string' && args.acceptance.trim()
              ? args.acceptance.trim()
              : undefined;

          try {
            const committed = await commitWork(
              input.prisma,
              issue.id,
              {
                expectedRevision: issue.revision,
                ...(parentId ? { parentId } : {}),
                ...(assigneeId !== undefined ? { assigneeId } : {}),
                ...(stateId ? { stateId } : {}),
                ...(priority !== null ? { priority } : {}),
                ...(acceptance ? { acceptance } : {}),
              },
              actor,
            );
            return {
              content: JSON.stringify({
                ok: true,
                action: 'commit',
                identifier: committed.identifier,
                commitmentStatus: committed.commitmentStatus,
                url: `${input.appOrigin}/issues/${committed.identifier}`,
              }),
              isError: false,
            };
          } catch (err) {
            const blockers = await commitBlockers(input.prisma, issue).catch(() => []);
            return {
              content: JSON.stringify({
                ok: false,
                error: err instanceof Error ? err.message : 'Commit failed.',
                commitBlockers: blockers,
              }),
              isError: true,
            };
          }
        }

        if (action === 'reject') {
          const resolution =
            typeof args.resolution === 'string' && args.resolution.trim()
              ? args.resolution.trim()
              : 'WONT_FIX';
          const reason =
            typeof args.reason === 'string' && args.reason.trim()
              ? args.reason.trim()
              : `Declined from ${channel}.`;
          const rejected = await rejectWork(
            input.prisma,
            issue.id,
            { expectedRevision: issue.revision, resolution, reason },
            actor,
          );
          return {
            content: JSON.stringify({
              ok: true,
              action: 'reject',
              identifier: rejected.identifier,
              commitmentStatus: rejected.commitmentStatus,
            }),
            isError: false,
          };
        }

        if (action === 'restore') {
          const reason =
            typeof args.reason === 'string' && args.reason.trim()
              ? args.reason.trim()
              : `Restored from ${channel}.`;
          const restored = await restoreWork(input.prisma, { id: issue.id, reason }, actor);
          return {
            content: JSON.stringify({
              ok: true,
              action: 'restore',
              identifier: restored.identifier,
              commitmentStatus: restored.commitmentStatus,
            }),
            isError: false,
          };
        }

        const uncommitted = await uncommitWork(
          input.prisma,
          issue.id,
          { expectedRevision: issue.revision },
          actor,
        );
        return {
          content: JSON.stringify({
            ok: true,
            action: 'uncommit',
            identifier: uncommitted.identifier,
            commitmentStatus: uncommitted.commitmentStatus,
          }),
          isError: false,
        };
      }

      // 11. review_work
      if (name === 'review_work') {
        const identifier = typeof args.identifier === 'string' ? args.identifier.trim() : '';
        const decision =
          args.decision === 'accept'
            ? 'ACCEPTED'
            : args.decision === 'return'
              ? 'REJECTED'
              : null;
        if (!identifier || !decision) {
          return {
            content: JSON.stringify({
              ok: false,
              error: 'identifier and decision ("accept" or "return") are required.',
            }),
            isError: true,
          };
        }
        const issue = await resolveWorkByIdOrIdentifier(input.prisma, identifier);
        if (!issue) {
          return {
            content: JSON.stringify({ ok: false, error: `Work item "${identifier}" not found.` }),
            isError: true,
          };
        }
        await assertCanWriteIssue(input.prisma, input.principal.context, issue.id);
        const reason = typeof args.reason === 'string' && args.reason.trim() ? args.reason.trim() : null;
        const reviewed = await reviewWork(
          input.prisma,
          issue.id,
          {
            decision,
            expectedRevision: issue.revision,
            reason,
          },
          actor,
        );
        return {
          content: JSON.stringify({
            ok: true,
            identifier: reviewed.work.identifier,
            decision: args.decision,
            url: `${input.appOrigin}/issues/${reviewed.work.identifier}`,
          }),
          isError: false,
        };
      }

      // 12. decide_amendment
      if (name === 'decide_amendment') {
        const amendmentId = typeof args.amendmentId === 'string' ? args.amendmentId.trim() : '';
        const decision = args.decision === 'accept' || args.decision === 'reject' ? args.decision : null;
        if (!amendmentId || !decision) {
          return {
            content: JSON.stringify({
              ok: false,
              error: 'amendmentId and decision ("accept" or "reject") are required.',
            }),
            isError: true,
          };
        }
        const amendment = await input.prisma.contractAmendment.findUnique({
          where: { id: amendmentId },
          select: { id: true, workId: true },
        });
        if (!amendment) {
          return {
            content: JSON.stringify({ ok: false, error: `Contract amendment "${amendmentId}" not found.` }),
            isError: true,
          };
        }
        await assertCanWriteIssue(input.prisma, input.principal.context, amendment.workId);
        const note = typeof args.note === 'string' ? args.note.trim() : '';
        const result =
          decision === 'accept'
            ? await acceptContractAmendment(input.prisma, { amendmentId, note: note || null }, actor)
            : await rejectContractAmendment(input.prisma, { amendmentId, note }, actor);
        return {
          content: JSON.stringify({
            ok: true,
            amendmentId: result.amendment.id,
            status: result.amendment.status,
            workIdentifier: result.work.identifier,
          }),
          isError: false,
        };
      }

      // 13. answer_agent_request
      if (name === 'answer_agent_request') {
        const requestId = typeof args.requestId === 'string' ? args.requestId.trim() : '';
        const body = typeof args.body === 'string' ? args.body.trim() : '';
        if (!requestId || !body) {
          return {
            content: JSON.stringify({ ok: false, error: 'requestId and body are required.' }),
            isError: true,
          };
        }
        const reqRow = await input.prisma.agentRequest.findUnique({
          where: { id: requestId },
          select: { id: true, workId: true },
        });
        if (!reqRow) {
          return {
            content: JSON.stringify({ ok: false, error: `Agent request "${requestId}" not found.` }),
            isError: true,
          };
        }
        await assertCanWriteIssue(input.prisma, input.principal.context, reqRow.workId);
        const state =
          args.state === 'failed' || args.state === 'input-required' ? args.state : 'completed';
        const overrideReason =
          typeof args.overrideReason === 'string' && args.overrideReason.trim()
            ? args.overrideReason.trim()
            : null;
        const answered = await answerAgentRequestAsHuman(input.prisma, {
          id: requestId,
          body,
          state,
          overrideReason,
          by: {
            actorId: input.principal.user.id,
            actorKind: input.principal.user.actorKind,
            globalRole: input.principal.user.globalRole,
          },
        });
        return {
          content: JSON.stringify({
            ok: true,
            requestId: answered.request.id,
            state: answered.request.state,
          }),
          isError: false,
        };
      }

      return {
        content: JSON.stringify({ ok: false, error: `Unknown tool: ${name}` }),
        isError: true,
      };
    } catch (error) {
      return {
        content: JSON.stringify({
          ok: false,
          error: error instanceof Error ? error.message : 'Tool execution failed.',
        }),
        isError: true,
      };
    }
  };

  for (let step = 1; step <= MAX_AGENT_STEPS; step += 1) {
    const turn = await sendLlmAgentTurn({
      baseUrl: input.llmConfig.baseUrl,
      apiKey: input.llmConfig.apiKey,
      model: input.llmConfig.model,
      wire: input.llmConfig.wire,
      auth: input.llmConfig.auth,
      systemPrompt,
      messages,
      tools: IM_AGENT_TOOLS,
      maxTokens: 1200,
      timeoutMs: 25_000,
      ...(input.fetcher ? { fetcher: input.fetcher } : {}),
    });

    if (!turn.ok) {
      if (step === 1 && createdItems.length === 0) {
        return { ok: false, error: turn.errorMessage };
      }
      return {
        ok: true,
        replyText: lastText || 'Done.',
        createdItems,
        steps: step,
        toolCallsExecuted,
      };
    }

    if (turn.text) {
      lastText = turn.text;
    }

    if (turn.toolCalls.length === 0) {
      return {
        ok: true,
        replyText: turn.text,
        createdItems,
        steps: step,
        toolCallsExecuted,
      };
    }

    messages.push({
      role: 'assistant',
      content: turn.text,
      toolCalls: turn.toolCalls,
    });

    for (const tc of turn.toolCalls) {
      toolCallsExecuted += 1;
      const result = await executeTool(tc.name, tc.arguments);
      messages.push({
        role: 'tool',
        toolCallId: tc.id,
        name: tc.name,
        content: result.content,
        isError: result.isError,
      });
    }
  }

  return {
    ok: true,
    replyText: lastText,
    createdItems,
    steps: MAX_AGENT_STEPS,
    toolCallsExecuted,
  };
}
