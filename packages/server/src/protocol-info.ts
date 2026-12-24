import { normalizeImageHostSuffixes } from '@lumenopen/involute-shared';

import type { GraphQLContext } from './auth.js';
import { buildReadableIssueWhere } from './access-control.js';
import { resolveRepoRoute } from './github-repo-routes.js';
import { resolveProjectScope, type ProjectScopeInput } from './project-scope.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const WORK_PROTOCOL_VERSION = 1;

export function serverBuild() {
  const sha = process.env.INVOLUTE_BUILD_SHA;
  return {
    serverVersion: process.env.INVOLUTE_SERVER_VERSION || '0.0.0',
    buildSha: sha && /^[a-f0-9]{40}$/.test(sha) ? sha : null,
    imageHostSuffixes: normalizeImageHostSuffixes(process.env.INVOLUTE_IMAGE_HOSTS),
  };
}

async function resolveCredentialTeam(context: GraphQLContext): Promise<{ id: string; key: string } | null> {
  if (context.agentTeamId) {
    return context.prisma.team.findUnique({
      where: { id: context.agentTeamId },
      select: { id: true, key: true },
    });
  }
  if (context.viewer) {
    const membership = await context.prisma.teamMembership.findFirst({
      where: { userId: context.viewer.id },
      orderBy: { createdAt: 'asc' },
      select: { team: { select: { id: true, key: true } } },
    });
    if (membership?.team) return membership.team;
  }
  return null;
}

export async function protocolInfo(context: GraphQLContext, input: ProjectScopeInput, readonly: boolean) {
  const readableWhere = buildReadableIssueWhere(context);
  const [scope, credentialTeam] = await Promise.all([
    resolveProjectScope(context.prisma, input, readableWhere),
    resolveCredentialTeam(context),
  ]);

  let root = scope?.rootId
    ? await context.prisma.issue.findUnique({
        where: { id: scope.rootId },
        select: { id: true, identifier: true, repository: true, alias: true, team: { select: { key: true } } },
      })
    : null;

  let bindingSource: string | null = scope?.source ?? null;

  // Fallback to resolveRepoRoute when repository casing or route lookup locates a readable PROJECT
  if (!root && input.repository?.trim()) {
    const route = await resolveRepoRoute(context.prisma, input.repository.trim());
    if (route?.projectId) {
      const candidate = await context.prisma.issue.findFirst({
        where: { AND: [{ id: route.projectId }, readableWhere ?? {}] },
        select: { id: true, identifier: true, repository: true, alias: true, team: { select: { key: true } } },
      });
      if (candidate) {
        root = candidate;
        bindingSource = 'repo-route';
      }
    }
  }

  let availableProjects: Array<{
    projectId: string;
    projectIdentifier: string;
    title: string;
    repository: string | null;
    teamKey: string;
    alias: string | null;
  }> | undefined;

  if (!root && input.repository?.trim()) {
    const projects = await context.prisma.issue.findMany({
      where: {
        AND: [
          readableWhere ?? {},
          { kind: 'PROJECT', commitmentStatus: { not: 'REJECTED' } },
          ...(credentialTeam ? [{ teamId: credentialTeam.id }] : []),
        ],
      },
      orderBy: { identifier: 'asc' },
      take: 20,
      select: { id: true, identifier: true, title: true, repository: true, alias: true, team: { select: { key: true } } },
    });
    availableProjects = projects.map((p) => ({
      projectId: p.id,
      projectIdentifier: p.identifier,
      title: p.title,
      repository: p.repository,
      teamKey: p.team.key,
      alias: p.alias,
    }));
  }

  let endpointOrigin: string | null = null;
  try { endpointOrigin = new URL(process.env.APP_ORIGIN ?? '').origin; } catch { /* Unknown is explicit. */ }

  const projectBinding = scope || root
    ? {
        rootId: root?.id ?? null,
        projectId: root?.id ?? null,
        identifier: root?.identifier ?? null,
        projectIdentifier: root?.identifier ?? null,
        teamKey: root?.team.key ?? credentialTeam?.key ?? null,
        repository: root?.repository ?? scope?.repository ?? input.repository?.trim() ?? null,
        alias: root?.alias ?? null,
        source: bindingSource ?? 'repository',
        ...(availableProjects ? { availableProjects } : {}),
      }
    : null;

  return {
    schemaVersion: 1,
    protocolVersion: WORK_PROTOCOL_VERSION,
    mcpProtocolVersion: MCP_PROTOCOL_VERSION,
    ...serverBuild(),
    endpointOrigin,
    supportedCapabilities: ['cursor-pagination', 'execution-claims-v1', 'action-catalog-v1', 'external-executor-v1', 'revision-conflict-v1'],
    projectBinding,
    authScopeSummary: {
      mode: context.authMode,
      actorKind: context.viewer?.actorKind ?? null,
      teamKey: credentialTeam?.key ?? null,
      scopes: context.authMode === 'agent-token' ? context.agentScopes ?? [] : null,
      readonly,
    },
  };
}
