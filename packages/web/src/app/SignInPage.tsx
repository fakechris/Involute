import { PageBody } from '../components/layout';
import { EmptyState } from '../components/status';
import { describeAuthError } from '../lib/auth-errors';
import { getProviderLoginUrl, rememberSignInReturn, type SessionState } from '../lib/session';

export function SignInPage({ session, authError }: { session: SessionState | null | undefined; authError: string | null }) {
  const providers = session?.authProviders.length
    ? session.authProviders
    : session?.googleOAuthConfigured
      ? [{ id: 'google', name: 'Google', label: 'Sign in with Google', startUrl: '/auth/google/start' }]
      : [];
  const refusal = describeAuthError(authError);
  const suspended = authError === 'suspended';
  const title = refusal
    ? refusal.title
    : 'Sign in to continue';
  const body = refusal
    ? refusal.body
    : session === undefined
      ? 'Checking sign-in options…'
      : providers.length === 0
        ? 'Sign-in isn’t available right now. Contact your workspace admin for help.'
        : 'This workspace is private. Sign in to return to this page.';

  return (
    <main>
      <PageBody>
        <EmptyState
          title={title}
          body={<span role="alert">{body}</span>}
          action={!suspended && providers.map((provider) => (
            <a
              key={provider.id}
              className="ui-action ui-action--accent ui-action--md"
              href={getProviderLoginUrl(provider.startUrl)}
              onClick={rememberSignInReturn}
            >
              {provider.label}
            </a>
          ))}
        />
      </PageBody>
    </main>
  );
}
