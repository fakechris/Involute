import {
  LLM_PROVIDER_PRESETS,
  resolveEnvLlmConfig,
  sendLlmTextRequest,
  type LlmAuth,
  type LlmProviderPreset,
  type LlmWire,
} from '../llm-settings.js';
import { isTypeLabel } from '../labels.js';
import type { SlackFetcher } from './client.js';

export type SlackLlmWire = LlmWire;
export type SlackLlmAuth = LlmAuth;
export type SlackLlmPreset = LlmProviderPreset;

export const SLACK_LLM_PRESETS: Record<string, SlackLlmPreset> = LLM_PROVIDER_PRESETS;

export interface SlackLlmConfig {
  provider: string | null;
  baseUrl: string | null;
  apiKey: string | null;
  model: string;
  wire: SlackLlmWire;
  auth: SlackLlmAuth;
}

export function getSlackLlmConfig(env: NodeJS.ProcessEnv = process.env): SlackLlmConfig {
  const resolved = resolveEnvLlmConfig(env);
  return {
    provider: resolved.provider,
    baseUrl: resolved.baseUrl,
    apiKey: resolved.apiKey,
    model: resolved.model,
    wire: resolved.wire,
    auth: resolved.auth,
  };
}

export interface SlackExtractableTeam {
  id: string;
  key: string;
  name: string;
}

export interface SlackExtractableParent {
  id: string;
  identifier: string;
  title: string;
  kind: string;
  teamId: string;
}

export interface SlackExtractableLabel {
  id: string;
  name: string;
}

export interface SlackWorkDraft {
  isBug: boolean;
  title: string;
  description: string;
  stepsToReproduce: string | null;
  priority: number | null;
  teamId: string;
  teamKey: string;
  parentId: string | null;
  parentIdentifier: string | null;
  labelIds: string[];
  labelNames: string[];
  source: 'llm' | 'heuristic';
}

export interface SlackExtractInput {
  messageText: string;
  threadTranscript?: string | null;
  attachmentNames?: string[];
  teams: SlackExtractableTeam[];
  parents: SlackExtractableParent[];
  labels: SlackExtractableLabel[];
}

const BUG_HINT_RE =
  /\b(bug|error|crash|crashed|broken|exception|fail|failed|failing|regression|500|502|503|404|timeout|freeze|blank)\b|报错|崩溃|异常|失败|无法|卡死|白屏|闪退|缺陷|回归|坏了/i;
const URGENT_RE = /\b(urgent|p0|sev1|critical|blocker|hotfix|outage)\b|紧急|线上故障|阻塞|最高优/i;
const HIGH_RE = /\b(high|p1|sev2|important|asap)\b|高优|尽快/i;
const MEDIUM_RE = /\b(medium|p2|normal)\b|中优/i;
const LOW_RE = /\b(low|p3|minor|nice to have)\b|低优/i;

export function stripSlackMentionPrefix(text: string): string {
  return text.replace(/^(?:<@[A-Z0-9]+>\s*)+/i, '').trim();
}

function clampPriority(value: unknown): number | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (Number.isInteger(num) && num >= 1 && num <= 4) return num;
  return null;
}

function normalizeExtractedLabels(
  labels: Array<{ id: string; name: string }>,
  isBug: boolean,
): Array<{ id: string; name: string }> {
  const result: Array<{ id: string; name: string }> = [];
  let seenType = false;
  for (const label of labels) {
    if (isTypeLabel(label.name)) {
      if (isBug) continue;
      if (seenType) continue;
      seenType = true;
    }
    result.push(label);
    if (result.length >= 5) break;
  }
  return result;
}

export function extractWorkDraftHeuristically(input: SlackExtractInput): SlackWorkDraft {
  const cleaned = stripSlackMentionPrefix(input.messageText);
  const combined = [cleaned, input.threadTranscript ?? ''].filter(Boolean).join('\n\n');

  const isBug = BUG_HINT_RE.test(cleaned) || /^bug\b/i.test(cleaned);
  let priority: number | null = null;
  if (URGENT_RE.test(combined)) priority = 1;
  else if (HIGH_RE.test(combined)) priority = 2;
  else if (MEDIUM_RE.test(combined)) priority = 3;
  else if (LOW_RE.test(combined)) priority = 4;
  else if (isBug) priority = 2;

  // Match explicitly mentioned parent identifier (e.g. INV-79) first.
  let matchedParent: SlackExtractableParent | null = null;
  for (const parent of input.parents) {
    const idRe = new RegExp(`\\b${parent.identifier.replace('-', '\\-')}\\b`, 'i');
    if (
      idRe.test(combined) ||
      (parent.title.length >= 3 && combined.toLowerCase().includes(parent.title.toLowerCase()))
    ) {
      matchedParent = parent;
      break;
    }
  }

  // Match team from parent or explicit team key/name mention.
  let matchedTeam = matchedParent
    ? input.teams.find((t) => t.id === matchedParent!.teamId) ?? input.teams[0]!
    : input.teams[0]!;
  if (!matchedParent) {
    for (const team of input.teams) {
      const keyRe = new RegExp(`\\b${team.key}\\b`, 'i');
      if (
        keyRe.test(cleaned) ||
        (team.name.length >= 2 && cleaned.toLowerCase().includes(team.name.toLowerCase()))
      ) {
        matchedTeam = team;
        break;
      }
    }
  }

  const matchedLabels = normalizeExtractedLabels(
    input.labels.filter((label) => {
      if (label.name.length < 2) return false;
      const re = new RegExp(`\\b${label.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      return re.test(cleaned);
    }),
    isBug,
  );

  const lines = cleaned
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const firstLine = (lines[0] ?? 'Slack work item').replace(/^bug[:\s-]*/i, '').trim() || 'Slack work item';
  const title = firstLine.length > 120 ? `${firstLine.slice(0, 117)}...` : firstLine;

  let stepsToReproduce: string | null = null;
  if (isBug) {
    const stepsMatch = combined.match(/(?:steps to reproduce|repro|复现步骤|复现)[:：\s]*([\s\S]{5,800})/i);
    stepsToReproduce = stepsMatch?.[1]?.trim() || cleaned || 'Reported via Slack mention.';
  }

  const descriptionParts = [cleaned];
  if (input.threadTranscript?.trim()) {
    descriptionParts.push(`### Slack Thread Context\n${input.threadTranscript.trim()}`);
  }
  if (input.attachmentNames && input.attachmentNames.length > 0) {
    descriptionParts.push(`Attachments from Slack: ${input.attachmentNames.join(', ')}`);
  }

  return {
    isBug,
    title,
    description: descriptionParts.filter(Boolean).join('\n\n'),
    stepsToReproduce,
    priority,
    teamId: matchedTeam.id,
    teamKey: matchedTeam.key,
    parentId: matchedParent?.id ?? null,
    parentIdentifier: matchedParent?.identifier ?? null,
    labelIds: matchedLabels.slice(0, 5).map((l) => l.id),
    labelNames: matchedLabels.slice(0, 5).map((l) => l.name),
    source: 'heuristic',
  };
}

async function callSlackLlm(
  llmConfig: SlackLlmConfig,
  systemPrompt: string,
  userContent: string,
  fetcher: SlackFetcher,
): Promise<string | null> {
  if (!llmConfig.baseUrl || !llmConfig.apiKey) return null;
  const res = await sendLlmTextRequest({
    baseUrl: llmConfig.baseUrl,
    apiKey: llmConfig.apiKey,
    model: llmConfig.model,
    wire: llmConfig.wire,
    auth: llmConfig.auth,
    systemPrompt,
    userContent,
    maxTokens: 1024,
    jsonMode: llmConfig.wire === 'openai',
    timeoutMs: 12_000,
    fetcher,
  });
  return res.ok && res.text ? res.text : null;
}

/**
 * Extract a structured Involute work draft from natural language Slack text
 * using either an Anthropic-wire or OpenAI-wire LLM endpoint (aligned with
 * LumenBox's provider presets), falling back cleanly to deterministic heuristic
 * extraction when unconfigured or on error.
 */
export async function extractWorkDraftFromSlackText(
  input: SlackExtractInput,
  llmConfig: SlackLlmConfig = getSlackLlmConfig(),
  fetcher: SlackFetcher = fetch,
): Promise<SlackWorkDraft> {
  if (input.teams.length === 0) {
    throw new Error('At least one writable team is required for Slack extraction.');
  }

  const fallback = extractWorkDraftHeuristically(input);
  if (!llmConfig.baseUrl || !llmConfig.apiKey) {
    return fallback;
  }

  const cleaned = stripSlackMentionPrefix(input.messageText);
  const systemPrompt = [
    'You extract a structured issue or bug draft from a Slack message for Involute.',
    'Return ONLY a valid JSON object (no markdown fences, no commentary) with these keys:',
    '- isBug (boolean): true if reporting a defect, crash, error, or regression.',
    '- title (string, max 120 chars): concise, actionable title in the same language as the user.',
    '- description (string): clean Markdown summary preserving technical details, URLs, and context.',
    '- stepsToReproduce (string | null): required if isBug is true, otherwise null.',
    '- priority (1 | 2 | 3 | 4 | null): 1=Urgent, 2=High, 3=Medium, 4=Low.',
    '- teamKey (string | null): pick ONLY from allowed teams.',
    '- parentIdentifier (string | null): pick ONLY from allowed parents if clearly relevant.',
    '- labelNames (string[]): pick ONLY from allowed labels if clearly relevant. Type labels (Bug, Feature, Improvement, Research, Incident) are mutually exclusive — pick AT MOST ONE Type label (and omit Type labels when isBug is true, since Bug is added automatically).',
  ].join('\n');

  const userPayload = {
    message: cleaned,
    threadContext: input.threadTranscript?.slice(0, 3000) ?? null,
    attachments: input.attachmentNames ?? [],
    allowedTeams: input.teams.map((t) => ({ key: t.key, name: t.name })),
    allowedParents: input.parents.slice(0, 40).map((p) => ({
      identifier: p.identifier,
      kind: p.kind,
      title: p.title,
    })),
    allowedLabels: input.labels.slice(0, 40).map((l) => l.name),
  };

  try {
    const rawContent = await callSlackLlm(
      llmConfig,
      systemPrompt,
      JSON.stringify(userPayload),
      fetcher,
    );
    if (!rawContent) return fallback;

    const jsonText = rawContent.replace(/^```json\s*/i, '').replace(/```$/, '').trim();
    const parsed = JSON.parse(jsonText) as {
      isBug?: unknown;
      title?: unknown;
      description?: unknown;
      stepsToReproduce?: unknown;
      priority?: unknown;
      teamKey?: unknown;
      parentIdentifier?: unknown;
      labelNames?: unknown;
    };

    const isBug = typeof parsed.isBug === 'boolean' ? parsed.isBug : fallback.isBug;
    const title =
      typeof parsed.title === 'string' && parsed.title.trim()
        ? parsed.title.trim().slice(0, 140)
        : fallback.title;
    const description =
      typeof parsed.description === 'string' && parsed.description.trim()
        ? parsed.description.trim()
        : fallback.description;
    const priority = clampPriority(parsed.priority) ?? (isBug ? fallback.priority ?? 2 : null);
    const stepsToReproduce = isBug
      ? typeof parsed.stepsToReproduce === 'string' && parsed.stepsToReproduce.trim()
        ? parsed.stepsToReproduce.trim()
        : fallback.stepsToReproduce ?? cleaned
      : null;

    const requestedParent =
      typeof parsed.parentIdentifier === 'string'
        ? input.parents.find(
            (p) => p.identifier.toUpperCase() === parsed.parentIdentifier!.toString().toUpperCase(),
          )
        : undefined;
    const requestedTeam = requestedParent
      ? input.teams.find((t) => t.id === requestedParent.teamId)
      : typeof parsed.teamKey === 'string'
        ? input.teams.find((t) => t.key.toUpperCase() === parsed.teamKey!.toString().toUpperCase())
        : undefined;
    const finalTeam = requestedTeam ?? input.teams.find((t) => t.id === fallback.teamId) ?? input.teams[0]!;
    const finalParent =
      requestedParent && requestedParent.teamId === finalTeam.id ? requestedParent : null;

    const requestedLabelNames = Array.isArray(parsed.labelNames)
      ? parsed.labelNames.filter((n): n is string => typeof n === 'string').map((n) => n.toLowerCase())
      : [];
    const labelsByLower = new Map(input.labels.map((l) => [l.name.toLowerCase(), l] as const));
    const orderedMatches: Array<{ id: string; name: string }> = [];
    const seenIds = new Set<string>();
    for (const name of requestedLabelNames) {
      const match = labelsByLower.get(name);
      if (match && !seenIds.has(match.id)) {
        seenIds.add(match.id);
        orderedMatches.push(match);
      }
    }
    const matchedLabels = normalizeExtractedLabels(orderedMatches, isBug);

    return {
      isBug,
      title,
      description,
      stepsToReproduce,
      priority,
      teamId: finalTeam.id,
      teamKey: finalTeam.key,
      parentId: finalParent?.id ?? null,
      parentIdentifier: finalParent?.identifier ?? null,
      labelIds: matchedLabels.map((l) => l.id),
      labelNames: matchedLabels.map((l) => l.name),
      source: 'llm',
    };
  } catch {
    return fallback;
  }
}
