import type { Team } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { GraphQLError } from 'graphql';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { getExposedError } from './errors.ts';
import { createIssue } from './issue-service.ts';
import {
  GITLAB_BASE_URL_INVALID_MESSAGE,
  GITLAB_CONNECTION_TEAM_MISMATCH_MESSAGE,
  GITLAB_TOKEN_REFUSED_MESSAGE,
  connectGitLabToken,
  openGitLabToken,
  openGitLabWebhookSecret,
  removeGitLabConnection,
  resolveGitLabAccessForRepo,
  verifyGitLabWebhookToken,
} from './gitlab-connections.ts';
import { SECRET_KEY_MISSING_MESSAGE } from './secret-box.ts';

loadProjectEnvironment();
const prisma = new PrismaClient();
const env = { INVOLUTE_SECRET_KEY: 'test-key-for-gitlab-connections' } as NodeJS.ProcessEnv;
const GITLAB_HOST = 'github.91jinrong.com';
const GITLAB_URL = `https://${GITLAB_HOST}`;
const user = '00000000-0000-4000-8000-000000000002';
const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
const refused = (status: number) => async () => ({ ok: false, status, json: async () => ({}), text: async () => 'no' });

describe('team GitLab connections (INV-3494)', () => {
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

  it('checks a pasted token with the instance before sealing it, and keeps the webhook secret on reconnect', async () => {
    await expect(
      connectGitLabToken(prisma, { teamId: team.id, baseUrl: `${GITLAB_URL}/caiwu`, token: 'glpat-x', userId: user }, { env, fetch: ok({ username: 'bot' }) }),
    ).rejects.toThrow(GITLAB_BASE_URL_INVALID_MESSAGE);
    await expect(
      connectGitLabToken(prisma, { teamId: team.id, baseUrl: GITLAB_URL, token: 'glpat-bad', userId: user }, { env, fetch: refused(401) }),
    ).rejects.toThrow(GITLAB_TOKEN_REFUSED_MESSAGE);

    const connection = await connectGitLabToken(
      prisma,
      { teamId: team.id, baseUrl: GITLAB_URL, token: ' glpat-test ', userId: user },
      { env, fetch: ok({ username: 'cangkuyi-bot' }) },
    );
    expect(connection).toMatchObject({ teamId: team.id, baseUrl: GITLAB_URL, host: GITLAB_HOST, accountLogin: 'cangkuyi-bot', status: 'ACTIVE' });
    expect(connection.tokenEncrypted).not.toContain('glpat-test');
    expect(openGitLabToken(connection, env)).toBe('glpat-test');
    const secret = openGitLabWebhookSecret(connection, env);
    expect(secret).toMatch(/^[0-9a-f]{48}$/);

    const again = await connectGitLabToken(
      prisma,
      { teamId: team.id, baseUrl: `${GITLAB_URL}/`, token: 'glpat-next', userId: user },
      { env, fetch: ok({ username: 'cangkuyi-bot' }) },
    );
    expect(again.id).toBe(connection.id);
    expect(openGitLabWebhookSecret(again, env)).toBe(secret);
    expect(openGitLabToken(again, env)).toBe('glpat-next');
  });

  it('verifies webhook tokens per connected host, and with a deployment-level secret', async () => {
    const connection = await connectGitLabToken(
      prisma,
      { teamId: team.id, baseUrl: GITLAB_URL, token: 'glpat-test', userId: user },
      { env, fetch: ok({ username: 'cangkuyi-bot' }) },
    );
    const secret = openGitLabWebhookSecret(connection, env);

    expect(await verifyGitLabWebhookToken(prisma, secret, GITLAB_HOST, env)).toMatchObject({ source: 'connection', connection: { id: connection.id } });
    // The same secret is not accepted for a payload naming another host.
    expect(await verifyGitLabWebhookToken(prisma, secret, 'gitlab.other.test', env)).toBeNull();
    expect(await verifyGitLabWebhookToken(prisma, 'wrong', GITLAB_HOST, env)).toBeNull();

    const withEnv = { ...env, GITLAB_WEBHOOK_SECRET: 'deployment-secret' };
    expect(await verifyGitLabWebhookToken(prisma, 'deployment-secret', GITLAB_HOST, withEnv)).toEqual({ connection: null, source: 'env' });
  });

  it('resolves the token a GitLab repository is read with, from the team connection or deployment env', async () => {
    await createIssue(prisma, {
      teamId: team.id,
      kind: 'PROJECT',
      title: 'Cangkuyi',
      repository: 'caiwu/cangkuyi',
      repositoryProvider: 'gitlab',
      repositoryHost: GITLAB_HOST,
    });
    expect(await resolveGitLabAccessForRepo(prisma, 'caiwu/cangkuyi', GITLAB_HOST, env)).toBeNull();

    const connection = await connectGitLabToken(
      prisma,
      { teamId: team.id, baseUrl: GITLAB_URL, token: 'glpat-test', userId: user },
      { env, fetch: ok({ username: 'cangkuyi-bot' }) },
    );
    expect(await resolveGitLabAccessForRepo(prisma, 'caiwu/cangkuyi', GITLAB_HOST, env)).toMatchObject({
      baseUrl: GITLAB_URL, host: GITLAB_HOST, token: 'glpat-test', connectionId: connection.id, teamKey: DEFAULT_TEAM_KEY,
    });
    // A different host or unrouteable repository finds nothing.
    expect(await resolveGitLabAccessForRepo(prisma, 'caiwu/cangkuyi', 'gitlab.other.test', env)).toBeNull();
    expect(await resolveGitLabAccessForRepo(prisma, 'other/repo', GITLAB_HOST, env)).toBeNull();

    await prisma.gitLabConnection.deleteMany();
    const envOnly = { ...env, GITLAB_TOKEN: 'deploy-token', GITLAB_BASE_URL: GITLAB_URL };
    expect(await resolveGitLabAccessForRepo(prisma, 'caiwu/cangkuyi', GITLAB_HOST, envOnly)).toMatchObject({
      token: 'deploy-token', connectionId: null, teamId: team.id,
    });
    expect(await resolveGitLabAccessForRepo(prisma, 'caiwu/cangkuyi', GITLAB_HOST, { ...envOnly, GITLAB_BASE_URL: 'https://other.test' })).toBeNull();
  });

  it('refuses removing another team connection and removes its own', async () => {
    const connection = await connectGitLabToken(
      prisma,
      { teamId: team.id, baseUrl: GITLAB_URL, token: 'glpat-test', userId: user },
      { env, fetch: ok({ username: 'cangkuyi-bot' }) },
    );
    await expect(removeGitLabConnection(prisma, { teamId: other.id, connectionId: connection.id }))
      .rejects.toThrow(GITLAB_CONNECTION_TEAM_MISMATCH_MESSAGE);
    expect(await removeGitLabConnection(prisma, { teamId: team.id, connectionId: connection.id })).toEqual({ removed: true, baseUrl: GITLAB_URL });
    expect(await prisma.gitLabConnection.count()).toBe(0);
    expect(await removeGitLabConnection(prisma, { teamId: team.id, connectionId: connection.id })).toEqual({ removed: false });
  });

  it('seals with the key the deployment generated when the environment carries none (INV-3498)', async () => {
    const deploymentKey = 'deployment-generated-sealing-key-0123456789abcdef';
    await prisma.deploymentSecret.upsert({
      where: { key: 'secretKey' },
      create: { key: 'secretKey', value: deploymentKey },
      update: { value: deploymentKey },
    });
    try {
      const withoutKey = {} as NodeJS.ProcessEnv;
      const connection = await connectGitLabToken(
        prisma,
        { teamId: team.id, baseUrl: GITLAB_URL, token: 'glpat-deployment-key', userId: user },
        { env: withoutKey, fetch: ok({ username: 'cangkuyi-bot' }) },
      );
      expect(openGitLabToken(connection, { INVOLUTE_SECRET_KEY: deploymentKey })).toBe('glpat-deployment-key');
      // The webhook secret of the same connection opens with the same key.
      expect(openGitLabWebhookSecret(connection, { INVOLUTE_SECRET_KEY: deploymentKey })).toMatch(/^[0-9a-f]{48}$/);
    } finally {
      await prisma.deploymentSecret.deleteMany({ where: { key: 'secretKey' } });
    }
  });

  it('says why a connection was refused instead of masking it', async () => {
    await prisma.deploymentSecret.deleteMany({ where: { key: 'secretKey' } });
    const withoutKey = {} as NodeJS.ProcessEnv;
    const failure = await connectGitLabToken(
      prisma,
      { teamId: team.id, baseUrl: GITLAB_URL, token: 'glpat-test', userId: user },
      { env: withoutKey, fetch: ok({ username: 'cangkuyi-bot' }) },
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(GraphQLError);
    expect(getExposedError(failure)?.message).toBe(SECRET_KEY_MISSING_MESSAGE);

    const refusal = await connectGitLabToken(
      prisma,
      { teamId: team.id, baseUrl: GITLAB_URL, token: 'glpat-bad', userId: user },
      { env, fetch: refused(401) },
    ).catch((error: unknown) => error);
    expect(getExposedError(refusal)?.message).toContain(GITLAB_TOKEN_REFUSED_MESSAGE);
  });
});
