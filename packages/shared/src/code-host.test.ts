import { describe, expect, it } from 'vitest';

import {
  commitUrl,
  commitUrlForPullRequestUrl,
  mergeRequestUrl,
  normalizeCodeHostHost,
  normalizeGitLabBaseUrl,
  parseCodeHostEvidenceUrl,
  parseRepositoryLocation,
  pipelineUrl,
  repositoryWebUrl,
  resolveCodeHostIdentity,
  isValidRepositoryPath,
} from './code-host.js';

describe('repository location parsing (INV-3494)', () => {
  it('parses a private GitLab web URL whose hostname says github', () => {
    expect(parseRepositoryLocation('https://github.91jinrong.com/caiwu/cangkuyi')).toEqual({
      host: 'github.91jinrong.com',
      path: 'caiwu/cangkuyi',
    });
  });

  it('parses nested GitLab groups and strips .git', () => {
    expect(parseRepositoryLocation('https://git.example.com/org/team/sub/proj.git/')).toEqual({
      host: 'git.example.com',
      path: 'org/team/sub/proj',
    });
  });

  it('parses SSH remotes', () => {
    expect(parseRepositoryLocation('git@github.91jinrong.com:caiwu/cangkuyi.git')).toEqual({
      host: 'github.91jinrong.com',
      path: 'caiwu/cangkuyi',
    });
    expect(parseRepositoryLocation('ssh://git@git.example.com:2222/group/project.git')).toEqual({
      host: 'git.example.com:2222',
      path: 'group/project',
    });
  });

  it('parses a bare path without a host', () => {
    expect(parseRepositoryLocation('fakechris/Involute')).toEqual({ host: null, path: 'fakechris/Involute' });
  });

  it('rejects malformed input', () => {
    expect(parseRepositoryLocation('')).toBeNull();
    expect(parseRepositoryLocation('https://github.com/onlyone')).toBeNull();
    expect(parseRepositoryLocation('not a repo')).toBeNull();
    expect(parseRepositoryLocation('https://github.com/a/b?x=1')).toBeNull();
  });

  it('validates GitHub vs GitLab path depth', () => {
    expect(isValidRepositoryPath('owner/repo', 'github')).toBe(true);
    expect(isValidRepositoryPath('org/sub/repo', 'github')).toBe(false);
    expect(isValidRepositoryPath('org/sub/repo', 'gitlab')).toBe(true);
  });
});

describe('GitLab base URLs and hosts', () => {
  it('normalizes origin-only base URLs', () => {
    expect(normalizeGitLabBaseUrl('https://github.91jinrong.com/')).toBe('https://github.91jinrong.com');
    expect(normalizeGitLabBaseUrl('github.91jinrong.com')).toBe('https://github.91jinrong.com');
    expect(normalizeGitLabBaseUrl('http://192.168.0.10:8080')).toBe('http://192.168.0.10:8080');
    expect(normalizeGitLabBaseUrl('https://host.example.com/subpath')).toBeNull();
    expect(normalizeGitLabBaseUrl('ftp://host.example.com')).toBeNull();
  });

  it('normalizes hosts and rejects paths', () => {
    expect(normalizeCodeHostHost('GitHub.91JinRong.com')).toBe('github.91jinrong.com');
    expect(normalizeCodeHostHost('https://host.example.com:8443/')).toBe('host.example.com:8443');
    expect(normalizeCodeHostHost('https://host.example.com/path')).toBeNull();
  });

  it('resolves effective identity with GitHub defaults for legacy rows', () => {
    expect(resolveCodeHostIdentity({ repository: 'acme/app' })).toEqual({ provider: 'github', host: 'github.com', path: 'acme/app' });
    expect(resolveCodeHostIdentity({ repository: 'caiwu/cangkuyi', repositoryProvider: 'gitlab', repositoryHost: 'github.91jinrong.com' })).toEqual({
      provider: 'gitlab', host: 'github.91jinrong.com', path: 'caiwu/cangkuyi',
    });
    // A GitLab repository without a host cannot produce links.
    expect(resolveCodeHostIdentity({ repository: 'caiwu/cangkuyi', repositoryProvider: 'gitlab' })).toBeNull();
  });
});

describe('code host URLs', () => {
  const gitlab = { provider: 'gitlab' as const, host: 'github.91jinrong.com', path: 'caiwu/cangkuyi' };
  const github = { provider: 'github' as const, host: 'github.com', path: 'fakechris/Involute' };

  it('builds provider-specific links on private hosts', () => {
    expect(repositoryWebUrl(gitlab)).toBe('https://github.91jinrong.com/caiwu/cangkuyi');
    expect(mergeRequestUrl(gitlab, 12)).toBe('https://github.91jinrong.com/caiwu/cangkuyi/-/merge_requests/12');
    expect(commitUrl(gitlab, 'abc1234')).toBe('https://github.91jinrong.com/caiwu/cangkuyi/-/commit/abc1234');
    expect(pipelineUrl(gitlab, 99)).toBe('https://github.91jinrong.com/caiwu/cangkuyi/-/pipelines/99');
    expect(mergeRequestUrl(github, 7)).toBe('https://github.com/fakechris/Involute/pull/7');
    expect(commitUrl(github, 'abc1234')).toBe('https://github.com/fakechris/Involute/commit/abc1234');
    expect(pipelineUrl(github, 8)).toBe('https://github.com/fakechris/Involute/actions/runs/8');
  });

  it('parses GitLab MR, commit and pipeline URLs on a non-gitlab hostname', () => {
    expect(parseCodeHostEvidenceUrl('https://github.91jinrong.com/caiwu/cangkuyi/-/merge_requests/15')).toMatchObject({
      provider: 'gitlab', host: 'github.91jinrong.com', repository: 'caiwu/cangkuyi', type: 'pr', id: '15',
    });
    expect(parseCodeHostEvidenceUrl('https://github.91jinrong.com/caiwu/cangkuyi/-/commit/0123456789abcdef0123456789abcdef01234567')).toMatchObject({
      provider: 'gitlab', type: 'commit', id: '0123456789abcdef0123456789abcdef01234567',
    });
    expect(parseCodeHostEvidenceUrl('https://github.91jinrong.com/group/sub/proj/-/pipelines/77')).toMatchObject({
      provider: 'gitlab', repository: 'group/sub/proj', type: 'run', id: '77',
    });
  });

  it('keeps GitHub URL shapes', () => {
    expect(parseCodeHostEvidenceUrl('https://github.com/fakechris/Involute/pull/315')).toMatchObject({
      provider: 'github', host: 'github.com', repository: 'fakechris/Involute', type: 'pr', id: '315',
    });
    expect(parseCodeHostEvidenceUrl('https://github.com/fakechris/Involute/actions/runs/8')).toMatchObject({
      provider: 'github', type: 'run', id: '8',
    });
    expect(parseCodeHostEvidenceUrl('https://github.com/fakechris/Involute/commit/abcdef0')).toMatchObject({
      provider: 'github', type: 'commit', id: 'abcdef0',
    });
  });

  it('rejects noncanonical evidence URLs', () => {
    expect(parseCodeHostEvidenceUrl('http://host/example/project/pull/4/../../pull/1')).toBeNull();
    expect(parseCodeHostEvidenceUrl('https://user@github.com/fakechris/Involute/pull/1')).toBeNull();
    expect(parseCodeHostEvidenceUrl('https://github.com/fakechris/Involute/pull/1?redirect=x')).toBeNull();
    expect(parseCodeHostEvidenceUrl('https://github.91jinrong.com/caiwu/cangkuyi/-/merge_requests/0')).toBeNull();
  });

  it('derives a merge-commit URL from a PR/MR URL', () => {
    expect(commitUrlForPullRequestUrl('https://github.com/fakechris/Involute/pull/1', 'abc1234')).toBe('https://github.com/fakechris/Involute/commit/abc1234');
    expect(commitUrlForPullRequestUrl('https://github.91jinrong.com/caiwu/cangkuyi/-/merge_requests/2', 'abc1234')).toBe('https://github.91jinrong.com/caiwu/cangkuyi/-/commit/abc1234');
    expect(commitUrlForPullRequestUrl('https://example.com/not-a-pr', 'abc1234')).toBeNull();
  });
});
