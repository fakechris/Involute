import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_ADMIN_EMAIL, seedDatabase } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { createIssue } from './issue-service.js';
import { callMcpTool } from './mcp-tools.js';

loadProjectEnvironment();

const prisma = new PrismaClient();

describe('protocol_get_guide repository auto-discovery & skills decoupling (INV-3490)', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.team.deleteMany({ where: { key: 'YSH' } });
    await seedDatabase(prisma);
  });

  it('auto-discovers teamKey, projectIdentifier, projectId, and alias for a non-INV team via protocol_get_guide(repository)', async () => {
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    const yshTeam = await prisma.team.create({
      data: {
        key: 'YSH',
        name: 'YSH Internal',
        nextIssueNumber: 1,
        states: {
          create: [
            { name: 'Ready', type: 'UNSTARTED', position: 0 },
            { name: 'In Progress', type: 'STARTED', position: 1 },
            { name: 'In Review', type: 'REVIEW', position: 2 },
            { name: 'Done', type: 'COMPLETED', position: 3 },
          ],
        },
      },
      include: { states: true },
    });
    const readyState = yshTeam.states.find((s) => s.type === 'UNSTARTED')!;

    const project = await createIssue(prisma, {
      teamId: yshTeam.id,
      stateId: readyState.id,
      title: 'owner/cangkuyi',
      kind: 'PROJECT',
      repository: 'owner/cangkuyi',
    });
    await prisma.issue.update({
      where: { id: project.id },
      data: { alias: 'CKY' },
    });

    const context = {
      prisma,
      viewer: admin,
      authMode: 'agent-token' as const,
      agentTeamId: yshTeam.id,
      agentScopes: ['read'],
      isTrustedSystem: false,
      readonly: true,
    };

    const matched = (await callMcpTool(context, 'protocol_get_guide', {
      repository: 'owner/cangkuyi',
    })) as {
      protocol: {
        projectBinding: {
          teamKey: string;
          projectId: string;
          projectIdentifier: string;
          rootId: string;
          identifier: string;
          alias: string | null;
          repository: string;
        };
        authScopeSummary: { teamKey: string | null };
      };
    };

    expect(matched.protocol.projectBinding).toMatchObject({
      teamKey: 'YSH',
      projectId: project.id,
      rootId: project.id,
      projectIdentifier: project.identifier,
      identifier: project.identifier,
      alias: 'CKY',
      repository: 'owner/cangkuyi',
    });
    expect(matched.protocol.authScopeSummary.teamKey).toBe('YSH');

    const unmatched = (await callMcpTool(context, 'protocol_get_guide', {
      repository: 'owner/not-yet-onboarded',
    })) as {
      protocol: {
        projectBinding: {
          teamKey: string;
          projectId: string | null;
          projectIdentifier: string | null;
          availableProjects?: Array<{ projectIdentifier: string; teamKey: string; repository: string | null }>;
        };
      };
    };

    expect(unmatched.protocol.projectBinding.teamKey).toBe('YSH');
    expect(unmatched.protocol.projectBinding.projectId).toBeNull();
    expect(unmatched.protocol.projectBinding.projectIdentifier).toBeNull();
    expect(unmatched.protocol.projectBinding.availableProjects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          projectIdentifier: project.identifier,
          teamKey: 'YSH',
          repository: 'owner/cangkuyi',
        }),
      ]),
    );
  });

  it('contains no hardcoded INV-xxx or INV-123 work-identifier constraints in skills/*/SKILL.md', () => {
    const skillsDir = new URL('../../../skills', import.meta.url).pathname;
    const skillDirs = readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    const offenders: string[] = [];

    for (const dir of skillDirs) {
      const skillFile = join(skillsDir, dir.name, 'SKILL.md');
      let content: string;
      try {
        content = readFileSync(skillFile, 'utf8');
      } catch {
        continue;
      }
      if (/\bINV-(?:xxx|123|2|1|n|<n>)\b/.test(content)) {
        offenders.push(`skills/${dir.name}/SKILL.md`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
