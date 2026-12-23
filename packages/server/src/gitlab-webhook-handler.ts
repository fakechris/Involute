// packages/server/src/gitlab-webhook-handler.ts (INV-3494)
//
// HTTP handler for /api/webhooks/gitlab plus the durable-receipt processor.
// A GitLab webhook carries a shared secret in `X-Gitlab-Token`; the token is
// matched (timing-safe) against the deployment's GITLAB_WEBHOOK_SECRET or one
// team's GitLabConnection, and the repository is routed by provider+host+path
// from the work graph (a private GitLab may live at any hostname).

import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { InboundGitHubDelivery, Prisma, PrismaClient, WorkflowStateType } from '@prisma/client';
import { normalizeCodeHostHost } from '@turnkeyai/involute-shared';

import { tryAutoAccept } from './auto-accept-gate.js';
import { enqueueWorkEvent } from './event-outbox.js';
import { ACCEPTANCE_POLICY } from './evidence-contract.js';
import { acceptInboundDelivery, InboundRequestError, safeErrorCode } from './github-inbound.js';
import { resolveCanonicalIssueRef, resolveRepoRoute, routeHost, type RepoRoute } from './github-repo-routes.js';
import { applyMonotonicForward, applyProvenanceRollback } from './github-webhook-state-machine.js';
import { enqueueIssueTask } from './github-webhook-handler.js';
import { verifyGitLabWebhookToken } from './gitlab-connections.js';
import { emitOpsAlert, type DeferredOpsAlert, type OpsAlert } from './ops-alerts.js';
import { GITLAB_WEBHOOK_ACTOR } from './service-actors.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;
interface GitLabProcessingOptions {
  deferredAlerts?: DeferredOpsAlert[];
}

export interface GitLabProjectRef {
  id?: number;
  path_with_namespace: string;
  web_url?: string;
  git_http_url?: string;
  home_page?: string;
}

export interface GitLabMergeRequestPayload {
  object_kind?: string;
  project: GitLabProjectRef;
  object_attributes: {
    id: number;
    iid: number;
    title: string;
    state?: string | undefined;
    action?: string | undefined;
    url?: string | undefined;
    merge_commit_sha?: string | null;
    squash_commit_sha?: string | null;
    source_branch: string;
    target_branch?: string | undefined;
    updated_at?: string | undefined;
  };
  user?: { username?: string; name?: string };
}

export interface GitLabPushPayload {
  object_kind?: string;
  ref: string;
  before?: string | null;
  after?: string | null;
  project: GitLabProjectRef;
  user_username?: string;
}

type UnverifiedReferenceReason = 'unknown-identifier' | 'team-mismatch' | 'terminal-issue-reference' | 'project-mismatch';

function hostOfProject(project: GitLabProjectRef | undefined): string | null {
  if (!project) return null;
  for (const candidate of [project.web_url, project.git_http_url, project.home_page]) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue;
    try {
      const host = normalizeCodeHostHost(new URL(candidate).host);
      if (host) return host;
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

function readRepoProject(payload: unknown): GitLabProjectRef | null {
  const project = (payload as { project?: unknown } | null)?.project;
  if (!project || typeof project !== 'object' || Array.isArray(project)) return null;
  const candidate = project as Record<string, unknown>;
  return typeof candidate.path_with_namespace === 'string' && candidate.path_with_namespace.trim()
    ? (candidate as unknown as GitLabProjectRef)
    : null;
}

async function emitUnverifiedReferenceAlert(
  prisma: DatabaseClient,
  input: {
    deferredAlerts?: DeferredOpsAlert[] | undefined;
    repository: string;
    host: string;
    mrIid: number | null;
    mrTitle: string | null;
    mrUrl: string | null;
    branch: string;
    identifier: string;
    reason: UnverifiedReferenceReason;
    sender?: string | null;
  },
): Promise<void> {
  const ref = input.mrIid ? `MR !${input.mrIid}` : `branch ${input.branch}`;
  const label = `${input.host}/${input.repository}`;
  const alert: OpsAlert = {
    kind: 'gitlab.unverified_reference',
    summary: `Unverified work reference: ${ref} on ${label} → ${input.identifier} (${input.reason})`,
    details: {
      repository: input.repository, host: input.host, mrIid: input.mrIid, mrTitle: input.mrTitle,
      mrUrl: input.mrUrl, branch: input.branch, identifier: input.identifier,
      reason: input.reason, sender: input.sender ?? null,
    },
  };
  const url = process.env.OPS_WEBHOOK_URL?.trim() || null;
  if (input.deferredAlerts) input.deferredAlerts.push({ alert, url });
  else await emitOpsAlert(prisma, alert, url);
}

function issueMatchesRouteRepo(
  issue: { repository: string | null; repositoryProvider?: string | null; repositoryHost?: string | null },
  route: RepoRoute,
): boolean {
  if ((issue.repository ?? '').toLowerCase().trim() !== route.repository.toLowerCase().trim()) return false;
  if ((issue.repositoryProvider ?? 'github') !== 'gitlab') return false;
  return (issue.repositoryHost ?? '').toLowerCase() === routeHost(route).toLowerCase();
}

function readRawBody(request: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalLength = 0;
    let exceeded = false;
    request.on('data', (chunk: Buffer) => {
      if (exceeded) return;
      totalLength += chunk.length;
      if (totalLength > maxBytes) {
        exceeded = true;
        chunks.length = 0;
        reject(new InboundRequestError(413, 'PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

export function gitLabEventKind(header: string): 'merge_request' | 'push' | null {
  const value = header.trim().toLowerCase();
  if (value === 'merge request hook') return 'merge_request';
  if (value === 'push hook') return 'push';
  return null;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InboundRequestError(400, 'INVALID_PAYLOAD');
  return value as Record<string, unknown>;
}

function textField(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new InboundRequestError(400, 'INVALID_PAYLOAD');
  return value;
}

/** Validate the stored payload shape and return the repository path it names. */
export function validateGitLabPayload(eventType: string, value: unknown): string {
  const payload = object(value);
  const project = object(payload.project);
  const repository = textField(project.path_with_namespace);
  if (repository.length > 512) throw new InboundRequestError(400, 'INVALID_PAYLOAD');
  if (eventType === 'merge_request') {
    const attrs = object(payload.object_attributes);
    if (!Number.isSafeInteger(attrs.id) || (attrs.id as number) <= 0 ||
        !Number.isSafeInteger(attrs.iid) || (attrs.iid as number) <= 0) {
      throw new InboundRequestError(400, 'INVALID_PAYLOAD');
    }
    textField(attrs.title);
    textField(attrs.source_branch);
    if (attrs.updated_at !== undefined && !Number.isFinite(Date.parse(String(attrs.updated_at)))) {
      throw new InboundRequestError(400, 'INVALID_PAYLOAD');
    }
  } else if (eventType === 'push') {
    textField(payload.ref);
  } else {
    throw new InboundRequestError(400, 'UNSUPPORTED_EVENT');
  }
  return repository;
}

export interface GitLabWebhookOptions {
  prisma: PrismaClient;
  env?: NodeJS.ProcessEnv;
}

/**
 * Handle an incoming GitLab webhook. The secret is matched per connection
 * (configured host) or with GITLAB_WEBHOOK_SECRET; accepted deliveries are
 * stored durably (provider `gitlab`) before the response is sent.
 */
export async function handleGitLabWebhook(
  options: GitLabWebhookOptions,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<boolean> {
  const url = request.url ?? '';
  if (url.split('?')[0] !== '/api/webhooks/gitlab') return false;
  const env = options.env ?? process.env;
  if (request.method !== 'POST') {
    response.statusCode = 405;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ error: 'Method not allowed' }));
    return true;
  }
  try {
    const rawBody = await readRawBody(request, 5 * 1024 * 1024);
    let payload: unknown;
    try { payload = JSON.parse(rawBody.toString('utf-8')); }
    catch { throw new InboundRequestError(400, 'INVALID_JSON'); }

    const token = request.headers['x-gitlab-token'];
    if (typeof token !== 'string' || !token) {
      response.statusCode = 401;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ error: 'Invalid token' }));
      return true;
    }
    const project = readRepoProject(payload);
    const payloadHost = hostOfProject(project ?? undefined);
    const matched = await verifyGitLabWebhookToken(options.prisma, token, payloadHost, env);
    if (!matched) {
      response.statusCode = 401;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ error: 'Invalid token' }));
      return true;
    }
    const host = payloadHost ?? (matched.connection ? normalizeCodeHostHost(matched.connection.host) : null);

    const eventHeader = request.headers['x-gitlab-event'];
    const eventType = typeof eventHeader === 'string' ? gitLabEventKind(eventHeader) : null;
    if (!eventType) {
      response.statusCode = 200;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ ok: true }));
      return true;
    }
    const repository = validateGitLabPayload(eventType, payload);

    // A connection may only move work of the team that owns it.
    if (matched.connection && host) {
      const route = await resolveRepoRoute(options.prisma, repository, { provider: 'gitlab', host });
      if (route) {
        const team = await options.prisma.team.findUnique({ where: { key: route.teamKey }, select: { id: true } });
        if (team && team.id !== matched.connection.teamId) {
          console.log(`[gitlab-webhook] Connection ${matched.connection.id} is not connected to team ${route.teamKey}; ignoring ${repository}`);
          response.statusCode = 200;
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify({ ok: true }));
          return true;
        }
      }
    }

    const rawDeliveryId = request.headers['x-gitlab-event-uuid'] ?? request.headers['x-gitlab-webhook-uuid'];
    const deliveryId = typeof rawDeliveryId === 'string' && rawDeliveryId.trim()
      ? rawDeliveryId.trim()
      : createHash('sha256').update(rawBody).digest('hex');
    if (!deliveryId || deliveryId.length > 200) throw new InboundRequestError(400, 'INVALID_DELIVERY_ID');

    // Older or stripped payloads may omit project.web_url; keep the host the token matched,
    // so the stored event resolves to the same route later (the worker has no request context).
    let storedPayload = payload;
    if (!payloadHost && host) {
      const project = readRepoProject(payload);
      if (project) {
        storedPayload = {
          ...(payload as Record<string, unknown>),
          project: { ...project, web_url: `https://${host}/${project.path_with_namespace}` },
        };
      }
    }

    const receipt = await acceptInboundDelivery(options.prisma, 'gitlab', {
      deliveryId, eventType, repository, payload: storedPayload as Prisma.InputJsonObject, rawBody,
    });
    response.statusCode = 200;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ ok: true, receipt_id: receipt.id }));
    return true;
  } catch (error) {
    const status = error instanceof InboundRequestError ? error.status : 503;
    const code = error instanceof InboundRequestError ? error.code : 'RECEIPT_UNAVAILABLE';
    if (!response.headersSent) {
      response.statusCode = status;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ error: code }));
    }
    if (code === 'DELIVERY_PAYLOAD_CONFLICT') {
      await emitOpsAlert(options.prisma, {
        kind: 'gitlab_inbound.payload_conflict', summary: 'GitLab delivery ID reused with conflicting payload',
        details: { deliveryId: request.headers['x-gitlab-event-uuid'] ?? null },
      }, env.OPS_WEBHOOK_URL?.trim() || null);
    } else if (status === 503) {
      console.error(`[gitlab-inbound] Receipt acceptance failed: ${safeErrorCode(error)}`);
    }
    return true;
  }
}

function isOpenAction(action: string): boolean { return action === 'open' || action === 'reopen'; }
function isMergedEvent(attrs: GitLabMergeRequestPayload['object_attributes']): boolean { return attrs.state === 'merged'; }
function isReferenceCheckAction(action: string): boolean { return action === 'open' || action === 'reopen' || action === 'update'; }

/**
 * Process a GitLab merge request hook through the dual-track CAS state
 * machine: open/reopen → REVIEW, merged → REVIEW (evidence, human reviews),
 * close without merge → provenance rollback when this MR opened the review.
 */
export async function processGitLabMergeRequestEvent(
  prisma: DatabaseClient,
  payload: GitLabMergeRequestPayload,
  options: GitLabProcessingOptions = {},
): Promise<void> {
  const attrs = payload.object_attributes;
  const project = payload.project;
  const host = hostOfProject(project);
  if (!host) {
    console.log(`[gitlab-webhook] No host in payload for ${project.path_with_namespace}; ignoring`);
    return;
  }
  const repository = project.path_with_namespace;
  const route = await resolveRepoRoute(prisma as PrismaClient, repository, { provider: 'gitlab', host });
  if (!route) {
    console.log(`[gitlab-webhook] No GitLab route configured for ${host}/${repository}`);
    return;
  }
  const action = attrs.action ?? (attrs.state === 'merged' ? 'merge' : attrs.state === 'closed' ? 'close' : 'open');
  const url = attrs.url ?? `${project.web_url ?? `https://${host}/${repository}`}/-/merge_requests/${attrs.iid}`;
  const branch = attrs.source_branch;
  const title = attrs.title;
  const ref = resolveCanonicalIssueRef({ branch, title, route });
  if (!ref) {
    console.log(`[gitlab-webhook] No issue identifier found in MR !${attrs.iid} (${title}) on ${repository}`);
    return;
  }
  const identifier = ref.identifier;
  const issue = await prisma.issue.findUnique({
    where: { identifier },
    include: { state: true, team: true },
  });
  const alertBase = {
    deferredAlerts: options.deferredAlerts,
    repository, host, mrIid: attrs.iid, mrTitle: title, mrUrl: url, branch, identifier,
    sender: payload.user?.username ?? null,
  };
  if (!issue) {
    console.log(`[gitlab-webhook] Issue ${identifier} not found in database`);
    if (isReferenceCheckAction(action)) await emitUnverifiedReferenceAlert(prisma, { ...alertBase, reason: 'unknown-identifier' });
    return;
  }
  if (issue.team.key !== route.teamKey) {
    console.log(`[gitlab-webhook] Team mismatch: issue ${identifier} belongs to team ${issue.team.key}, but GitLab route ${repository} is team ${route.teamKey}`);
    if (isReferenceCheckAction(action)) await emitUnverifiedReferenceAlert(prisma, { ...alertBase, reason: 'team-mismatch' });
    return;
  }
  if (ref.viaAlias && !issueMatchesRouteRepo(issue, route)) {
    console.log(`[gitlab-webhook] Project mismatch: ${identifier} referenced via alias ${route.alias} on ${host}/${repository}, but issue repository is ${issue.repository ?? 'none'}`);
    if (isReferenceCheckAction(action)) await emitUnverifiedReferenceAlert(prisma, { ...alertBase, reason: 'project-mismatch' });
    return;
  }
  if (isReferenceCheckAction(action) && (issue.state.type === 'COMPLETED' || issue.state.type === 'CANCELED')) {
    await emitUnverifiedReferenceAlert(prisma, { ...alertBase, reason: 'terminal-issue-reference' });
  }

  const merged = isMergedEvent(attrs);
  const closedUnmerged = !merged && (action === 'close' || attrs.state === 'closed');
  if (!isOpenAction(action) && !merged && !closedUnmerged) return;

  const prIdStr = `gitlab:${attrs.id}`;
  const eventTimestamp = attrs.updated_at && Number.isFinite(Date.parse(attrs.updated_at)) ? attrs.updated_at : new Date().toISOString();
  const mergeSha = (attrs.merge_commit_sha ?? attrs.squash_commit_sha ?? null) || null;

  await serializeIssue(prisma, issue.id, async () => {
    if (isOpenAction(action)) {
      const eventSourceKey = `gitlab_mr_${attrs.id}_${action}_${eventTimestamp}`;
      await transact(prisma, async (tx) => {
        const result = await applyMonotonicForward(tx, {
          issueId: issue.id,
          teamId: issue.teamId,
          targetStateType: 'REVIEW' as WorkflowStateType,
          eventSourceKey,
          eventType: `merge_request.${action}`,
          sourcePrId: prIdStr,
          eventTimestamp,
          serviceActor: GITLAB_WEBHOOK_ACTOR,
          payload: { provider: 'gitlab', host, mrId: attrs.id, mrNumber: attrs.iid, mrTitle: title, mrUrl: url, branch },
        });
        if (result.applied) await enqueueGitLabStateChange(tx, issue, result.newStateType);
        if (result.duplicate) {
          console.log(`[gitlab-webhook] MR !${attrs.iid} ${action} duplicate ignored for ${identifier}`);
          return;
        }
        const existingEvidence = await tx.workEvidence.findFirst({ where: { workId: issue.id, url } });
        if (!existingEvidence) {
          await tx.workEvidence.create({
            data: { workId: issue.id, kind: 'PR', url, summary: `GitLab MR !${attrs.iid}: ${title}` },
          });
        }
        console.log(`[gitlab-webhook] MR !${attrs.iid} ${action} → ${identifier}: ${result.reason}`);
      });
    } else if (merged) {
      const eventSourceKey = `gitlab_mr_${attrs.id}_merged_${eventTimestamp}`;
      await transact(prisma, async (tx) => {
        const result = await applyMonotonicForward(tx, {
          issueId: issue.id,
          teamId: issue.teamId,
          targetStateType: ACCEPTANCE_POLICY.mergeTarget,
          eventSourceKey,
          eventType: 'merge_request.merged',
          eventTimestamp,
          serviceActor: GITLAB_WEBHOOK_ACTOR,
          payload: { provider: 'gitlab', host, mrId: attrs.id, mrNumber: attrs.iid, mrTitle: title, mrUrl: url, mergeCommitSha: mergeSha },
        });
        if (result.applied) await enqueueGitLabStateChange(tx, issue, result.newStateType);
        if (result.duplicate) {
          console.log(`[gitlab-webhook] MR !${attrs.iid} merged duplicate ignored for ${identifier}`);
          return;
        }
        const reviewStates = await tx.workflowState.findMany({ where: { teamId: issue.teamId, type: 'REVIEW' }, select: { id: true } });
        await tx.issue.updateMany({
          where: { id: issue.id, stateId: { in: reviewStates.map((state) => state.id) },
            OR: [{ lastAppliedEventTime: null }, { lastAppliedEventTime: { lte: new Date(eventTimestamp) } }] },
          data: { stateSourcePrId: null, lastAppliedEventTime: new Date(eventTimestamp) },
        });
        const summary = `GitLab MR !${attrs.iid}: ${title} (Merged${mergeSha ? ` in ${mergeSha.slice(0, 7)}` : ''})`;
        const existingEvidence = await tx.workEvidence.findFirst({ where: { workId: issue.id, url, summary } });
        if (!existingEvidence) await tx.workEvidence.create({ data: { workId: issue.id, kind: 'PR', url, summary } });
        await tryAutoAccept(tx, issue.id);
        console.log(`[gitlab-webhook] MR !${attrs.iid} merged → ${identifier}: ${result.reason}`);
      });
    } else if (closedUnmerged) {
      const eventSourceKey = `gitlab_mr_${attrs.id}_unmerged_${eventTimestamp}`;
      await transact(prisma, async (tx) => {
        const result = await applyProvenanceRollback(tx, {
          issueId: issue.id,
          teamId: issue.teamId,
          prId: prIdStr,
          eventSourceKey,
          eventType: 'merge_request.closed_unmerged',
          eventTimestamp,
          serviceActor: GITLAB_WEBHOOK_ACTOR,
          payload: { provider: 'gitlab', host, mrId: attrs.id, mrNumber: attrs.iid, mrTitle: title, mrUrl: url },
        });
        if (result.applied) await enqueueGitLabStateChange(tx, issue, result.newStateType);
        if (result.duplicate) {
          console.log(`[gitlab-webhook] MR !${attrs.iid} unmerged duplicate ignored for ${identifier}`);
          return;
        }
        console.log(`[gitlab-webhook] MR !${attrs.iid} closed unmerged → ${identifier}: ${result.reason}`);
      });
    }
  });
}

function isZeroSha(value: string | null | undefined): boolean {
  return !value || /^0+$/.test(value);
}

/** Process a GitLab push hook: a newly created branch moves the work to STARTED. */
export async function processGitLabPushEvent(
  prisma: DatabaseClient,
  payload: GitLabPushPayload,
  options: GitLabProcessingOptions = {},
): Promise<void> {
  if (!payload.ref.startsWith('refs/heads/')) return;
  const before = payload.before ?? null;
  const after = payload.after ?? null;
  if (!isZeroSha(before) || isZeroSha(after)) return; // only creation of a branch
  const branch = payload.ref.slice('refs/heads/'.length);
  const project = payload.project;
  const host = hostOfProject(project);
  if (!host) return;
  const repository = project.path_with_namespace;
  const route = await resolveRepoRoute(prisma as PrismaClient, repository, { provider: 'gitlab', host });
  if (!route) {
    console.log(`[gitlab-webhook] No GitLab route configured for ${host}/${repository}`);
    return;
  }
  const ref = resolveCanonicalIssueRef({ branch, title: '', route });
  if (!ref) return;
  const identifier = ref.identifier;
  const issue = await prisma.issue.findUnique({
    where: { identifier },
    include: { state: true, team: true },
  });
  const alertBase = {
    deferredAlerts: options.deferredAlerts,
    repository, host, mrIid: null, mrTitle: null, mrUrl: null, branch, identifier,
    sender: payload.user_username ?? null,
  };
  if (!issue) {
    console.log(`[gitlab-webhook] Issue ${identifier} not found in database`);
    await emitUnverifiedReferenceAlert(prisma, { ...alertBase, reason: 'unknown-identifier' });
    return;
  }
  if (issue.team.key !== route.teamKey) {
    await emitUnverifiedReferenceAlert(prisma, { ...alertBase, reason: 'team-mismatch' });
    return;
  }
  if (ref.viaAlias && !issueMatchesRouteRepo(issue, route)) {
    await emitUnverifiedReferenceAlert(prisma, { ...alertBase, reason: 'project-mismatch' });
    return;
  }
  const eventSourceKey = `gitlab_branch_${host}/${repository}_${branch}_${after}`;
  await serializeIssue(prisma, issue.id, async () => {
    await transact(prisma, async (tx) => {
      const result = await applyMonotonicForward(tx, {
        issueId: issue.id,
        teamId: issue.teamId,
        targetStateType: 'STARTED' as WorkflowStateType,
        eventSourceKey,
        eventType: 'create.branch',
        serviceActor: GITLAB_WEBHOOK_ACTOR,
        payload: { provider: 'gitlab', host, branch, repository },
      });
      if (result.applied) await enqueueGitLabStateChange(tx, issue, result.newStateType);
      if (result.duplicate) return;
      console.log(`[gitlab-webhook] Branch create ${branch} → ${identifier}: ${result.reason}`);
    });
  });
}

/** Worker entry for stored GitLab receipts (provider `gitlab`). */
export async function processStoredGitLabEvent(
  tx: Prisma.TransactionClient,
  receipt: InboundGitHubDelivery,
): Promise<DeferredOpsAlert[]> {
  validateGitLabPayload(receipt.eventType, receipt.payload);
  const deferredAlerts: DeferredOpsAlert[] = [];
  if (receipt.eventType === 'merge_request') {
    await processGitLabMergeRequestEvent(tx, receipt.payload as unknown as GitLabMergeRequestPayload, { deferredAlerts });
  } else {
    await processGitLabPushEvent(tx, receipt.payload as unknown as GitLabPushPayload, { deferredAlerts });
  }
  return deferredAlerts;
}

function transact<T>(prisma: DatabaseClient, action: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return '$transaction' in prisma ? prisma.$transaction(action) : action(prisma);
}

function serializeIssue<T>(prisma: DatabaseClient, issueId: string, action: () => Promise<T>): Promise<T> {
  return '$transaction' in prisma ? enqueueIssueTask(issueId, action) : action();
}

async function enqueueGitLabStateChange(tx: Prisma.TransactionClient, issue: { id: string; identifier: string }, stateType?: string) {
  await enqueueWorkEvent(tx, {
    type: 'work.state_changed', workId: issue.id, workIdentifier: issue.identifier,
    payload: { source: 'gitlab', stateType: stateType ?? null },
  });
}
