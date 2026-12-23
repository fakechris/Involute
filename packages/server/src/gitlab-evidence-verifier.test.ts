import { describe, expect, it } from 'vitest';

import type { VerificationRequest } from './github-evidence-verifier.ts';
import { verifyGitLabBugFix, verifyGitLabEvidence, type GitLabVerifierOptions } from './gitlab-evidence-verifier.ts';

const repository = 'caiwu/cangkuyi';
const host = 'github.91jinrong.com';
const baseUrl = `https://${host}`;
const sha = 'a'.repeat(40);
const mergeSha = 'b'.repeat(40);
const acceptance = { version: 1 as const, criteria: [
  { id: 'test', required: true, workflowId: 8, job: 'verify' },
] };
const mrUrl = `${baseUrl}/${repository}/-/merge_requests/4`;
const pipelineUrl = `${baseUrl}/${repository}/-/pipelines/8`;
const input: VerificationRequest = { repository, commitSha: sha, pullRequestNumber: 4, url: pipelineUrl, acceptance };
const target = { baseUrl, token: 'glpat-test' };

type ResponseHook = (path: string, data: Record<string, unknown> | unknown[], count: number) => unknown | Promise<unknown>;

function fixture(hook?: ResponseHook) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const counts = new Map<string, number>();
  const options: GitLabVerifierOptions = {
    baseUrl,
    token: 'glpat-test',
    fetch: (async (url, init) => {
      calls.push({ url: String(url), init });
      const parsed = new URL(String(url));
      const key = parsed.pathname + parsed.search;
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      const prefix = `/api/v4/projects/${encodeURIComponent(repository)}`;
      let data: Record<string, unknown> | unknown[];
      if (parsed.pathname === `${prefix}/merge_requests/4`) {
        data = { id: 500, iid: 4, project_id: 77, title: 'Fix cangkuyi', state: 'merged', merged_at: '2026-12-21T01:00:00Z', merge_commit_sha: mergeSha, sha, source_branch: 'fix/INV-1', updated_at: '2026-12-21T01:00:00Z' };
      } else if (parsed.pathname === `${prefix}/pipelines/8`) {
        data = { id: 8, project_id: 77, sha, status: 'success', updated_at: '2026-12-21T01:00:00Z' };
      } else if (parsed.pathname === `${prefix}/pipelines/8/jobs`) {
        data = [{ id: 9, name: 'verify', status: 'success', finished_at: '2026-12-21T00:55:00Z', pipeline: { id: 8, sha, project_id: 77 } }];
      } else if (parsed.pathname === `${prefix}/repository/commits/${sha}/refs`) {
        data = [{ type: 'branch', name: 'main' }];
      } else if (parsed.pathname === `${prefix}/pipelines`) {
        const listSha = parsed.searchParams.get('sha') ?? sha;
        data = [{ id: 8, project_id: 77, sha: listSha, status: 'success', updated_at: '2026-12-21T01:00:00Z' }];
      } else if (parsed.pathname === prefix) {
        data = { id: 77, path_with_namespace: repository, web_url: `${baseUrl}/${repository}`, default_branch: 'main' };
      } else {
        throw new Error(`unexpected fixture request: ${key}`);
      }
      const value = hook ? await hook(key, data, count) : data;
      return value instanceof Response ? value : Response.json(value);
    }) as typeof fetch,
  };
  return { calls, options };
}

describe('GitLab evidence verification (INV-3494)', () => {
  it('verifies a merged merge request URL on a self-hosted instance', async () => {
    const f = fixture();
    const result = await verifyGitLabEvidence({ ...input, url: mrUrl, acceptance: { version: 1, criteria: [] } }, f.options);
    expect(result.status).toBe('VERIFIED');
    expect(result.source).toMatchObject({ provider: 'gitlab', host, prNumber: 4, mrId: 500, merged: true });
    expect(f.calls.every(call => call.url.startsWith(`${baseUrl}/api/v4/`))).toBe(true);
    expect(f.calls.every(call => call.init?.redirect === 'error')).toBe(true);
    expect((f.calls[0]!.init?.headers as Record<string, string>)['PRIVATE-TOKEN']).toBe('glpat-test');
  });

  it('covers mapped successful jobs on a pipeline and pins pipeline id and SHA', async () => {
    const f = fixture();
    const result = await verifyGitLabEvidence(input, f.options);
    expect(result.status).toBe('VERIFIED');
    expect(result.covered).toEqual(['test']);
    expect(result.externalRunId).toBe('8');
    expect(result.source).toMatchObject({ provider: 'gitlab', host, workflowId: 8, pipelineId: 8, headSha: sha });
  });

  it('rejects an evidence URL whose scheme or host is not the instance', async () => {
    const f = fixture();
    const http = await verifyGitLabEvidence({ ...input, url: `http://${host}/${repository}/-/pipelines/8` }, f.options);
    expect(http).toMatchObject({ status: 'UNAVAILABLE', failureCode: 'SOURCE_NOT_ALLOWED' });
    const other = await verifyGitLabEvidence({ ...input, url: `https://gitlab.other.test/${repository}/-/pipelines/8` }, f.options);
    expect(other).toMatchObject({ status: 'UNAVAILABLE', failureCode: 'SOURCE_NOT_ALLOWED' });
    expect(f.calls).toHaveLength(0);
  });

  it('reports pending and failed pipelines distinctly', async () => {
    const pending = fixture((path, data) => path.includes('/pipelines/8') && !path.includes('/jobs') ? { ...(data as object), status: 'running' } : data);
    expect(await verifyGitLabEvidence(input, pending.options)).toMatchObject({ status: 'PENDING', failureCode: 'RUN_PENDING' });

    const failedJob = fixture((path, data) => path.includes('/pipelines/8/jobs') ? [{ id: 9, name: 'verify', status: 'failed', pipeline: { id: 8, sha } }] : data);
    expect(await verifyGitLabEvidence(input, failedJob.options)).toMatchObject({ status: 'FAILED', failureCode: 'CHECK_FAILED' });
  });

  it('verifies a bug fix through its merged MR, treating skipped pipelines as neutral', async () => {
    const f = fixture((path, data) => path.includes('/pipelines?') ? [
      { id: 7, project_id: 77, sha: mergeSha, status: 'skipped' },
      { id: 8, project_id: 77, sha: mergeSha, status: 'success' },
    ] : data);
    const result = await verifyGitLabBugFix(
      { repository, commitSha: mergeSha, pullRequestNumber: 4 },
      f.options,
      host,
    );
    expect(result.status).toBe('VERIFIED');
    expect(result.source).toMatchObject({ mode: 'pr', prNumber: 4, mergeSha, matched: 'merge' });
    expect(result.checks).toEqual([{ name: 'verify', conclusion: 'success' }]);
  });

  it('requires the MR to be merged with the reported head or merge commit', async () => {
    const open = fixture((path, data) => path.includes('/merge_requests/4') ? { ...(data as object), state: 'opened', merged_at: null } : data);
    expect(await verifyGitLabBugFix({ repository, commitSha: sha, pullRequestNumber: 4 }, open.options, host))
      .toMatchObject({ status: 'PENDING', failureCode: 'PR_NOT_MERGED' });
    const wrongHead = fixture((path, data) => path.includes('/merge_requests/4') ? { ...(data as object), sha: 'c'.repeat(40) } : data);
    expect(await verifyGitLabBugFix({ repository, commitSha: sha, pullRequestNumber: 4 }, wrongHead.options, host))
      .toMatchObject({ status: 'STALE', failureCode: 'HEAD_CHANGED' });
  });

  it('verifies a commit on the default branch without an MR, and holds while it is not there', async () => {
    const onMain = fixture();
    const verified = await verifyGitLabBugFix({ repository, commitSha: sha, pullRequestNumber: null }, onMain.options, host);
    expect(verified.status).toBe('VERIFIED');
    expect(verified.source).toEqual({ mode: 'branch', defaultBranch: 'main' });

    const feature = fixture((path, data) => path.includes('/refs') ? [{ type: 'branch', name: 'feature/x' }] : data);
    expect(await verifyGitLabBugFix({ repository, commitSha: sha, pullRequestNumber: null }, feature.options, host))
      .toMatchObject({ status: 'PENDING', failureCode: 'COMMIT_NOT_ON_DEFAULT_BRANCH' });
  });

  it('refuses a token-less or wrong-host verifier', async () => {
    const options: GitLabVerifierOptions = { baseUrl, token: '' };
    expect(await verifyGitLabBugFix({ repository, commitSha: sha, pullRequestNumber: null }, options, host))
      .toMatchObject({ status: 'UNAVAILABLE', failureCode: 'SOURCE_NOT_ALLOWED' });
    const other = await verifyGitLabBugFix({ repository, commitSha: sha, pullRequestNumber: null }, { baseUrl, token: 'glpat-test' }, 'gitlab.other.test');
    expect(other).toMatchObject({ status: 'UNAVAILABLE', failureCode: 'SOURCE_NOT_ALLOWED' });
    expect(target.baseUrl).toBe(baseUrl);
  });
});
