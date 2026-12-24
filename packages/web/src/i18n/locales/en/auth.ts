import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

/** Signing in and the first-run guide: what a person reads before the app opens. */
export const auth = {
  'auth.error.suspended.title': 'This account is suspended',
  'auth.error.suspended.body': 'Ask a workspace admin to reactivate your account.',
  'auth.error.notInvited.title': 'This workspace is invite-only',
  'auth.error.notInvited.body': 'Sign in with the account that was invited, or ask a workspace admin for an invitation.',
  'auth.error.emailRequired.title': 'This account has no email address',
  'auth.error.emailRequired.body': 'Add an email address to the account in the sign-in system, then try again.',
  'auth.error.emailUnverified.title': 'The email address of this account is not verified',
  'auth.error.emailUnverified.body': 'The sign-in system does not confirm that this address is yours. Ask the person who runs this server to turn on organisation mailboxes in the sign-in system, or to accept contact addresses in the server settings.',
  'auth.error.failed.title': 'Could not sign in',
  'auth.error.failed.body': 'Sign in again to return to the page you were trying to open.',

  'auth.signIn.title': 'Sign in to continue',
  'auth.signIn.checking': 'Checking sign-in options…',
  'auth.signIn.unavailable': 'Sign-in isn’t available right now. Contact your workspace admin for help.',
  'auth.signIn.private': 'This workspace is private. Sign in to return to this page.',
  'auth.signIn.google': 'Sign in with Google',

  'auth.onboarding.checking': 'Checking this workspace…',
  'auth.onboarding.didNotAnswer': 'The server did not answer. Check that it is running, then reload this page.',
  'auth.onboarding.didNotAnswerRetry': 'The server did not answer. Check that it is running, then try again.',
  'auth.onboarding.didNotWork': 'That did not work. Try again.',
  'auth.onboarding.refusal': '{{title}}. {{body}}',
  'auth.onboarding.setUp.title': 'Set up this workspace',
  'auth.onboarding.setUp.hint': 'The first person who signs in becomes the administrator.',
  'auth.onboarding.ready.title': 'This workspace is set up',
  'auth.onboarding.ready.admin': 'You are an administrator of this workspace.',
  'auth.onboarding.ready.signIn': 'This workspace has an administrator. Sign in with the account you were invited with.',
  'auth.onboarding.openBoard': 'Open the board',
  'auth.onboarding.openBoard.meta': 'Board',
  'auth.onboarding.inviteTeam': 'Invite your team',
  'auth.onboarding.inviteTeam.meta': 'Members',
  'auth.onboarding.connectRepository': 'Connect a repository',
  'auth.onboarding.connectRepository.meta': 'GitHub',

  'auth.onboarding.prove.title': '{{step}}. Prove you own this deployment',
  'auth.onboarding.prove.hint': 'Read the setup code in the server log and type it here.',
  'auth.onboarding.prove.code': 'Setup code',
  'auth.onboarding.prove.checking': 'Checking…',
  'auth.onboarding.prove.check': 'Check the code',

  'auth.onboarding.account.title': '{{step}}. Choose the account system',
  'auth.onboarding.account.hint': 'Everybody in this workspace signs in with the account system you choose here.',
  'auth.onboarding.account.notOffered': 'Not offered by this deployment',
  'auth.onboarding.account.ready': 'Ready',
  'auth.onboarding.account.needsDetails': 'Needs the application details',
  'auth.onboarding.account.chosen': 'Chosen',
  'auth.onboarding.account.use': 'Use {{name}}',
  'auth.onboarding.account.addDetails': 'Add the details',

  'auth.onboarding.details.title': '{{step}}. Add the application details',
  'auth.onboarding.details.hint': 'Register this address in {{name}}, then type the application key and the application secret here.',
  'auth.onboarding.details.key': 'Application key',
  'auth.onboarding.details.keyPlaceholder': 'The key from the application page',
  'auth.onboarding.details.secret': 'Application secret',
  'auth.onboarding.details.saving': 'Saving…',
  'auth.onboarding.details.save': 'Save the details',

  'auth.onboarding.signIn.title': '{{step}}. Sign in',
  'auth.onboarding.signIn.hint': 'Sign in with {{name}}. That account becomes the administrator.',

  // The sign-in buttons, and the dev-only hint below them.
  'auth.authRequired': 'Authentication required',
  'auth.devHint':
    'Sign in with Google to use the board, or set `{{env}}` / localStorage `{{storage}}` for trusted local development.',
  'auth.devDefaultHint':
    'The board used the default development token, but the API rejected it. Set `{{env}}` or store a valid token in localStorage under `{{storage}}`, then reload.',
} as const satisfies Record<string, MessageTemplate>;
