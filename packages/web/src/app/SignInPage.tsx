import { LanguageControl } from '../components/LanguageControl';
import { PageBody } from '../components/layout';
import { EmptyState } from '../components/status';
import { useT } from '../i18n';
import { describeAuthError } from '../lib/auth-errors';
import { getProviderLoginUrl, rememberSignInReturn, type SessionState } from '../lib/session';

export function SignInPage({ session, authError }: { session: SessionState | null | undefined; authError: string | null }) {
  const t = useT();
  const providers = session?.authProviders.length
    ? session.authProviders
    : session?.googleOAuthConfigured
      ? [{ id: 'google', name: 'Google', label: t('auth.signIn.google'), startUrl: '/auth/google/start' }]
      : [];
  const refusal = describeAuthError(authError);
  const suspended = authError === 'suspended';
  const title = refusal ? refusal.title : t('auth.signIn.title');
  const body = refusal
    ? refusal.body
    : session === undefined
      ? t('auth.signIn.checking')
      : providers.length === 0
        ? t('auth.signIn.unavailable')
        : t('auth.signIn.private');

  return (
    <main>
      <PageBody>
        <EmptyState
          title={title}
          body={<span role="alert">{body}</span>}
          action={
            <>
              {!suspended && providers.map((provider) => (
                <a
                  key={provider.id}
                  className="ui-action ui-action--accent ui-action--md"
                  href={getProviderLoginUrl(provider.startUrl)}
                  onClick={rememberSignInReturn}
                >
                  {provider.label}
                </a>
              ))}
              {/* Before an account exists, this is the only place to choose the language. */}
              <div className="auth-language">
                <LanguageControl />
              </div>
            </>
          }
        />
      </PageBody>
    </main>
  );
}
