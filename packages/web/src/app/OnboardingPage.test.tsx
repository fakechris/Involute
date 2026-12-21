import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OnboardingPage } from './OnboardingPage';

function renderGuide() {
  return render(
    <MemoryRouter>
      <OnboardingPage />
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

const PROVIDERS: ProviderView[] = [
  {
    id: 'google',
    name: 'Google',
    label: 'Sign in with Google',
    configured: true,
    enabled: true,
    startUrl: '/auth/google/start',
    callbackUrl: 'http://localhost:4201/auth/google/callback',
  },
  {
    id: 'dingtalk',
    name: '钉钉',
    label: '钉钉登录',
    configured: false,
    enabled: true,
    startUrl: '/auth/dingtalk/start',
    callbackUrl: 'http://localhost:4201/auth/dingtalk/callback',
  },
];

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
function stubServer(initial: StateView, options: { setupError?: string; providerError?: string } = {}) {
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
      current = state({ setupRequired: false, setupVerified: true });
      return Response.json({ verified: true });
    }

    if (url.endsWith('/auth/onboarding/provider')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { provider?: string };
      calls.push({ path: 'provider', body });
      if (options.providerError) return Response.json({ error: options.providerError }, { status: 400 });
      current = state({ selectedProvider: body.provider ?? null });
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
    expect(screen.getByText('钉钉')).toBeVisible();
    expect(screen.getByText('Not set up yet')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Use 钉钉' })).not.toBeInTheDocument();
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

  it('says the workspace is set up once it has an administrator', async () => {
    stubServer(state({ initialized: true }));
    renderGuide();

    expect(await screen.findByRole('heading', { name: 'This workspace is set up' })).toBeVisible();
    expect(screen.getByText(/sign in with the account you were invited with/i)).toBeVisible();
  });
});
