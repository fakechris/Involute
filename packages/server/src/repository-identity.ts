import type { Prisma, PrismaClient } from '@prisma/client';

import {
  DEFAULT_GITHUB_HOST,
  isValidRepositoryPath,
  normalizeCodeHostHost,
  normalizeCodeHostProvider,
  parseRepositoryLocation,
  type CodeHostIdentity,
  type CodeHostProvider,
} from '@lumenopen/involute-shared';

import { createValidationError } from './errors.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

/**
 * Repository identity (INV-3494): a GitHub or GitLab repository is named by
 * provider + host + path. `Issue.repository` stays the path (`owner/name` or
 * `group/sub/project`); provider and host live beside it. Rows written before
 * GitLab support have both null and mean github.com / GitHub.
 */
export interface RepositoryFieldsInput {
  repository?: string | null;
  repositoryProvider?: string | null;
  repositoryHost?: string | null;
}

export interface RepositoryFields {
  repository: string | null;
  repositoryProvider: string | null;
  repositoryHost: string | null;
}

export interface ExistingRepositoryFields extends RepositoryFields {}

export const REPOSITORY_INVALID_MESSAGE = 'Repository must be a path like owner/name (GitLab: group/subgroup/project) or a repository URL such as https://gitlab.example.com/group/project.';
export const REPOSITORY_PROVIDER_INVALID_MESSAGE = 'Code host provider must be github or gitlab.';
export const REPOSITORY_HOST_INVALID_MESSAGE = 'Code host host must be a hostname, optionally with a port (no scheme or path).';
export const REPOSITORY_HOST_UNKNOWN_MESSAGE = 'Could not tell which code host ${host} runs. Choose the provider (github or gitlab), or connect the GitLab instance in Settings → GitLab first.';
export const GITLAB_HOST_REQUIRED_MESSAGE = 'A GitLab repository needs its host. Paste the full repository URL (for example https://gitlab.example.com/group/project) or set repositoryHost.';
export const GITHUB_PATH_DEPTH_MESSAGE = 'GitHub repositories are owner/name.';
export const GITLAB_PATH_DEPTH_MESSAGE = 'GitLab repositories are group/project (nested groups are allowed).';

export function effectiveIssueIdentity(issue: {
  repository: string | null;
  repositoryProvider?: string | null;
  repositoryHost?: string | null;
} | null | undefined): CodeHostIdentity | null {
  if (!issue?.repository) return null;
  const provider = normalizeCodeHostProvider(issue.repositoryProvider) ?? 'github';
  const host = normalizeCodeHostHost(issue.repositoryHost) ?? (provider === 'github' ? DEFAULT_GITHUB_HOST : null);
  if (!host) return null;
  return { provider, host, path: issue.repository };
}

export function effectiveProvider(value: string | null | undefined): CodeHostProvider {
  return normalizeCodeHostProvider(value) ?? 'github';
}

export function effectiveHost(provider: CodeHostProvider, value: string | null | undefined): string {
  return normalizeCodeHostHost(value) ?? (provider === 'github' ? DEFAULT_GITHUB_HOST : '');
}

async function gitLabHostsForTeam(prisma: DatabaseClient | null | undefined, teamId: string | null): Promise<string[]> {
  if (!prisma || !teamId) return [];
  try {
    const rows = await prisma.gitLabConnection.findMany({
      where: { teamId, status: 'ACTIVE' },
      select: { host: true },
    });
    return [...new Set(rows.map((row) => row.host))];
  } catch {
    return [];
  }
}

/**
 * Resolve the repository fields a create/update is about to store. Only the
 * fields present in `input` are considered; `existing` supplies the rest.
 * Returns canonical non-null provider/host whenever a repository is set.
 */
export async function resolveRepositoryFields(
  prisma: DatabaseClient | null | undefined,
  teamId: string | null,
  input: RepositoryFieldsInput,
  existing?: ExistingRepositoryFields | null,
): Promise<RepositoryFields> {
  const hasRepository = Object.prototype.hasOwnProperty.call(input, 'repository') && input.repository !== undefined;
  const hasProvider = Object.prototype.hasOwnProperty.call(input, 'repositoryProvider') && input.repositoryProvider !== undefined;
  const hasHost = Object.prototype.hasOwnProperty.call(input, 'repositoryHost') && input.repositoryHost !== undefined;
  const existingRepository = existing?.repository ?? null;
  const existingProvider = normalizeCodeHostProvider(existing?.repositoryProvider);
  const existingHost = normalizeCodeHostHost(existing?.repositoryHost);

  if (!hasRepository && !hasProvider && !hasHost) {
    return {
      repository: existingRepository,
      repositoryProvider: existingRepository ? (existingProvider ?? 'github') : null,
      repositoryHost: existingRepository ? (existingHost ?? (existingProvider === 'gitlab' ? null : DEFAULT_GITHUB_HOST)) : null,
    };
  }

  const repositoryRaw = hasRepository ? input.repository : existingRepository;
  if (repositoryRaw === null || repositoryRaw === undefined) {
    return { repository: null, repositoryProvider: null, repositoryHost: null };
  }
  const raw = String(repositoryRaw);

  const explicitProviderValue = hasProvider && input.repositoryProvider !== null && input.repositoryProvider !== undefined && String(input.repositoryProvider).trim() !== ''
    ? normalizeCodeHostProvider(input.repositoryProvider)
    : null;
  if (hasProvider && input.repositoryProvider !== null && input.repositoryProvider !== undefined && String(input.repositoryProvider).trim() !== '' && !explicitProviderValue) {
    throw createValidationError(REPOSITORY_PROVIDER_INVALID_MESSAGE);
  }
  const explicitHostValue = hasHost && input.repositoryHost !== null && input.repositoryHost !== undefined && String(input.repositoryHost).trim() !== ''
    ? normalizeCodeHostHost(input.repositoryHost)
    : null;
  if (hasHost && input.repositoryHost !== null && input.repositoryHost !== undefined && String(input.repositoryHost).trim() !== '' && !explicitHostValue) {
    throw createValidationError(REPOSITORY_HOST_INVALID_MESSAGE);
  }

  const parsed = parseRepositoryLocation(raw);
  const urlShaped = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw.trim()) || Boolean(parsed?.host);
  const strict = Boolean(explicitProviderValue || explicitHostValue || urlShaped || existingProvider === 'gitlab');

  if (!strict) {
    // Legacy callers stored whatever repository string they had (including a
    // padded or odd value); the work-graph boundary still refuses bad values.
    if (raw === '') return { repository: null, repositoryProvider: null, repositoryHost: null };
    if (raw === raw.trim() && isValidRepositoryPath(raw, 'github')) {
      return {
        repository: raw,
        repositoryProvider: existingProvider ?? 'github',
        repositoryHost: existingHost ?? DEFAULT_GITHUB_HOST,
      };
    }
    return {
      repository: raw,
      repositoryProvider: existingProvider ?? null,
      repositoryHost: existingHost ?? null,
    };
  }

  if (!raw.trim() || !parsed) throw createValidationError(REPOSITORY_INVALID_MESSAGE);
  const location = parsed;

  let explicitProvider: CodeHostProvider | null = explicitProviderValue;

  let explicitHost: string | null = explicitHostValue;

  if (location.host && explicitHost && explicitHost !== location.host) {
    throw createValidationError(`Repository URL host ${location.host} does not match repositoryHost ${explicitHost}.`);
  }
  const host = location.host ?? explicitHost ?? null;

  let provider: CodeHostProvider;
  if (explicitProvider) {
    provider = explicitProvider;
  } else if (host === DEFAULT_GITHUB_HOST) {
    provider = 'github';
  } else if (host) {
    const gitlabHosts = await gitLabHostsForTeam(prisma, teamId);
    if (gitlabHosts.includes(host)) {
      provider = 'gitlab';
    } else if (existingProvider && existingHost === host) {
      provider = existingProvider;
    } else {
      throw createValidationError(REPOSITORY_HOST_UNKNOWN_MESSAGE.replace('${host}', host));
    }
  } else if (existingProvider) {
    // A bare path on an existing item keeps its host, unless the provider changed explicitly.
    provider = existingProvider;
  } else {
    provider = 'github';
  }

  if (!isValidRepositoryPath(location.path, provider)) {
    throw createValidationError(provider === 'github' ? GITHUB_PATH_DEPTH_MESSAGE : GITLAB_PATH_DEPTH_MESSAGE);
  }

  let resolvedHost: string | null;
  if (host) {
    resolvedHost = host;
  } else if (provider === 'github') {
    resolvedHost = DEFAULT_GITHUB_HOST;
  } else {
    // A bare GitLab path on a team with exactly one GitLab instance can only mean that one.
    const gitlabHosts = await gitLabHostsForTeam(prisma, teamId);
    if (existingProvider === 'gitlab' && existingHost) resolvedHost = existingHost;
    else if (gitlabHosts.length === 1) resolvedHost = gitlabHosts[0]!;
    else throw createValidationError(GITLAB_HOST_REQUIRED_MESSAGE);
  }

  return { repository: location.path, repositoryProvider: provider, repositoryHost: resolvedHost };
}
