import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { LlmSettingsTab } from './LlmSettingsTab';
import {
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
    model: 'claude-haiku-4-5',
    suggestedModels: ['claude-haiku-4-5', 'claude-sonnet-4-5'],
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
    suggestedModels: ['MiniMax-M3', 'MiniMax-M2.5'],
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
        effectiveModel: 'claude-haiku-4-5',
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
  it('tests connection and saves provider settings with an encrypted API key', async () => {
    const mocks = [
      settingsMock(),
      {
        request: {
          query: LLM_PROVIDER_TEST_MUTATION,
          variables: {
            input: {
              provider: 'minimax',
              model: 'MiniMax-M3',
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
              model: 'MiniMax-M3',
              message: 'Connected to MiniMax-M3 in 245 ms.',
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
              model: 'MiniMax-M3',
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
                model: 'MiniMax-M3',
                baseUrl: null,
                wire: 'anthropic',
                auth: 'bearer',
                effectiveModel: 'MiniMax-M3',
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
        model: 'MiniMax-M3',
        wire: 'anthropic',
        auth: 'bearer',
        effectiveModel: 'MiniMax-M3',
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

    const modelInput = screen.getByLabelText('Model');
    fireEvent.change(modelInput, { target: { value: 'MiniMax-M3' } });

    const keyInput = screen.getByLabelText('API key');
    fireEvent.change(keyInput, { target: { value: 'sk-test-minimax' } });

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => {
      expect(screen.getByText('Connected to MiniMax-M3 in 245 ms.')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save LLM settings' }));
    await waitFor(() => {
      expect(screen.getByText(/Language model settings saved/i)).toBeTruthy();
    });
  });

  it('reveals wire and auth selectors when Custom endpoint is selected', async () => {
    render(
      <MemoryRouter>
        <MockedProvider mocks={[settingsMock()]}>
          <LlmSettingsTab />
        </MockedProvider>
      </MemoryRouter>,
    );

    const providerSelect = await screen.findByLabelText('Provider');
    expect(screen.queryByLabelText('API protocol')).toBeNull();

    fireEvent.change(providerSelect, { target: { value: 'custom' } });
    expect(screen.getByLabelText('API protocol')).toBeTruthy();
    expect(screen.getByLabelText('Authentication header')).toBeTruthy();
  });
});
