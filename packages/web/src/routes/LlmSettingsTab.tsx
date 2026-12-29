import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Btn } from '../components/Primitives';
import { Checkbox, Field, Select, TextInput } from '../components/controls';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { InlineError, LoadingState } from '../components/status';
import { useT } from '../i18n';
import { loadErrorMessage } from '../lib/load-errors';
import { NoticeLine, type Notice } from './WorkspaceSettingsTabs';
import {
  LLM_PROVIDER_MODELS_MUTATION,
  LLM_PROVIDER_SETTINGS_QUERY,
  LLM_PROVIDER_SETTINGS_UPDATE_MUTATION,
  LLM_PROVIDER_TEST_MUTATION,
  type LlmProviderSettingsInfo,
} from './llm-queries';

export function LlmSettingsTab() {
  const t = useT();
  const { data, loading, error, refetch } = useQuery<{ llmProviderSettings: LlmProviderSettingsInfo }>(
    LLM_PROVIDER_SETTINGS_QUERY,
    { fetchPolicy: 'network-only' },
  );

  const settings = data?.llmProviderSettings;

  return (
    <section aria-label={t('settings.tab.llm')}>
      <SettingsSectionHeader title={t('settings.tab.llm')}>
        {t('admin.llm.intro')}
      </SettingsSectionHeader>
      {error ? (
        <InlineError>{loadErrorMessage(error, t('admin.llm.loadError', { message: error.message }))}</InlineError>
      ) : null}
      {!settings && loading ? <LoadingState>{t('admin.llm.loading')}</LoadingState> : null}
      {settings ? (
        <LlmSettingsForm
          key={`${settings.provider}-${settings.model ?? ''}-${settings.baseUrl ?? ''}-${settings.enabled}-${settings.hasSavedKey}-${settings.updatedAt ?? ''}`}
          settings={settings}
          onSaved={() => void refetch()}
        />
      ) : null}
    </section>
  );
}

function LlmSettingsForm({
  settings,
  onSaved,
}: {
  settings: LlmProviderSettingsInfo;
  onSaved: () => void;
}) {
  const t = useT();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [provider, setProvider] = useState(settings.provider);
  const [model, setModel] = useState(settings.model ?? '');
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl ?? '');
  const [wire, setWire] = useState(settings.wire);
  const [auth, setAuth] = useState(settings.auth);
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [liveModels, setLiveModels] = useState<string[]>([]);
  const [notice, setNotice] = useState<Notice>(null);
  const [testNotice, setTestNotice] = useState<Notice>(null);
  const [modelsNotice, setModelsNotice] = useState<Notice>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (notice || testNotice) {
      actionsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  }, [notice, testNotice]);

  const [saveSettings, { loading: saving }] = useMutation<{
    llmProviderSettingsUpdate: {
      success: boolean;
      message?: string | null;
      settings?: LlmProviderSettingsInfo | null;
    };
  }>(LLM_PROVIDER_SETTINGS_UPDATE_MUTATION);

  const [runTest, { loading: testing }] = useMutation<{
    llmProviderTest: {
      success: boolean;
      ok: boolean;
      latencyMs?: number | null;
      model?: string | null;
      message?: string | null;
    };
  }>(LLM_PROVIDER_TEST_MUTATION);

  const [fetchModels, { loading: refreshingModels }] = useMutation<{
    llmProviderModels: {
      success: boolean;
      ok: boolean;
      source: string;
      models: string[];
      message?: string | null;
    };
  }>(LLM_PROVIDER_MODELS_MUTATION);

  const selectedPreset = settings.presets.find((p) => p.id === provider) ?? null;
  const isCustom = provider === 'custom';

  const availableModels = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const id of [...liveModels, ...(selectedPreset?.suggestedModels ?? [])]) {
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }, [liveModels, selectedPreset]);

  function handleProviderChange(next: string) {
    const prevPreset = settings.presets.find((p) => p.id === provider);
    const prevKnown = new Set<string>([
      ...liveModels,
      ...(prevPreset?.suggestedModels ?? []),
      ...(prevPreset ? [prevPreset.model] : []),
    ]);
    setProvider(next);
    setLiveModels([]);
    setModelsNotice(null);
    setTestNotice(null);
    const nextPreset = settings.presets.find((p) => p.id === next);
    if (nextPreset) {
      setWire(nextPreset.wire);
      setAuth(nextPreset.auth);
    }
    if (model.trim() && prevKnown.has(model.trim())) {
      setModel('');
    }
  }

  async function handleRefreshModels() {
    setModelsNotice(null);
    const res = await fetchModels({
      variables: {
        input: {
          provider,
          model: model.trim() || null,
          baseUrl: baseUrl.trim() || null,
          wire,
          auth,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        },
      },
    });
    const payload = res.data?.llmProviderModels;
    if (!payload?.success || !payload.ok) {
      setModelsNotice({
        ok: false,
        text: payload?.message ?? t('admin.llm.refreshModelsFailed'),
      });
      return;
    }
    setLiveModels(payload.models);
    setModelsNotice({
      ok: true,
      text: payload.message ?? `${payload.models.length}`,
    });
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setNotice(null);
    const res = await saveSettings({
      variables: {
        input: {
          enabled,
          provider,
          model: model.trim() || null,
          baseUrl: baseUrl.trim() || null,
          wire,
          auth,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          ...(clearApiKey ? { clearApiKey: true } : {}),
        },
      },
    });
    const payload = res.data?.llmProviderSettingsUpdate;
    if (!payload?.success) {
      setNotice({ ok: false, text: payload?.message ?? t('admin.llm.saveFailed') });
      return;
    }
    setApiKey('');
    setClearApiKey(false);
    setNotice({ ok: true, text: t('admin.llm.savedNotice') });
    onSaved();
  }

  async function handleTest() {
    setTestNotice(null);
    const res = await runTest({
      variables: {
        input: {
          provider,
          model: model.trim() || null,
          baseUrl: baseUrl.trim() || null,
          wire,
          auth,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        },
      },
    });
    const payload = res.data?.llmProviderTest;
    if (!payload?.success || !payload.ok) {
      setTestNotice({
        ok: false,
        text: payload?.message ?? t('admin.llm.testFailed'),
      });
      return;
    }
    setTestNotice({
      ok: true,
      text: payload.message ?? t('admin.llm.testPassed', {
        model: payload.model ?? (model.trim() || selectedPreset?.model || settings.effectiveModel),
        latency: String(payload.latencyMs ?? 0),
      }),
    });
  }

  const keyHint = settings.hasSavedKey
    ? t('admin.llm.keyHintSaved')
    : settings.hasEnvKey
      ? t('admin.llm.keyHintEnv')
      : t('admin.llm.keyHintNone');

  const effectiveEndpoint = baseUrl.trim() || selectedPreset?.baseUrl || settings.effectiveBaseUrl || '—';
  const effectiveModelPreview = model.trim() || selectedPreset?.model || settings.effectiveModel;

  return (
    <form className="form-stack" onSubmit={(e) => void handleSave(e)}>
      {!settings.secretKeyConfigured ? (
        <InlineError>{t('admin.llm.secretKeyMissing')}</InlineError>
      ) : null}

      <Checkbox
        checked={enabled}
        onChange={(e) => setEnabled(e.target.checked)}
        label={t('admin.llm.enabledLabel')}
      />

      <Field label={t('admin.llm.provider')} hint={t('admin.llm.providerHint')}>
        <Select
          aria-label={t('admin.llm.provider')}
          value={provider}
          onChange={(e) => handleProviderChange(e.target.value)}
        >
          {settings.presets.map((p) => (
            <option key={p.id} value={p.id}>{`${p.label} · ${p.model}`}</option>
          ))}
          <option value="custom">{t('admin.llm.providerCustom')}</option>
        </Select>
      </Field>

      <Field
        label={t('admin.llm.model')}
        hint={t('admin.llm.modelHint', { model: selectedPreset?.model ?? settings.effectiveModel })}
      >
        <div className="form-inline">
          <Select
            aria-label={t('admin.llm.modelSelect')}
            value={availableModels.includes(model) ? model : ''}
            onChange={(e) => setModel(e.target.value)}
          >
            <option value="">
              {selectedPreset
                ? t('admin.llm.modelUseDefault', { model: selectedPreset.model })
                : t('admin.llm.modelSelectPlaceholder')}
            </option>
            {availableModels.map((candidate) => (
              <option key={candidate} value={candidate}>{candidate}</option>
            ))}
          </Select>
          <Btn
            type="button"
            size="md"
            onClick={() => void handleRefreshModels()}
            disabled={refreshingModels || saving || testing}
          >
            {refreshingModels ? t('admin.llm.refreshingModels') : t('admin.llm.refreshModels')}
          </Btn>
        </div>
        <TextInput
          aria-label={t('admin.llm.model')}
          list="involute-llm-model-list"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder={selectedPreset?.model ?? t('admin.llm.modelPlaceholder')}
          spellCheck={false}
        />
        <datalist id="involute-llm-model-list">
          {availableModels.map((suggested) => (
            <option key={suggested} value={suggested} />
          ))}
        </datalist>
        <NoticeLine notice={modelsNotice} />
      </Field>

      <Field
        label={t('admin.llm.baseUrl')}
        hint={isCustom ? t('admin.llm.baseUrlCustomHint') : t('admin.llm.baseUrlPresetHint')}
      >
        <TextInput
          aria-label={t('admin.llm.baseUrl')}
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder={selectedPreset?.baseUrl ?? t('admin.llm.baseUrlPlaceholder')}
          spellCheck={false}
        />
      </Field>

      {isCustom ? (
        <>
          <Field label={t('admin.llm.wire')} hint={t('admin.llm.wireHint')}>
            <Select
              aria-label={t('admin.llm.wire')}
              value={wire}
              onChange={(e) => setWire(e.target.value)}
            >
              <option value="openai">{t('admin.llm.wireOpenai')}</option>
              <option value="anthropic">{t('admin.llm.wireAnthropic')}</option>
            </Select>
          </Field>

          <Field label={t('admin.llm.auth')} hint={t('admin.llm.authHint')}>
            <Select
              aria-label={t('admin.llm.auth')}
              value={auth}
              onChange={(e) => setAuth(e.target.value)}
            >
              <option value="bearer">{t('admin.llm.authBearer')}</option>
              <option value="x-api-key">{t('admin.llm.authApiKey')}</option>
            </Select>
          </Field>
        </>
      ) : null}

      <Field label={t('admin.llm.apiKey')} hint={keyHint}>
        <TextInput
          aria-label={t('admin.llm.apiKey')}
          type="password"
          value={apiKey}
          onChange={(e) => {
            setApiKey(e.target.value);
            if (e.target.value.trim()) setClearApiKey(false);
          }}
          placeholder={settings.hasSavedKey ? t('admin.llm.apiKeyPlaceholderKeep') : t('admin.llm.apiKeyPlaceholderNew')}
          autoComplete="off"
          spellCheck={false}
        />
      </Field>

      {settings.hasSavedKey ? (
        <Checkbox
          checked={clearApiKey}
          onChange={(e) => {
            const checked = e.target.checked;
            setClearApiKey(checked);
            if (checked) setApiKey('');
          }}
          label={t('admin.llm.clearSavedKey')}
        />
      ) : null}

      <p className="settings-section__sub">
        {t('admin.llm.effectiveSummary', {
          model: effectiveModelPreview,
          endpoint: effectiveEndpoint,
        })}
      </p>

      <p className="settings-section__sub">{t('admin.llm.securityNote')}</p>

      <div className="form-actions" ref={actionsRef}>
        <Btn type="submit" variant="accent" size="md" disabled={saving || testing || refreshingModels}>
          {saving ? t('admin.llm.saving') : t('admin.llm.save')}
        </Btn>
        <Btn type="button" size="md" onClick={() => void handleTest()} disabled={testing || saving || refreshingModels}>
          {testing ? t('admin.llm.testing') : t('admin.llm.test')}
        </Btn>
        <NoticeLine notice={testNotice} />
        <NoticeLine notice={notice} />
      </div>
    </form>
  );
}
