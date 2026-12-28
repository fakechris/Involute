import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { LlmSettingsTab } from './LlmSettingsTab';
import {
  LLM_PROVIDER_MODELS_MUTATION,
  LLM_PROVIDER_SETTINGS_QUERY,
  LLM_PROVIDER_SETTINGS_UPDATE_MUTATION,
  LLM_PROVIDER_TEST_MUTATION,
} from './llm-queries';

const PRESETS = [
  {
    __typename: 'LlmProviderPreset',
    id: 'anthropic',
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-opus-5',
    suggestedModels: ['claude-opus-5', 'claude-sonnet-5', 'claude-opus-4-6'],
    wire: 'anthropic',
    auth: 'x-api-key',
    keyEnv: 'ANTHROPIC_API_KEY',
  },
  {
    __typename: 'LlmProviderPreset',
    id: 'minimax',
    label: 'MiniMax (China)',
    baseUrl: 'https://api.minimaxi.com/anthropic',
    model: 'MiniMax-M3',
    suggestedModels: ['MiniMax-M3.1-Flash-Preview', 'MiniMax-M3', 'MiniMax-M2'],
    wire: 'anthropic',
    auth: 'bearer',
    keyEnv: 'MINIMAX_CODE_CN_API_KEY',
  },
];

const settingsMock = (overrides: Record<string, unknown> = {}) => ({
  request: { query: LLM_PROVIDER_SETTINGS_QUERY },
  result: {
    data: {
      llmProviderSettings: {
        __typename: 'LlmProviderSettings',
        enabled: true,
        provider: 'anthropic',
        model: null,
        baseUrl: null,
        wire: 'anthropic',
        auth: 'x-api-key',
        effectiveModel: 'claude-opus-5',
        effectiveBaseUrl: 'https://api.anthropic.com',
        hasSavedKey: false,
        hasEnvKey: false,
        keySource: 'NONE',
        secretKeyConfigured: true,
        configured: false,
        updatedAt: null,
        presets: PRESETS,
        ...overrides,
      },
    },
  },
});

afterEach(() => {
  cleanup();
});

describe('LlmSettingsTab', () => {
  it('refreshes live models, selects a model from the dropdown, tests connection, and saves settings', async () => {
    const mocks = [
      settingsMock(),
      {
        request: {
          query: LLM_PROVIDER_MODELS_MUTATION,
          variables: {
            input: {
              provider: 'minimax',
              model: null,
              baseUrl: null,
              wire: 'anthropic',
              auth: 'bearer',
              apiKey: 'sk-test-minimax',
            },
          },
        },
        result: {
          data: {
            llmProviderModels: {
              __typename: 'LlmProviderModelsPayload',
              success: true,
              ok: true,
              source: 'live',
              models: ['MiniMax-M3.1-Flash-Preview', 'MiniMax-M3'],
              message: 'Loaded 2 models from provider.',
            },
          },
        },
      },
      {
        request: {
          query: LLM_PROVIDER_TEST_MUTATION,
          variables: {
            input: {
              provider: 'minimax',
              model: 'MiniMax-M3.1-Flash-Preview',
              baseUrl: null,
              wire: 'anthropic',
              auth: 'bearer',
              apiKey: 'sk-test-minimax',
            },
          },
        },
        result: {
          data: {
            llmProviderTest: {
              __typename: 'LlmProviderTestPayload',
              success: true,
              ok: true,
              latencyMs: 245,
              model: 'MiniMax-M3.1-Flash-Preview',
              message: 'Connected to MiniMax-M3.1-Flash-Preview in 245 ms.',
            },
          },
        },
      },
      {
        request: {
          query: LLM_PROVIDER_SETTINGS_UPDATE_MUTATION,
          variables: {
            input: {
              enabled: true,
              provider: 'minimax',
              model: 'MiniMax-M3.1-Flash-Preview',
              baseUrl: null,
              wire: 'anthropic',
              auth: 'bearer',
              apiKey: 'sk-test-minimax',
            },
          },
        },
        result: {
          data: {
            llmProviderSettingsUpdate: {
              __typename: 'LlmProviderSettingsPayload',
              success: true,
              message: null,
              settings: {
                __typename: 'LlmProviderSettings',
                enabled: true,
                provider: 'minimax',
                model: 'MiniMax-M3.1-Flash-Preview',
                baseUrl: null,
                wire: 'anthropic',
                auth: 'bearer',
                effectiveModel: 'MiniMax-M3.1-Flash-Preview',
                effectiveBaseUrl: 'https://api.minimaxi.com/anthropic',
                hasSavedKey: true,
                hasEnvKey: false,
                keySource: 'DATABASE',
                secretKeyConfigured: true,
                configured: true,
                updatedAt: '2026-12-28T16:00:00.000Z',
                presets: PRESETS,
              },
            },
          },
        },
      },
      settingsMock({
        provider: 'minimax',
        model: 'MiniMax-M3.1-Flash-Preview',
        wire: 'anthropic',
        auth: 'bearer',
        effectiveModel: 'MiniMax-M3.1-Flash-Preview',
        effectiveBaseUrl: 'https://api.minimaxi.com/anthropic',
        hasSavedKey: true,
        keySource: 'DATABASE',
        configured: true,
        updatedAt: '2026-12-28T16:00:00.000Z',
      }),
    ];

    render(
      <MemoryRouter>
        <MockedProvider mocks={mocks}>
          <LlmSettingsTab />
        </MockedProvider>
      </MemoryRouter>,
    );

    const providerSelect = await screen.findByLabelText('Provider');
    fireEvent.change(providerSelect, { target: { value: 'minimax' } });

    const keyInput = screen.getByLabelText('API key');
    fireEvent.change(keyInput, { target: { value: 'sk-test-minimax' } });

    fireEvent.click(screen.getByRole('button', { name: 'Refresh models' }));
    await waitFor(() => {
      expect(screen.getByText('Loaded 2 models from provider.')).toBeTruthy();
    });

    const modelSelect = screen.getByLabelText('Available models');
    fireEvent.change(modelSelect, { target: { value: 'MiniMax-M3.1-Flash-Preview' } });

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => {
      expect(screen.getByText('Connected to MiniMax-M3.1-Flash-Preview in 245 ms.')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save LLM settings' }));
    await waitFor(() => {
      expect(screen.getByText(/Language model settings saved/i)).toBeTruthy();
    });
  });

  it('reveals wire and auth selectors when Custom endpoint is selected and clears stale preset model on switch', async () => {
    render(
      <MemoryRouter>
        <MockedProvider mocks={[settingsMock({ model: 'claude-opus-5' })]}>
          <LlmSettingsTab />
        </MockedProvider>
      </MemoryRouter>,
    );

    const providerSelect = await screen.findByLabelText('Provider');
    expect((screen.getByPlaceholderText('claude-opus-5') as HTMLInputElement).value).toBe('claude-opus-5');
    expect(screen.queryByLabelText('API protocol')).toBeNull();

    fireEvent.change(providerSelect, { target: { value: 'minimax' } });
    expect((screen.getByPlaceholderText('MiniMax-M3') as HTMLInputElement).value).toBe('');

    fireEvent.change(providerSelect, { target: { value: 'custom' } });
    expect(screen.getByLabelText('API protocol')).toBeTruthy();
    expect(screen.getByLabelText('Authentication header')).toBeTruthy();
  });
});
