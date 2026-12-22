import { useCallback, useEffect, useState } from 'react';

import { Btn } from '../components/Primitives';
import { Field, TextInput } from '../components/controls';
import { PageBody, PageHeader } from '../components/layout';
import { ListRow } from '../components/list';
import { EmptyState, InlineError, LoadingState } from '../components/status';
import { getServerBaseUrl } from '../lib/apollo';
import { describeAuthError } from '../lib/auth-errors';
import { fetchSessionState, getProviderLoginUrl, rememberSignInReturn, type SessionViewer } from '../lib/session';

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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The account system whose details are being typed (INV-3372).
  const [editing, setEditing] = useState<string | null>(null);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${getServerBaseUrl()}/auth/onboarding`, { credentials: 'include' });
      if (!response.ok) throw new Error('The server did not answer.');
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
      setError('The server did not answer. Check that it is running, then reload this page.');
    }
  }, []);

  useEffect(() => {
    void load();
    fetchSessionState()
      .then((session) => setViewer(session.viewer))
      .catch(() => setViewer(null));
  }, [load]);

  async function post(path: string, body: Record<string, unknown>): Promise<string | null> {
    setBusy(true);
    try {
      const response = await fetch(`${getServerBaseUrl()}${path}`, {
        body: JSON.stringify(body),
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });
      if (response.ok) {
        setError(null);
        await load();
        return null;
      }
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      return payload.error ?? 'That did not work. Try again.';
    } catch {
      return 'The server did not answer. Check that it is running, then try again.';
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
          {error ? <InlineError>{error}</InlineError> : <LoadingState>Checking this workspace…</LoadingState>}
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
        <PageHeader title="This workspace is set up" />
        <PageBody width="narrow">
          {viewer ? (
            <>
              <p>You are an administrator of this workspace.</p>
              <ul>
                <ListRow title="Open the board" to="/" meta="Board" />
                <ListRow title="Invite your team" to="/settings?tab=members" meta="Members" />
                <ListRow title="Connect a repository" to="/settings?tab=github" meta="GitHub" />
              </ul>
            </>
          ) : (
            <EmptyState
              title="Sign in to continue"
              body="This workspace has an administrator. Sign in with the account you were invited with."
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
        title="Set up this workspace"
        hint="The first person who signs in becomes the administrator."
      />
      <PageBody width="narrow">
        {callbackRefusal ? (
          <InlineError>{`${callbackRefusal.title}. ${callbackRefusal.body}`}</InlineError>
        ) : null}
        {error ? <InlineError>{error}</InlineError> : null}

        {state.setupRequired ? (
          <section>
            <h2>{step}. Prove you own this deployment</h2>
            <p>Read the setup code in the server log and type it here.</p>
            <Field label="Setup code">
              <TextInput
                autoComplete="off"
                onChange={(event) => setCode(event.target.value)}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                value={code}
              />
            </Field>
            <Btn variant="accent" disabled={busy || code.trim().length === 0} onClick={() => void checkCode()}>
              {busy ? 'Checking…' : 'Check the code'}
            </Btn>
          </section>
        ) : null}

        {!state.setupRequired ? (
          <section>
            <h2>{step + 1}. Choose the account system</h2>
            <p>Everybody in this workspace signs in with the account system you choose here.</p>
            <ul>
              {state.providers.map((provider) => (
                <ListRow
                  key={provider.id}
                  title={provider.name}
                  meta={
                    !provider.enabled
                      ? 'Not offered by this deployment'
                      : provider.configured
                        ? 'Ready'
                        : 'Needs the application details'
                  }
                  trailing={
                    !provider.enabled ? undefined : provider.configured ? (
                      <Btn
                        variant={state.selectedProvider === provider.id ? 'subtle' : 'accent'}
                        disabled={busy}
                        onClick={() => void chooseProvider(provider.id)}
                      >
                        {state.selectedProvider === provider.id ? 'Chosen' : `Use ${provider.name}`}
                      </Btn>
                    ) : (
                      <Btn variant="accent" disabled={busy} onClick={() => setEditing(provider.id)}>
                        Add the details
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
            <h2>{step + 2}. Add the application details</h2>
            <p>
              Register this address in {editingProvider.name}, then type the application key and the application
              secret here.
            </p>
            <p className="mono">{editingProvider.callbackUrl}</p>
            <Field label="Application key">
              <TextInput
                autoComplete="off"
                onChange={(event) => setClientId(event.target.value)}
                placeholder="The key from the application page"
                value={clientId}
              />
            </Field>
            <Field label="Application secret">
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
              {busy ? 'Saving…' : 'Save the details'}
            </Btn>
          </section>
        ) : null}

        {selected && !state.setupRequired ? (
          <section>
            <h2>{editingProvider ? step + 3 : step + 2}. Sign in</h2>
            <p>Sign in with {selected.name}. That account becomes the administrator.</p>
            <a
              className="ui-action ui-action--accent ui-action--md"
              href={getProviderLoginUrl(selected.startUrl)}
              onClick={rememberSignInReturn}
            >
              {selected.label}
            </a>
          </section>
        ) : null}
      </PageBody>
    </main>
  );
}
