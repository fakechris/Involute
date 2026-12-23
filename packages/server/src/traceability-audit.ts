// packages/server/src/traceability-audit.ts
//
// INV-449: merged-PR traceability audit.
//
// The CI PR lint only regex-matches INV-\d+ offline, so merged history can
// contain PRs whose work reference was fake, unknown, cross-team, or never
// tracked back to the issue as evidence. This audit scans recently merged
// PRs across the configured repo routes and classifies those anomalies.
//
// Dependencies are injected (listMergedPrs, now, repos) so tests run fully
// offline; the default lister talks to the GitHub REST API like
// DefaultGitHubApiClient in github-sync.ts.

import type { PrismaClient } from '@prisma/client';
import { mergeRequestUrl, parseCodeHostEvidenceUrl } from '@turnkeyai/involute-shared';

import type { RepoRoute } from './github-repo-routes.js';
import { extractGenericIssueIdentifiers, listAllRepoRoutes, resolveCanonicalIssueRef, routeHost, routeProvider } from './github-repo-routes.js';
import { listGitLabMergeRequests } from './gitlab-api.js';
import { resolveGitLabAccessForRepo } from './gitlab-connections.js';
import { effectiveIssueIdentity } from './repository-identity.js';

export const TRACEABILITY_AUDIT_DEFAULT_DAYS = 7;
export const TRACEABILITY_AUDIT_MAX_DAYS = 90;

export interface MergedPullRequest {
  number: number;
  title: string;
  html_url: string;
  merged_at: string | null;
  updated_at: string;
  head: {
    ref: string;
  };
}

export type ListMergedPrs = (repoFullName: string, sinceDate: Date, route?: RepoRoute) => Promise<MergedPullRequest[]>;

export interface TraceabilityAuditOptions {
  prisma: PrismaClient;
  repos?: readonly RepoRoute[];
  /** Lookback window in days (default 7, clamped to 1..90). */
  days?: number;
  now?: Date;
  listMergedPrs?: ListMergedPrs;
}

export type TraceabilityAnomalyReason =
  | 'no-identifier'
  | 'unknown-identifier'
  | 'team-mismatch'
  | 'project-mismatch'
  | 'no-evidence';

export interface TraceabilityAnomaly {
  repository: string;
  prNumber: number;
  prTitle: string;
  prUrl: string;
  identifier: string | null;
  reason: TraceabilityAnomalyReason;
}

export interface TraceabilityRepoError {
  repository: string;
  message: string;
}

export interface TraceabilityAuditResult {
  scannedPrCount: number;
  days: number;
  anomalies: TraceabilityAnomaly[];
  repoErrors: TraceabilityRepoError[];
}

export function resolveAuditDays(days?: number | null): number {
  if (days === undefined || days === null || !Number.isFinite(days)) {
    return TRACEABILITY_AUDIT_DEFAULT_DAYS;
  }
  return Math.min(Math.max(Math.floor(days), 1), TRACEABILITY_AUDIT_MAX_DAYS);
}

/**
 * Default GitHub REST lister: paginates closed PRs newest-updated-first until
 * `updated_at` falls before `sinceDate`, then keeps only PRs actually merged
 * inside the window. Auth via GITHUB_TOKEN, mirroring DefaultGitHubApiClient.
 */
export async function defaultListMergedPrs(
  repoFullName: string,
  sinceDate: Date,
): Promise<MergedPullRequest[]> {
  const token = process.env.GITHUB_TOKEN;
  const sinceMs = sinceDate.getTime();
  const merged: MergedPullRequest[] = [];
  const maxPages = 10;
  let page = 1;

  while (page <= maxPages) {
    const url = new URL(`https://api.github.com/repos/${repoFullName}/pulls`);
    url.searchParams.set('state', 'closed');
    url.searchParams.set('sort', 'updated');
    url.searchParams.set('direction', 'desc');
    url.searchParams.set('per_page', '100');
    url.searchParams.set('page', String(page));

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'Involute-Traceability-Audit',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(url.toString(), { headers });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`GitHub API error ${response.status}: ${errorText}`);
    }

    const batch = (await response.json()) as MergedPullRequest[];
    if (!Array.isArray(batch) || batch.length === 0) {
      break;
    }

    let reachedOlder = false;
    for (const pr of batch) {
      if (new Date(pr.updated_at).getTime() < sinceMs) {
        // Descending order: everything after this is older than the window.
        reachedOlder = true;
        break;
      }
      if (pr.merged_at && new Date(pr.merged_at).getTime() >= sinceMs) {
        merged.push(pr);
      }
    }

    if (reachedOlder || batch.length < 100) {
      break;
    }
    page++;
  }

  return merged;
}

/** Default GitLab lister for merged MRs inside the window, using the route's team credential. */
export async function defaultListGitLabMergedMrs(
  prisma: PrismaClient,
  route: RepoRoute,
  sinceDate: Date,
): Promise<MergedPullRequest[]> {
  const host = routeHost(route);
  const access = await resolveGitLabAccessForRepo(prisma, route.repository, host);
  if (!access) throw new Error(`No GitLab connection for ${host}/${route.repository}`);
  const target = { baseUrl: access.baseUrl, token: access.token };
  const sinceMs = sinceDate.getTime();
  const merged: MergedPullRequest[] = [];
  for (let page = 1; page <= 10; page++) {
    const batch = await listGitLabMergeRequests(target, route.repository, {
      state: 'merged', updatedAfter: sinceDate, orderBy: 'updated_at', sort: 'desc', perPage: 100, page,
    });
    if (!Array.isArray(batch) || batch.length === 0) break;
    let reachedOlder = false;
    for (const mr of batch) {
      const updatedMs = new Date(mr.updated_at).getTime();
      if (Number.isFinite(updatedMs) && updatedMs < sinceMs) {
        reachedOlder = true;
        break;
      }
      if (!mr.merged_at || new Date(mr.merged_at).getTime() < sinceMs) continue;
      merged.push({
        number: mr.iid,
        title: mr.title,
        html_url: mr.web_url ?? mergeRequestUrl({ provider: 'gitlab', host, path: route.repository }, mr.iid),
        merged_at: mr.merged_at,
        updated_at: mr.updated_at,
        head: { ref: mr.source_branch },
      });
    }
    if (reachedOlder || batch.length < 100) break;
  }
  return merged;
}

/**
 * Scan recently merged PRs across the configured repo routes and classify
 * traceability anomalies. A repo whose API call fails is captured in
 * repoErrors instead of failing the whole audit.
 */
export async function auditMergedPrTraceability(
  options: TraceabilityAuditOptions,
): Promise<TraceabilityAuditResult> {
  const { prisma, now = new Date() } = options;
  const days = resolveAuditDays(options.days);
  const sinceDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const repos = options.repos ?? (await listAllRepoRoutes(prisma));
  const listMerged = options.listMergedPrs ?? (async (repoFullName: string, since: Date, route?: RepoRoute) => {
    if (route && routeProvider(route) === 'gitlab') return defaultListGitLabMergedMrs(prisma, route, since);
    return defaultListMergedPrs(repoFullName, since);
  });

  const anomalies: TraceabilityAnomaly[] = [];
  const repoErrors: TraceabilityRepoError[] = [];
  let scannedPrCount = 0;

  for (const route of repos) {
    let mergedPrs: MergedPullRequest[];
    try {
      mergedPrs = await listMerged(route.repository, sinceDate, route);
    } catch (error) {
      repoErrors.push({
        repository: route.repository,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    for (const pr of mergedPrs) {
      scannedPrCount++;
      const base = {
        repository: route.repository,
        prNumber: pr.number,
        prTitle: pr.title,
        prUrl: pr.html_url,
      };

      let ref = resolveCanonicalIssueRef({
        branch: pr.head.ref,
        title: pr.title,
        route,
      });
      let issue = null;
      if (ref) {
        const directIssue = await prisma.issue.findUnique({
          where: { identifier: ref.identifier },
          include: { team: true },
        });
        issue =
          directIssue ??
          (await prisma.issueIdentifierAlias?.findUnique({
            where: { identifier: ref.identifier.toUpperCase() },
            include: { issue: { include: { team: true } } },
          }))?.issue ??
          null;
      } else if (prisma.issueIdentifierAlias) {
        const candidates = [
          ...extractGenericIssueIdentifiers(pr.head.ref),
          ...extractGenericIssueIdentifiers(pr.title),
        ];
        for (const candidate of candidates) {
          const aliasRow = await prisma.issueIdentifierAlias.findUnique({
            where: { identifier: candidate },
            include: { issue: { include: { team: true } } },
          });
          if (aliasRow?.issue) {
            ref = { identifier: candidate, viaAlias: false };
            issue = aliasRow.issue;
            break;
          }
        }
      }
      if (!ref) {
        anomalies.push({ ...base, identifier: null, reason: 'no-identifier' });
        continue;
      }
      const identifier = ref.identifier;
      if (!issue) {
        anomalies.push({ ...base, identifier, reason: 'unknown-identifier' });
        continue;
      }

      if (issue.team.key !== route.teamKey) {
        anomalies.push({ ...base, identifier, reason: 'team-mismatch' });
        continue;
      }

      // Alias references are legal when the issue actually belongs to the
      // aliased project; otherwise the membership claim is fake.
      const issueIdentity = effectiveIssueIdentity(issue);
      const routeIdentityMatches = Boolean(issueIdentity &&
        issueIdentity.path.toLowerCase() === route.repository.toLowerCase().trim() &&
        issueIdentity.provider === routeProvider(route) &&
        issueIdentity.host.toLowerCase() === routeHost(route).toLowerCase());
      if (ref.viaAlias && !routeIdentityMatches) {
        anomalies.push({ ...base, identifier, reason: 'project-mismatch' });
        continue;
      }

      // The webhook handler attaches evidence with the PR html_url on open
      // and merge. Parse the URL rather than substring-matching so /pull/12
      // never matches /pull/123 and GitLab MR URLs are checked the same way.
      const candidates = await prisma.workEvidence.findMany({
        where: {
          retractedAt: null, workId: issue.id,
          OR: [{ url: { contains: '/pull/' } }, { url: { contains: '/merge_requests/' } }],
        },
        select: { url: true },
      });
      const evidence = candidates.some((row) => {
        const parsed = parseCodeHostEvidenceUrl(row.url);
        return Boolean(parsed && parsed.type === 'pr' && Number(parsed.id) === pr.number &&
          parsed.provider === routeProvider(route) &&
          parsed.host.toLowerCase() === routeHost(route).toLowerCase() &&
          parsed.repository.toLowerCase() === route.repository.toLowerCase().trim());
      });
      if (!evidence) {
        anomalies.push({ ...base, identifier, reason: 'no-evidence' });
      }
    }
  }

  return { scannedPrCount, days, anomalies, repoErrors };
}
