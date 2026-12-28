import type { SlackFetcher } from './client.js';

export type SlackLlmWire = 'openai' | 'anthropic';
export type SlackLlmAuth = 'bearer' | 'x-api-key';

export interface SlackLlmPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  wire: SlackLlmWire;
  auth: SlackLlmAuth;
  keyEnv: string;
}

/**
 * Provider presets aligned with LumenBox's provider catalog so operators can
 * configure Slack extraction with a preset name (e.g. `minimax`, `deepseek`,
 * `anthropic`, `openai`, `openrouter`, `siliconflow`) or a `custom` endpoint.
 */
export const SLACK_LLM_PRESETS: Record<string, SlackLlmPreset> = {
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-haiku-4-5',
    wire: 'anthropic',
    auth: 'x-api-key',
    keyEnv: 'ANTHROPIC_API_KEY',
  },
  minimax: {
    id: 'minimax',
    label: 'MiniMax (China)',
    baseUrl: 'https://api.minimaxi.com/anthropic',
    model: 'MiniMax-M3',
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'MINIMAX_CODE_CN_API_KEY',
  },
  'minimax-global': {
    id: 'minimax-global',
    label: 'MiniMax (global)',
    baseUrl: 'https://api.minimax.io/anthropic',
    model: 'MiniMax-M3',
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'MINIMAX_CODE_CN_API_KEY',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/anthropic',
    model: 'deepseek-chat',
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'DEEPSEEK_API_KEY',
  },
  kimi: {
    id: 'kimi',
    label: 'Kimi (China)',
    baseUrl: 'https://api.moonshot.cn/anthropic',
    model: 'kimi-k2-turbo-preview',
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'MOONSHOT_API_KEY',
  },
  'kimi-global': {
    id: 'kimi-global',
    label: 'Kimi (global)',
    baseUrl: 'https://api.moonshot.ai/anthropic',
    model: 'kimi-k2-turbo-preview',
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'MOONSHOT_API_KEY',
  },
  glm: {
    id: 'glm',
    label: 'GLM (China)',
    baseUrl: 'https://open.bigmodel.cn/api/anthropic',
    model: 'glm-4.6',
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'ZHIPU_API_KEY',
  },
  'glm-global': {
    id: 'glm-global',
    label: 'GLM (global · Z.ai)',
    baseUrl: 'https://api.z.ai/api/anthropic',
    model: 'glm-4.6',
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'ZHIPU_API_KEY',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    wire: 'openai',
    auth: 'bearer',
    keyEnv: 'OPENAI_API_KEY',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    wire: 'openai',
    auth: 'bearer',
    keyEnv: 'OPENROUTER_API_KEY',
  },
  siliconflow: {
    id: 'siliconflow',
    label: 'SiliconFlow (China)',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'deepseek-ai/DeepSeek-V3.2-Exp',
    wire: 'openai',
    auth: 'bearer',
    keyEnv: 'SILICONFLOW_API_KEY',
  },
  'siliconflow-global': {
    id: 'siliconflow-global',
    label: 'SiliconFlow (global)',
    baseUrl: 'https://api.siliconflow.com/v1',
    model: 'deepseek-ai/DeepSeek-V3.2-Exp',
    wire: 'openai',
    auth: 'bearer',
    keyEnv: 'SILICONFLOW_API_KEY',
  },
};

export interface SlackLlmConfig {
  provider: string | null;
  baseUrl: string | null;
  apiKey: string | null;
  model: string;
  wire: SlackLlmWire;
  auth: SlackLlmAuth;
}

export function getSlackLlmConfig(env: NodeJS.ProcessEnv = process.env): SlackLlmConfig {
  const requestedProvider = env.SLACK_LLM_PROVIDER?.trim().toLowerCase() || null;
  const envBaseUrl = env.SLACK_LLM_BASE_URL?.trim().replace(/\/$/, '') || null;
  const envModel = env.SLACK_LLM_MODEL?.trim() || null;
  const envWireRaw = env.SLACK_LLM_WIRE?.trim().toLowerCase();
  const envAuthRaw = env.SLACK_LLM_AUTH?.trim().toLowerCase();

  const preset = requestedProvider ? SLACK_LLM_PRESETS[requestedProvider] : undefined;
  if (preset) {
    const apiKey = env.SLACK_LLM_API_KEY?.trim() || env[preset.keyEnv]?.trim() || null;
    const wire: SlackLlmWire =
      envWireRaw === 'openai' || envWireRaw === 'anthropic' ? envWireRaw : preset.wire;
    const auth: SlackLlmAuth =
      envAuthRaw === 'bearer' || envAuthRaw === 'x-api-key' ? envAuthRaw : preset.auth;
    return {
      provider: preset.id,
      baseUrl: envBaseUrl || preset.baseUrl,
      apiKey,
      model: envModel || preset.model,
      wire,
      auth,
    };
  }

  const wire: SlackLlmWire = envWireRaw === 'anthropic' ? 'anthropic' : 'openai';
  const auth: SlackLlmAuth = envAuthRaw === 'x-api-key' ? 'x-api-key' : 'bearer';
  return {
    provider: requestedProvider ?? (envBaseUrl ? 'custom' : null),
    baseUrl: envBaseUrl,
    apiKey: env.SLACK_LLM_API_KEY?.trim() || null,
    model: envModel || 'gpt-4o-mini',
    wire,
    auth,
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

  const matchedLabels = input.labels.filter((label) => {
    if (label.name.length < 2) return false;
    const re = new RegExp(`\\b${label.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    return re.test(cleaned);
  });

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

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  const authHeaders: Record<string, string> =
    llmConfig.auth === 'x-api-key'
      ? { 'x-api-key': llmConfig.apiKey }
      : { authorization: `Bearer ${llmConfig.apiKey}` };

  try {
    if (llmConfig.wire === 'anthropic') {
      const endpoint = llmConfig.baseUrl.endsWith('/v1')
        ? `${llmConfig.baseUrl}/messages`
        : `${llmConfig.baseUrl}/v1/messages`;
      const response = await fetcher(endpoint, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: llmConfig.model,
          max_tokens: 1024,
          temperature: 0.1,
          system: systemPrompt,
          messages: [{ role: 'user', content: userContent }],
        }),
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const data = (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const textBlock = data.content?.find((b) => b.type === 'text' && typeof b.text === 'string');
      return textBlock?.text?.trim() || null;
    }

    // OpenAI Chat Completions wire.
    const response = await fetcher(`${llmConfig.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: llmConfig.model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } finally {
    clearTimeout(timer);
  }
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
    '- labelNames (string[]): pick ONLY from allowed labels if clearly relevant.',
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
    const matchedLabels = input.labels.filter((l) => requestedLabelNames.includes(l.name.toLowerCase()));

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
      labelIds: matchedLabels.slice(0, 5).map((l) => l.id),
      labelNames: matchedLabels.slice(0, 5).map((l) => l.name),
      source: 'llm',
    };
  } catch {
    return fallback;
  }
}
