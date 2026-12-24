import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OnboardingPage } from './OnboardingPage';

function renderGuide(authError?: string | null) {
  return render(
    <MemoryRouter>
      <OnboardingPage authError={authError} />
    </MemoryRouter>,
  );
}

interface ProviderView {
  id: string;
  name: string;
  label: string;
  configured: boolean;
  enabled: boolean;
  startUrl: string;
  callbackUrl: string;
}

interface StateView {
  initialized: boolean;
  setupRequired: boolean;
  setupVerified: boolean;
  selectedProvider: string | null;
  providers: ProviderView[];
}

const GOOGLE: ProviderView = {
  id: 'google',
  name: 'Google',
  label: 'Sign in with Google',
  configured: true,
  enabled: true,
  startUrl: '/auth/google/start',
  callbackUrl: 'http://localhost:4201/auth/google/callback',
};

/** The line a fresh deployment offers but has no details for yet (INV-3372). */
const DINGTALK: ProviderView = {
  id: 'dingtalk',
  name: 'DingTalk',
  label: 'Sign in with DingTalk',
  configured: false,
  enabled: true,
  startUrl: '/auth/dingtalk/start',
  callbackUrl: 'http://localhost:4201/auth/dingtalk/callback',
};

const FEISHU: ProviderView = {
  id: 'feishu',
  name: 'Feishu',
  label: 'Sign in with Feishu',
  configured: false,
  enabled: true,
  startUrl: '/auth/feishu/start',
  callbackUrl: 'http://localhost:4201/auth/feishu/callback',
};

const PROVIDERS: ProviderView[] = [GOOGLE, DINGTALK];

function state(overrides: Partial<StateView> = {}): StateView {
  return {
    initialized: false,
    setupRequired: false,
    setupVerified: true,
    selectedProvider: null,
    providers: PROVIDERS,
    ...overrides,
  };
}

/** The server answers the guide, the session and the two writes. */
function stubServer(
  initial: StateView,
  options: { setupError?: string; providerError?: string; credentialsError?: string } = {},
) {
  const calls: { path: string; body: unknown }[] = [];
  let current = initial;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);

    if (url.endsWith('/auth/onboarding') && (!init || init.method !== 'POST')) {
      return Response.json(current);
    }

    if (url.endsWith('/auth/onboarding/setup')) {
      calls.push({ path: 'setup', body: JSON.parse(String(init?.body ?? '{}')) });
      if (options.setupError) return Response.json({ error: options.setupError }, { status: 401 });
      current = state({ providers: current.providers, setupRequired: false, setupVerified: true });
      return Response.json({ verified: true });
    }

    if (url.endsWith('/auth/onboarding/credentials')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { provider?: string; clientId?: string; clientSecret?: string };
      calls.push({ path: 'credentials', body });
      if (options.credentialsError) return Response.json({ error: options.credentialsError }, { status: 400 });
      current = state({
        providers: current.providers.map((provider) =>
          provider.id === body.provider ? { ...provider, configured: true } : provider,
        ),
      });
      return Response.json({ provider: body.provider, configured: true });
    }

    if (url.endsWith('/auth/onboarding/provider')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { provider?: string };
      calls.push({ path: 'provider', body });
      if (options.providerError) return Response.json({ error: options.providerError }, { status: 400 });
      current = state({ providers: current.providers, selectedProvider: body.provider ?? null });
      return Response.json({ selectedProvider: body.provider ?? null });
    }

    if (url.endsWith('/auth/session')) {
      return Response.json(
        {
          authMode: 'none',
          authenticated: false,
          authProviders: [],
          googleOAuthConfigured: false,
          onboardingRequired: true,
          selectedProvider: null,
          viewer: null,
        },
        { status: 401 },
      );
    }

    return Response.json({}, { status: 404 });
  });

  vi.stubGlobal('fetch', fetchMock);
  return { calls };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the first-run guide (INV-3348)', () => {
  it('asks for the setup code first, and says where to find it', async () => {
    stubServer(state({ setupRequired: true, setupVerified: false }));
    renderGuide();

    expect(await screen.findByRole('heading', { name: /prove you own this deployment/i })).toBeVisible();
    expect(screen.getByLabelText('Setup code')).toBeVisible();
    expect(screen.getByText(/read the setup code in the server log/i)).toBeVisible();
  });

  it('shows the refusal when the code is wrong', async () => {
    stubServer(state({ setupRequired: true, setupVerified: false }), { setupError: 'That setup code is not right. Read it in the server log and try again.' });
    renderGuide();

    fireEvent.change(await screen.findByLabelText('Setup code'), { target: { value: 'NOPE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check the code' }));

    expect(await screen.findByText(/that setup code is not right/i)).toBeVisible();
  });

  it('offers every account system, and says which one is not ready', async () => {
    stubServer(state());
    renderGuide();

    expect(await screen.findByRole('heading', { name: /choose the account system/i })).toBeVisible();
    expect(screen.getByText('Google')).toBeVisible();
    expect(screen.getByText('DingTalk')).toBeVisible();
    expect(screen.getByText('Needs the application details')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Use DingTalk' })).not.toBeInTheDocument();
  });

  it('lists Feishu, and offers no button for it until it has its details', async () => {
    stubServer(state({ providers: [GOOGLE, DINGTALK, FEISHU] }));
    renderGuide();

    expect(await screen.findByRole('heading', { name: /choose the account system/i })).toBeVisible();
    expect(screen.getByText('Feishu')).toBeVisible();
    expect(screen.getAllByText('Needs the application details')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Use Feishu' })).not.toBeInTheDocument();
  });

  it('saves the Feishu application details and shows its callback address', async () => {
    const { calls } = stubServer(state({ providers: [FEISHU] }));
    renderGuide();

    expect(await screen.findByText('http://localhost:4201/auth/feishu/callback')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Application key'), { target: { value: 'cli_app' } });
    fireEvent.change(screen.getByLabelText('Application secret'), { target: { value: 'the-secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the details' }));

    await waitFor(() => expect(calls.some((call) => call.path === 'credentials')).toBe(true));
    expect(calls.find((call) => call.path === 'credentials')?.body).toEqual({
      provider: 'feishu',
      clientId: 'cli_app',
      clientSecret: 'the-secret',
    });
  });

  it('remembers the choice and then asks the person to sign in', async () => {
    const { calls } = stubServer(state());
    renderGuide();

    fireEvent.click(await screen.findByRole('button', { name: 'Use Google' }));

    await waitFor(() => expect(calls.some((call) => call.path === 'provider')).toBe(true));
    expect(calls.find((call) => call.path === 'provider')?.body).toEqual({ provider: 'google' });

    const signIn = await screen.findByRole('link', { name: 'Sign in with Google' });
    expect(signIn).toHaveAttribute('href', expect.stringContaining('/auth/google/start'));
  });

  it('asks for the application details and shows the address to register', async () => {
    stubServer(state({ providers: [DINGTALK] }));
    renderGuide();

    expect(await screen.findByRole('heading', { name: /add the application details/i })).toBeVisible();
    expect(screen.getByText('http://localhost:4201/auth/dingtalk/callback')).toBeVisible();
    expect(screen.getByLabelText('Application key')).toBeVisible();
    expect(screen.getByLabelText('Application secret')).toBeVisible();
  });

  it('saves the application details and then offers the line', async () => {
    const { calls } = stubServer(state({ providers: [DINGTALK] }));
    renderGuide();

    fireEvent.change(await screen.findByLabelText('Application key'), { target: { value: 'the-app-key' } });
    fireEvent.change(screen.getByLabelText('Application secret'), { target: { value: 'the-app-secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the details' }));

    await waitFor(() => expect(calls.some((call) => call.path === 'credentials')).toBe(true));
    expect(calls.find((call) => call.path === 'credentials')?.body).toEqual({
      provider: 'dingtalk',
      clientId: 'the-app-key',
      clientSecret: 'the-app-secret',
    });

    // The details are in: the line is chosen and the guide asks for the scan.
    expect(await screen.findByRole('button', { name: 'Chosen' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Sign in with DingTalk' })).toBeVisible();
  });

  it('shows the refusal when the details are not accepted', async () => {
    stubServer(state({ providers: [DINGTALK] }), {
      credentialsError: 'The application key and the application secret are both required.',
    });
    renderGuide();

    fireEvent.change(await screen.findByLabelText('Application key'), { target: { value: 'the-app-key' } });
    fireEvent.change(screen.getByLabelText('Application secret'), { target: { value: 'the-app-secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the details' }));

    expect(await screen.findByText(/application key and the application secret/i)).toBeVisible();
  });

  it('says plainly when the account had no email address to sign in with (INV-3411)', async () => {
    stubServer(state({ setupVerified: true, selectedProvider: 'dingtalk', providers: [{ ...DINGTALK, configured: true }] }));
    renderGuide('email_required');

    expect(await screen.findByText(/this account has no email address/i)).toBeVisible();
    expect(screen.getByText(/add an email address to the account/i)).toBeVisible();
  });

  it('keeps the guide usable after a failed sign-in, and says it did not finish', async () => {
    stubServer(state());
    renderGuide('oauth_callback_failed');

    expect(await screen.findByText(/could not sign in/i)).toBeVisible();
    expect(screen.getByRole('heading', { name: /choose the account system/i })).toBeVisible();
  });

  it('says the workspace is set up once it has an administrator', async () => {
    stubServer(state({ initialized: true }));
    renderGuide();

    expect(await screen.findByRole('heading', { name: 'This workspace is set up' })).toBeVisible();
    expect(screen.getByText(/sign in with the account you were invited with/i)).toBeVisible();
  });
});
