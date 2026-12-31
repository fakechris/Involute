import assert from 'node:assert/strict';
import test from 'node:test';
import { assess, inspect, required } from './pr-merge-preview.mjs';

const repo = 'owner/repo';
const head = 'a'.repeat(40);
const run = { id: 42, run_attempt: 1, path: '.github/workflows/ci.yml', event: 'pull_request',
  status: 'completed', conclusion: 'success', head_sha: head, pull_requests: [{ number: 7 }] };
const jobs = required.map(name => ({ name, status: 'completed', conclusion: 'success', head_sha: head }));
const pr = { head: { sha: head, repo: { full_name: repo } }, base: { sha: 'b'.repeat(40), ref: 'main', repo: { full_name: repo } },
  labels: ['bug', 'low-risk', 'tested'].map(name => ({ name })), state: 'open', draft: false, merged: false,
  mergeable: true, changed_files: 1, additions: 200, deletions: 100 };
const file = { filename: 'packages/web/src/routes/Board.tsx', status: 'modified', additions: 200, deletions: 100, patch: '@@' };
const evaluate = (change = {}, diff = [file], ci = run, checks = jobs) => assess({ ...pr, ...change }, diff, ci, checks, repo);

test('exact size limits and complete green checks allow a preview', () => {
  assert.deepEqual(evaluate(), []);
  const files = Array.from({ length: 8 }, (_, i) => ({ ...file, filename: 'packages/web/src/styles/page' + i + '.css', additions: 1, deletions: 0 }));
  assert.deepEqual(evaluate({ changed_files: 8, additions: 8, deletions: 0 }, files), []);
  assert.ok(evaluate({ changed_files: 9 }).includes('file-limit'));
  assert.ok(evaluate({ deletions: 101 }).includes('line-limit'));
});

test('no implicit low-risk defaults', () => {
  for (const change of [{ state: 'closed' }, { draft: true }, { merged: true }, { mergeable: null },
    { labels: [] }, { head: { sha: head, repo: null } }, { changed_files: 2 }, { additions: null }]) {
    assert.ok(evaluate(change).length);
  }
  for (const name of ['do-not-merge', 'P0', 'security', 'hold']) {
    assert.ok(evaluate({ labels: [...pr.labels, { name }] }).includes('blocked-or-urgent'));
  }
});

test('sensitive files, opaque changes and moves out of protected paths are blocked', () => {
  for (const filename of ['.github/workflows/ci.yml', 'AGENTS.md', 'pnpm-lock.yaml', 'packages/server/src/autonomy-policy.ts',
    'packages/web/src/routes/Login.tsx', 'packages/web/src/routes/GitHubSettingsTab.tsx', 'packages/web/src/routes/../foo.tsx']) {
    assert.ok(evaluate({}, [{ ...file, filename }]).includes('restricted-path-or-change'));
    assert.ok(evaluate({}, [{ ...file, status: 'renamed', previous_filename: filename }]).length);
  }
  assert.ok(evaluate({}, [{ ...file, patch: undefined }]).length);
  assert.ok(evaluate({}, [{ ...file, status: 'removed' }]).length);
});

test('rejects wrong workflows, stale heads, missing, skipped, red and duplicate jobs', () => {
  for (const patch of [{ head_sha: 'c'.repeat(40) }, { path: 'fake.yml' }, { event: 'push' }, { conclusion: 'failure' }]) {
    assert.ok(evaluate({}, [file], { ...run, ...patch }).length);
  }
  for (const checks of [jobs.slice(1), [...jobs, jobs[0]], ...[{ conclusion: 'skipped' }, { conclusion: 'failure' },
    { head_sha: 'd'.repeat(40) }].map(patch => [{ ...jobs[0], ...patch }, ...jobs.slice(1)])]) {
    assert.ok(evaluate({}, [file], run, checks).includes('check: changes'));
  }
});

function read({ final = pr, current = run, links = [{ number: 7 }], total = jobs.length } = {}) {
  let reads = 0;
  return inspect(async path => {
    if (path === 'actions/runs/42') return { ...run, pull_requests: [] };
    if (path === 'commits/' + head + '/pulls?per_page=100') return links;
    if (path === 'pulls/7') return reads++ ? final : pr;
    if (path === 'pulls/7/files?per_page=100') return [file];
    if (path === 'actions/runs/42/jobs?filter=latest&per_page=100') return { jobs, total_count: total };
    if (path.startsWith('actions/workflows/ci.yml/runs?')) return { workflow_runs: [current] };
    assert.fail(path);
  }, repo, '42');
}

test('resolves a unique PR, rechecks it and rejects partial or obsolete CI evidence', async () => {
  assert.equal((await read()).decision, 'ELIGIBLE');
  await assert.rejects(read({ links: [{ number: 7 }, { number: 8 }] }), /Ambiguous/);
  for (const options of [{ final: { ...pr, updated_at: 'changed' } }, { current: { ...run, id: 43 } },
    { current: { ...run, run_attempt: 2 } }, { total: jobs.length + 1 }]) {
    assert.equal((await read(options)).decision, 'MANUAL');
  }
});
