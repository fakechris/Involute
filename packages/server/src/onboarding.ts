/**
 * The first-run guide (INV-3348).
 *
 * A fresh deployment had no way in: the first administrator had to be named in
 * the environment (`ADMIN_EMAIL_ALLOWLIST`) or created with a command inside
 * the container. This module is the product-shaped way in:
 *
 *   ① the operator proves they own the deployment with a setup code;
 *   ② they choose the account system the workspace signs in with;
 *   ③ the first person who signs in through it becomes the administrator.
 *
 * The setup code is **derived from a deployment secret** rather than stored:
 * it survives restarts, needs no database row, and exists in exactly two
 * places — the operator's environment and the server log. Nothing about the
 * first administrator is written to disk before it happens.
 *
 * The rule that keeps this safe: a sign-in may only create the first
 * administrator when the workspace has never had one (`onboardedAt` is null)
 * **and** the caller proved the setup code. Without a code — a deployment with
 * no signing secret at all — the mode is `open` and the server says so in its
 * log, because that is a deliberate choice by whoever runs the deployment.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

import type { Prisma, PrismaClient } from '@prisma/client';

import { serializeCookie } from './session.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/** The cookie that remembers "this browser passed the setup code". */
export const ONBOARDING_SETUP_COOKIE_NAME = 'involute_onboarding';

/** The workspace settings row the onboarding state lives on. */
export const WORKSPACE_ONBOARDING_ROW_ID = 'workspace';

/**
 * `setup-code` asks for the code; `open` lets the first sign-in in become the
 * administrator without one (a private deployment may want that; a public one
 * should not).
 */
export type OnboardingMode = 'setup-code' | 'open';

export interface OnboardingSetup {
  mode: OnboardingMode;
  /** The code the operator types; null in `open` mode. */
  code: string | null;
  /** The key that signs the setup cookie; null in `open` mode. */
  key: string | null;
}

export interface WorkspaceOnboarding {
  /** The account system this workspace signs in with; null until one is chosen. */
  authProvider: string | null;
  /** When the first administrator appeared; null while the workspace is new. */
  onboardedAt: Date | null;
}

/** A sign-in line, as the onboarding page needs to show it. */
export interface OnboardingProviderView {
  id: string;
  /** The short name of the account system: "Google", "钉钉", "飞书". */
  name: string;
  label: string;
  /** Whether the deployment has the credentials this line needs. */
  configured: boolean;
  /** Whether this deployment offers the line at all. */
  enabled: boolean;
  startUrl: string;
  /** The URL the operator registers in the identity provider's console. */
  callbackUrl: string;
}

export interface OnboardingState {
  /** Somebody is an administrator: the workspace is past onboarding. */
  initialized: boolean;
  /** The workspace has been through onboarding at least once. */
  onboarded: boolean;
  /** Whether the operator still has to type a setup code. */
  setupRequired: boolean;
  /** Whether this browser already passed the setup code. */
  setupVerified: boolean;
  /** The chosen account system, or null while none is chosen. */
  selectedProvider: string | null;
  providers: OnboardingProviderView[];
}

/**
 * Read the onboarding setup from the environment.
 *
 * An explicit `ONBOARDING_SETUP_CODE` wins; otherwise the code is derived from
 * a deployment secret. With neither, the deployment runs in `open` mode.
 *
 * `ONBOARDING_SETUP_MODE=open` says so out loud: a deployment that has a
 * secret but wants no code (a private one whose only colleague is the
 * operator) says it in the environment rather than losing the secret.
 */
export function resolveOnboardingSetup(env: NodeJS.ProcessEnv): OnboardingSetup {
  if (env.ONBOARDING_SETUP_MODE?.trim().toLowerCase() === 'open') {
    return { mode: 'open', code: null, key: null };
  }

  const explicit = env.ONBOARDING_SETUP_CODE?.trim();
  if (explicit) {
    return { mode: 'setup-code', code: explicit, key: explicit };
  }

  const secret = env.ONBOARDING_SETUP_SECRET?.trim() || env.VIEWER_ASSERTION_SECRET?.trim();
  if (secret) {
    return { mode: 'setup-code', code: deriveSetupCode(secret), key: secret };
  }

  return { mode: 'open', code: null, key: null };
}

/**
 * The setup code for a secret: a stable, readable token the operator can copy
 * from the server log into the onboarding page.
 */
export function deriveSetupCode(secret: string): string {
  const digest = createHmac('sha256', secret).update('involute:onboarding-setup').digest('hex');
  return (digest.slice(0, 16).toUpperCase().match(/.{1,4}/g) ?? []).join('-');
}

/** Compare in constant time, so a wrong code leaks nothing about the right one. */
export function verifySetupCode(candidate: string | null | undefined, expected: string | null): boolean {
  if (!expected || !candidate) return false;
  const given = normalizeSetupCode(candidate);
  const wanted = normalizeSetupCode(expected);
  if (!given || !wanted) return false;
  return timingSafeEqual(Buffer.from(given.padEnd(64, '0')), Buffer.from(wanted.padEnd(64, '0')));
}

/** People type the code with spaces, dashes or in lower case. */
export function normalizeSetupCode(value: string): string {
  return value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

/** The cookie value that remembers a verified setup code. */
export function signSetupToken(key: string, ttlSeconds = 30 * 60): string {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + ttlSeconds * 1000 })).toString('base64url');
  return `${payload}.${setupTokenSignature(key, payload)}`;
}

/** Whether a setup cookie is present and still valid. */
export function verifySetupToken(key: string | null, token: string | null | undefined): boolean {
  if (!key || !token) return false;
  const separator = token.lastIndexOf('.');
  if (separator <= 0) return false;
  const payload = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  const expected = setupTokenSignature(key, payload);
  if (signature.length !== expected.length) return false;
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: number };
    return typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function setupTokenSignature(key: string, payload: string): string {
  return createHmac('sha256', key).update(`involute:onboarding-token:${payload}`).digest('base64url');
}

/** The cookie that remembers "this browser passed the setup code". */
export function serializeOnboardingCookie(
  value: string,
  options: { maxAgeSeconds?: number; secure?: boolean } = {},
): string {
  return serializeCookie(ONBOARDING_SETUP_COOKIE_NAME, value, {
    httpOnly: true,
    maxAgeSeconds: options.maxAgeSeconds ?? 30 * 60,
    sameSite: 'Lax',
    secure: options.secure ?? false,
  });
}

export function serializeExpiredOnboardingCookie(secure = false): string {
  return serializeCookie(ONBOARDING_SETUP_COOKIE_NAME, '', {
    expires: new Date(0),
    httpOnly: true,
    maxAgeSeconds: 0,
    sameSite: 'Lax',
    secure,
  });
}

/** The onboarding state stored on the workspace row. */
export async function readWorkspaceOnboarding(prisma: DatabaseClient): Promise<WorkspaceOnboarding> {
  const row = await prisma.workspaceSettings.findUnique({
    where: { id: WORKSPACE_ONBOARDING_ROW_ID },
    select: { authProvider: true, onboardedAt: true },
  });

  return {
    authProvider: row?.authProvider ?? null,
    onboardedAt: row?.onboardedAt ?? null,
  };
}

/**
 * Choose the account system this workspace signs in with.
 *
 * The choice is the workspace's, not a person's: it says which identity
 * provider everybody in this workspace uses.
 */
export async function writeWorkspaceAuthProvider(prisma: DatabaseClient, providerId: string): Promise<void> {
  await prisma.workspaceSettings.upsert({
    where: { id: WORKSPACE_ONBOARDING_ROW_ID },
    create: { id: WORKSPACE_ONBOARDING_ROW_ID, authProvider: providerId },
    update: { authProvider: providerId },
  });
}

/**
 * Record that the workspace has an administrator now.
 *
 * `onboardedAt` is the moment the workspace stopped being new; from then on
 * the invite-only rule applies as it always did.
 */
export async function markWorkspaceOnboarded(
  prisma: DatabaseClient,
  options: { authProvider?: string | null | undefined } = {},
): Promise<void> {
  const existing = await readWorkspaceOnboarding(prisma);
  const authProvider = options.authProvider ?? existing.authProvider;

  await prisma.workspaceSettings.upsert({
    where: { id: WORKSPACE_ONBOARDING_ROW_ID },
    create: {
      id: WORKSPACE_ONBOARDING_ROW_ID,
      authProvider,
      onboardedAt: new Date(),
    },
    update: {
      ...(authProvider ? { authProvider } : {}),
      onboardedAt: new Date(),
    },
  });
}
