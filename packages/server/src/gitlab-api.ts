/**
 * Minimal GitLab REST API client (INV-3494). Works against gitlab.com and any
 * self-hosted GitLab at any hostname; callers pass baseUrl + token explicitly,
 * never a URL taken from user-supplied evidence.
 */

export class GitLabApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'GitLabApiError';
  }
}

export interface GitLabApiTarget {
  /** scheme://host[:port], no trailing slash. */
  baseUrl: string;
  token: string;
}

export interface GitLabRequestOptions {
  fetch?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
  maxBytes?: number | undefined;
}

type JsonObject = Record<string, unknown>;

function buildUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  return `${base}/api/v4${path}`;
}

/** Bounded JSON request: fixed base URL, deadline, response size cap, redirects refused. */
export async function gitlabApiJson<T = unknown>(
  target: GitLabApiTarget,
  path: string,
  options: GitLabRequestOptions = {},
): Promise<T> {
  const fetcher = options.fetch ?? fetch;
  const maxBytes = options.maxBytes ?? 2_000_000;
  const response = await fetcher(buildUrl(target.baseUrl, path), {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    headers: {
      Accept: 'application/json',
      'PRIVATE-TOKEN': target.token,
      'User-Agent': 'Involute',
    },
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new GitLabApiError(response.status, `GitLab API error ${response.status}`);
  }
  const reader = response.body?.getReader();
  if (!reader) return undefined as T;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      size += value.length;
      if (size > maxBytes) throw new Error('RESPONSE_TOO_LARGE');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return (text ? JSON.parse(text) : undefined) as T;
}

export interface GitLabUser {
  id: number;
  username: string;
  name?: string;
}

export interface GitLabProject {
  id: number;
  path_with_namespace: string;
  web_url?: string;
  default_branch?: string | null;
}

export interface GitLabMergeRequest {
  id: number;
  iid: number;
  project_id?: number;
  title: string;
  description?: string | null;
  state: 'opened' | 'closed' | 'merged' | 'locked';
  web_url?: string;
  merged_at?: string | null;
  merge_commit_sha?: string | null;
  sha?: string | null;
  source_branch: string;
  target_branch?: string;
  updated_at: string;
  created_at?: string;
  author?: { username?: string; name?: string };
}

export interface GitLabCommit {
  id: string;
  short_id?: string;
  title?: string;
  created_at?: string;
  parent_ids?: string[];
}

export interface GitLabPipeline {
  id: number;
  project_id?: number;
  ref?: string;
  sha?: string;
  status: string;
  web_url?: string;
  updated_at?: string;
  created_at?: string;
}

export interface GitLabJob {
  id: number;
  name: string;
  stage?: string;
  status: string;
  finished_at?: string | null;
  allow_failure?: boolean;
  pipeline?: { id?: number; sha?: string; project_id?: number };
}

export async function getGitLabCurrentUser(target: GitLabApiTarget, options: GitLabRequestOptions = {}): Promise<GitLabUser> {
  return gitlabApiJson<GitLabUser>(target, '/user', options);
}

export async function getGitLabProject(target: GitLabApiTarget, project: string, options: GitLabRequestOptions = {}): Promise<GitLabProject> {
  return gitlabApiJson<GitLabProject>(target, `/projects/${encodeURIComponent(project)}`, options);
}

export async function getGitLabMergeRequest(
  target: GitLabApiTarget,
  project: string,
  iid: number,
  options: GitLabRequestOptions = {},
): Promise<GitLabMergeRequest> {
  return gitlabApiJson<GitLabMergeRequest>(
    target,
    `/projects/${encodeURIComponent(project)}/merge_requests/${iid}`,
    options,
  );
}

export async function listGitLabMergeRequests(
  target: GitLabApiTarget,
  project: string,
  params: {
    state?: 'opened' | 'closed' | 'locked' | 'merged' | 'all';
    updatedAfter?: Date | string;
    orderBy?: 'created_at' | 'updated_at';
    sort?: 'asc' | 'desc';
    perPage?: number;
    page?: number;
  } = {},
  options: GitLabRequestOptions = {},
): Promise<GitLabMergeRequest[]> {
  const search = new URLSearchParams();
  search.set('state', params.state ?? 'all');
  search.set('order_by', params.orderBy ?? 'updated_at');
  search.set('sort', params.sort ?? 'desc');
  search.set('per_page', String(params.perPage ?? 100));
  if (params.page) search.set('page', String(params.page));
  if (params.updatedAfter) {
    const value = params.updatedAfter instanceof Date ? params.updatedAfter.toISOString() : params.updatedAfter;
    search.set('updated_after', value);
  }
  return gitlabApiJson<GitLabMergeRequest[]>(
    target,
    `/projects/${encodeURIComponent(project)}/merge_requests?${search.toString()}`,
    options,
  );
}

export async function getGitLabCommit(
  target: GitLabApiTarget,
  project: string,
  sha: string,
  options: GitLabRequestOptions = {},
): Promise<GitLabCommit> {
  return gitlabApiJson<GitLabCommit>(
    target,
    `/projects/${encodeURIComponent(project)}/repository/commits/${encodeURIComponent(sha)}`,
    options,
  );
}

export async function compareGitLabCommits(
  target: GitLabApiTarget,
  project: string,
  from: string,
  to: string,
  options: GitLabRequestOptions = {},
): Promise<{ commits?: GitLabCommit[]; compare_same_ref?: boolean; compare_timeout?: boolean }> {
  const search = new URLSearchParams({ from, to, straight: 'true' });
  return gitlabApiJson(
    target,
    `/projects/${encodeURIComponent(project)}/repository/compare?${search.toString()}`,
    options,
  );
}

export async function listGitLabPipelines(
  target: GitLabApiTarget,
  project: string,
  params: { sha?: string; ref?: string; perPage?: number; page?: number; updatedAfter?: Date } = {},
  options: GitLabRequestOptions = {},
): Promise<GitLabPipeline[]> {
  const search = new URLSearchParams();
  search.set('per_page', String(params.perPage ?? 100));
  if (params.page) search.set('page', String(params.page));
  if (params.sha) search.set('sha', params.sha);
  if (params.ref) search.set('ref', params.ref);
  if (params.updatedAfter) search.set('updated_after', params.updatedAfter.toISOString());
  search.set('order_by', 'id');
  search.set('sort', 'desc');
  return gitlabApiJson<GitLabPipeline[]>(
    target,
    `/projects/${encodeURIComponent(project)}/pipelines?${search.toString()}`,
    options,
  );
}

export async function getGitLabPipeline(
  target: GitLabApiTarget,
  project: string,
  pipelineId: number,
  options: GitLabRequestOptions = {},
): Promise<GitLabPipeline> {
  return gitlabApiJson<GitLabPipeline>(
    target,
    `/projects/${encodeURIComponent(project)}/pipelines/${pipelineId}`,
    options,
  );
}

export async function listGitLabPipelineJobs(
  target: GitLabApiTarget,
  project: string,
  pipelineId: number,
  params: { page?: number; perPage?: number } = {},
  options: GitLabRequestOptions = {},
): Promise<GitLabJob[]> {
  const search = new URLSearchParams();
  search.set('per_page', String(params.perPage ?? 100));
  if (params.page) search.set('page', String(params.page));
  return gitlabApiJson<GitLabJob[]>(
    target,
    `/projects/${encodeURIComponent(project)}/pipelines/${pipelineId}/jobs?${search.toString()}`,
    options,
  );
}

export async function listGitLabCommitRefs(
  target: GitLabApiTarget,
  project: string,
  sha: string,
  params: { type?: 'branch' | 'tag' | 'all'; page?: number; perPage?: number } = {},
  options: GitLabRequestOptions = {},
): Promise<Array<{ type?: string; name?: string }>> {
  const search = new URLSearchParams();
  search.set('type', params.type ?? 'branch');
  search.set('per_page', String(params.perPage ?? 100));
  if (params.page) search.set('page', String(params.page));
  return gitlabApiJson(
    target,
    `/projects/${encodeURIComponent(project)}/repository/commits/${encodeURIComponent(sha)}/refs?${search.toString()}`,
    options,
  );
}

export async function getGitLabBranch(
  target: GitLabApiTarget,
  project: string,
  branch: string,
  options: GitLabRequestOptions = {},
): Promise<{ name: string; commit?: { id?: string } }> {
  return gitlabApiJson(
    target,
    `/projects/${encodeURIComponent(project)}/repository/branches/${encodeURIComponent(branch)}`,
    options,
  );
}

export function isGitLabNotFound(error: unknown): boolean {
  return error instanceof GitLabApiError ? error.status === 404 : false;
}

export function isGitLabRateLimited(error: unknown): boolean {
  return error instanceof GitLabApiError ? error.status === 429 || error.status === 403 : false;
}

export type GitLabJsonObject = JsonObject;
