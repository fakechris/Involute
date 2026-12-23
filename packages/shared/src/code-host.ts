/**
 * Code-host identity and links (INV-3494): GitHub and GitLab, including
 * self-hosted GitLab on any hostname (the hostname alone never says which
 * product it runs — a private GitLab may live at github.example.com).
 *
 * Kept pure and shared so the server (routing, evidence, verification) and
 * the web app (repository form, links) agree on one parser and one URL shape.
 */

export type CodeHostProvider = 'github' | 'gitlab';

export const DEFAULT_GITHUB_HOST = 'github.com';
export const CODE_HOST_PROVIDERS: readonly CodeHostProvider[] = ['github', 'gitlab'];

/** `owner/name` for GitHub; `group`, `group/subgroup`, … + project for GitLab. */
export const REPOSITORY_PATH_PATTERN = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/;
const SHA_PATTERN = /^[0-9a-f]{7,40}$/i;

export interface CodeHostIdentity {
  provider: CodeHostProvider;
  /** hostname, optionally with :port (never includes scheme or path). */
  host: string;
  /** Repository path within the host: `owner/repo` or `group/sub/project`. */
  path: string;
}

export interface RepositoryLocation {
  /** Host from a URL / SSH remote; null for a bare `owner/repo` path. */
  host: string | null;
  /** Normalized repository path (no leading slash, no `.git`). */
  path: string;
}

function normalizeHostPort(value: string): string | null {
  const host = value.trim().toLowerCase().replace(/\/+$/, '');
  if (!host || host.length > 255) return null;
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/.test(host)) return null;
  return host;
}

export function normalizeCodeHostProvider(value: unknown): CodeHostProvider | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return normalized === 'github' || normalized === 'gitlab' ? normalized : null;
}

/** Accepts `host[:port]` or a URL and returns just `host[:port]` (lowercase). */
export function normalizeCodeHostHost(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (!['http:', 'https:', 'ssh:', 'git:'].includes(url.protocol)) return null;
      if (url.username || url.password || url.search || url.hash) return null;
      if (url.pathname && url.pathname !== '/') return null;
      return normalizeHostPort(url.host);
    } catch {
      return null;
    }
  }
  return normalizeHostPort(raw);
}

/**
 * The base URL of a self-hosted GitLab: scheme + host (+ optional port), no
 * path, query or credentials. Accepts a bare host and assumes https.
 */
export function normalizeGitLabBaseUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let raw = value.trim();
  if (!raw) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname && url.pathname !== '/') return null;
  const host = normalizeHostPort(url.host);
  if (!host) return null;
  return `${url.protocol}//${host}`;
}

export function hostOfBaseUrl(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl);
    return normalizeHostPort(url.host);
  } catch {
    return null;
  }
}

/**
 * Parse what a person pastes into a repository field: a full web URL, an SSH
 * remote (`git@host:group/project.git`) or a bare `owner/repo` path.
 */
export function parseRepositoryLocation(raw: string): RepositoryLocation | null {
  const value = raw.trim();
  if (!value || value.length > 2048) return null;
  let host: string | null = null;
  let path: string;

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    if (!['http:', 'https:', 'ssh:', 'git:'].includes(url.protocol)) return null;
    if (url.search || url.hash) return null;
    host = normalizeHostPort(url.host);
    if (!host) return null;
    path = url.pathname;
  } else {
    // scp-like remote: git@host:group/project.git (never matches a bare path)
    const scp = /^(?:[A-Za-z0-9._-]+@)?([A-Za-z0-9.-]+(?::\d{1,5})?):(.+)$/.exec(value);
    if (scp && !value.startsWith('/')) {
      host = normalizeHostPort(scp[1]!);
      if (!host) return null;
      path = scp[2]!;
    } else {
      path = value;
    }
  }

  path = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').replace(/\/+$/g, '');
  if (!path || !REPOSITORY_PATH_PATTERN.test(path)) return null;
  return { host, path };
}

/** GitHub repositories are owner/name; GitLab allows nested groups. */
export function isValidRepositoryPath(path: string, provider: CodeHostProvider): boolean {
  if (!REPOSITORY_PATH_PATTERN.test(path)) return false;
  if (provider === 'github') return path.split('/').length === 2;
  return path.split('/').length >= 2;
}

export function resolveCodeHostIdentity(input: {
  repository?: string | null | undefined;
  repositoryProvider?: string | null | undefined;
  repositoryHost?: string | null | undefined;
}): CodeHostIdentity | null {
  if (!input.repository) return null;
  const provider = normalizeCodeHostProvider(input.repositoryProvider) ?? 'github';
  const host = normalizeCodeHostHost(input.repositoryHost) ?? (provider === 'github' ? DEFAULT_GITHUB_HOST : null);
  if (!host) return null;
  return { provider, host, path: input.repository };
}

export function repositoryWebUrl(identity: Pick<CodeHostIdentity, 'host' | 'path'>): string {
  return `https://${identity.host}/${identity.path}`;
}

export function mergeRequestUrl(identity: Pick<CodeHostIdentity, 'provider' | 'host' | 'path'>, iid: number): string {
  const base = repositoryWebUrl(identity);
  return identity.provider === 'gitlab' ? `${base}/-/merge_requests/${iid}` : `${base}/pull/${iid}`;
}

export function commitUrl(identity: Pick<CodeHostIdentity, 'provider' | 'host' | 'path'>, sha: string): string {
  const base = repositoryWebUrl(identity);
  return identity.provider === 'gitlab' ? `${base}/-/commit/${sha}` : `${base}/commit/${sha}`;
}

export function pipelineUrl(identity: Pick<CodeHostIdentity, 'provider' | 'host' | 'path'>, id: number | string): string {
  const base = repositoryWebUrl(identity);
  return identity.provider === 'gitlab' ? `${base}/-/pipelines/${id}` : `${base}/actions/runs/${id}`;
}

export type CodeHostEvidenceType = 'pr' | 'run' | 'commit';

export interface CodeHostEvidenceRef {
  provider: CodeHostProvider;
  host: string;
  repository: string;
  /** `pr` is a GitHub pull request or a GitLab merge request. */
  type: CodeHostEvidenceType;
  /** PR/MR number or pipeline/run id (digits), or the commit SHA. */
  id: string;
  url: string;
}

/**
 * Recognise a GitHub or GitLab evidence URL on any host. The path shape says
 * which product it is (`/pull/N` vs `/-/merge_requests/N`); the hostname never
 * does. Only canonical, credential-free URLs without query/hash are accepted.
 */
export function parseCodeHostEvidenceUrl(value: string): CodeHostEvidenceRef | null {
  const raw = value.trim();
  if (!raw || raw.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.search || url.hash) return null;
  // URL() normalizes `..`; refuse traversal spellings before they disappear.
  if (/%2e/i.test(raw) || /\/\.\.?(?:\/|$)/.test(raw)) return null;
  const host = normalizeHostPort(url.host);
  if (!host) return null;

  const gitlab = /^\/(.+?)\/-\/(merge_requests|pipelines|commit)\/([^/]+)\/?$/.exec(url.pathname);
  if (gitlab) {
    const repository = gitlab[1]!;
    if (!REPOSITORY_PATH_PATTERN.test(repository)) return null;
    const kind = gitlab[2]!;
    const id = gitlab[3]!;
    if (kind === 'merge_requests' || kind === 'pipelines') {
      if (!/^[1-9][0-9]*$/.test(id)) return null;
      return { provider: 'gitlab', host, repository, type: kind === 'merge_requests' ? 'pr' : 'run', id, url: raw };
    }
    if (!SHA_PATTERN.test(id)) return null;
    return { provider: 'gitlab', host, repository, type: 'commit', id: id.toLowerCase(), url: raw };
  }

  const github = /^\/(.+?)\/(pull|actions\/runs|commit)\/([^/]+)\/?$/.exec(url.pathname);
  if (github) {
    const repository = github[1]!;
    if (!REPOSITORY_PATH_PATTERN.test(repository)) return null;
    const kind = github[2]!;
    const id = github[3]!;
    if (kind === 'pull' || kind === 'actions/runs') {
      if (!/^[1-9][0-9]*$/.test(id)) return null;
      return { provider: 'github', host, repository, type: kind === 'pull' ? 'pr' : 'run', id, url: raw };
    }
    if (!SHA_PATTERN.test(id)) return null;
    return { provider: 'github', host, repository, type: 'commit', id: id.toLowerCase(), url: raw };
  }

  return null;
}

/** True when a host looks like a public code host by name (for icon / grouping fallbacks). */
export function isKnownCodeHostName(host: string | null | undefined): boolean {
  if (!host) return false;
  const normalized = host.toLowerCase();
  return normalized === 'github.com' || normalized.endsWith('.github.com') || normalized.includes('gitlab');
}

/** Commit URL for the repository a PR/MR URL points at. */
export function commitUrlForPullRequestUrl(prUrl: string, sha: string): string | null {
  const ref = parseCodeHostEvidenceUrl(prUrl);
  if (!ref || ref.type !== 'pr') return null;
  try {
    const url = new URL(ref.url);
    const prefix = ref.provider === 'gitlab' ? '/-/' : '/';
    return `${url.origin}/${ref.repository}${prefix}commit/${sha}`;
  } catch {
    return null;
  }
}
