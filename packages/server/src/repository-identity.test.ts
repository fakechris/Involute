import type { Team } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { sealSecret } from './secret-box.ts';
import {
  GITLAB_HOST_REQUIRED_MESSAGE,
  GITHUB_PATH_DEPTH_MESSAGE,
  REPOSITORY_HOST_UNKNOWN_MESSAGE,
  REPOSITORY_INVALID_MESSAGE,
  effectiveIssueIdentity,
  resolveRepositoryFields,
} from './repository-identity.ts';

loadProjectEnvironment();
const prisma = new PrismaClient();
const env = { INVOLUTE_SECRET_KEY: 'test-key-for-repository-identity' } as NodeJS.ProcessEnv;
const GITLAB_HOST = 'github.91jinrong.com';

describe('repository identity (INV-3494)', () => {
  let team: Team;
  let other: Team;

  beforeEach(async () => {
    await prisma.gitLabConnection.deleteMany();
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    other = await prisma.team.create({ data: { key: 'GTL', name: 'GitLab team' } });
  });

  afterAll(async () => {
    await prisma.gitLabConnection.deleteMany();
    await prisma.$disconnect();
  });

  async function connect(targetTeam: Team, host: string, baseUrl = `https://${host}`) {
    return prisma.gitLabConnection.create({
      data: {
        teamId: targetTeam.id,
        baseUrl,
        host,
        accountLogin: 'cangkuyi-bot',
        tokenEncrypted: sealSecret('glpat-test', env),
        webhookSecretEncrypted: sealSecret('whsec-test', env),
      },
    });
  }

  it('keeps legacy GitHub rows on github.com and stores GitLab with its explicit host', async () => {
    const github = await resolveRepositoryFields(prisma, team.id, { repository: 'fakechris/Involute' });
    expect(github).toEqual({ repository: 'fakechris/Involute', repositoryProvider: 'github', repositoryHost: 'github.com' });

    const gitlab = await resolveRepositoryFields(prisma, team.id, {
      repository: 'caiwu/cangkuyi',
      repositoryProvider: 'gitlab',
      repositoryHost: GITLAB_HOST,
    });
    expect(gitlab).toEqual({ repository: 'caiwu/cangkuyi', repositoryProvider: 'gitlab', repositoryHost: GITLAB_HOST });
  });

  it('parses a pasted URL or SSH remote into path plus host', async () => {
    const webUrl = await resolveRepositoryFields(prisma, team.id, {
      repository: `https://${GITLAB_HOST}/caiwu/sub/cangkuyi.git`,
      repositoryProvider: 'gitlab',
    });
    expect(webUrl).toEqual({ repository: 'caiwu/sub/cangkuyi', repositoryProvider: 'gitlab', repositoryHost: GITLAB_HOST });

    const ssh = await resolveRepositoryFields(prisma, team.id, {
      repository: `git@${GITLAB_HOST}:caiwu/cangkuyi.git`,
      repositoryProvider: 'gitlab',
    });
    expect(ssh).toEqual({ repository: 'caiwu/cangkuyi', repositoryProvider: 'gitlab', repositoryHost: GITLAB_HOST });

    const githubUrl = await resolveRepositoryFields(prisma, team.id, { repository: 'https://github.com/fakechris/Involute' });
    expect(githubUrl).toEqual({ repository: 'fakechris/Involute', repositoryProvider: 'github', repositoryHost: 'github.com' });
  });

  it('infers GitLab from a host the team has connected, but refuses an unknown private host', async () => {
    await connect(team, GITLAB_HOST);
    const inferred = await resolveRepositoryFields(prisma, team.id, {
      repository: `https://${GITLAB_HOST}/caiwu/cangkuyi`,
    });
    expect(inferred).toEqual({ repository: 'caiwu/cangkuyi', repositoryProvider: 'gitlab', repositoryHost: GITLAB_HOST });

    // Another team's connection does not count for this team.
    await expect(
      resolveRepositoryFields(prisma, other.id, { repository: `https://${GITLAB_HOST}/caiwu/cangkuyi` }),
    ).rejects.toThrow(REPOSITORY_HOST_UNKNOWN_MESSAGE.replace('${host}', GITLAB_HOST));
  });

  it('resolves a bare GitLab path through the team connection or an explicit host', async () => {
    await connect(team, GITLAB_HOST);
    const viaConnection = await resolveRepositoryFields(prisma, team.id, {
      repository: 'caiwu/cangkuyi',
      repositoryProvider: 'gitlab',
    });
    expect(viaConnection).toEqual({ repository: 'caiwu/cangkuyi', repositoryProvider: 'gitlab', repositoryHost: GITLAB_HOST });

    await prisma.gitLabConnection.deleteMany();
    await expect(
      resolveRepositoryFields(prisma, team.id, { repository: 'caiwu/cangkuyi', repositoryProvider: 'gitlab' }),
    ).rejects.toThrow(GITLAB_HOST_REQUIRED_MESSAGE);
  });

  it('enforces path depth per provider and rejects malformed input', async () => {
    await expect(
      resolveRepositoryFields(prisma, team.id, { repository: 'group/sub/project', repositoryProvider: 'github' }),
    ).rejects.toThrow(GITHUB_PATH_DEPTH_MESSAGE);
    await expect(
      resolveRepositoryFields(prisma, team.id, { repository: 'justone', repositoryProvider: 'gitlab', repositoryHost: GITLAB_HOST }),
    ).rejects.toThrow(REPOSITORY_INVALID_MESSAGE);
    await expect(
      resolveRepositoryFields(prisma, team.id, { repository: 'not a repo', repositoryProvider: 'github' }),
    ).rejects.toThrow(REPOSITORY_INVALID_MESSAGE);
    await expect(
      resolveRepositoryFields(prisma, team.id, {
        repository: `https://${GITLAB_HOST}/caiwu/cangkuyi`,
        repositoryHost: 'gitlab.other.test',
        repositoryProvider: 'gitlab',
      }),
    ).rejects.toThrow(/does not match repositoryHost/);
  });

  it('clears every identity field when the repository is cleared', async () => {
    expect(await resolveRepositoryFields(prisma, team.id, { repository: null })).toEqual({
      repository: null,
      repositoryProvider: null,
      repositoryHost: null,
    });
  });

  it('keeps the existing host when updating without repository fields and switches provider explicitly', async () => {
    await connect(team, GITLAB_HOST);
    const existing = { repository: 'caiwu/cangkuyi', repositoryProvider: 'gitlab', repositoryHost: GITLAB_HOST };
    expect(await resolveRepositoryFields(prisma, team.id, {}, existing)).toEqual(existing);
    expect(
      await resolveRepositoryFields(prisma, team.id, { repositoryProvider: 'github', repositoryHost: 'github.com' }, existing),
    ).toEqual({ repository: 'caiwu/cangkuyi', repositoryProvider: 'github', repositoryHost: 'github.com' });
  });

  it('effectiveIssueIdentity treats null rows as github.com and refuses host-less GitLab rows', () => {
    expect(effectiveIssueIdentity({ repository: 'fakechris/Involute', repositoryProvider: null, repositoryHost: null }))
      .toEqual({ provider: 'github', host: 'github.com', path: 'fakechris/Involute' });
    expect(effectiveIssueIdentity({ repository: 'caiwu/cangkuyi', repositoryProvider: 'gitlab', repositoryHost: GITLAB_HOST }))
      .toEqual({ provider: 'gitlab', host: GITLAB_HOST, path: 'caiwu/cangkuyi' });
    expect(effectiveIssueIdentity({ repository: 'caiwu/cangkuyi', repositoryProvider: 'gitlab', repositoryHost: null })).toBeNull();
    expect(effectiveIssueIdentity(null)).toBeNull();
  });

  it('keeps legacy odd repository strings as stored so old callers and link checks behave as before', async () => {
    expect(await resolveRepositoryFields(prisma, team.id, { repository: 'involute' })).toEqual({
      repository: 'involute',
      repositoryProvider: null,
      repositoryHost: null,
    });
    expect(await resolveRepositoryFields(prisma, team.id, { repository: ' owner/repo ' })).toEqual({
      repository: ' owner/repo ',
      repositoryProvider: null,
      repositoryHost: null,
    });
    expect(await resolveRepositoryFields(prisma, team.id, { repository: ' not a repo ' })).toEqual({
      repository: ' not a repo ',
      repositoryProvider: null,
      repositoryHost: null,
    });
    expect(await resolveRepositoryFields(prisma, team.id, { repository: '' })).toEqual({
      repository: null,
      repositoryProvider: null,
      repositoryHost: null,
    });
  });
});
