import { describe, expect, it } from 'vitest';

import { describeAuthError } from './auth-errors';

describe('the words for a sign-in that did not finish', () => {
  it('explains each reason the server sends', () => {
    expect(describeAuthError('suspended')).toEqual({
      title: 'This account is suspended',
      body: 'Ask a workspace admin to reactivate your account.',
    });
    expect(describeAuthError('not_invited')?.title).toBe('This workspace is invite-only');
    expect(describeAuthError('email_required')?.title).toBe('This account has no email address');
    expect(describeAuthError('email_unverified')?.title).toBe('The email address of this account is not verified');
  });

  it('says only that sign-in failed for anything else, including a name every object has', () => {
    const failed = { title: 'Could not sign in', body: 'Sign in again to return to the page you were trying to open.' };

    expect(describeAuthError('something-else')).toEqual(failed);
    // Looked up in a plain object, each of these found a property of the object itself.
    expect(describeAuthError('constructor')).toEqual(failed);
    expect(describeAuthError('toString')).toEqual(failed);
    expect(describeAuthError('__proto__')).toEqual(failed);
  });

  it('has nothing to say when no sign-in was attempted', () => {
    expect(describeAuthError('')).toBeNull();
    expect(describeAuthError(null)).toBeNull();
    expect(describeAuthError(undefined)).toBeNull();
  });
});
