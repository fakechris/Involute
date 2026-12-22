/**
 * The words a person sees when they come back from a sign-in attempt that
 * did not finish (`/?authError=<reason>`).
 *
 * The server sends a short reason on the redirect; both the sign-in page and
 * the first-run guide (the guide owns `/` until the workspace has an
 * administrator) turn it into one readable title and explanation (INV-3411).
 */
export interface AuthErrorMessage {
  title: string;
  body: string;
}

export function describeAuthError(authError: string | null | undefined): AuthErrorMessage | null {
  if (!authError) {
    return null;
  }

  if (authError === 'suspended') {
    return {
      title: 'This account is suspended',
      body: 'Ask a workspace admin to reactivate your account.',
    };
  }

  if (authError === 'not_invited') {
    return {
      title: 'This workspace is invite-only',
      body: 'Sign in with the account that was invited, or ask a workspace admin for an invitation.',
    };
  }

  if (authError === 'email_required') {
    return {
      title: 'This account has no email address',
      body: 'Add an email address to the account in the sign-in system, then try again.',
    };
  }

  return {
    title: 'Could not sign in',
    body: 'Sign in again to return to the page you were trying to open.',
  };
}
