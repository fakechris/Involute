import type { Attachment, Issue, PrismaClient, SlackInstallation, Team, User } from '@prisma/client';

import {
  assertCanReadIssue,
  assertCanWriteIssue,
  buildReadableIssueWhere,
} from '../access-control.js';
import type { GraphQLContext } from '../auth.js';
import { searchWork } from '../context-service.js';
import { createComment, updateIssue } from '../issue-service.js';
import { isTypeLabel } from '../labels.js';
import {
  sendLlmAgentTurn,
  type LlmAgentMessage,
  type LlmToolDefinition,
} from '../llm-settings.js';
import { writeActorFromViewer } from '../work-service.js';
import type { SlackFetcher } from './client.js';
import type { SlackLlmConfig } from './extractor.js';
import { stripSlackMentionPrefix } from './extractor.js';

const MAX_AGENT_STEPS = 6;
const MAX_CREATED_ITEMS_PER_MENTION = 3;

export interface SlackAgentCreatedWork {
  issue: Issue;
  installation?: SlackInstallation;
  statusName: string;
  isBug: boolean;
  parentIdentifier: string | null;
  assigneeName: string | null;
  uploadedAttachments: Attachment[];
  skippedAttachments: Array<{ name: string; reason: string }>;
}

export interface SlackAgentCreateWorkArgs {
  teamId: string;
  title: string;
  description: string | null;
  acceptance?: string | null;
  isBug: boolean;
  priority: number | null;
  stepsToReproduce: string | null;
  parentId: string | null;
  labelIds: string[];
}

export interface RunSlackAgentInput {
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
  createWork: (args: SlackAgentCreateWorkArgs) => Promise<SlackAgentCreatedWork>;
  fetcher?: SlackFetcher;
}

export type RunSlackAgentResult =
  | {
      ok: true;
      replyText: string;
      createdItems: SlackAgentCreatedWork[];
      steps: number;
      toolCallsExecuted: number;
    }
  | {
      ok: false;
      error: string;
    };

const SLACK_AGENT_TOOLS: LlmToolDefinition[] = [
  {
    name: 'search_work',
    description:
      'Search Involute work items (projects, milestones, epics, issues, bugs) readable by the current user. Use this to check for duplicates, find the right parent project/milestone, or answer status questions.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keywords or identifier (e.g. "burndown", "INV-3837").' },
        teamKey: { type: 'string', description: 'Optional team key filter (e.g. "INV").' },
        limit: { type: 'integer', description: 'Max results to return (1-10, default 6).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_work',
    description:
      'Read full details of a specific Involute work item by identifier (e.g. "INV-3837") or UUID, including description, status, parent, labels, and recent comments.',
    parameters: {
      type: 'object',
      properties: {
        identifier: { type: 'string', description: 'Work identifier (e.g. "INV-3837") or UUID.' },
      },
      required: ['identifier'],
    },
  },
  {
    name: 'create_work',
    description:
      'Create a new Involute Candidate issue or Bug triage item and link this Slack thread so follow-up replies and screenshots automatically sync. If this returns an error, inspect the error message, adjust arguments, and retry.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Concise, actionable title in the same language as the user (max 120 chars).' },
        description: { type: 'string', description: 'Clean Markdown summary preserving technical details, URLs, and context.' },
        acceptance: { type: 'string', description: 'Required Acceptance Criteria contract field (what must be true when this work is done). Stored in the dedicated Acceptance box so humans can commit the item without blockers.' },
        teamKey: { type: 'string', description: 'Target team key from allowedTeams.' },
        isBug: { type: 'boolean', description: 'True if reporting a defect, crash, error, or regression.' },
        priority: { type: 'integer', description: '1=Urgent, 2=High, 3=Medium, 4=Low.' },
        stepsToReproduce: { type: 'string', description: 'Required when isBug is true.' },
        parentIdentifier: { type: 'string', description: 'Optional parent Project/Milestone/Epic identifier (e.g. "INV-3837").' },
        labelNames: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional labels from allowedLabels. Type labels (Bug, Feature, Improvement, Research, Incident) are mutually exclusive — pick AT MOST ONE (omit Type labels when isBug is true).',
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_work',
    description:
      'Update fields on an existing Involute work item (title, description, acceptance, priority, or parentIdentifier). Use `acceptance` (NOT description) whenever filling or updating Acceptance Criteria.',
    parameters: {
      type: 'object',
      properties: {
        identifier: { type: 'string', description: 'Work identifier (e.g. "INV-3837") or UUID.' },
        title: { type: 'string', description: 'Updated title.' },
        description: { type: 'string', description: 'Updated Markdown description.' },
        acceptance: { type: 'string', description: 'Updated Acceptance Criteria contract field (the dedicated Acceptance box required to commit Candidates).' },
        priority: { type: 'integer', description: '1=Urgent, 2=High, 3=Medium, 4=Low.' },
        parentIdentifier: { type: 'string', description: 'New parent Project/Milestone/Epic identifier.' },
      },
      required: ['identifier'],
    },
  },
  {
    name: 'add_comment',
    description: 'Post a comment on an existing Involute work item.',
    parameters: {
      type: 'object',
      properties: {
        identifier: { type: 'string', description: 'Work identifier (e.g. "INV-3837") or UUID.' },
        body: { type: 'string', description: 'Markdown comment body.' },
      },
      required: ['identifier', 'body'],
    },
  },
];

function clampPriority(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (Number.isInteger(n) && n >= 1 && n <= 4) return n;
  return null;
}

function normalizeLabelIds(
  requestedNames: unknown,
  allowedLabels: Array<{ id: string; name: string }>,
  isBug: boolean,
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
      if (isBug || seenType) continue;
      seenType = true;
    }
    seenIds.add(match.id);
    ids.push(match.id);
    if (ids.length >= 5) break;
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

/**
 * Bounded, permission-scoped Tool-Calling Agent Loop for Slack `@Involute`.
 * Every tool executes strictly under `principal.context` (never trusted system)
 * and feeds any domain/validation errors back as tool results so the model
 * can self-correct instead of failing on the first turn.
 */
export async function runSlackAgent(input: RunSlackAgentInput): Promise<RunSlackAgentResult> {
  if (!input.llmConfig.baseUrl || !input.llmConfig.apiKey) {
    return { ok: false, error: 'LLM is not configured.' };
  }

  const cleaned = stripSlackMentionPrefix(input.messageText);
  const systemPrompt = [
    'You are Involute, an engineering work-graph assistant inside Slack acting strictly with the current user’s permissions.',
    'Reply concisely in the same language as the user (Chinese if the user writes Chinese).',
    '',
    'Decision rules:',
    '- If the user is asking about existing work (status, duplicates, details, or "how to improve X" as a question about an existing item), use `search_work` / `get_work` first to ground your answer. Answer directly without creating a work item if they only asked a question.',
    '- If the user wants to track a new feature, improvement, task, or bug (including UX/feature feedback), call `create_work`. You may call `search_work` first if helpful to find the right parent project/milestone or check duplicates.',
    '- If this thread is already linked to an existing issue (`linkedIssue` in context), prefer `update_work` or `add_comment` on that issue unless the user explicitly asks to create a separate new work item.',
    '- Self-correction: whenever any tool returns `{"ok": false, "error": "..."}`, read the error carefully, adjust your arguments (e.g., fix parent, drop conflicting Type label, provide required fields, or search for a valid parent), and retry automatically. Never give up on the first validation error.',
    '- Domain rules: Type labels (`Bug`, `Feature`, `Improvement`, `Research`, `Incident`) are mutually exclusive — pick AT MOST ONE (omit Type labels when `isBug: true` because Bug is attached automatically).',
    '- Contract rule (CRITICAL): Every Candidate in Involute requires the dedicated `acceptance` field (separate from `description`) before a human can commit it. Always pass a concise, verifiable `acceptance` on `create_work`. When asked to fill or fix acceptance criteria on an existing work item, ALWAYS pass `acceptance` to `update_work` — never put it only in `description`.',
    '- After `create_work` succeeds, keep your final reply brief (1-2 sentences) because Involute will also display a structured issue card in the thread.',
  ].join('\n');

  const initialPayload = {
    userMessage: cleaned,
    threadContext: input.threadTranscript?.slice(0, 3000) ?? null,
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

  const createdItems: SlackAgentCreatedWork[] = [];
  let toolCallsExecuted = 0;
  let lastText = '';

  const executeTool = async (
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ content: string; isError: boolean }> => {
    try {
      if (name === 'search_work') {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) {
          return { content: JSON.stringify({ ok: false, error: 'query is required.' }), isError: true };
        }
        const teamKey = typeof args.teamKey === 'string' && args.teamKey.trim() ? args.teamKey.trim() : undefined;
        const limitRaw = typeof args.limit === 'number' ? args.limit : 6;
        const first = Math.max(1, Math.min(10, Math.floor(limitRaw)));
        const readableWhere = buildReadableIssueWhere(input.principal.context);
        const rows = await searchWork(
          input.prisma,
          { query, ...(teamKey ? { teamKey } : {}), first, viewerId: input.principal.user.id },
          readableWhere,
        );
        return {
          content: JSON.stringify({
            ok: true,
            results: rows.map((r) => ({
              identifier: r.identifier,
              title: r.title,
              kind: r.kind,
              commitmentStatus: r.commitmentStatus,
              priority: r.priority,
              repository: r.repository,
            })),
          }),
          isError: false,
        };
      }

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
            assignee: { select: { name: true } },
            parent: { select: { identifier: true, title: true } },
            labels: { select: { name: true } },
            comments: {
              orderBy: { createdAt: 'desc' },
              take: 5,
              include: { user: { select: { name: true } } },
            },
          },
        });
        return {
          content: JSON.stringify({
            ok: true,
            work: {
              identifier: issue.identifier,
              title: issue.title,
              kind: issue.kind,
              commitmentStatus: issue.commitmentStatus,
              state: details?.state.name ?? null,
              priority: issue.priority,
              repository: issue.repository,
              parent: details?.parent ?? null,
              assignee: details?.assignee?.name ?? null,
              labels: details?.labels.map((l) => l.name) ?? [],
              acceptance: issue.acceptance ?? null,
              description: (issue.description ?? '').slice(0, 1200),
              recentComments: (details?.comments ?? []).map((c) => ({
                author: c.user?.name ?? 'User',
                body: c.body.slice(0, 300),
              })),
              url: `${input.appOrigin}/issues/${issue.identifier}`,
            },
          }),
          isError: false,
        };
      }

      if (name === 'create_work') {
        if (createdItems.length >= MAX_CREATED_ITEMS_PER_MENTION) {
          return {
            content: JSON.stringify({
              ok: false,
              error: `Limit reached: at most ${MAX_CREATED_ITEMS_PER_MENTION} work items can be created in one Slack mention.`,
            }),
            isError: true,
          };
        }
        const title = typeof args.title === 'string' ? args.title.trim().slice(0, 140) : '';
        if (!title) {
          return { content: JSON.stringify({ ok: false, error: 'title is required.' }), isError: true };
        }
        const isBug = args.isBug === true;
        const description = typeof args.description === 'string' ? args.description.trim() : '';
        const acceptance = typeof args.acceptance === 'string' ? args.acceptance.trim() : '';
        const priority = clampPriority(args.priority) ?? (isBug ? 3 : 0);
        const stepsToReproduce = isBug
          ? typeof args.stepsToReproduce === 'string' && args.stepsToReproduce.trim()
            ? args.stepsToReproduce.trim()
            : description || 'Reported via Slack thread.'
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

        const requestedTeamKey = typeof args.teamKey === 'string' ? args.teamKey.trim().toUpperCase() : '';
        const team =
          (parentTeamId ? input.teams.find((t) => t.id === parentTeamId) : undefined) ??
          (requestedTeamKey ? input.teams.find((t) => t.key.toUpperCase() === requestedTeamKey) : undefined) ??
          input.teams[0]!;

        const labelIds = normalizeLabelIds(args.labelNames, input.labels, isBug);

        const created = await input.createWork({
          teamId: team.id,
          title,
          description: description || null,
          acceptance: acceptance || null,
          isBug,
          priority,
          stepsToReproduce,
          parentId,
          labelIds,
        });
        createdItems.push(created);

        return {
          content: JSON.stringify({
            ok: true,
            identifier: created.issue.identifier,
            title: created.issue.title,
            commitmentStatus: created.issue.commitmentStatus,
            status: created.issue.commitmentStatus === 'CANDIDATE' ? 'Candidate' : created.statusName,
            priority: created.issue.priority,
            parentIdentifier: created.parentIdentifier,
            attachmentsSynced: created.uploadedAttachments.length,
            url: `${input.appOrigin}/issues/${created.issue.identifier}`,
          }),
          isError: false,
        };
      }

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
        const actor = writeActorFromViewer(input.principal.user, 'slack');
        const patch: Record<string, unknown> = {};
        if (typeof args.title === 'string' && args.title.trim()) patch.title = args.title.trim();
        if (typeof args.description === 'string') patch.description = args.description.trim();
        if (typeof args.acceptance === 'string') patch.acceptance = args.acceptance.trim() || null;
        const prio = clampPriority(args.priority);
        if (prio !== null) patch.priority = prio;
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
      tools: SLACK_AGENT_TOOLS,
      maxTokens: 1024,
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
