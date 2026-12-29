import { createYoga } from 'graphql-yoga';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LLM_PROVIDER_PRESETS,
  checkLlmExtractRateLimit,
  fetchLlmProviderModels,
  loadLlmProviderSettingsView,
  resetPublicModelCatalogCacheForTests,
  resolveEffectiveLlmConfig,
  saveLlmProviderSettings,
  testLlmProviderConnection,
  validateLlmBaseUrl,
} from './llm-settings.js';
import { createGraphQLSchema, type GraphQLContext } from './schema.js';
import { openSecret } from './secret-box.js';

const TEST_ENV: NodeJS.ProcessEnv = {
  INVOLUTE_SECRET_KEY: 'test-llm-secret-key-for-unit-tests-only',
};

function createFakePrisma() {
  let storedRow: Record<string, unknown> | null = null;
  return {
    getRow: () => storedRow,
    llmProviderSettings: {
      findUnique: vi.fn(async () => storedRow),
      upsert: vi.fn(async (args: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
        if (!storedRow) {
          storedRow = { ...args.create, updatedAt: new Date('2026-12-28T16:00:00.000Z') };
        } else {
          storedRow = { ...storedRow, ...args.update, updatedAt: new Date('2026-12-28T16:05:00.000Z') };
        }
        return storedRow;
      }),
    },
  } as unknown as Parameters<typeof saveLlmProviderSettings>[0] & { getRow: () => Record<string, unknown> | null };
}

describe('Workspace LLM provider settings & security', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetPublicModelCatalogCacheForTests();
  });

  it('seals API keys at rest and never returns plaintext in the settings view', async () => {
    const prisma = createFakePrisma();
    const saved = await saveLlmProviderSettings(
      prisma,
      {
        enabled: true,
        provider: 'minimax',
        model: 'MiniMax-M3',
        apiKey: 'sk-minimax-super-secret',
      },
      'admin-user-1',
      TEST_ENV,
    );

    expect(saved.provider).toBe('minimax');
    expect(saved.effectiveModel).toBe('MiniMax-M3');
    expect(saved.effectiveBaseUrl).toBe('https://api.minimaxi.com/anthropic');
    expect(saved.hasSavedKey).toBe(true);
    expect(saved.keySource).toBe('DATABASE');
    expect(saved.configured).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('sk-minimax-super-secret');

    // Stored ciphertext decrypts back to original key
    const rawRow = prisma.getRow();
    expect(typeof rawRow?.apiKeyEncrypted).toBe('string');
    expect(String(rawRow?.apiKeyEncrypted)).not.toContain('sk-minimax-super-secret');
    expect(openSecret(String(rawRow?.apiKeyEncrypted), TEST_ENV)).toBe('sk-minimax-super-secret');

    // Preserves saved key when updating model without passing apiKey
    const updated = await saveLlmProviderSettings(
      prisma,
      { provider: 'minimax', model: 'MiniMax-M2.5' },
      'admin-user-1',
      TEST_ENV,
    );
    expect(updated.hasSavedKey).toBe(true);
    expect(updated.effectiveModel).toBe('MiniMax-M2.5');

    // Effective runtime config decrypts DB key and respects enabled toggle
    const runtime = await resolveEffectiveLlmConfig(prisma, TEST_ENV);
    expect(runtime.apiKey).toBe('sk-minimax-super-secret');
    expect(runtime.keySource).toBe('DATABASE');
    expect(runtime.enabled).toBe(true);

    // Clearing the key removes it cleanly
    const cleared = await saveLlmProviderSettings(
      prisma,
      { clearApiKey: true },
      'admin-user-1',
      TEST_ENV,
    );
    expect(cleared.hasSavedKey).toBe(false);
    expect(cleared.keySource).toBe('NONE');
    expect(cleared.configured).toBe(false);
  });

  it('blocks private, loopback, metadata, and non-HTTPS Base URLs (SSRF protection)', () => {
    expect(() => validateLlmBaseUrl('http://169.254.169.254/latest/meta-data', TEST_ENV)).toThrow();
    expect(() => validateLlmBaseUrl('https://169.254.169.254/latest/meta-data', TEST_ENV)).toThrow();
    expect(() => validateLlmBaseUrl('http://127.0.0.1:8080/v1', TEST_ENV)).toThrow();
    expect(() => validateLlmBaseUrl('https://localhost:8080/v1', TEST_ENV)).toThrow();
    expect(() => validateLlmBaseUrl('https://10.0.0.5/v1', TEST_ENV)).toThrow();
    expect(() => validateLlmBaseUrl('http://api.openai.com/v1', TEST_ENV)).toThrow();
    expect(validateLlmBaseUrl('https://api.openai.com/v1/', TEST_ENV)).toBe('https://api.openai.com/v1');
  });

  it('runs a 16-token connectivity probe for both Anthropic and OpenAI wire formats', async () => {
    const prisma = createFakePrisma();
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const fakeFetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ model: 'MiniMax-M3', content: [{ type: 'text', text: 'ok' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const anthropicResult = await testLlmProviderConnection(
      prisma,
      { provider: 'minimax', apiKey: 'sk-draft-minimax' },
      'admin-probe-1',
      TEST_ENV,
      fakeFetch,
    );
    expect(anthropicResult.ok).toBe(true);
    expect(anthropicResult.model).toBe('MiniMax-M3');
    expect(calls[0]?.url).toBe('https://api.minimaxi.com/anthropic/v1/messages');
    expect(calls[0]?.headers.authorization).toBe('Bearer sk-draft-minimax');
    expect(calls[0]?.body.max_tokens).toBe(16);

    const openaiResult = await testLlmProviderConnection(
      prisma,
      { provider: 'openai', model: 'gpt-5.1', apiKey: 'sk-draft-openai' },
      'admin-probe-1',
      TEST_ENV,
      fakeFetch,
    );
    expect(openaiResult.ok).toBe(true);
    expect(calls[1]?.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(calls[1]?.headers.authorization).toBe('Bearer sk-draft-openai');
    expect(calls[1]?.body.max_completion_tokens).toBe(16);
    expect(calls[1]?.body.max_tokens).toBeUndefined();
    expect(calls[1]?.body.temperature).toBeUndefined();

    // Auto-retry max_tokens -> max_completion_tokens on custom OpenAI-compatible relay
    const retryCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const retryFetch = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      retryCalls.push({ url, body });
      if ('max_tokens' in body) {
        return new Response(
          JSON.stringify({
            error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ model: 'custom-reasoning-1', choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const retryRes = await testLlmProviderConnection(
      prisma,
      { provider: 'custom', baseUrl: 'https://relay.example.com/v1', wire: 'openai', auth: 'bearer', model: 'custom-reasoning-1', apiKey: 'sk-relay' },
      'admin-probe-retry',
      TEST_ENV,
      retryFetch,
    );
    expect(retryRes.ok).toBe(true);
    expect(retryCalls).toHaveLength(2);
    expect(retryCalls[0]?.body.max_tokens).toBe(16);
    expect(retryCalls[1]?.body.max_completion_tokens).toBe(16);

    // Auto-fallback to OpenAI Responses API (/v1/responses) for Responses-only models
    const responsesCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const responsesFetch = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      responsesCalls.push({ url, body });
      if (url.endsWith('/chat/completions')) {
        return new Response(
          JSON.stringify({ error: { message: 'This model is only supported in v1/responses and not in v1/chat/completions.' } }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ model: 'gpt-6.3-astra', output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const responsesRes = await testLlmProviderConnection(
      prisma,
      { provider: 'openai', model: 'gpt-6.3-astra', apiKey: 'sk-openai-6' },
      'admin-probe-responses',
      TEST_ENV,
      responsesFetch,
    );
    expect(responsesRes.ok).toBe(true);
    expect(responsesRes.model).toBe('gpt-6.3-astra');
    expect(responsesCalls[1]?.url).toBe('https://api.openai.com/v1/responses');
    expect(responsesCalls[1]?.body.max_output_tokens).toBe(16);
  });

  it('rate-limits repeated connection tests and extraction calls to prevent API abuse', async () => {
    const prisma = createFakePrisma();
    const fakeFetch = vi.fn(async () =>
      new Response(JSON.stringify({ model: 'gpt-4o-mini' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    // 5 tests allowed in burst, 6th refused before hitting fetch
    for (let i = 0; i < 5; i += 1) {
      const res = await testLlmProviderConnection(
        prisma,
        { provider: 'openai', apiKey: 'sk-test' },
        'spam-admin-actor',
        TEST_ENV,
        fakeFetch,
      );
      expect(res.ok).toBe(true);
    }
    const blocked = await testLlmProviderConnection(
      prisma,
      { provider: 'openai', apiKey: 'sk-test' },
      'spam-admin-actor',
      TEST_ENV,
      fakeFetch,
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.message).toMatch(/Too many connection tests/i);
    expect(fakeFetch).toHaveBeenCalledTimes(5);

    // Extraction rate limit: 5 per user burst, 6th blocked
    for (let i = 0; i < 5; i += 1) {
      expect(checkLlmExtractRateLimit('spam-user-1', 'T_WS_1').allowed).toBe(true);
    }
    expect(checkLlmExtractRateLimit('spam-user-1', 'T_WS_1').allowed).toBe(false);
  });

  it('enforces HUMAN ADMIN authorization on GraphQL LLM query, update, and test endpoints', async () => {
    const prisma = createFakePrisma();
    const involuteSchema = createGraphQLSchema(prisma);
    const runGql = async (query: string, viewer: GraphQLContext['viewer']) => {
      const yoga = createYoga({
        schema: involuteSchema,
        context: () => ({ prisma, viewer, isTrustedSystem: false }) as unknown as GraphQLContext,
      });
      const res = await yoga.fetch('http://localhost/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query }),
      });
      return (await res.json()) as { data?: Record<string, unknown>; errors?: Array<{ message: string }> };
    };

    const queryDoc = '{ llmProviderSettings { provider configured } }';
    const testDoc = 'mutation { llmProviderTest(input: { provider: "openai", apiKey: "sk-x" }) { success ok message } }';
    const modelsDoc = 'mutation { llmProviderModels(input: { provider: "openai", apiKey: "sk-x" }) { success ok source models message } }';
    const updateDoc = 'mutation { llmProviderSettingsUpdate(input: { provider: "openai" }) { success message } }';

    // 1. Unauthenticated caller refused
    const unauthQ = await runGql(queryDoc, null);
    expect(unauthQ.errors?.length).toBeGreaterThan(0);

    const unauthTest = await runGql(testDoc, null);
    expect(unauthTest.errors?.length).toBeGreaterThan(0);

    const unauthModels = await runGql(modelsDoc, null);
    expect(unauthModels.errors?.length).toBeGreaterThan(0);

    // 2. Non-admin MEMBER refused
    const memberViewer = { id: 'u-member', actorKind: 'HUMAN', globalRole: 'MEMBER' } as GraphQLContext['viewer'];
    const memberQ = await runGql(queryDoc, memberViewer);
    expect(memberQ.errors?.length).toBeGreaterThan(0);

    const memberUpdate = await runGql(updateDoc, memberViewer);
    expect(memberUpdate.errors?.length).toBeGreaterThan(0);

    const memberModels = await runGql(modelsDoc, memberViewer);
    expect(memberModels.errors?.length).toBeGreaterThan(0);

    // 3. AGENT actor refused even if role were ADMIN
    const agentViewer = { id: 'u-agent', actorKind: 'AGENT', globalRole: 'ADMIN' } as GraphQLContext['viewer'];
    const agentQ = await runGql(queryDoc, agentViewer);
    expect(agentQ.errors?.length).toBeGreaterThan(0);

    // 4. HUMAN ADMIN succeeds
    const adminViewer = { id: 'u-admin', actorKind: 'HUMAN', globalRole: 'ADMIN' } as GraphQLContext['viewer'];
    const adminQ = await runGql(queryDoc, adminViewer);
    expect(adminQ.errors).toBeUndefined();
    expect((adminQ.data?.llmProviderSettings as { provider: string }).provider).toBeTruthy();

    // Verify loadLlmProviderSettingsView returns up-to-date LumenBox presets
    const view = await loadLlmProviderSettingsView(prisma, TEST_ENV);
    expect(view.presets.some((p) => p.id === 'minimax')).toBe(true);
    expect(LLM_PROVIDER_PRESETS.anthropic.model).toBe('claude-opus-5');
    expect(LLM_PROVIDER_PRESETS.openai.model).toBe('gpt-5.1');
    expect(LLM_PROVIDER_PRESETS.minimax.suggestedModels).toContain('MiniMax-M3.1-Flash-Preview');
  });

  it('fetches live models from OpenAI and Anthropic /models endpoints and falls back cleanly on error', async () => {
    const prisma = createFakePrisma();
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fakeFetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      if (url.includes('api.openai.com')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'gpt-5.2' }, { id: 'gpt-5.1' }, { id: 'gpt-5.2' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('api.anthropic.com')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'claude-opus-5' }, { id: 'claude-sonnet-5' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const openai = await fetchLlmProviderModels(
      prisma,
      { provider: 'openai', apiKey: 'sk-openai-live' },
      'admin-models-1',
      TEST_ENV,
      fakeFetch,
    );
    expect(openai.ok).toBe(true);
    expect(openai.source).toBe('live');
    expect(openai.models).toEqual(['gpt-5.2', 'gpt-5.1']);
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/models');
    expect(calls[0]?.headers.authorization).toBe('Bearer sk-openai-live');

    const anthropic = await fetchLlmProviderModels(
      prisma,
      { provider: 'anthropic', apiKey: 'sk-ant-live' },
      'admin-models-1',
      TEST_ENV,
      fakeFetch,
    );
    expect(anthropic.ok).toBe(true);
    expect(anthropic.source).toBe('live');
    expect(anthropic.models).toEqual(['claude-opus-5', 'claude-sonnet-5']);
    expect(calls[1]?.url).toBe('https://api.anthropic.com/v1/models');
    expect(calls[1]?.headers['x-api-key']).toBe('sk-ant-live');
    expect(calls[1]?.headers['anthropic-version']).toBe('2023-06-01');

    // Keyless refresh for preset providers (e.g. OpenAI) uses live public catalog (models.dev)
    const catalogFetch = vi.fn(async (url: string) => {
      if (url === 'https://models.dev/api.json') {
        return new Response(
          JSON.stringify({
            openai: {
              models: {
                'gpt-5.1': { id: 'gpt-5.1', release_date: '2025-11-01' },
                'gpt-6.3-astra': { id: 'gpt-6.3-astra', release_date: '2026-12-01' },
              },
            },
            'minimax-cn': {
              models: {
                'MiniMax-M4': { id: 'MiniMax-M4', release_date: '2026-11-15' },
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const keylessOpenai = await fetchLlmProviderModels(
      prisma,
      { provider: 'openai' },
      'admin-models-keyless',
      TEST_ENV,
      catalogFetch,
    );
    expect(keylessOpenai.ok).toBe(true);
    expect(keylessOpenai.source).toBe('catalog');
    expect(keylessOpenai.models).toEqual(['gpt-6.3-astra', 'gpt-5.1']);

    // When provider's /v1/models returns 404 (e.g. MiniMax), falls back to public catalog
    const minimaxCatalog = await fetchLlmProviderModels(
      prisma,
      { provider: 'minimax', apiKey: 'sk-minimax-live' },
      'admin-models-keyless',
      TEST_ENV,
      catalogFetch,
    );
    expect(minimaxCatalog.ok).toBe(true);
    expect(minimaxCatalog.source).toBe('catalog');
    expect(minimaxCatalog.models).toEqual(['MiniMax-M4']);

    // Graceful fallback to presets when both direct endpoint and public catalog are unavailable
    resetPublicModelCatalogCacheForTests();
    const fallback = await fetchLlmProviderModels(
      prisma,
      { provider: 'minimax', apiKey: 'sk-minimax-live' },
      'admin-models-1',
      TEST_ENV,
      fakeFetch,
    );
    expect(fallback.ok).toBe(false);
    expect(fallback.source).toBe('preset');
    expect(fallback.models).toEqual(LLM_PROVIDER_PRESETS.minimax.suggestedModels);
    expect(fallback.message).toMatch(/HTTP 404/);

    // SSRF guard still applies to live model fetch
    const ssrf = await fetchLlmProviderModels(
      prisma,
      { provider: 'custom', baseUrl: 'http://127.0.0.1:8080/v1', apiKey: 'sk-x' },
      'admin-models-1',
      TEST_ENV,
      fakeFetch,
    );
    expect(ssrf.ok).toBe(false);
    expect(ssrf.message).toMatch(/https/i);
  });
});
