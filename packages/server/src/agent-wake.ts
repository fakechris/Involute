/**
 * Wake failures reported by a local runner (INV-4028).
 *
 * A runner (`involute runner start`) wakes an agent's closed session for what
 * waits in its inbox. When the wake command fails twice in a row, nothing the
 * agent was told reaches it, and only a person can fix the machine. The runner
 * says so through `agent_inbox(wake_report)`; the row kept here is the live
 * state the owner's Needs you item is read from, and it goes the moment a wake
 * run succeeds or the registration is removed.
 */
import { createValidationError } from './errors.js';

import type { AgentWakeFailure, Prisma, PrismaClient } from '@prisma/client';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/** Failed wake runs in a row before the owner is told. */
export const WAKE_FAILURE_THRESHOLD = 2;
/** A row the runner stopped refreshing is no longer shown: the runner is gone, not failing. */
export const WAKE_FAILURE_SHOWN_MS = 24 * 60 * 60_000;

export interface WakeReport {
  registration: string;
  status: 'failing' | 'ok';
  failures: number;
  reason: string | null;
}

export function parseWakeReport(value: unknown): WakeReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw createValidationError('wake_report must be an object.');
  const input = value as Record<string, unknown>;
  const registration = typeof input.registration === 'string' ? input.registration.trim() : '';
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(registration)) throw createValidationError('wake_report.registration is the runner registration name: lowercase letters, digits and hyphens.');
  if (input.status !== 'failing' && input.status !== 'ok') throw createValidationError("wake_report.status is 'failing' or 'ok'.");
  const failures = input.failures === undefined ? 0 : Number(input.failures);
  if (!Number.isInteger(failures) || failures < 0) throw createValidationError('wake_report.failures is a whole number.');
  if (input.status === 'failing' && failures < WAKE_FAILURE_THRESHOLD) {
    throw createValidationError(`wake_report: report failing only after ${WAKE_FAILURE_THRESHOLD} failed wake runs in a row.`);
  }
  const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim().slice(0, 300) : null;
  return { registration, status: input.status, failures, reason };
}

/** Records or clears one registration's failure streak; returns the open row, or null once cleared. */
export async function recordWakeReport(
  prisma: DatabaseClient,
  input: { actorId: string; teamId: string | null; repository: string; report: WakeReport; now?: Date },
): Promise<AgentWakeFailure | null> {
  const { actorId, report } = input;
  const key = { actorId_registration: { actorId, registration: report.registration } };
  if (report.status === 'ok') {
    await prisma.agentWakeFailure.deleteMany({ where: { actorId, registration: report.registration } });
    return null;
  }
  const now = input.now ?? new Date();
  // `since` is kept from the first report of the streak: one item per streak, never a second.
  return prisma.agentWakeFailure.upsert({
    where: key,
    create: { actorId, teamId: input.teamId, registration: report.registration, repository: input.repository, failures: report.failures, reason: report.reason, since: now, reportedAt: now },
    update: { failures: report.failures, reason: report.reason, repository: input.repository, teamId: input.teamId, reportedAt: now },
  });
}
