// Advisory only. Run from the trusted default branch, never from the PR checkout.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const required = [
  'changes', 'typecheck', 'other-tests', 'e2e', 'build', 'verify',
  ...['server-tests', 'web-tests'].flatMap(name => [1, 2, 3].map(n => name + ' (' + n + ')')),
];

const sha = /^[a-f0-9]{40}$/;
const count = n => Number.isSafeInteger(n) && n >= 0;
const sensitive = /auth|login|session|oauth|token|secret|credential|permission|access|policy|billing|quota|account|member|admin|identity|sign[-_]?in|settings|security|password|invite|webhook|deploy|migration|executor|autonomy|review|approval|workflow|audit|shared|provider|client|config/i;

// The first trial is restricted to ordinary web presentation code.
function allowed(path) {
  return typeof path === 'string' &&
    /^packages\/web\/src\/(routes|styles)\/([a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(\.test)?\.(tsx|css)$/.test(path)
    && !sensitive.test(path);
}

export function assess(pr, files, run, jobs, repo) {
  const reasons = [];
  const check = (ok, reason) => { if (!ok) reasons.push(reason); };
  check(pr.state === 'open' && pr.draft === false && pr.merged === false, 'not-open-or-draft');
  check(pr.base?.ref === 'main' && pr.base.repo?.full_name === repo && pr.head?.repo?.full_name === repo, 'branch-or-fork');
  check(pr.mergeable === true, 'mergeability-unconfirmed');
  const labels = pr.labels?.map(label => label.name.toLowerCase()) ?? [];
  check(labels.includes('bug'), 'missing-bug-label');
  check(labels.includes('low-risk') && labels.includes('tested'), 'missing-low-risk-or-tested');
  check(!labels.some(name => /do[-_ ]?not[-_ ]?merge|blocked|hold|wip|urgent|critical|security|p0|sev[12]/.test(name)), 'blocked-or-urgent');
  check(count(pr.changed_files) && pr.changed_files > 0 && pr.changed_files <= 8, 'file-limit');
  check(count(pr.additions) && count(pr.deletions) && pr.additions + pr.deletions <= 300, 'line-limit');
  check(files.length === pr.changed_files && new Set(files.map(f => f.filename)).size === files.length &&
    ['additions', 'deletions'].every(k => files.every(f => count(f[k])) && files.reduce((sum, f) => sum + f[k], 0) === pr[k]), 'incomplete-diff');
  check(files.every(f => ['modified', 'added', 'renamed'].includes(f.status) && allowed(f.filename) &&
    (f.status !== 'renamed' || allowed(f.previous_filename)) && typeof f.patch === 'string' && f.patch.length > 0), 'restricted-path-or-change');
  check(run.event === 'pull_request' && run.path === '.github/workflows/ci.yml' &&
    run.status === 'completed' && run.conclusion === 'success', 'ci-not-successful');
  check(sha.test(run.head_sha) && run.head_sha === pr.head?.sha, 'stale-head');
  for (const name of required) {
    const matches = jobs.filter(j => j.name === name);
    check(matches.length === 1 && matches[0].head_sha === run.head_sha &&
      matches[0].status === 'completed' && matches[0].conclusion === 'success', 'check: ' + name);
  }
  return reasons;
}

export async function inspect(get, repo, id) {
  if (!/^[1-9][0-9]*$/.test(id)) throw Error('Invalid run ID');
  const run = await get('actions/runs/' + id);
  if (!sha.test(run.head_sha) || run.id !== Number(id)) throw Error('Invalid CI run');
  const links = run.pull_requests?.length ? run.pull_requests : await get('commits/' + run.head_sha + '/pulls?per_page=100');
  if (links.length !== 1 || !Number.isSafeInteger(links[0].number)) throw Error('Ambiguous PR');
  const number = links[0].number;
  const path = 'pulls/' + number;
  const before = await get(path);
  const [files, jobs] = await Promise.all([
    get(path + '/files?per_page=100'),
    get('actions/runs/' + id + '/jobs?filter=latest&per_page=100'),
  ]);
  const latest = await get('actions/workflows/ci.yml/runs?event=pull_request&head_sha=' + run.head_sha + '&per_page=1');
  const current = latest.workflow_runs[0];
  const pr = await get(path);
  const reasons = assess(pr, files, run, jobs.jobs, repo);
  if (current?.id !== run.id || current.run_attempt !== run.run_attempt ||
      current.status !== 'completed' || current.conclusion !== 'success') reasons.push('outdated-ci-run');
  if (jobs.total_count !== jobs.jobs.length) reasons.push('incomplete-jobs');
  if (before.head.sha !== pr.head.sha || before.base.sha !== pr.base.sha || before.updated_at !== pr.updated_at) reasons.push('pr-changed');
  return { policy: 'web-bug-v1', number, head: run.head_sha, run: run.id, files: pr.changed_files,
    additions: pr.additions, deletions: pr.deletions, decision: reasons.length ? 'MANUAL' : 'ELIGIBLE', reasons };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY: repo, GH_TOKEN, GITHUB_STEP_SUMMARY } = process.env;
  try {
    const report = await inspect(async path => {
      const response = await fetch('https://api.github.com/repos/' + repo + '/' + path, {
        headers: { Authorization: 'Bearer ' + GH_TOKEN, Accept: 'application/vnd.github+json' },
        redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw Error('GitHub HTTP ' + response.status);
      return response.json();
    }, repo, process.argv[2]);
    console.log(JSON.stringify(report, null, 2));
    if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY,
      '## PR #' + report.number + ' · ' + report.decision + ' (advisory only)\n\n' +
      'Human merge required. Snapshot for CI run ' + report.run + '.\n\n~~~json\n' + JSON.stringify(report, null, 2) + '\n~~~\n');
  } catch (error) {
    console.error('MANUAL: unable to verify the PR and CI snapshot.', error.message);
    if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, '## Manual review required\nUnable to verify the PR and CI snapshot.\n');
    process.exitCode = 1;
  }
}
