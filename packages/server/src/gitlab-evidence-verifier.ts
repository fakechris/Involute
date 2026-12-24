import type { EvidenceVerificationStatus } from '@prisma/client';
import { hostOfBaseUrl, parseCodeHostEvidenceUrl, isValidRepositoryPath, type CodeHostEvidenceRef } from '@lumenopen/involute-shared';

import { SHA_PATTERN, type AcceptanceContract } from './evidence-contract.js';
import type {
  BugFixObservation,
  BugFixRequest,
  VerificationObservation,
  VerificationRequest,
} from './github-evidence-verifier.js';
import {
  getGitLabMergeRequest,
  getGitLabPipeline,
  getGitLabProject,
  GitLabApiError,
  listGitLabCommitRefs,
  listGitLabMergeRequests,
  listGitLabPipelineJobs,
  listGitLabPipelines,
  type GitLabApiTarget,
  type GitLabJob,
  type GitLabMergeRequest,
  type GitLabPipeline,
} from './gitlab-api.js';

type JsonObject = Record<string, unknown>;

export interface GitLabVerifierOptions {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch | undefined;
}

export const GITLAB_VERIFIER_ID = 'gitlab-api';
export const GITLAB_VERIFIER_VERSION = '1';

class VerificationError extends Error {
  constructor(readonly code: string, readonly status: EvidenceVerificationStatus = 'UNAVAILABLE') {
    super(code);
  }
}

const FAILED_CHECK_STATUSES = new Set(['failed', 'canceled']);
const PENDING_STATUSES = new Set(['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'scheduled']);
const ALLOWED_JOB_STATUSES = new Set(['success', 'skipped', 'manual']);

function concludeStatus(status: string | undefined): string | null {
  if (!status) return null;
  if (status === 'success') return 'success';
  if (status === 'failed') return 'failure';
  if (status === 'canceled') return 'cancelled';
  if (status === 'skipped') return 'skipped';
  if (status === 'manual') return 'neutral';
  return null;
}

function mapError(error: unknown): Pick<VerificationObservation, 'status' | 'failureCode'> {
  if (error instanceof VerificationError) return { status: error.status, failureCode: error.code };
  if (error instanceof GitLabApiError) {
    const failureCode = error.status === 429 || error.status === 403 ? 'RATE_OR_PERMISSION_LIMIT' : `HTTP_${error.status}`;
    return { status: 'UNAVAILABLE', failureCode };
  }
  return { status: 'UNAVAILABLE', failureCode: 'GITLAB_UNAVAILABLE' };
}

function targetOf(options: GitLabVerifierOptions): GitLabApiTarget {
  return { baseUrl: options.baseUrl, token: options.token };
}

function assertSameInstance(options: GitLabVerifierOptions, target: CodeHostEvidenceRef): void {
  const host = hostOfBaseUrl(options.baseUrl);
  if (!host || host !== target.host) throw new VerificationError('SOURCE_NOT_ALLOWED');
  // The same scheme too: a private instance on http must not accept https links (or the reverse).
  let apiOrigin: string;
  let evidenceOrigin: string;
  try {
    apiOrigin = new URL(options.baseUrl).origin;
    evidenceOrigin = new URL(target.url).origin;
  } catch {
    throw new VerificationError('SOURCE_NOT_ALLOWED');
  }
  if (apiOrigin !== evidenceOrigin) throw new VerificationError('SOURCE_NOT_ALLOWED');
}

async function getMergedMergeRequest(
  target: GitLabApiTarget,
  repository: string,
  mrNumber: number,
  commitSha: string,
  options: GitLabVerifierOptions,
): Promise<GitLabMergeRequest> {
  const mr = await getGitLabMergeRequest(target, repository, mrNumber, { fetch: options.fetch });
  if (mr.iid !== mrNumber) throw new VerificationError('PR_MISMATCH', 'FAILED');
  if (mr.state !== 'merged' || !mr.merged_at) throw new VerificationError('PR_NOT_MERGED', 'PENDING');
  const mergeSha = mr.merge_commit_sha ?? null;
  const squashSha = (mr as unknown as { squash_commit_sha?: string | null }).squash_commit_sha ?? null;
  const headSha = mr.sha ?? null;
  const matchesHead = headSha === commitSha;
  const matchesMerge = mergeSha === commitSha || squashSha === commitSha;
  if (!matchesHead && !matchesMerge) throw new VerificationError('HEAD_CHANGED', 'STALE');
  return mr;
}

function checkCriterionCoverage(
  criteria: AcceptanceContract['criteria'],
  pipelineId: number,
  jobs: GitLabJob[],
  result: VerificationObservation,
): void {
  for (const criterion of criteria.filter((item) => item.workflowId === pipelineId)) {
    const matching = jobs.filter((job) => job.name === criterion.job);
    if (matching.length && matching.every((job) => job.status === 'success')) result.covered.push(criterion.id);
    else if (matching.some((job) => FAILED_CHECK_STATUSES.has(job.status))) throw new VerificationError('CHECK_FAILED', 'FAILED');
  }
}

async function listAllJobs(
  target: GitLabApiTarget,
  repository: string,
  pipelineId: number,
  options: GitLabVerifierOptions,
): Promise<GitLabJob[]> {
  const jobs: GitLabJob[] = [];
  for (let page = 1; page <= 10; page++) {
    const batch = await listGitLabPipelineJobs(target, repository, pipelineId, { page, perPage: 100 }, { fetch: options.fetch });
    if (!Array.isArray(batch)) throw new VerificationError('INVALID_RESPONSE');
    jobs.push(...batch);
    if (batch.length < 100) break;
  }
  return jobs;
}

function observationJobChecks(jobs: GitLabJob[]): VerificationObservation['checks'] {
  return jobs.map((job) => ({
    id: job.id,
    name: job.name,
    conclusion: concludeStatus(job.status),
    completedAt: job.finished_at ?? null,
  }));
}

/**
 * Shadow evidence verification for one GitLab merge request URL or pipeline
 * URL. Positive facts come from the instance's REST API with the team's
 * token; the caller's URL only declares which object is meant.
 */
export async function verifyGitLabEvidence(
  input: VerificationRequest,
  options: GitLabVerifierOptions,
): Promise<VerificationObservation> {
  const result: VerificationObservation = { status: 'UNAVAILABLE', failureCode: null, externalRunId: null, covered: [], checks: [], source: {} };
  try {
    const target = parseCodeHostEvidenceUrl(input.url);
    if (!target || target.provider !== 'gitlab' || target.repository !== input.repository) throw new VerificationError('SOURCE_NOT_ALLOWED');
    assertSameInstance(options, target);
    if (!isValidRepositoryPath(input.repository, 'gitlab')) throw new VerificationError('SOURCE_NOT_ALLOWED');
    if (!SHA_PATTERN.test(input.commitSha) || !Number.isSafeInteger(input.pullRequestNumber) || input.pullRequestNumber < 1) {
      throw new VerificationError('EXECUTION_NOT_BOUND');
    }
    if (target.type === 'pr' && target.id !== String(input.pullRequestNumber)) throw new VerificationError('PR_MISMATCH', 'FAILED');
    if (target.type === 'commit') throw new VerificationError('SOURCE_NOT_ALLOWED');
    const api = targetOf(options);
    const mr = await getMergedMergeRequest(api, input.repository, input.pullRequestNumber, input.commitSha, options);
    result.source = {
      prNumber: input.pullRequestNumber, headSha: input.commitSha, merged: true,
      mrId: mr.id, provider: 'gitlab', host: target.host,
    };
    if (target.type === 'pr') return { ...result, status: 'VERIFIED' };

    const pipelineId = Number(target.id);
    if (!Number.isSafeInteger(pipelineId) || pipelineId < 1) throw new VerificationError('INVALID_RESPONSE');
    const pipeline = await getGitLabPipeline(api, input.repository, pipelineId, { fetch: options.fetch });
    if (pipeline.id !== pipelineId) throw new VerificationError('RUN_MISMATCH', 'FAILED');
    if (pipeline.sha !== input.commitSha) throw new VerificationError('RUN_MISMATCH', 'FAILED');
    result.externalRunId = String(pipelineId);
    if (PENDING_STATUSES.has(pipeline.status)) throw new VerificationError('RUN_PENDING', 'PENDING');
    if (pipeline.status !== 'success') throw new VerificationError('RUN_FAILED', 'FAILED');
    if (!input.acceptance.criteria.some((item) => item.workflowId === pipelineId)) throw new VerificationError('WORKFLOW_NOT_MAPPED', 'FAILED');

    const jobs = await listAllJobs(api, input.repository, pipelineId, options);
    if (!jobs.length) throw new VerificationError('NO_CHECKS', 'FAILED');
    for (const job of jobs) {
      if (job.pipeline?.id !== undefined && job.pipeline.id !== pipelineId) throw new VerificationError('JOB_MISMATCH', 'FAILED');
      if (job.pipeline?.sha !== undefined && job.pipeline.sha !== input.commitSha) throw new VerificationError('JOB_MISMATCH', 'FAILED');
      if (typeof job.name !== 'string' || !job.name) throw new VerificationError('JOB_MISMATCH', 'FAILED');
    }
    result.checks = observationJobChecks(jobs);
    if (jobs.some((job) => FAILED_CHECK_STATUSES.has(job.status))) throw new VerificationError('CHECK_FAILED', 'FAILED');
    if (jobs.some((job) => PENDING_STATUSES.has(job.status))) throw new VerificationError('CHECK_PENDING', 'PENDING');
    checkCriterionCoverage(input.acceptance.criteria, pipelineId, jobs, result);

    // Reject a new head or rerun that appeared while paginating the job set.
    await getMergedMergeRequest(api, input.repository, input.pullRequestNumber, input.commitSha, options);
    const fresh = await getGitLabPipeline(api, input.repository, pipelineId, { fetch: options.fetch });
    if (fresh.id !== pipelineId || fresh.sha !== input.commitSha || fresh.status !== 'success') throw new VerificationError('RUN_CHANGED', 'STALE');
    const completedTimes = result.checks.flatMap((check) => check.completedAt && Number.isFinite(Date.parse(check.completedAt)) ? [Date.parse(check.completedAt)] : []);
    result.source = {
      ...result.source,
      workflowId: pipelineId,
      pipelineId,
      updatedAt: pipeline.updated_at ?? null,
      completedAt: completedTimes.length ? new Date(Math.max(...completedTimes)).toISOString() : null,
    };
    return { ...result, status: 'VERIFIED' };
  } catch (error) {
    return { ...result, covered: [], ...mapError(error) };
  }
}

async function collectCommitPipelines(
  api: GitLabApiTarget,
  repository: string,
  commitSha: string,
  options: GitLabVerifierOptions,
): Promise<GitLabPipeline[]> {
  const pipelines: GitLabPipeline[] = [];
  const seen = new Set<number>();
  for (let page = 1; page <= 5; page++) {
    const batch = await listGitLabPipelines(api, repository, { sha: commitSha, perPage: 100, page }, { fetch: options.fetch });
    if (!Array.isArray(batch)) throw new VerificationError('INVALID_RESPONSE');
    for (const pipeline of batch) {
      if (pipeline.sha && pipeline.sha !== commitSha) continue;
      if (seen.has(pipeline.id)) continue;
      seen.add(pipeline.id);
      pipelines.push(pipeline);
    }
    if (batch.length < 100) break;
  }
  return pipelines;
}

/**
 * Did GitLab land this fix? Positive facts only: the MR is merged carrying
 * the reported head/merge commit (or the commit is contained on the default
 * branch), and the commit's pipelines completed, none failed, one succeeded.
 */
export async function verifyGitLabBugFix(
  input: BugFixRequest,
  options: GitLabVerifierOptions,
  host: string,
): Promise<BugFixObservation> {
  const result: BugFixObservation = { status: 'UNAVAILABLE', failureCode: null, source: {}, checks: [] };
  try {
    const apiHost = hostOfBaseUrl(options.baseUrl);
    if (!apiHost || apiHost !== host || !options.token) throw new VerificationError('SOURCE_NOT_ALLOWED');
    if (!isValidRepositoryPath(input.repository, 'gitlab')) throw new VerificationError('SOURCE_NOT_ALLOWED');
    if (!SHA_PATTERN.test(input.commitSha)) throw new VerificationError('EXECUTION_NOT_BOUND');
    const api = targetOf(options);
    if (input.pullRequestNumber) {
      const mr = await getGitLabMergeRequest(api, input.repository, input.pullRequestNumber, { fetch: options.fetch });
      if (mr.iid !== input.pullRequestNumber) throw new VerificationError('PR_MISMATCH', 'FAILED');
      const mergeSha = mr.merge_commit_sha ?? (mr as unknown as { squash_commit_sha?: string | null }).squash_commit_sha ?? null;
      const headSha = mr.sha ?? null;
      const merged = mr.state === 'merged';
      const matched = headSha === input.commitSha ? 'head' : merged && mergeSha === input.commitSha ? 'merge' : null;
      if (!matched) throw new VerificationError(!merged && mergeSha === input.commitSha ? 'PR_NOT_MERGED' : 'HEAD_CHANGED', !merged && mergeSha === input.commitSha ? 'PENDING' : 'STALE');
      if (!merged) throw new VerificationError('PR_NOT_MERGED', 'PENDING');
      result.source = { mode: 'pr', prNumber: input.pullRequestNumber, mergeSha, matched };
    } else {
      const project = await getGitLabProject(api, input.repository, { fetch: options.fetch });
      const branch = typeof project.default_branch === 'string' ? project.default_branch : null;
      if (!branch) throw new VerificationError('INVALID_RESPONSE');
      let onDefault = false;
      for (let page = 1; page <= 5; page++) {
        const refs = await listGitLabCommitRefs(api, input.repository, input.commitSha, { type: 'branch', page, perPage: 100 }, { fetch: options.fetch });
        if (!Array.isArray(refs)) throw new VerificationError('INVALID_RESPONSE');
        if (refs.some((ref) => ref.name === branch)) {
          onDefault = true;
          break;
        }
        if (refs.length < 100) break;
      }
      if (!onDefault) throw new VerificationError('COMMIT_NOT_ON_DEFAULT_BRANCH', 'PENDING');
      result.source = { mode: 'branch', defaultBranch: branch };
    }

    const pipelines = await collectCommitPipelines(api, input.repository, input.commitSha, options);
    if (!pipelines.length) throw new VerificationError('NO_CHECKS', 'FAILED');
    const allJobs: GitLabJob[] = [];
    for (const pipeline of pipelines) {
      if (PENDING_STATUSES.has(pipeline.status)) throw new VerificationError('CHECK_PENDING', 'PENDING');
      // A pipeline that ran no jobs (rules skipped everything, or only manual jobs) is neutral,
      // the way GitHub treats skipped check runs; some other pipeline must still pass.
      if (pipeline.status === 'skipped' || pipeline.status === 'manual') continue;
      if (pipeline.status !== 'success') throw new VerificationError('CHECK_FAILED', 'FAILED');
      const jobs = await listAllJobs(api, input.repository, pipeline.id, options);
      allJobs.push(...jobs);
    }
    result.checks = allJobs.map((job) => ({ name: job.name, conclusion: concludeStatus(job.status) }));
    if (!allJobs.length) throw new VerificationError('NO_CHECKS', 'FAILED');
    if (allJobs.some((job) => FAILED_CHECK_STATUSES.has(job.status))) throw new VerificationError('CHECK_FAILED', 'FAILED');
    if (allJobs.some((job) => PENDING_STATUSES.has(job.status))) throw new VerificationError('CHECK_PENDING', 'PENDING');
    if (!allJobs.some((job) => job.status === 'success')) throw new VerificationError('NO_PASSING_CHECK', 'FAILED');
    if (!allJobs.every((job) => ALLOWED_JOB_STATUSES.has(job.status))) throw new VerificationError('CHECK_FAILED', 'FAILED');
    return { ...result, status: 'VERIFIED' };
  } catch (error) {
    return { ...result, ...mapError(error) };
  }
}

/** Exposed for tests/traceability: merged MRs updated after a timestamp. */
export async function listMergedGitLabMergeRequests(
  options: GitLabVerifierOptions,
  repository: string,
  after: Date,
  page = 1,
): Promise<GitLabMergeRequest[]> {
  return listGitLabMergeRequests(targetOf(options), repository, {
    state: 'merged', updatedAfter: after, orderBy: 'updated_at', sort: 'desc', perPage: 100, page,
  }, { fetch: options.fetch });
}

export type { JsonObject };
