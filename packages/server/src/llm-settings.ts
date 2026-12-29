import type { PrismaClient } from '@prisma/client';

import { TokenBucketRateLimiter } from './rate-limit.js';
import { hasSecretKey, openSecret, sealSecret } from './secret-box.js';

export type LlmWire = 'openai' | 'anthropic';
export type LlmAuth = 'bearer' | 'x-api-key';
export type LlmKeySource = 'DATABASE' | 'ENV' | 'NONE';

export type LlmFetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface LlmProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  suggestedModels: string[];
  wire: LlmWire;
  auth: LlmAuth;
  keyEnv: string;
}

export interface EffectiveLlmConfig {
  enabled: boolean;
  provider: string | null;
  baseUrl: string | null;
  apiKey: string | null;
  model: string;
  wire: LlmWire;
  auth: LlmAuth;
  keySource: LlmKeySource;
}

export interface LlmProviderSettingsView {
  enabled: boolean;
  provider: string;
  model: string | null;
  baseUrl: string | null;
  wire: LlmWire;
  auth: LlmAuth;
  effectiveModel: string;
  effectiveBaseUrl: string | null;
  hasSavedKey: boolean;
  hasEnvKey: boolean;
  keySource: LlmKeySource;
  secretKeyConfigured: boolean;
  configured: boolean;
  updatedAt: string | null;
  presets: LlmProviderPreset[];
}

export interface LlmProviderSettingsInput {
  enabled?: boolean | null;
  provider?: string | null;
  model?: string | null;
  baseUrl?: string | null;
  wire?: string | null;
  auth?: string | null;
  apiKey?: string | null;
  clearApiKey?: boolean | null;
}

export interface LlmProviderTestInput {
  provider?: string | null;
  model?: string | null;
  baseUrl?: string | null;
  wire?: string | null;
  auth?: string | null;
  apiKey?: string | null;
}

export interface LlmProviderTestResult {
  ok: boolean;
  latencyMs: number | null;
  model: string | null;
  message: string;
}

export const LLM_SETTINGS_ID = 'workspace';

/**
 * Provider presets aligned with LumenBox's provider catalog so operators can
 * configure Involute's workspace LLM in Settings -> AI / LLM or via env vars.
 */
export interface LlmProviderModelsResult {
  ok: boolean;
  source: 'live' | 'catalog' | 'preset';
  models: string[];
  message: string;
}

export const LLM_PROVIDER_PRESETS: Record<string, LlmProviderPreset> = {
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-opus-5',
    suggestedModels: ['claude-opus-5', 'claude-sonnet-5', 'claude-opus-4-6', 'claude-haiku-4-5'],
    wire: 'anthropic',
    auth: 'x-api-key',
    keyEnv: 'ANTHROPIC_API_KEY',
  },
  minimax: {
    id: 'minimax',
    label: 'MiniMax (China)',
    baseUrl: 'https://api.minimaxi.com/anthropic',
    model: 'MiniMax-M3',
    suggestedModels: ['MiniMax-M3.1-Flash-Preview', 'MiniMax-M3', 'MiniMax-M2'],
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'MINIMAX_CODE_CN_API_KEY',
  },
  'minimax-global': {
    id: 'minimax-global',
    label: 'MiniMax (global)',
    baseUrl: 'https://api.minimax.io/anthropic',
    model: 'MiniMax-M3',
    suggestedModels: ['MiniMax-M3.1-Flash-Preview', 'MiniMax-M3', 'MiniMax-M2'],
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'MINIMAX_CODE_CN_API_KEY',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/anthropic',
    model: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'DEEPSEEK_API_KEY',
  },
  kimi: {
    id: 'kimi',
    label: 'Kimi (China)',
    baseUrl: 'https://api.moonshot.cn/anthropic',
    model: 'kimi-k2-turbo-preview',
    suggestedModels: ['kimi-k2-turbo-preview', 'kimi-k2-0905-preview'],
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'MOONSHOT_API_KEY',
  },
  'kimi-global': {
    id: 'kimi-global',
    label: 'Kimi (global)',
    baseUrl: 'https://api.moonshot.ai/anthropic',
    model: 'kimi-k2-turbo-preview',
    suggestedModels: ['kimi-k2-turbo-preview', 'kimi-k2-0905-preview'],
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'MOONSHOT_API_KEY',
  },
  glm: {
    id: 'glm',
    label: 'GLM (China)',
    baseUrl: 'https://open.bigmodel.cn/api/anthropic',
    model: 'glm-4.6',
    suggestedModels: ['glm-4.6', 'glm-4.5-air'],
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'ZHIPU_API_KEY',
  },
  'glm-global': {
    id: 'glm-global',
    label: 'GLM (global · Z.ai)',
    baseUrl: 'https://api.z.ai/api/anthropic',
    model: 'glm-4.6',
    suggestedModels: ['glm-4.6', 'glm-4.5-air'],
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'ZHIPU_API_KEY',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-5.1',
    suggestedModels: ['gpt-5.1', 'gpt-5.1-mini', 'gpt-4.1', 'gpt-4o'],
    wire: 'openai',
    auth: 'bearer',
    keyEnv: 'OPENAI_API_KEY',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-5.1',
    suggestedModels: [
      'openai/gpt-5.1',
      'anthropic/claude-sonnet-4.5',
      'deepseek/deepseek-chat',
      'qwen/qwen3-coder',
      'xiaomi/mimo-7b',
    ],
    wire: 'openai',
    auth: 'bearer',
    keyEnv: 'OPENROUTER_API_KEY',
  },
  siliconflow: {
    id: 'siliconflow',
    label: 'SiliconFlow (China)',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'deepseek-ai/DeepSeek-V3.2-Exp',
    suggestedModels: [
      'deepseek-ai/DeepSeek-V3.2-Exp',
      'Qwen/Qwen3-Coder-480B-A35B-Instruct',
      'zai-org/GLM-4.6',
      'moonshotai/Kimi-K2-Instruct',
      'XiaomiMiMo/MiMo-7B-RL',
    ],
    wire: 'openai',
    auth: 'bearer',
    keyEnv: 'SILICONFLOW_API_KEY',
  },
  'siliconflow-global': {
    id: 'siliconflow-global',
    label: 'SiliconFlow (global)',
    baseUrl: 'https://api.siliconflow.com/v1',
    model: 'deepseek-ai/DeepSeek-V3.2-Exp',
    suggestedModels: [
      'deepseek-ai/DeepSeek-V3.2-Exp',
      'Qwen/Qwen3-Coder-480B-A35B-Instruct',
      'zai-org/GLM-4.6',
    ],
    wire: 'openai',
    auth: 'bearer',
    keyEnv: 'SILICONFLOW_API_KEY',
  },
};

export const LLM_PROVIDER_PRESET_LIST: LlmProviderPreset[] = Object.values(LLM_PROVIDER_PRESETS);

const BLOCKED_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '[::1]',
  '169.254.169.254',
  'metadata.google.internal',
]);

function isBlockedPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(lower) || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return true;
  }
  if (/^10\./.test(lower) || /^192\.168\./.test(lower) || /^169\.254\./.test(lower)) {
    return true;
  }
  const m172 = /^172\.(\d+)\./.exec(lower);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function validateLlmBaseUrl(raw: string, env: NodeJS.ProcessEnv = process.env): string {
  const trimmed = raw.trim().replace(/\/$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Base URL must be a valid https:// URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Base URL must start with https://.');
  }
  const allowPrivate = env.INVOLUTE_ALLOW_PRIVATE_LLM_URL === 'true';
  if (!allowPrivate) {
    if (parsed.protocol !== 'https:') {
      throw new Error('Base URL must use https://.');
    }
    if (isBlockedPrivateHost(parsed.hostname)) {
      throw new Error('Base URL cannot point to a private, loopback, or metadata network address.');
    }
  }
  return trimmed;
}

export function normalizeProviderName(raw: string | null | undefined): string {
  const value = raw?.trim().toLowerCase() ?? '';
  if (!value) return 'anthropic';
  if (value === 'custom' || value in LLM_PROVIDER_PRESETS) return value;
  throw new Error(`Unknown LLM provider "${raw}".`);
}

function normalizeWire(raw: string | null | undefined, fallback: LlmWire): LlmWire {
  const value = raw?.trim().toLowerCase();
  if (!value) return fallback;
  if (value === 'openai' || value === 'anthropic') return value;
  throw new Error('Protocol wire must be "anthropic" or "openai".');
}

function normalizeAuth(raw: string | null | undefined, fallback: LlmAuth): LlmAuth {
  const value = raw?.trim().toLowerCase();
  if (!value) return fallback;
  if (value === 'bearer' || value === 'x-api-key') return value;
  throw new Error('Auth header mode must be "bearer" or "x-api-key".');
}

export function resolveEnvLlmConfig(env: NodeJS.ProcessEnv = process.env): EffectiveLlmConfig {
  const requestedProvider = env.SLACK_LLM_PROVIDER?.trim().toLowerCase() || null;
  const envBaseUrl = env.SLACK_LLM_BASE_URL?.trim().replace(/\/$/, '') || null;
  const envModel = env.SLACK_LLM_MODEL?.trim() || null;
  const envWireRaw = env.SLACK_LLM_WIRE?.trim().toLowerCase();
  const envAuthRaw = env.SLACK_LLM_AUTH?.trim().toLowerCase();

  const preset = requestedProvider ? LLM_PROVIDER_PRESETS[requestedProvider] : undefined;
  if (preset) {
    const apiKey = env.SLACK_LLM_API_KEY?.trim() || env[preset.keyEnv]?.trim() || null;
    const wire: LlmWire =
      envWireRaw === 'openai' || envWireRaw === 'anthropic' ? envWireRaw : preset.wire;
    const auth: LlmAuth =
      envAuthRaw === 'bearer' || envAuthRaw === 'x-api-key' ? envAuthRaw : preset.auth;
    return {
      enabled: true,
      provider: preset.id,
      baseUrl: envBaseUrl || preset.baseUrl,
      apiKey,
      model: envModel || preset.model,
      wire,
      auth,
      keySource: apiKey ? 'ENV' : 'NONE',
    };
  }

  const wire: LlmWire = envWireRaw === 'anthropic' ? 'anthropic' : 'openai';
  const auth: LlmAuth = envAuthRaw === 'x-api-key' ? 'x-api-key' : 'bearer';
  const apiKey = env.SLACK_LLM_API_KEY?.trim() || null;
  return {
    enabled: true,
    provider: requestedProvider ?? (envBaseUrl ? 'custom' : null),
    baseUrl: envBaseUrl,
    apiKey,
    model: envModel || 'gpt-5.1',
    wire,
    auth,
    keySource: apiKey ? 'ENV' : 'NONE',
  };
}

function envKeyForProvider(providerId: string, env: NodeJS.ProcessEnv): string | null {
  const explicit = env.SLACK_LLM_API_KEY?.trim();
  if (explicit) return explicit;
  const preset = LLM_PROVIDER_PRESETS[providerId];
  if (preset) {
    const vendor = env[preset.keyEnv]?.trim();
    if (vendor) return vendor;
  }
  return null;
}

export async function resolveEffectiveLlmConfig(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
  options: { retryReadFailures?: boolean } = {},
): Promise<EffectiveLlmConfig> {
  const row = await prisma.llmProviderSettings
    .findUnique({ where: { id: LLM_SETTINGS_ID } })
    .catch((error) => {
      if (options.retryReadFailures) throw error;
      return null;
    });

  if (!row) {
    return resolveEnvLlmConfig(env);
  }

  const providerId = row.provider?.trim().toLowerCase() || 'anthropic';
  const preset = LLM_PROVIDER_PRESETS[providerId];
  const defaultWire: LlmWire = preset?.wire ?? 'openai';
  const defaultAuth: LlmAuth = preset?.auth ?? 'bearer';
  const wire = normalizeWire(row.wire, defaultWire);
  const auth = normalizeAuth(row.auth, defaultAuth);
  const baseUrl = row.baseUrl?.trim().replace(/\/$/, '') || preset?.baseUrl || null;
  const model = row.model?.trim() || preset?.model || 'gpt-5.1';

  let savedKey: string | null = null;
  if (row.apiKeyEncrypted) {
    try {
      savedKey = openSecret(row.apiKeyEncrypted, env);
    } catch {
      savedKey = null;
    }
  }
  const fallbackEnvKey = envKeyForProvider(providerId, env);
  const apiKey = savedKey || fallbackEnvKey;
  const keySource: LlmKeySource = savedKey ? 'DATABASE' : fallbackEnvKey ? 'ENV' : 'NONE';

  return {
    enabled: row.enabled,
    provider: providerId,
    baseUrl,
    apiKey,
    model,
    wire,
    auth,
    keySource,
  };
}

export async function loadLlmProviderSettingsView(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LlmProviderSettingsView> {
  const row = await prisma.llmProviderSettings.findUnique({ where: { id: LLM_SETTINGS_ID } });
  const envFallback = resolveEnvLlmConfig(env);

  const providerId = row?.provider?.trim().toLowerCase() || envFallback.provider || 'anthropic';
  const preset = LLM_PROVIDER_PRESETS[providerId];
  const wire = normalizeWire(row?.wire ?? (row ? null : envFallback.wire), preset?.wire ?? 'openai');
  const auth = normalizeAuth(row?.auth ?? (row ? null : envFallback.auth), preset?.auth ?? 'bearer');
  const savedBaseUrl = row?.baseUrl?.trim().replace(/\/$/, '') || null;
  const savedModel = row?.model?.trim() || null;
  const effectiveBaseUrl = savedBaseUrl || preset?.baseUrl || envFallback.baseUrl || null;
  const effectiveModel = savedModel || preset?.model || envFallback.model || 'gpt-5.1';
  const hasSavedKey = Boolean(row?.apiKeyEncrypted);
  const hasEnvKey = Boolean(envKeyForProvider(providerId, env));
  const keySource: LlmKeySource = hasSavedKey ? 'DATABASE' : hasEnvKey ? 'ENV' : 'NONE';
  const enabled = row ? row.enabled : true;

  return {
    enabled,
    provider: providerId,
    model: savedModel,
    baseUrl: savedBaseUrl,
    wire,
    auth,
    effectiveModel,
    effectiveBaseUrl,
    hasSavedKey,
    hasEnvKey,
    keySource,
    secretKeyConfigured: hasSecretKey(env),
    configured: Boolean(enabled && effectiveBaseUrl && (hasSavedKey || hasEnvKey)),
    updatedAt: row ? row.updatedAt.toISOString() : null,
    presets: LLM_PROVIDER_PRESET_LIST,
  };
}

export async function saveLlmProviderSettings(
  prisma: PrismaClient,
  input: LlmProviderSettingsInput,
  updatedById: string | null,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LlmProviderSettingsView> {
  const existing = await prisma.llmProviderSettings.findUnique({ where: { id: LLM_SETTINGS_ID } });
  const providerId = normalizeProviderName(input.provider ?? existing?.provider);
  const preset = LLM_PROVIDER_PRESETS[providerId];

  const rawBaseUrl = input.baseUrl === undefined ? existing?.baseUrl ?? null : input.baseUrl?.trim() || null;
  let validatedBaseUrl: string | null = null;
  if (rawBaseUrl) {
    validatedBaseUrl = validateLlmBaseUrl(rawBaseUrl, env);
  } else if (providerId === 'custom') {
    throw new Error('Custom provider requires an https:// Base URL.');
  }

  const model = input.model === undefined ? existing?.model ?? null : input.model?.trim() || null;
  const wire = normalizeWire(input.wire ?? existing?.wire, preset?.wire ?? 'openai');
  const auth = normalizeAuth(input.auth ?? existing?.auth, preset?.auth ?? 'bearer');
  const enabled = input.enabled ?? existing?.enabled ?? true;

  let apiKeyEncrypted = existing?.apiKeyEncrypted ?? null;
  const trimmedKey = input.apiKey?.trim() ?? '';
  if (input.clearApiKey) {
    apiKeyEncrypted = null;
  } else if (trimmedKey) {
    apiKeyEncrypted = sealSecret(trimmedKey, env);
  }

  await prisma.llmProviderSettings.upsert({
    where: { id: LLM_SETTINGS_ID },
    create: {
      id: LLM_SETTINGS_ID,
      provider: providerId,
      model,
      baseUrl: validatedBaseUrl,
      wire,
      auth,
      apiKeyEncrypted,
      enabled,
      updatedById,
    },
    update: {
      provider: providerId,
      model,
      baseUrl: validatedBaseUrl,
      wire,
      auth,
      apiKeyEncrypted,
      enabled,
      updatedById,
    },
  });

  return loadLlmProviderSettingsView(prisma, env);
}

// Strict per-caller rate limiters so LLM endpoints cannot be spammed or drained.
const testRateLimiter = new TokenBucketRateLimiter({ enabled: true, burst: 5, refillPerMinute: 10 });
const modelsRateLimiter = new TokenBucketRateLimiter({ enabled: true, burst: 10, refillPerMinute: 20 });
const extractUserRateLimiter = new TokenBucketRateLimiter({ enabled: true, burst: 5, refillPerMinute: 10 });
const extractWorkspaceRateLimiter = new TokenBucketRateLimiter({ enabled: true, burst: 20, refillPerMinute: 30 });

export function checkLlmTestRateLimit(actorKey: string): { allowed: boolean; retryAfterSeconds: number } {
  const decision = testRateLimiter.take(`llm-test:${actorKey}`);
  return { allowed: decision.allowed, retryAfterSeconds: decision.retryAfterSeconds };
}

export function checkLlmModelsRateLimit(actorKey: string): { allowed: boolean; retryAfterSeconds: number } {
  const decision = modelsRateLimiter.take(`llm-models:${actorKey}`);
  return { allowed: decision.allowed, retryAfterSeconds: decision.retryAfterSeconds };
}

export function checkLlmExtractRateLimit(
  userId: string,
  workspaceKey: string,
): { allowed: boolean; retryAfterSeconds: number } {
  const userDecision = extractUserRateLimiter.take(`llm-extract-user:${userId}`);
  if (!userDecision.allowed) {
    return { allowed: false, retryAfterSeconds: userDecision.retryAfterSeconds };
  }
  const wsDecision = extractWorkspaceRateLimiter.take(`llm-extract-ws:${workspaceKey}`);
  if (!wsDecision.allowed) {
    return { allowed: false, retryAfterSeconds: wsDecision.retryAfterSeconds };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function resetLlmRateLimitersForTests(): void {
  testRateLimiter.setLimits({ burst: 5, refillPerMinute: 10 });
  modelsRateLimiter.setLimits({ burst: 10, refillPerMinute: 20 });
  extractUserRateLimiter.setLimits({ burst: 5, refillPerMinute: 10 });
  extractWorkspaceRateLimiter.setLimits({ burst: 20, refillPerMinute: 30 });
}

function buildModelsEndpointUrl(baseUrl: string, wire: LlmWire): string {
  if (wire === 'anthropic') {
    if (baseUrl.endsWith('/v1/messages')) {
      return `${baseUrl.slice(0, -'/v1/messages'.length)}/v1/models`;
    }
    if (baseUrl.endsWith('/v1')) {
      return `${baseUrl}/models`;
    }
    return `${baseUrl}/v1/models`;
  }
  if (baseUrl.endsWith('/chat/completions')) {
    return `${baseUrl.slice(0, -'/chat/completions'.length)}/models`;
  }
  return `${baseUrl}/models`;
}

function parseModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as { data?: unknown; models?: unknown };
  const list = Array.isArray(obj.data)
    ? obj.data
    : Array.isArray(obj.models)
      ? obj.models
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const raw = (item as { id?: unknown; name?: unknown }).id ?? (item as { name?: unknown }).name;
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 200) break;
  }
  return out;
}

const MODELS_DEV_URL = 'https://models.dev/api.json';
const MODELS_DEV_TTL_MS = 10 * 60 * 1000;

const MODELS_DEV_PROVIDER_MAP: Record<string, string> = {
  anthropic: 'anthropic',
  minimax: 'minimax-cn',
  'minimax-global': 'minimax',
  deepseek: 'deepseek',
  kimi: 'moonshotai-cn',
  'kimi-global': 'moonshotai',
  glm: 'zhipuai',
  'glm-global': 'zai',
  openai: 'openai',
  openrouter: 'openrouter',
  siliconflow: 'siliconflow-cn',
  'siliconflow-global': 'siliconflow',
};

let publicCatalogCache: { fetchedAt: number; data: Record<string, { models?: Record<string, { id?: string; release_date?: string }> }> } | null = null;

export function resetPublicModelCatalogCacheForTests(): void {
  publicCatalogCache = null;
}

async function fetchPublicCatalogModels(
  providerId: string,
  fetcher: LlmFetcher,
): Promise<string[] | null> {
  const catalogKey = MODELS_DEV_PROVIDER_MAP[providerId];
  if (!catalogKey) return null;

  let catalog =
    publicCatalogCache && Date.now() - publicCatalogCache.fetchedAt < MODELS_DEV_TTL_MS
      ? publicCatalogCache.data
      : null;

  if (!catalog) {
    try {
      const response = await fetcher(MODELS_DEV_URL, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) return null;
      const json = (await response.json().catch(() => null)) as Record<
        string,
        { models?: Record<string, { id?: string; release_date?: string }> }
      > | null;
      if (!json || typeof json !== 'object') return null;
      catalog = json;
      publicCatalogCache = { fetchedAt: Date.now(), data: catalog };
    } catch {
      return null;
    }
  }

  const entry = catalog[catalogKey] ?? catalog[catalogKey.replace(/-cn$/, '')];
  const modelsObj = entry?.models;
  if (!modelsObj || typeof modelsObj !== 'object') return null;

  const sorted = Object.values(modelsObj)
    .filter((m): m is { id: string; release_date?: string } => typeof m?.id === 'string' && m.id.trim().length > 0)
    .sort((a, b) => String(b.release_date ?? '').localeCompare(String(a.release_date ?? '')));

  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of sorted) {
    const id = m.id.trim();
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
      if (out.length >= 200) break;
    }
  }
  return out.length > 0 ? out : null;
}

/**
 * Fetches model IDs for the selected provider:
 * 1. When an API key is available (or OpenRouter's public `/models` endpoint is selected),
 *    queries the provider's own `/models` (or `/v1/models`) endpoint directly.
 * 2. When no API key is entered yet or the vendor endpoint does not expose `/models`,
 *    falls back to the live public model catalog (`models.dev`) for all preset providers.
 * 3. Falls back to built-in preset suggestions if neither live source is reachable.
 */
export async function fetchLlmProviderModels(
  prisma: PrismaClient,
  input: LlmProviderTestInput,
  actorKey: string,
  env: NodeJS.ProcessEnv = process.env,
  fetcher: LlmFetcher = fetch,
): Promise<LlmProviderModelsResult> {
  const rate = checkLlmModelsRateLimit(actorKey);
  const effective = await resolveEffectiveLlmConfig(prisma, env);
  const providerId = normalizeProviderName(input.provider ?? effective.provider);
  const preset = LLM_PROVIDER_PRESETS[providerId];
  const fallbackModels = preset ? [...preset.suggestedModels] : [];

  if (!rate.allowed) {
    return {
      ok: false,
      source: 'preset',
      models: fallbackModels,
      message: `Too many model refresh requests. Try again in ${rate.retryAfterSeconds}s.`,
    };
  }

  const rawBaseUrl = input.baseUrl?.trim() || preset?.baseUrl || effective.baseUrl || '';
  if (!rawBaseUrl) {
    return {
      ok: false,
      source: 'preset',
      models: fallbackModels,
      message: 'Enter a Base URL for the custom provider before refreshing models.',
    };
  }

  let baseUrl: string;
  try {
    baseUrl = validateLlmBaseUrl(rawBaseUrl, env);
  } catch (error) {
    return {
      ok: false,
      source: 'preset',
      models: fallbackModels,
      message: error instanceof Error ? error.message : 'Invalid Base URL.',
    };
  }

  const wire = normalizeWire(input.wire, preset?.wire ?? effective.wire);
  const auth = normalizeAuth(input.auth, preset?.auth ?? effective.auth);

  const typedKey = input.apiKey?.trim() || '';
  const savedKeyForProvider =
    effective.provider === providerId || !effective.provider ? effective.apiKey : null;
  const apiKey = typedKey || savedKeyForProvider || envKeyForProvider(providerId, env);

  const canQueryDirectWithoutKey = providerId === 'openrouter' && !input.baseUrl?.trim();
  let directError: string | null = null;

  if (apiKey || canQueryDirectWithoutKey) {
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...(apiKey
        ? auth === 'x-api-key'
          ? { 'x-api-key': apiKey }
          : { authorization: `Bearer ${apiKey}` }
        : {}),
      ...(wire === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {}),
    };

    const url = buildModelsEndpointUrl(baseUrl, wire);
    try {
      const response = await fetcher(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) {
        const body = await response.json().catch(() => null);
        const liveModels = parseModelIds(body);
        if (liveModels.length > 0) {
          return {
            ok: true,
            source: 'live',
            models: liveModels,
            message: `Loaded ${liveModels.length} models from provider.`,
          };
        }
        directError = 'Provider returned an empty model list.';
      } else {
        const snippet = (await response.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 140);
        directError = snippet
          ? `Provider returned HTTP ${response.status}: ${snippet}`
          : `Provider returned HTTP ${response.status}.`;
      }
    } catch (error) {
      directError = error instanceof Error ? error.message : 'Could not reach provider model list.';
    }
  }

  // Tier 2: live public catalog (models.dev) so preset providers can always refresh
  // their latest models even before an API key is entered or when /models is not exposed.
  if (providerId in MODELS_DEV_PROVIDER_MAP) {
    const catalogModels = await fetchPublicCatalogModels(providerId, fetcher);
    if (catalogModels && catalogModels.length > 0) {
      return {
        ok: true,
        source: 'catalog',
        models: catalogModels,
        message: `Loaded ${catalogModels.length} models from public catalog.`,
      };
    }
  }

  if (!apiKey && !canQueryDirectWithoutKey) {
    return {
      ok: false,
      source: 'preset',
      models: fallbackModels,
      message: 'Enter or save an API key to fetch live models from this custom endpoint.',
    };
  }

  return {
    ok: false,
    source: 'preset',
    models: fallbackModels,
    message: directError
      ? `${directError} Showing built-in suggestions.`
      : 'Could not fetch live models. Showing built-in suggestions.',
  };
}

/**
 * One real round-trip connectivity probe (max_tokens: 16, 20s timeout), matching
 * LumenBox's `testProvider` so admins verify credentials before or after saving.
 */
export async function testLlmProviderConnection(
  prisma: PrismaClient,
  input: LlmProviderTestInput,
  actorKey: string,
  env: NodeJS.ProcessEnv = process.env,
  fetcher: LlmFetcher = fetch,
): Promise<LlmProviderTestResult> {
  const rate = checkLlmTestRateLimit(actorKey);
  if (!rate.allowed) {
    return {
      ok: false,
      latencyMs: null,
      model: null,
      message: `Too many connection tests. Try again in ${rate.retryAfterSeconds}s.`,
    };
  }

  const effective = await resolveEffectiveLlmConfig(prisma, env);
  const providerId = normalizeProviderName(input.provider ?? effective.provider);
  const preset = LLM_PROVIDER_PRESETS[providerId];
  const rawBaseUrl = input.baseUrl?.trim() || preset?.baseUrl || effective.baseUrl || '';
  if (!rawBaseUrl) {
    return {
      ok: false,
      latencyMs: null,
      model: null,
      message: 'Enter a Base URL for the custom provider before testing.',
    };
  }

  let baseUrl: string;
  try {
    baseUrl = validateLlmBaseUrl(rawBaseUrl, env);
  } catch (error) {
    return {
      ok: false,
      latencyMs: null,
      model: null,
      message: error instanceof Error ? error.message : 'Invalid Base URL.',
    };
  }

  const wire = normalizeWire(input.wire, preset?.wire ?? effective.wire);
  const auth = normalizeAuth(input.auth, preset?.auth ?? effective.auth);
  const model = input.model?.trim() || preset?.model || effective.model || 'gpt-5.1';

  const typedKey = input.apiKey?.trim() || '';
  const savedKeyForProvider =
    effective.provider === providerId || !effective.provider ? effective.apiKey : null;
  const apiKey = typedKey || savedKeyForProvider || envKeyForProvider(providerId, env);
  if (!apiKey) {
    return {
      ok: false,
      latencyMs: null,
      model,
      message: 'No API key provided or saved for this provider.',
    };
  }

  const started = Date.now();
  const res = await sendLlmTextRequest({
    baseUrl,
    apiKey,
    model,
    wire,
    auth,
    userContent: 'Reply with the single word: ok',
    maxTokens: 16,
    timeoutMs: 20_000,
    fetcher,
  });
  const latencyMs = Date.now() - started;
  if (!res.ok) {
    return {
      ok: false,
      latencyMs,
      model,
      message: res.errorMessage,
    };
  }
  return {
    ok: true,
    latencyMs,
    model: res.model,
    message: `Connected to ${res.model} in ${latencyMs} ms.`,
  };
}

export interface LlmTextRequestOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  wire: LlmWire;
  auth: LlmAuth;
  systemPrompt?: string;
  userContent: string;
  maxTokens: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  fetcher?: LlmFetcher;
}

export type LlmTextRequestResult =
  | { ok: true; text: string; model: string }
  | { ok: false; status: number | null; errorMessage: string };

function prefersMaxCompletionTokens(baseUrl: string, model: string): boolean {
  const lower = model.trim().toLowerCase();
  if (/^(?:openai\/)?(?:gpt-[5-9]|o[1-9])/.test(lower)) return true;
  try {
    return new URL(baseUrl).hostname.toLowerCase() === 'api.openai.com';
  } catch {
    return false;
  }
}

function buildResponsesEndpointUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/$/, '');
  if (trimmed.endsWith('/responses')) return trimmed;
  if (trimmed.endsWith('/chat/completions')) {
    return `${trimmed.slice(0, -'/chat/completions'.length)}/responses`;
  }
  return `${trimmed}/responses`;
}

function extractResponsesApiText(body: {
  output_text?: unknown;
  output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
}): string {
  if (typeof body.output_text === 'string' && body.output_text.trim()) {
    return body.output_text.trim();
  }
  return (body.output ?? [])
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? [])
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('\n')
    .trim();
}

/**
 * Shared single-turn LLM call used by both `testLlmProviderConnection` and Slack extraction.
 * Mirrors LumenBox's wire handling:
 * - Anthropic Messages API (`/v1/messages`, `anthropic-version: 2023-06-01`, `x-api-key` or `Bearer`).
 * - OpenAI Chat Completions (`/chat/completions`) with automatic `max_completion_tokens`
 *   support for GPT-5+/6+/o-series models and self-healing retry on 400 parameter mismatch.
 * - Automatic fallback to OpenAI Responses API (`/v1/responses`, matching LumenBox's
 *   `src/supervisor/openai.ts`) for models that only serve `/responses`.
 */
export async function sendLlmTextRequest(opts: LlmTextRequestOptions): Promise<LlmTextRequestResult> {
  const fetcher = opts.fetcher ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const baseUrl = opts.baseUrl.replace(/\/$/, '');
  const authHeaders: Record<string, string> =
    opts.auth === 'x-api-key'
      ? { 'x-api-key': opts.apiKey }
      : { authorization: `Bearer ${opts.apiKey}` };

  try {
    if (opts.wire === 'anthropic') {
      const endpoint = baseUrl.endsWith('/v1/messages')
        ? baseUrl
        : baseUrl.endsWith('/v1')
          ? `${baseUrl}/messages`
          : `${baseUrl}/v1/messages`;
      const response = await fetcher(endpoint, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: opts.model,
          max_tokens: opts.maxTokens,
          ...(opts.systemPrompt ? { system: opts.systemPrompt } : {}),
          messages: [{ role: 'user', content: opts.userContent }],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const raw = await response.text().catch(() => '');
        const snippet = raw.replace(/\s+/g, ' ').trim().slice(0, 220);
        return {
          ok: false,
          status: response.status,
          errorMessage: snippet
            ? `Provider returned HTTP ${response.status}: ${snippet}`
            : `Provider returned HTTP ${response.status}.`,
        };
      }
      const data = (await response.json().catch(() => ({}))) as {
        model?: string;
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = (data.content ?? [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text ?? '')
        .join('\n')
        .trim();
      const returnedModel = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : opts.model;
      return { ok: true, text, model: returnedModel };
    }

    // OpenAI wire: Chat Completions first, with max_completion_tokens + Responses API fallback.
    const chatEndpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
    const messages = [
      ...(opts.systemPrompt ? [{ role: 'system', content: opts.systemPrompt }] : []),
      { role: 'user', content: opts.userContent },
    ];

    const callChat = async (useCompletionTokens: boolean, includeJsonMode: boolean) => {
      const payload: Record<string, unknown> = {
        model: opts.model,
        ...(useCompletionTokens
          ? { max_completion_tokens: opts.maxTokens }
          : { max_tokens: opts.maxTokens }),
        ...(includeJsonMode ? { response_format: { type: 'json_object' } } : {}),
        messages,
      };
      return fetcher(chatEndpoint, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    };

    const callResponses = async (): Promise<LlmTextRequestResult> => {
      const responsesEndpoint = buildResponsesEndpointUrl(baseUrl);
      const response = await fetcher(responsesEndpoint, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: opts.model,
          ...(opts.systemPrompt ? { instructions: opts.systemPrompt } : {}),
          input: [{ role: 'user', content: opts.userContent }],
          max_output_tokens: opts.maxTokens,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const raw = await response.text().catch(() => '');
        const snippet = raw.replace(/\s+/g, ' ').trim().slice(0, 220);
        return {
          ok: false,
          status: response.status,
          errorMessage: snippet
            ? `Provider returned HTTP ${response.status}: ${snippet}`
            : `Provider returned HTTP ${response.status}.`,
        };
      }
      const data = (await response.json().catch(() => ({}))) as {
        model?: string;
        output_text?: string;
        output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
      };
      const returnedModel = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : opts.model;
      return { ok: true, text: extractResponsesApiText(data), model: returnedModel };
    };

    let useCompletionTokens = prefersMaxCompletionTokens(baseUrl, opts.model);
    let includeJsonMode = Boolean(opts.jsonMode);
    let response = await callChat(useCompletionTokens, includeJsonMode);

    if (!response.ok) {
      const firstBody = await response.text().catch(() => '');
      const lower = firstBody.toLowerCase();

      // Models served exclusively on OpenAI's Responses API (e.g. gpt-6.x / codex / pro).
      if (
        (response.status === 400 || response.status === 404) &&
        (lower.includes('v1/responses') || lower.includes('not a chat model') || lower.includes('responses api'))
      ) {
        return callResponses();
      }

      // Self-heal max_tokens <-> max_completion_tokens or unsupported response_format.
      let retried = false;
      if (response.status === 400 && !useCompletionTokens && lower.includes('max_completion_tokens')) {
        useCompletionTokens = true;
        retried = true;
      } else if (response.status === 400 && useCompletionTokens && lower.includes('max_completion_tokens') && lower.includes('max_tokens')) {
        useCompletionTokens = false;
        retried = true;
      }
      if (response.status === 400 && includeJsonMode && lower.includes('response_format')) {
        includeJsonMode = false;
        retried = true;
      }

      if (retried) {
        response = await callChat(useCompletionTokens, includeJsonMode);
        if (!response.ok) {
          const retryBody = await response.text().catch(() => '');
          const retryLower = retryBody.toLowerCase();
          if (
            (response.status === 400 || response.status === 404) &&
            (retryLower.includes('v1/responses') || retryLower.includes('not a chat model') || retryLower.includes('responses api'))
          ) {
            return callResponses();
          }
          const snippet = retryBody.replace(/\s+/g, ' ').trim().slice(0, 220);
          return {
            ok: false,
            status: response.status,
            errorMessage: snippet
              ? `Provider returned HTTP ${response.status}: ${snippet}`
              : `Provider returned HTTP ${response.status}.`,
          };
        }
      } else {
        const snippet = firstBody.replace(/\s+/g, ' ').trim().slice(0, 220);
        return {
          ok: false,
          status: response.status,
          errorMessage: snippet
            ? `Provider returned HTTP ${response.status}: ${snippet}`
            : `Provider returned HTTP ${response.status}.`,
        };
      }
    }

    const data = (await response.json().catch(() => ({}))) as {
      model?: string;
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim() ?? '';
    const returnedModel = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : opts.model;
    return { ok: true, text, model: returnedModel };
  } catch (error) {
    return {
      ok: false,
      status: null,
      errorMessage: error instanceof Error ? error.message : 'LLM request failed.',
    };
  }
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type LlmAgentMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string; isError?: boolean };

export interface LlmAgentTurnOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  wire: LlmWire;
  auth: LlmAuth;
  systemPrompt: string;
  messages: LlmAgentMessage[];
  tools: LlmToolDefinition[];
  maxTokens?: number;
  timeoutMs?: number;
  fetcher?: LlmFetcher;
}

export type LlmAgentTurnResult =
  | { ok: true; text: string; toolCalls: LlmToolCall[]; model: string }
  | { ok: false; status: number | null; errorMessage: string };

function safeParseToolArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Multi-turn tool-calling LLM turn supporting Anthropic Messages API,
 * OpenAI Chat Completions (with max_completion_tokens self-healing),
 * and OpenAI Responses API fallback.
 */
export async function sendLlmAgentTurn(opts: LlmAgentTurnOptions): Promise<LlmAgentTurnResult> {
  const fetcher = opts.fetcher ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 25_000;
  const maxTokens = opts.maxTokens ?? 1024;
  const baseUrl = opts.baseUrl.replace(/\/$/, '');
  const authHeaders: Record<string, string> =
    opts.auth === 'x-api-key'
      ? { 'x-api-key': opts.apiKey }
      : { authorization: `Bearer ${opts.apiKey}` };

  try {
    if (opts.wire === 'anthropic') {
      const endpoint = baseUrl.endsWith('/v1/messages')
        ? baseUrl
        : baseUrl.endsWith('/v1')
          ? `${baseUrl}/messages`
          : `${baseUrl}/v1/messages`;

      const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];
      let pendingToolResults: Array<Record<string, unknown>> = [];
      const flushToolResults = () => {
        if (pendingToolResults.length > 0) {
          anthropicMessages.push({ role: 'user', content: pendingToolResults });
          pendingToolResults = [];
        }
      };

      for (const msg of opts.messages) {
        if (msg.role === 'tool') {
          pendingToolResults.push({
            type: 'tool_result',
            tool_use_id: msg.toolCallId,
            content: msg.content,
            ...(msg.isError ? { is_error: true } : {}),
          });
          continue;
        }
        flushToolResults();
        if (msg.role === 'user') {
          anthropicMessages.push({ role: 'user', content: msg.content });
        } else {
          const blocks: Array<Record<string, unknown>> = [];
          if (msg.content.trim()) {
            blocks.push({ type: 'text', text: msg.content });
          }
          for (const tc of msg.toolCalls ?? []) {
            blocks.push({
              type: 'tool_use',
              id: tc.id,
              name: tc.name,
              input: tc.arguments,
            });
          }
          anthropicMessages.push({
            role: 'assistant',
            content: blocks.length > 0 ? blocks : msg.content,
          });
        }
      }
      flushToolResults();

      const response = await fetcher(endpoint, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: opts.model,
          max_tokens: maxTokens,
          system: opts.systemPrompt,
          tools: opts.tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.parameters,
          })),
          messages: anthropicMessages,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const raw = await response.text().catch(() => '');
        const snippet = raw.replace(/\s+/g, ' ').trim().slice(0, 220);
        return {
          ok: false,
          status: response.status,
          errorMessage: snippet
            ? `Provider returned HTTP ${response.status}: ${snippet}`
            : `Provider returned HTTP ${response.status}.`,
        };
      }

      const data = (await response.json().catch(() => ({}))) as {
        model?: string;
        content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: unknown }>;
      };
      const text = (data.content ?? [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text ?? '')
        .join('\n')
        .trim();
      const toolCalls: LlmToolCall[] = (data.content ?? [])
        .filter((b) => b.type === 'tool_use' && typeof b.name === 'string')
        .map((b, idx) => ({
          id: typeof b.id === 'string' && b.id ? b.id : `tool_${idx}`,
          name: b.name!,
          arguments: safeParseToolArgs(b.input),
        }));
      const returnedModel = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : opts.model;
      return { ok: true, text, toolCalls, model: returnedModel };
    }

    // OpenAI wire: Chat Completions with tool_calls + automatic Responses API fallback.
    const chatEndpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
    const openAiMessages: Array<Record<string, unknown>> = [
      { role: 'system', content: opts.systemPrompt },
    ];
    for (const msg of opts.messages) {
      if (msg.role === 'user') {
        openAiMessages.push({ role: 'user', content: msg.content });
      } else if (msg.role === 'assistant') {
        openAiMessages.push({
          role: 'assistant',
          content: msg.content || null,
          ...(msg.toolCalls && msg.toolCalls.length > 0
            ? {
                tool_calls: msg.toolCalls.map((tc) => ({
                  id: tc.id,
                  type: 'function',
                  function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
                })),
              }
            : {}),
        });
      } else {
        openAiMessages.push({
          role: 'tool',
          tool_call_id: msg.toolCallId,
          content: msg.content,
        });
      }
    }

    const openAiChatTools = opts.tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));

    const callChat = async (useCompletionTokens: boolean) =>
      fetcher(chatEndpoint, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: opts.model,
          ...(useCompletionTokens
            ? { max_completion_tokens: maxTokens }
            : { max_tokens: maxTokens }),
          tools: openAiChatTools,
          tool_choice: 'auto',
          messages: openAiMessages,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

    const callResponses = async (): Promise<LlmAgentTurnResult> => {
      const responsesEndpoint = buildResponsesEndpointUrl(baseUrl);
      const inputItems: Array<Record<string, unknown>> = [];
      for (const msg of opts.messages) {
        if (msg.role === 'user') {
          inputItems.push({ role: 'user', content: msg.content });
        } else if (msg.role === 'assistant') {
          if (msg.content.trim()) {
            inputItems.push({ role: 'assistant', content: msg.content });
          }
          for (const tc of msg.toolCalls ?? []) {
            inputItems.push({
              type: 'function_call',
              call_id: tc.id,
              name: tc.name,
              arguments: JSON.stringify(tc.arguments),
            });
          }
        } else {
          inputItems.push({
            type: 'function_call_output',
            call_id: msg.toolCallId,
            output: msg.content,
          });
        }
      }

      const response = await fetcher(responsesEndpoint, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: opts.model,
          instructions: opts.systemPrompt,
          input: inputItems,
          tools: opts.tools.map((t) => ({
            type: 'function',
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
          max_output_tokens: maxTokens,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const raw = await response.text().catch(() => '');
        const snippet = raw.replace(/\s+/g, ' ').trim().slice(0, 220);
        return {
          ok: false,
          status: response.status,
          errorMessage: snippet
            ? `Provider returned HTTP ${response.status}: ${snippet}`
            : `Provider returned HTTP ${response.status}.`,
        };
      }

      const data = (await response.json().catch(() => ({}))) as {
        model?: string;
        output_text?: string;
        output?: Array<{
          type?: string;
          call_id?: string;
          id?: string;
          name?: string;
          arguments?: unknown;
          content?: Array<{ type?: string; text?: string }>;
        }>;
      };
      const text = extractResponsesApiText(data);
      const toolCalls: LlmToolCall[] = (data.output ?? [])
        .filter((item) => item.type === 'function_call' && typeof item.name === 'string')
        .map((item, idx) => ({
          id:
            typeof item.call_id === 'string' && item.call_id
              ? item.call_id
              : typeof item.id === 'string' && item.id
                ? item.id
                : `call_${idx}`,
          name: item.name!,
          arguments: safeParseToolArgs(item.arguments),
        }));
      const returnedModel = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : opts.model;
      return { ok: true, text, toolCalls, model: returnedModel };
    };

    let useCompletionTokens = prefersMaxCompletionTokens(baseUrl, opts.model);
    let response = await callChat(useCompletionTokens);

    if (!response.ok) {
      const firstBody = await response.text().catch(() => '');
      const lower = firstBody.toLowerCase();
      if (
        (response.status === 400 || response.status === 404) &&
        (lower.includes('v1/responses') || lower.includes('not a chat model') || lower.includes('responses api'))
      ) {
        return callResponses();
      }
      let retried = false;
      if (response.status === 400 && !useCompletionTokens && lower.includes('max_completion_tokens')) {
        useCompletionTokens = true;
        retried = true;
      } else if (response.status === 400 && useCompletionTokens && lower.includes('max_completion_tokens') && lower.includes('max_tokens')) {
        useCompletionTokens = false;
        retried = true;
      }
      if (retried) {
        response = await callChat(useCompletionTokens);
        if (!response.ok) {
          const retryBody = await response.text().catch(() => '');
          const retryLower = retryBody.toLowerCase();
          if (
            (response.status === 400 || response.status === 404) &&
            (retryLower.includes('v1/responses') || retryLower.includes('not a chat model') || retryLower.includes('responses api'))
          ) {
            return callResponses();
          }
          const snippet = retryBody.replace(/\s+/g, ' ').trim().slice(0, 220);
          return {
            ok: false,
            status: response.status,
            errorMessage: snippet
              ? `Provider returned HTTP ${response.status}: ${snippet}`
              : `Provider returned HTTP ${response.status}.`,
          };
        }
      } else {
        const snippet = firstBody.replace(/\s+/g, ' ').trim().slice(0, 220);
        return {
          ok: false,
          status: response.status,
          errorMessage: snippet
            ? `Provider returned HTTP ${response.status}: ${snippet}`
            : `Provider returned HTTP ${response.status}.`,
        };
      }
    }

    const data = (await response.json().catch(() => ({}))) as {
      model?: string;
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id?: string;
            function?: { name?: string; arguments?: unknown };
          }>;
        };
      }>;
    };
    const msg = data.choices?.[0]?.message;
    const text = typeof msg?.content === 'string' ? msg.content.trim() : '';
    const toolCalls: LlmToolCall[] = (msg?.tool_calls ?? [])
      .filter((tc) => typeof tc.function?.name === 'string')
      .map((tc, idx) => ({
        id: typeof tc.id === 'string' && tc.id ? tc.id : `call_${idx}`,
        name: tc.function!.name!,
        arguments: safeParseToolArgs(tc.function!.arguments),
      }));
    const returnedModel = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : opts.model;
    return { ok: true, text, toolCalls, model: returnedModel };
  } catch (error) {
    return {
      ok: false,
      status: null,
      errorMessage: error instanceof Error ? error.message : 'LLM agent turn failed.',
    };
  }
}
