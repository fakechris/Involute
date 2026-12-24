import { useCallback, useEffect, useState } from 'react';

import { Btn } from '../components/Primitives';
import { Field, TextInput } from '../components/controls';
import { LanguageControl } from '../components/LanguageControl';
import { PageBody, PageHeader } from '../components/layout';
import { ListRow } from '../components/list';
import { EmptyState, InlineError, LoadingState } from '../components/status';
import { getServerBaseUrl } from '../lib/apollo';
import { describeAuthError } from '../lib/auth-errors';
import { fetchSessionState, getProviderLoginUrl, rememberSignInReturn, type SessionViewer } from '../lib/session';
import { Message, localeHeaders, useT, type PlainMessageKey } from '../i18n';

interface OnboardingProvider {
  id: string;
  name: string;
  label: string;
  configured: boolean;
  /** Whether this deployment offers the line at all. */
  enabled: boolean;
  startUrl: string;
  callbackUrl: string;
}

interface OnboardingState {
  /** Somebody is an administrator: the workspace is past the guide. */
  initialized: boolean;
  setupRequired: boolean;
  setupVerified: boolean;
  selectedProvider: string | null;
  providers: OnboardingProvider[];
}

/** Why a step did not finish: the message that names it, read in the language shown now, or the server's own words. */
type Failure = { key: PlainMessageKey } | { text: string };

/**
 * The first-run guide (INV-3348).
 *
 * A new deployment has nobody in it. This page walks the operator through the
 * two decisions that used to live in a file of environment variables:
 *
 *   ① prove you own this deployment (the setup code from the server log);
 *   ② choose the account system everybody signs in with;
 *   ③ sign in — that person is the administrator.
 *
 * One screen per step, in that order, and each screen says what to do now.
 */
export function OnboardingPage({ authError }: { authError?: string | null | undefined } = {}) {
  const [state, setState] = useState<OnboardingState | null>(null);
  const [viewer, setViewer] = useState<SessionViewer | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  // The account system whose details are being typed (INV-3372).
  const [editing, setEditing] = useState<string | null>(null);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const t = useT();
  const failureText = (failure: Failure) => ('key' in failure ? t(failure.key) : failure.text);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${getServerBaseUrl()}/auth/onboarding`, { credentials: 'include', headers: localeHeaders() });
      if (!response.ok) throw new Error(t('common.mutation.serverNoAnswer'));
      const next = (await response.json()) as OnboardingState;
      setState(next);
      setError(null);
      // The account system this deployment offers but has no details for is the
      // one the operator has to fill in first — but only while none of them is
      // ready: a workspace that can sign somebody in already does not need the
      // form opened for it.
      setEditing((current) => {
        if (current) return current;
        const ready = next.providers.some((provider) => provider.enabled && provider.configured);
        if (ready) return null;
        const waiting = next.providers.find((provider) => provider.enabled && !provider.configured);
        return waiting?.id ?? null;
      });
    } catch {
      setError({ key: 'auth.onboarding.didNotAnswer' });
    }
  }, []);

  useEffect(() => {
    void load();
    fetchSessionState()
      .then((session) => setViewer(session.viewer))
      .catch(() => setViewer(null));
  }, [load]);

  async function post(path: string, body: Record<string, unknown>): Promise<Failure | null> {
    setBusy(true);
    try {
      const response = await fetch(`${getServerBaseUrl()}${path}`, {
        body: JSON.stringify(body),
        credentials: 'include',
        headers: { 'content-type': 'application/json', ...localeHeaders() },
        method: 'POST',
      });
      if (response.ok) {
        setError(null);
        await load();
        return null;
      }
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      return payload.error ? { text: payload.error } : { key: 'auth.onboarding.didNotWork' };
    } catch {
      return { key: 'auth.onboarding.didNotAnswerRetry' };
    } finally {
      setBusy(false);
    }
  }

  async function checkCode() {
    const failure = await post('/auth/onboarding/setup', { code });
    if (failure) setError(failure);
  }

  async function chooseProvider(providerId: string) {
    const failure = await post('/auth/onboarding/provider', { provider: providerId });
    if (failure) setError(failure);
  }

  /**
   * Save the application details, then choose the account system (INV-3372).
   *
   * The details are typed here, not written into a file before the deployment
   * exists: the person standing in front of a new instance creates the
   * application while they set it up.
   */
  async function saveDetails(providerId: string) {
    const failure = await post('/auth/onboarding/credentials', {
      provider: providerId,
      clientId,
      clientSecret,
    });
    if (failure) {
      setError(failure);
      return;
    }
    setClientId('');
    setClientSecret('');
    setEditing(null);
    const selectionFailure = await post('/auth/onboarding/provider', { provider: providerId });
    if (selectionFailure) setError(selectionFailure);
  }

  if (!state) {
    return (
      <main>
        <PageBody>
          {error ? <InlineError>{failureText(error)}</InlineError> : <LoadingState>{t('auth.onboarding.checking')}</LoadingState>}
        </PageBody>
      </main>
    );
  }

  const callbackRefusal = describeAuthError(authError);
  const selected = state.providers.find((provider) => provider.id === state.selectedProvider) ?? null;
  // The account system whose details are being typed right now.
  const editingProvider = state.providers.find((provider) => provider.id === editing) ?? null;
  // A line the deployment does not offer, or has no credentials for, cannot
  // sign anybody in.
  const signInProvider = selected && selected.configured && selected.enabled ? selected : null;
  // The setup code is the first step when the deployment asks for one.
  const step = state.setupRequired ? 1 : 0;

  // The workspace has an administrator: the guide is done.
  if (state.initialized) {
    return (
      <main>
        <PageHeader title={t('auth.onboarding.ready.title')} />
        <PageBody width="narrow">
          {viewer ? (
            <>
              <p>{t('auth.onboarding.ready.admin')}</p>
              <ul>
                <ListRow title={t('auth.onboarding.openBoard')} to="/" meta={t('auth.onboarding.openBoard.meta')} />
                <ListRow title={t('auth.onboarding.inviteTeam')} to="/settings?tab=members" meta={t('auth.onboarding.inviteTeam.meta')} />
                <ListRow title={t('auth.onboarding.connectRepository')} to="/settings?tab=github" meta={t('auth.onboarding.connectRepository.meta')} />
              </ul>
            </>
          ) : (
            <EmptyState
              title={t('auth.signIn.title')}
              body={t('auth.onboarding.ready.signIn')}
              action={
                signInProvider ? (
                  <a
                    className="ui-action ui-action--accent ui-action--md"
                    href={getProviderLoginUrl(signInProvider.startUrl)}
                    onClick={rememberSignInReturn}
                  >
                    {signInProvider.label}
                  </a>
                ) : undefined
              }
            />
          )}
        </PageBody>
      </main>
    );
  }

  return (
    <main>
      <PageHeader
        title={t('auth.onboarding.setUp.title')}
        hint={t('auth.onboarding.setUp.hint')}
      />
      <PageBody width="narrow">
        {callbackRefusal ? (
          <InlineError>{t('auth.onboarding.refusal', { title: callbackRefusal.title, body: callbackRefusal.body })}</InlineError>
        ) : null}
        {error ? <InlineError>{failureText(error)}</InlineError> : null}

        {state.setupRequired ? (
          <section>
            <h2>{t('auth.onboarding.prove.title', { step })}</h2>
            <p>{t('auth.onboarding.prove.hint')}</p>
            <Field label={t('auth.onboarding.prove.code')}>
              <TextInput
                autoComplete="off"
                onChange={(event) => setCode(event.target.value)}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                value={code}
              />
            </Field>
            <Btn variant="accent" disabled={busy || code.trim().length === 0} onClick={() => void checkCode()}>
              {busy ? t('auth.onboarding.prove.checking') : t('auth.onboarding.prove.check')}
            </Btn>
          </section>
        ) : null}

        {!state.setupRequired ? (
          <section>
            <h2>{t('auth.onboarding.account.title', { step: step + 1 })}</h2>
            <p>{t('auth.onboarding.account.hint')}</p>
            <ul>
              {state.providers.map((provider) => (
                <ListRow
                  key={provider.id}
                  title={provider.name}
                  meta={
                    !provider.enabled
                      ? t('auth.onboarding.account.notOffered')
                      : provider.configured
                        ? t('auth.onboarding.account.ready')
                        : t('auth.onboarding.account.needsDetails')
                  }
                  trailing={
                    !provider.enabled ? undefined : provider.configured ? (
                      <Btn
                        variant={state.selectedProvider === provider.id ? 'subtle' : 'accent'}
                        disabled={busy}
                        onClick={() => void chooseProvider(provider.id)}
                      >
                        {state.selectedProvider === provider.id ? t('auth.onboarding.account.chosen') : t('auth.onboarding.account.use', { name: provider.name })}
                      </Btn>
                    ) : (
                      <Btn variant="accent" disabled={busy} onClick={() => setEditing(provider.id)}>
                        {t('auth.onboarding.account.addDetails')}
                      </Btn>
                    )
                  }
                />
              ))}
            </ul>
          </section>
        ) : null}

        {editingProvider && !state.setupRequired ? (
          <section>
            <h2>{t('auth.onboarding.details.title', { step: step + 2 })}</h2>
            <p>
              <Message id="auth.onboarding.details.hint" values={{ name: editingProvider.name }} />
            </p>
            <p className="mono">{editingProvider.callbackUrl}</p>
            <Field label={t('auth.onboarding.details.key')}>
              <TextInput
                autoComplete="off"
                onChange={(event) => setClientId(event.target.value)}
                placeholder={t('auth.onboarding.details.keyPlaceholder')}
                value={clientId}
              />
            </Field>
            <Field label={t('auth.onboarding.details.secret')}>
              <TextInput
                autoComplete="off"
                onChange={(event) => setClientSecret(event.target.value)}
                type="password"
                value={clientSecret}
              />
            </Field>
            <Btn
              variant="accent"
              disabled={busy || clientId.trim().length === 0 || clientSecret.trim().length === 0}
              onClick={() => void saveDetails(editingProvider.id)}
            >
              {busy ? t('auth.onboarding.details.saving') : t('auth.onboarding.details.save')}
            </Btn>
          </section>
        ) : null}

        {selected && !state.setupRequired ? (
          <section>
            <h2>{t('auth.onboarding.signIn.title', { step: editingProvider ? step + 3 : step + 2 })}</h2>
            <p>
              <Message id="auth.onboarding.signIn.hint" values={{ name: selected.name }} />
            </p>
            <a
              className="ui-action ui-action--accent ui-action--md"
              href={getProviderLoginUrl(selected.startUrl)}
              onClick={rememberSignInReturn}
            >
              {selected.label}
            </a>
          </section>
        ) : null}

        {/* Until the administrator exists, this is the only place to choose the language. */}
        <div className="auth-language">
          <LanguageControl />
        </div>
      </PageBody>
    </main>
  );
}
