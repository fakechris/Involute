/**
 * The address this deployment answers on (INV-3372).
 *
 * A deployment that knows its address carries it in `APP_ORIGIN`, and that is
 * the end of it. A deployment that does not — a fresh cluster whose operator
 * has not written anything down yet — learns it from the browser that opened
 * the first-run guide, and remembers it on the workspace row.
 *
 * Learning it from the request is only safe because the setup code protects
 * that step: whoever proves they own the installation is the operator, and the
 * address they came from is the address they are looking at.
 */

import type { IncomingMessage } from 'node:http';

import type { PrismaClient } from '@prisma/client';

/** The fallback when nothing else says: the server's own address. */
export const FALLBACK_ORIGIN = 'http://localhost:4201';

/**
 * The origin a request came from: the host it asked for, with the scheme the
 * proxy says it used.
 */
export function originFromRequest(request: IncomingMessage): string | null {
  const headers = request.headers;
  const forwardedHost = firstHeader(headers['x-forwarded-host']);
  const host = forwardedHost ?? firstHeader(headers.host);
  if (!host) {
    return null;
  }

  const forwardedProto = firstHeader(headers['x-forwarded-proto']);
  const protocol = forwardedProto === 'https' ? 'https' : forwardedProto === 'http' ? 'http' : 'http';

  try {
    return new URL(`${protocol}://${host}`).origin;
  } catch {
    return null;
  }
}

function firstHeader(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) {
    return value[0]?.split(',')[0]?.trim() || null;
  }
  return value?.split(',')[0]?.trim() || null;
}

/** The address the workspace remembers, when it remembers one. */
export async function readWorkspaceOrigin(prisma: PrismaClient): Promise<string | null> {
  const row = await prisma.workspaceSettings.findUnique({
    where: { id: 'workspace' },
    select: { appOrigin: true },
  });

  return row?.appOrigin ?? null;
}

/**
 * The address to put in a link a person receives: the environment's when it
 * has one, the address the workspace remembered otherwise.
 */
export async function resolveEffectiveOrigin(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const fromEnvironment = env.APP_ORIGIN?.trim();
  if (fromEnvironment) {
    return fromEnvironment;
  }

  return (await readWorkspaceOrigin(prisma)) ?? FALLBACK_ORIGIN;
}

/** Remember the address the workspace answers on. */
export async function writeWorkspaceOrigin(prisma: PrismaClient, origin: string): Promise<void> {
  await prisma.workspaceSettings.upsert({
    where: { id: 'workspace' },
    create: { id: 'workspace', appOrigin: origin },
    update: { appOrigin: origin },
  });
}
