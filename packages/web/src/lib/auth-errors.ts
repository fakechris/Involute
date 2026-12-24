import { t, type PlainMessageKey } from '../i18n';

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

type MessagePair = [title: PlainMessageKey, body: PlainMessageKey];

/** The reason the server sends, and the two messages that explain it. A Map, so a reason such as "constructor" finds nothing. */
const REASONS = new Map<string, MessagePair>([
  ['suspended', ['auth.error.suspended.title', 'auth.error.suspended.body']],
  ['not_invited', ['auth.error.notInvited.title', 'auth.error.notInvited.body']],
  ['email_required', ['auth.error.emailRequired.title', 'auth.error.emailRequired.body']],
  ['email_unverified', ['auth.error.emailUnverified.title', 'auth.error.emailUnverified.body']],
]);

const FAILED: MessagePair = ['auth.error.failed.title', 'auth.error.failed.body'];

export function describeAuthError(authError: string | null | undefined): AuthErrorMessage | null {
  if (!authError) {
    return null;
  }

  const [title, body] = REASONS.get(authError) ?? FAILED;
  return { title: t(title), body: t(body) };
}
