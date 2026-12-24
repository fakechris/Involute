import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { SessionState } from '../lib/session';
import { SignInPage } from './SignInPage';

afterEach(() => {
  cleanup();
});

const session: SessionState = {
  authMode: 'none',
  authenticated: false,
  authProviders: [{ id: 'dingtalk', name: 'DingTalk', label: 'Sign in with DingTalk', startUrl: '/auth/dingtalk/start' }],
  googleOAuthConfigured: false,
  onboardingRequired: false,
  selectedProvider: 'dingtalk',
  viewer: null,
};

describe('the sign-in page (INV-3411)', () => {
  it('says plainly that the account has no email address', () => {
    render(<SignInPage session={session} authError="email_required" />);

    expect(screen.getByText('This account has no email address')).toBeVisible();
    expect(screen.getByText(/add an email address to the account/i)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Sign in with DingTalk' })).toHaveAttribute('href', expect.stringContaining('/auth/dingtalk/start'));
  });
});
