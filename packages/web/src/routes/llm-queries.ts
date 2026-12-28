import { gql } from '@apollo/client';

export interface LlmProviderPresetInfo {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  suggestedModels: string[];
  wire: string;
  auth: string;
  keyEnv: string;
}

export interface LlmProviderSettingsInfo {
  enabled: boolean;
  provider: string;
  model: string | null;
  baseUrl: string | null;
  wire: string;
  auth: string;
  effectiveModel: string;
  effectiveBaseUrl: string | null;
  hasSavedKey: boolean;
  hasEnvKey: boolean;
  keySource: 'DATABASE' | 'ENV' | 'NONE';
  secretKeyConfigured: boolean;
  configured: boolean;
  updatedAt: string | null;
  presets: LlmProviderPresetInfo[];
}

export const LLM_PROVIDER_SETTINGS_QUERY = gql`
  query LlmProviderSettings {
    llmProviderSettings {
      enabled
      provider
      model
      baseUrl
      wire
      auth
      effectiveModel
      effectiveBaseUrl
      hasSavedKey
      hasEnvKey
      keySource
      secretKeyConfigured
      configured
      updatedAt
      presets {
        id
        label
        baseUrl
        model
        suggestedModels
        wire
        auth
        keyEnv
      }
    }
  }
`;

export const LLM_PROVIDER_SETTINGS_UPDATE_MUTATION = gql`
  mutation LlmProviderSettingsUpdate($input: LlmProviderSettingsUpdateInput!) {
    llmProviderSettingsUpdate(input: $input) {
      success
      message
      settings {
        enabled
        provider
        model
        baseUrl
        wire
        auth
        effectiveModel
        effectiveBaseUrl
        hasSavedKey
        hasEnvKey
        keySource
        secretKeyConfigured
        configured
        updatedAt
        presets {
          id
          label
          baseUrl
          model
          suggestedModels
          wire
          auth
          keyEnv
        }
      }
    }
  }
`;

export const LLM_PROVIDER_TEST_MUTATION = gql`
  mutation LlmProviderTest($input: LlmProviderTestInput!) {
    llmProviderTest(input: $input) {
      success
      ok
      latencyMs
      model
      message
    }
  }
`;

export const LLM_PROVIDER_MODELS_MUTATION = gql`
  mutation LlmProviderModels($input: LlmProviderTestInput!) {
    llmProviderModels(input: $input) {
      success
      ok
      source
      models
      message
    }
  }
`;
