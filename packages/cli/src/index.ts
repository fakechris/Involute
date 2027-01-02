#!/usr/bin/env node

import { Command } from 'commander';
import { realpathSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GraphQLClient } from 'graphql-request';
import {
  type ViewerAssertionSubjectType,
  VIEWER_ASSERTION_HEADER,
} from '@lumenopen/involute-shared';
import { createViewerAssertion } from '@lumenopen/involute-shared/viewer-assertion';
import { registerBundleCommand } from './commands/bundle.js';
import { registerDoctorCommand } from './commands/doctor.js';
import { registerExportCommand } from './commands/export.js';
import { registerExecutorCommand, createExecutorMcpClient } from './commands/executor.js';
import { registerRunnerCommand } from './commands/runner.js';
import { registerImportCommand } from './commands/import.js';
import { registerSyncCommand } from './commands/sync.js';

type ConfigKey = 'server-url' | 'token' | 'viewer-assertion';

interface CliConfig {
  'server-url'?: string;
  token?: string;
  'viewer-assertion'?: string;
}

interface JsonOption {
  json?: boolean;
}

interface CommandContext {
  json: boolean;
}

interface PageInfo {
  endCursor: string | null;
  hasNextPage: boolean;
}

interface TeamSummary {
  id: string;
  key: string;
  name: string;
}

interface StateSummary {
  id: string;
  name: string;
}

interface LabelSummary {
  id: string;
  name: string;
}

interface IssueListItem {
  assignee: { id: string; name: string | null } | null;
  id: string;
  identifier: string;
  state: { id: string; name: string };
  title: string;
}

interface IssueCommentItem {
  body: string;
  createdAt: string;
  id: string;
  user: { email: string | null; id: string; name: string | null } | null;
}

interface IssueCommentsResult {
  comments: { nodes: IssueCommentItem[] };
  id: string;
  identifier: string;
}

interface IssueDetail {
  assignee: { email: string | null; id: string; name: string | null } | null;
  description: string | null;
  id: string;
  identifier: string;
  revision: number;
  labels: { nodes: LabelSummary[] };
  state: { id: string; name: string };
  team: { key: string };
  title: string;
  comments: { nodes: IssueCommentItem[] };
}

export class CliError extends Error {
  readonly exitCode: number;
  readonly details?: unknown;

  constructor(message: string, exitCode = 1, details?: unknown) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
    this.details = details;
  }
}

const CONFIG_KEYS: readonly ConfigKey[] = ['server-url', 'token', 'viewer-assertion'];
const CLI_PAGE_SIZE = 100;

function resolveConfigPath(): string {
  return process.env.INVOLUTE_CONFIG_PATH ?? join(homedir(), '.involute', 'config.json');
}

export function getConfigPath(): string {
  return resolveConfigPath();
}

export async function readConfig(configPath = getConfigPath()): Promise<CliConfig> {
  try {
    const raw = await readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new CliError(`Invalid config file at ${configPath}. Expected a JSON object.`);
    }

    return parsed as CliConfig;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {};
    }

    if (error instanceof SyntaxError) {
      throw new CliError(`Invalid config file at ${configPath}. Fix or remove it and try again.`);
    }

    throw error;
  }
}

export async function writeConfig(config: CliConfig, configPath = getConfigPath()): Promise<void> {
  await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
  const tempPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(config, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await rename(tempPath, configPath);
  await chmod(configPath, 0o600);
}

export async function setConfigValue(key: ConfigKey, value: string, configPath = getConfigPath()): Promise<CliConfig> {
  const current = await readConfig(configPath);
  const next = { ...current, [key]: value };
  await writeConfig(next, configPath);
  return next;
}

export async function getConfigValue(key: ConfigKey, configPath = getConfigPath()): Promise<string | undefined> {
  const config = await readConfig(configPath);
  return config[key];
}

export function createCommandContext(options: JsonOption | undefined): CommandContext {
  return { json: Boolean(options?.json) };
}

function getGlobalJsonOption(command: Command): boolean {
  for (let current: Command | null = command; current; current = current.parent ?? null) {
    const options = current.opts<{ json?: boolean }>();
    if (options.json !== undefined) {
      return Boolean(options.json);
    }
  }

  return false;
}

export function formatOutput(payload: unknown, context: CommandContext): string {
  if (context.json) {
    return `${JSON.stringify(payload, null, 2)}\n`;
  }

  if (typeof payload === 'string') {
    return `${payload}\n`;
  }

  if (Array.isArray(payload) && payload.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
    return `${formatTable(payload as Array<Record<string, unknown>>)}\n`;
  }

  if (payload && typeof payload === 'object') {
    return `${formatKeyValues(payload as Record<string, unknown>)}\n`;
  }

  return `${String(payload)}\n`;
}

function formatIssueDetail(detail: IssueDetail): string {
  return formatKeyValues({
    identifier: detail.identifier,
    title: detail.title,
    description: detail.description ?? '',
    state: detail.state.name,
    assignee: detail.assignee?.name ?? '',
    labels: detail.labels.nodes.map((label) => label.name),
    comments: detail.comments.nodes.map(formatCommentSummary),
  });
}

function formatCommentSummary(comment: IssueCommentItem): string {
  const author = comment.user?.name ?? comment.user?.email ?? 'Unknown';
  return `${comment.createdAt} — ${author}: ${comment.body}`;
}

function formatKeyValues(record: Record<string, unknown>): string {
  return Object.entries(record)
    .map(([key, value]) => `${key}: ${stringifyValue(value)}`)
    .join('\n');
}

function formatTable(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) {
    return '(no results)';
  }

  const MAX_CELL_WIDTH = 60;
  const truncate = (value: string): string =>
    value.length > MAX_CELL_WIDTH ? `${value.slice(0, MAX_CELL_WIDTH - 1)}…` : value;

  const headers = Array.from(
    rows.reduce((keys, row) => {
      Object.keys(row).forEach((key) => keys.add(key));
      return keys;
    }, new Set<string>()),
  );

  const widths = headers.map((header) =>
    Math.max(
      header.length,
      ...rows.map((row) => truncate(stringifyValue(row[header])).length),
    ),
  );

  const renderRow = (values: string[]) =>
    values.map((value, index) => truncate(value).padEnd(widths[index] ?? value.length)).join('  ');

  return [
    renderRow(headers),
    renderRow(widths.map((width) => '-'.repeat(width))),
    ...rows.map((row) => renderRow(headers.map((header) => stringifyValue(row[header])))),
  ].join('\n');
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (Array.isArray(value)) {
    return value.map((entry) => stringifyValue(entry)).join(', ');
  }

  if (typeof value === 'object') {
    return JSON.stringify(value);
  }

  return String(value);
}

export async function createConfiguredGraphQLClient(configPath = getConfigPath()): Promise<GraphQLClient> {
  const config = await readConfig(configPath);
  const serverUrl = config['server-url'];

  if (!serverUrl) {
    throw new CliError(
      'Missing required config "server-url". Run `involute config set server-url <url>` first.',
    );
  }

  const token = config.token;
  const viewerAssertion = process.env.INVOLUTE_VIEWER_ASSERTION ?? config['viewer-assertion'];

  return new GraphQLClient(joinGraphqlEndpoint(serverUrl), {
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(viewerAssertion ? { [VIEWER_ASSERTION_HEADER]: viewerAssertion } : {}),
    },
  });
}

function joinGraphqlEndpoint(serverUrl: string): string {
  const trimmed = serverUrl.replace(/\/+$/, '').replace(/\/mcp(?:\/readonly)?$/, '');
  return trimmed.endsWith('/graphql') ? trimmed : `${trimmed}/graphql`;
}

export function normalizeGraphQLErrorMessage(error: unknown): string {
  if (error instanceof CliError) {
    return error.message;
  }

  if (typeof error === 'object' && error !== null) {
    const responseErrors = (error as { response?: { errors?: Array<{ message?: string }> } }).response?.errors;
    const requestErrorMessage = (error as { message?: string }).message;
    const graphQlMessage = responseErrors?.map((entry) => entry.message).filter(Boolean).join('; ');
    const message = graphQlMessage || requestErrorMessage;

    if (message?.includes('Not authenticated')) {
      return 'Not authenticated. Run `involute config set token <token>` and try again.';
    }

    if (message) {
      return message;
    }
  }

  return String(error);
}

export async function runWithCliErrorHandling(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    const message = normalizeGraphQLErrorMessage(error);
    process.stderr.write(`Error: ${message}\n`);
    process.exitCode = error instanceof CliError ? error.exitCode : 1;
  }
}

function registerGlobalOptions(program: Command): void {
  program.option('--json', 'Output machine-readable JSON');
}

function registerConfigCommands(program: Command): void {
  const configCommand = program.command('config').description('Manage CLI configuration');

  configCommand
    .command('set')
    .description('Persist a configuration value')
    .option('--json', 'Output machine-readable JSON')
    .argument('<key>', 'Configuration key (server-url, token, or viewer-assertion)')
    .argument('<value>', 'Configuration value')
    .action(async function (this: Command, key: string, value: string, options: JsonOption) {
      await runWithCliErrorHandling(async () => {
        if (!CONFIG_KEYS.includes(key as ConfigKey)) {
          throw new CliError(`Unknown config key "${key}". Expected one of: ${CONFIG_KEYS.join(', ')}`);
        }

        await setConfigValue(key as ConfigKey, value);
        const configPath = getConfigPath();
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const payload = context.json ? { key, path: configPath } : `Saved ${key} to ${configPath}`;
        process.stdout.write(formatOutput(payload, context));
      });
    });

  configCommand
    .command('get')
    .description('Read a configuration value')
    .argument('<key>', 'Configuration key (server-url, token, or viewer-assertion)')
    .option('--json', 'Output machine-readable JSON')
    .option('--show-secret', 'Print secret values in full (token, viewer-assertion)')
    .action(async function (this: Command, key: string, options: JsonOption & { showSecret?: boolean }) {
      await runWithCliErrorHandling(async () => {
        if (!CONFIG_KEYS.includes(key as ConfigKey)) {
          throw new CliError(`Unknown config key "${key}". Expected one of: ${CONFIG_KEYS.join(', ')}`);
        }

        const value = await getConfigValue(key as ConfigKey);
        const isSecret = key === 'token' || key === 'viewer-assertion';
        const display = value && isSecret && !options.showSecret ? redactSecret(value) : value;
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const payload = context.json ? { key, value: display ?? null } : display ?? '';
        process.stdout.write(formatOutput(payload, context));
      });
    });
}

function redactSecret(value: string): string {
  void value;
  return '*** (redacted, pass --show-secret to reveal)';
}

function registerAuthCommands(program: Command): void {
  const authCommand = program.command('auth').description('Manage local authentication helpers');
  const viewerAssertionCommand = authCommand
    .command('viewer-assertion')
    .description('Create signed viewer assertions for trusted impersonation');

  viewerAssertionCommand
    .command('create')
    .description('Create a signed viewer assertion for a user ID or email')
    .argument('<subject>', 'User UUID or email address')
    .option('--json', 'Output machine-readable JSON')
    .option('--secret <secret>', 'Override INVOLUTE_VIEWER_ASSERTION_SECRET for this command')
    .option('--ttl <seconds>', 'Assertion lifetime in seconds', '3600')
    .action(
      async function (
        this: Command,
        subject: string,
        options: JsonOption & { secret?: string; ttl: string },
      ) {
        await runWithCliErrorHandling(async () => {
          const ttlSeconds = parseTtlSeconds(options.ttl);
          const secret = options.secret ?? process.env.INVOLUTE_VIEWER_ASSERTION_SECRET;

          if (!secret) {
            throw new CliError(
              'Missing viewer assertion secret. Set INVOLUTE_VIEWER_ASSERTION_SECRET or pass --secret.',
            );
          }

          const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
          const subjectType = inferViewerAssertionSubjectType(subject);
          const assertion = createViewerAssertion(
            {
              exp: Math.floor(expiresAt.getTime() / 1000),
              sub: subject,
              subType: subjectType,
            },
            secret,
          );
          const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
          const payload = context.json
            ? {
                assertion,
                expiresAt: expiresAt.toISOString(),
                subject,
                subjectType,
              }
            : assertion;

          process.stdout.write(formatOutput(payload, context));
        });
      },
    );
}

async function probeConnection(context: CommandContext): Promise<void> {
  const teams = await fetchTeams();
  process.stdout.write(formatOutput(teams, context));
}

async function fetchTeams(): Promise<TeamSummary[]> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{ teams: { nodes: TeamSummary[] } }>(
    /* GraphQL */ `
      query CliTeamsList {
        teams {
          nodes {
            id
            key
            name
          }
        }
      }
    `,
  );

  return result.teams.nodes;
}

async function fetchStates(): Promise<StateSummary[]> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{ teams: { nodes: Array<{ states: { nodes: StateSummary[] } }> } }>(
    /* GraphQL */ `
      query CliStatesList {
        teams {
          nodes {
            states {
              nodes {
                id
                name
              }
            }
          }
        }
      }
    `,
  );

  return result.teams.nodes.flatMap((team) => team.states.nodes);
}

async function fetchLabels(): Promise<LabelSummary[]> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{ issueLabels: { nodes: LabelSummary[] } }>(
    /* GraphQL */ `
      query CliLabelsList {
        issueLabels {
          nodes {
            id
            name
          }
        }
      }
    `,
  );

  return result.issueLabels.nodes;
}

async function fetchIssues(teamKey?: string, iqlQuery?: string): Promise<IssueListItem[]> {
  const client = await createConfiguredGraphQLClient();
  const filter = teamKey
    ? {
        team: {
          key: {
            eq: teamKey,
          },
        },
      }
    : undefined;
  const issues: IssueListItem[] = [];
  let after: string | null = null;

  do {
    const result: { issues: { nodes: IssueListItem[]; pageInfo: PageInfo } } = await client.request(
      /* GraphQL */ `
        query CliIssuesList($after: String, $filter: IssueFilter, $first: Int!, $query: String) {
          issues(first: $first, after: $after, filter: $filter, query: $query) {
            nodes {
              id
              identifier
              title
              state {
                id
                name
              }
              assignee {
                id
                name
              }
            }
            pageInfo {
              hasNextPage
              endCursor
            }
          }
        }
      `,
      {
        filter,
        first: CLI_PAGE_SIZE,
        after,
      },
    );

    issues.push(...result.issues.nodes);
    after = result.issues.pageInfo.hasNextPage ? result.issues.pageInfo.endCursor : null;
  } while (after);

  return issues;
}

async function fetchIssueByIdentifier(identifier: string): Promise<IssueDetail | null> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{
    issue:
      | (Omit<IssueDetail, 'comments'> & {
          comments: { nodes: IssueCommentItem[]; pageInfo: PageInfo };
        })
      | null;
  }>(
    /* GraphQL */ `
      query CliIssueByIdentifier($after: String, $first: Int!, $id: String!) {
        issue(id: $id) {
          id
          identifier
          revision
          title
          description
          state {
            id
            name
          }
          labels {
            nodes {
              id
              name
            }
          }
          assignee {
            id
            name
            email
          }
          team {
            key
          }
          comments(first: $first, after: $after, orderBy: createdAt) {
            nodes {
              id
              body
              createdAt
              user {
                id
                name
                email
              }
            }
            pageInfo {
              hasNextPage
              endCursor
            }
          }
        }
      }
    `,
    {
      id: identifier,
      first: CLI_PAGE_SIZE,
      after: null,
    },
  );

  if (!result.issue) {
    return null;
  }

  const issue: IssueDetail = {
    ...result.issue,
    comments: {
      nodes: [...result.issue.comments.nodes],
    },
  };
  let after = result.issue.comments.pageInfo.hasNextPage
    ? result.issue.comments.pageInfo.endCursor
    : null;

  while (after) {
    const nextPage = await client.request<{
      issue: {
        comments: { nodes: IssueCommentItem[]; pageInfo: PageInfo };
      } | null;
    }>(
      /* GraphQL */ `
        query CliIssueCommentPage($after: String, $first: Int!, $id: String!) {
          issue(id: $id) {
            comments(first: $first, after: $after, orderBy: createdAt) {
              nodes {
                id
                body
                createdAt
                user {
                  id
                  name
                  email
                }
              }
              pageInfo {
                hasNextPage
                endCursor
              }
            }
          }
        }
      `,
      {
        id: issue.id,
        first: CLI_PAGE_SIZE,
        after,
      },
    );

    if (!nextPage.issue) {
      break;
    }

    issue.comments.nodes.push(...nextPage.issue.comments.nodes);
    after = nextPage.issue.comments.pageInfo.hasNextPage
      ? nextPage.issue.comments.pageInfo.endCursor
      : null;
  }

  return issue;
}

async function fetchTeamByKey(teamKey: string): Promise<TeamSummary | null> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{ teams: { nodes: TeamSummary[] } }>(
    /* GraphQL */ `
      query CliTeamByKey($key: String!) {
        teams(filter: { key: { eq: $key } }) {
          nodes {
            id
            key
            name
          }
        }
      }
    `,
    { key: teamKey },
  );

  return result.teams.nodes[0] ?? null;
}

async function fetchTeamStates(teamKey: string): Promise<StateSummary[]> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{
    teams: { nodes: Array<{ states: { nodes: StateSummary[] } }> };
  }>(
    /* GraphQL */ `
      query CliTeamStates($key: String!) {
        teams(filter: { key: { eq: $key } }) {
          nodes {
            states {
              nodes {
                id
                name
              }
            }
          }
        }
      }
    `,
    { key: teamKey },
  );

  return result.teams.nodes[0]?.states.nodes ?? [];
}

async function createIssueViaCli(options: {
  description?: string;
  parent: string;
  team: string;
  title: string;
}): Promise<{ id: string; identifier: string; title: string }> {
  const client = await createConfiguredGraphQLClient();
  const team = await fetchTeamByKey(options.team);

  if (!team) {
    throw new CliError(`Team not found: ${options.team}`);
  }

  const result = await client.request<{
    issueCreate: {
      success: boolean;
      message?: string | null;
      issue: { id: string; identifier: string; title: string } | null;
    };
  }>(
    /* GraphQL */ `
      mutation CliIssueCreate($input: IssueCreateInput!) {
        issueCreate(input: $input) {
          success
          message
          issue {
            id
            identifier
            title
          }
        }
      }
    `,
    {
      input: {
        teamId: team.id,
        title: options.title,
        description: options.description ?? null,
        parentId: options.parent,
      },
    },
  );

  if (!result.issueCreate.success || !result.issueCreate.issue) {
    throw new CliError(result.issueCreate.message ? `Issue creation failed: ${result.issueCreate.message}` : 'Issue creation failed.');
  }

  return result.issueCreate.issue;
}

async function updateIssueViaCli(
  identifier: string,
  input: { assignee?: string; labels?: string; reason?: string; resolution?: string; state?: string; title?: string },
): Promise<IssueDetail> {
  const client = await createConfiguredGraphQLClient();
  const issue = await fetchIssueByIdentifier(identifier);

  if (!issue) {
    throw new CliError('Issue not found');
  }

  const updateInput: Record<string, unknown> = { expectedRevision: issue.revision };

  if (input.state) {
    const state = (await fetchTeamStates(issue.team.key)).find(
      (candidate) => candidate.name === input.state,
    );

    if (!state) {
      throw new CliError(`State not found: ${input.state}`);
    }

    updateInput.stateId = state.id;
  }

  if (input.title) {
    updateInput.title = input.title;
  }

  // Moving to a Canceled state needs a resolution, and a bug a reason too (INV-1118).
  if (input.resolution) {
    updateInput.resolution = input.resolution.trim().toUpperCase().replace(/[\s-]+/g, '_');
  }

  if (input.reason) {
    updateInput.reason = input.reason;
  }

  if (input.assignee !== undefined) {
    updateInput.assigneeId = input.assignee;
  }

  if (input.labels !== undefined) {
    const requestedNames = input.labels
      .split(',')
      .map((label) => label.trim())
      .filter(Boolean);
    const labels = await fetchLabels();
    const labelIds = requestedNames.map((name) => {
      const label = labels.find((candidate) => candidate.name === name);
      if (!label) {
        throw new CliError(`Label not found: ${name}`);
      }

      return label.id;
    });
    updateInput.labelIds = labelIds;
  }

  const result = await client.request<{
    issueUpdate: {
      success: boolean;
      message?: string | null;
      issue: { id: string } | null;
    };
  }>(
    /* GraphQL */ `
      mutation CliIssueUpdate($id: String!, $input: IssueUpdateInput!) {
        issueUpdate(id: $id, input: $input) {
          success
          message
          issue {
            id
          }
        }
      }
    `,
    {
      id: issue.id,
      input: updateInput,
    },
  );

  if (!result.issueUpdate.success) {
    throw new CliError(result.issueUpdate.message ?? 'Issue update failed.');
  }

  const updatedIssue = await fetchIssueByIdentifier(identifier);

  if (!updatedIssue) {
    throw new CliError('Issue not found');
  }

  return updatedIssue;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fetchIssueComments(issueIdOrIdentifier: string): Promise<IssueCommentsResult> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{
    issue:
      | (IssueCommentsResult & {
          comments: { nodes: IssueCommentItem[]; pageInfo: PageInfo };
        })
      | null;
  }>(
    /* GraphQL */ `
      query CliCommentsList($after: String, $first: Int!, $id: String!) {
        issue(id: $id) {
          id
          identifier
          comments(first: $first, after: $after, orderBy: createdAt) {
            nodes {
              id
              body
              createdAt
              user {
                id
                name
                email
              }
            }
            pageInfo {
              hasNextPage
              endCursor
            }
          }
        }
      }
    `,
    {
      id: issueIdOrIdentifier,
      first: CLI_PAGE_SIZE,
      after: null,
    },
  );

  if (result.issue) {
    const issue: IssueCommentsResult = {
      id: result.issue.id,
      identifier: result.issue.identifier,
      comments: {
        nodes: [...result.issue.comments.nodes],
      },
    };
    let after = result.issue.comments.pageInfo.hasNextPage
      ? result.issue.comments.pageInfo.endCursor
      : null;

    while (after) {
      const nextPage = await client.request<{
        issue:
          | {
              comments: { nodes: IssueCommentItem[]; pageInfo: PageInfo };
            }
          | null;
      }>(
        /* GraphQL */ `
          query CliCommentsPage($after: String, $first: Int!, $id: String!) {
            issue(id: $id) {
              comments(first: $first, after: $after, orderBy: createdAt) {
                nodes {
                  id
                  body
                  createdAt
                  user {
                    id
                    name
                    email
                  }
                }
                pageInfo {
                  hasNextPage
                  endCursor
                }
              }
            }
          }
        `,
        {
          id: issue.id,
          first: CLI_PAGE_SIZE,
          after,
        },
      );

      if (!nextPage.issue) {
        break;
      }

      issue.comments.nodes.push(...nextPage.issue.comments.nodes);
      after = nextPage.issue.comments.pageInfo.hasNextPage
        ? nextPage.issue.comments.pageInfo.endCursor
        : null;
    }

    return issue;
  }

  throw new CliError(`Issue not found: ${issueIdOrIdentifier}`);
}

async function resolveIssueId(issueIdOrIdentifier: string): Promise<string> {
  return (await fetchIssueComments(issueIdOrIdentifier)).id;
}

async function fetchComments(issueIdOrIdentifier: string): Promise<IssueCommentItem[]> {
  return (await fetchIssueComments(issueIdOrIdentifier)).comments.nodes;
}

async function createCommentViaCli(
  issueIdOrIdentifier: string,
  body: string,
): Promise<{ body: string; id: string }> {
  const issueId = await resolveIssueId(issueIdOrIdentifier);
  const client = await createConfiguredGraphQLClient();

  const result = await client.request<{
    commentCreate: {
      success: boolean;
      comment: { body: string; id: string } | null;
    };
  }>(
    /* GraphQL */ `
      mutation CliCommentCreate($input: CommentCreateInput!) {
        commentCreate(input: $input) {
          success
          comment {
            id
            body
          }
        }
      }
    `,
    {
      input: {
        issueId,
        body,
      },
    },
  );

  if (!result.commentCreate.success || !result.commentCreate.comment) {
    throw new CliError('Comment creation failed.');
  }

  return result.commentCreate.comment;
}

const COMMENT_BODY_TRUNCATE_LENGTH = 80;

function truncateBody(body: string): string {
  if (body.length <= COMMENT_BODY_TRUNCATE_LENGTH) {
    return body;
  }

  return `${body.slice(0, COMMENT_BODY_TRUNCATE_LENGTH)}…`;
}

function toCommentListRows(comments: IssueCommentItem[]): Array<Record<string, unknown>> {
  return comments.map((comment) => ({
    body: truncateBody(comment.body),
    author: comment.user?.name ?? comment.user?.email ?? 'Unknown',
    timestamp: comment.createdAt,
  }));
}

function toIssueListRows(issues: IssueListItem[]): Array<Record<string, unknown>> {
  return issues.map((issue) => ({
    identifier: issue.identifier,
    title: issue.title,
    state: issue.state.name,
    assignee: issue.assignee?.name ?? '',
  }));
}

interface WorkContextResult {
  ancestors: Array<{ identifier: string; title: string }>;
  audits: Array<{
    actor: { email: string | null; name: string | null } | null;
    actorKind: string;
    createdAt: string;
    reason: string | null;
    revision: number;
    surface: string | null;
  }>;
  blockedBy: Array<{ identifier: string; title: string }>;
  blocks: Array<{ identifier: string; title: string }>;
  claim: { actor: { email: string | null; name: string | null }; leaseUntil: string } | null;
  runs: Array<{ publicId: string; status: string; phase: string | null; summary: string | null }>;
  evidence: Array<{ kind: string; runId: string | null; url: string; summary: string | null }>;
  reviewDecisions: Array<{
    decision: string;
    reason: string | null;
    reviewer: { email: string | null; name: string | null };
    run: { publicId: string } | null;
  }>;
  work: {
    acceptance: string | null;
    commitmentStatus: string;
    constraints: string | null;
    identifier: string;
    kind: string;
    outcome: string | null;
    priority: number;
    repository: string | null;
    revision: number;
    scope: string | null;
    state: { name: string };
    title: string;
    verification: string | null;
  };
}

interface ReadyWorkItem {
  identifier: string;
  priority: number;
  repository: string | null;
  state: { name: string };
  title: string;
}

async function fetchWorkContext(id: string): Promise<WorkContextResult | null> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{ workContext: WorkContextResult | null }>(
    /* GraphQL */ `
      query CliWorkContext($id: String!) {
        workContext(id: $id) {
          work {
            identifier
            title
            kind
            commitmentStatus
            revision
            priority
            outcome
            scope
            constraints
            acceptance
            verification
            repository
            state { name }
          }
          ancestors { identifier title }
          blockedBy { identifier title }
          blocks { identifier title }
          claim { leaseUntil actor { name email } }
          runs { publicId status phase summary }
          evidence { kind runId url summary }
          reviewDecisions { decision reason reviewer { name email } run { publicId } }
          audits {
            revision
            actorKind
            surface
            reason
            createdAt
            actor { name email }
          }
        }
      }
    `,
    { id },
  );

  return result.workContext;
}

async function fetchReadyWork(filter: {
  priority?: number;
  projectId?: string;
  repository?: string;
  teamKey?: string;
}, iqlQuery?: string): Promise<ReadyWorkItem[]> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{
    readyWork: { nodes: ReadyWorkItem[] };
  }>(
    /* GraphQL */ `
      query CliReadyWork($filter: ReadyWorkFilter, $query: String) {
        readyWork(filter: $filter, query: $query) {
          nodes {
            identifier
            title
            priority
            repository
            state { name }
          }
        }
      }
    `,
    {
      filter: {
        ...(filter.repository ? { repository: filter.repository } : {}),
        ...(filter.teamKey ? { teamKey: filter.teamKey } : {}),
        ...(filter.projectId ? { projectId: filter.projectId } : {}),
        ...(filter.priority !== undefined ? { priority: filter.priority } : {}),
      },
      ...(iqlQuery ? { query: iqlQuery } : {}),
    },
  );

  return result.readyWork.nodes;
}

async function proposeWorkViaCli(options: {
  acceptance?: string;
  description?: string;
  idempotencyKey?: string;
  parent?: string;
  related?: string;
  team: string;
  title: string;
}): Promise<{ commitmentStatus: string; identifier: string; title: string }> {
  const client = await createConfiguredGraphQLClient();
  const team = await fetchTeamByKey(options.team);

  if (!team) {
    throw new CliError(`Team not found: ${options.team}`);
  }

  const result = await client.request<{
    workPropose: {
      issue: { commitmentStatus: string; identifier: string; title: string } | null;
      success: boolean;
    };
  }>(
    /* GraphQL */ `
      mutation CliWorkPropose($input: WorkProposeInput!) {
        workPropose(input: $input) {
          success
          issue { identifier title commitmentStatus }
        }
      }
    `,
    {
      input: {
        teamId: team.id,
        title: options.title,
        ...(options.description ? { description: options.description } : {}),
        ...(options.acceptance ? { acceptance: options.acceptance } : {}),
        ...(options.parent ? { parentId: options.parent } : {}),
        ...(options.related ? { relatedWorkId: options.related } : {}),
        ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      },
    },
  );

  if (!result.workPropose.success || !result.workPropose.issue) {
    throw new CliError('Work propose failed.');
  }

  return result.workPropose.issue;
}

async function commitWorkViaCli(
  id: string,
  options: { acceptance: string; assignee?: string; parent?: string },
): Promise<{ commitmentStatus: string; identifier: string; revision: number }> {
  const client = await createConfiguredGraphQLClient();
  const bundle = await fetchWorkContext(id);

  if (!bundle) {
    throw new CliError('Work not found');
  }

  const result = await client.request<{
    workCommit: {
      issue: { commitmentStatus: string; identifier: string; revision: number } | null;
      message: string | null;
      success: boolean;
    };
  }>(
    /* GraphQL */ `
      mutation CliWorkCommit($id: String!, $input: WorkCommitInput!) {
        workCommit(id: $id, input: $input) {
          success
          message
          issue { identifier commitmentStatus revision }
        }
      }
    `,
    {
      id,
      input: {
        expectedRevision: bundle.work.revision,
        acceptance: options.acceptance,
        ...(options.assignee ? { assigneeId: options.assignee } : {}),
        ...(options.parent ? { parentId: options.parent } : {}),
      },
    },
  );

  if (!result.workCommit.success || !result.workCommit.issue) {
    throw new CliError(result.workCommit.message ? `Work commit failed: ${result.workCommit.message}` : 'Work commit failed.');
  }

  return result.workCommit.issue;
}

async function rejectWorkViaCli(
  id: string,
  options: { reason?: string; resolution: string },
): Promise<{ commitmentStatus: string; identifier: string; revision: number }> {
  const client = await createConfiguredGraphQLClient();
  const bundle = await fetchWorkContext(id);

  if (!bundle) {
    throw new CliError('Work not found');
  }

  const result = await client.request<{
    workReject: {
      issue: { commitmentStatus: string; identifier: string; revision: number } | null;
      message?: string | null;
      success: boolean;
    };
  }>(
    /* GraphQL */ `
      mutation CliWorkReject($id: String!, $input: WorkRejectInput!) {
        workReject(id: $id, input: $input) {
          success
          message
          issue { identifier commitmentStatus revision }
        }
      }
    `,
    {
      id,
      input: {
        expectedRevision: bundle.work.revision,
        resolution: options.resolution.trim().toUpperCase().replace(/[\s-]+/g, '_'),
        ...(options.reason ? { reason: options.reason } : {}),
      },
    },
  );

  if (!result.workReject.success || !result.workReject.issue) {
    throw new CliError(result.workReject.message ?? 'Work reject failed.');
  }

  return result.workReject.issue;
}

async function claimWorkViaCli(
  id: string,
  leaseSeconds?: number,
): Promise<{
  claim: { actor: { email: string | null; name: string | null }; leaseUntil: string };
  issue: { identifier: string };
}> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{
    workClaim: {
      claim: { actor: { email: string | null; name: string | null }; leaseUntil: string } | null;
      issue: { identifier: string } | null;
      success: boolean;
    };
  }>(
    /* GraphQL */ `
      mutation CliWorkClaim($id: String!, $input: WorkClaimInput) {
        workClaim(id: $id, input: $input) {
          success
          issue { identifier }
          claim {
            leaseUntil
            actor { name email }
          }
        }
      }
    `,
    {
      id,
      input: leaseSeconds ? { leaseSeconds } : {},
    },
  );

  if (!result.workClaim.success || !result.workClaim.issue || !result.workClaim.claim) {
    throw new CliError('Work claim failed.');
  }

  return { claim: result.workClaim.claim, issue: result.workClaim.issue };
}

async function reportRunViaCli(
  workId: string,
  input: { phase?: string; runId?: string; status?: string; summary?: string; commitSha?: string; noCommitReason?: string; prNumber?: string; followups?: string; noneLeft?: string },
): Promise<{ publicId: string; status: string; workIdentifier: string; warning?: string }> {
  const prNumber = input.prNumber === undefined ? undefined : Number(input.prNumber);
  if (prNumber !== undefined && (!/^[1-9][0-9]*$/.test(input.prNumber!) || !Number.isSafeInteger(prNumber))) {
    throw new CliError('Invalid --pr-number. Expected a positive integer.');
  }
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{
    runReport: {
      issue: { identifier: string; state: { name: string } } | null;
      run: { publicId: string; status: string } | null;
      success: boolean;
      message: string | null;
      warning: string | null;
    };
  }>(
    /* GraphQL */ `
      mutation CliRunReport($input: RunReportInput!) {
        runReport(input: $input) {
          success
          message
          warning
          issue { identifier state { name } }
          run { publicId status }
        }
      }
    `,
    {
      input: {
        workId,
        ...(input.runId ? { runId: input.runId } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.phase ? { phase: input.phase } : {}),
        ...(input.summary ? { summary: input.summary } : {}),
        ...(input.commitSha ? { commitSha: input.commitSha } : {}),
        ...(input.noCommitReason !== undefined ? { noCommitReason: input.noCommitReason } : {}),
        ...(prNumber !== undefined ? { pullRequestNumber: prNumber } : {}),
        // What a completed run leaves behind (INV-1231).
        ...(input.followups
          ? { followups: { workIds: input.followups.split(',').map((entry) => entry.trim()).filter(Boolean) } }
          : input.noneLeft !== undefined
            ? { followups: { noneReason: input.noneLeft } }
            : {}),
      },
    },
  );

  if (!result.runReport.success || !result.runReport.run || !result.runReport.issue) {
    throw new CliError(result.runReport.message ?? 'Run report failed.');
  }

  return {
    publicId: result.runReport.run.publicId,
    status: result.runReport.run.status,
    workIdentifier: result.runReport.issue.identifier,
    ...(result.runReport.warning ? { warning: result.runReport.warning } : {}),
  };
}

async function attachEvidenceViaCli(
  workId: string,
  input: { kind: string; runId: string; summary?: string; url: string },
): Promise<{ kind: string; url: string; workIdentifier: string }> {
  const client = await createConfiguredGraphQLClient();
  const result = await client.request<{
    evidenceAttach: {
      evidence: { kind: string; url: string } | null;
      issue: { identifier: string } | null;
      success: boolean;
    };
  }>(
    /* GraphQL */ `
      mutation CliEvidenceAttach($input: EvidenceAttachInput!) {
        evidenceAttach(input: $input) {
          success
          issue { identifier }
          evidence { kind url }
        }
      }
    `,
    {
      input: {
        workId,
        runId: input.runId,
        kind: input.kind,
        url: input.url,
        ...(input.summary ? { summary: input.summary } : {}),
      },
    },
  );

  if (!result.evidenceAttach.success || !result.evidenceAttach.evidence || !result.evidenceAttach.issue) {
    throw new CliError('Evidence attach failed.');
  }

  return {
    kind: result.evidenceAttach.evidence.kind,
    url: result.evidenceAttach.evidence.url,
    workIdentifier: result.evidenceAttach.issue.identifier,
  };
}

const CLI_EXTENSION_MIME_TYPES: Record<string, string> = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
  '.log': 'text/x-log',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'application/xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};

function inferCliMimeType(filename: string): string {
  const ext = extname(filename).toLowerCase();
  return CLI_EXTENSION_MIME_TYPES[ext] ?? 'application/octet-stream';
}

async function createGraphQLClientWithOverrides(overrides?: {
  serverUrl?: string;
  token?: string;
}): Promise<GraphQLClient> {
  const envServerUrl = process.env.INVOLUTE_SERVER_URL?.trim();
  const envToken = (process.env.INVOLUTE_TOKEN ?? process.env.INVOLUTE_AGENT_TOKEN)?.trim();
  if (!overrides?.serverUrl && !overrides?.token && !envServerUrl && !envToken) {
    return createConfiguredGraphQLClient();
  }
  const config = await readConfig(getConfigPath());
  const serverUrl = overrides?.serverUrl?.trim() || envServerUrl || config['server-url'];
  if (!serverUrl) {
    throw new CliError(
      'Missing required config "server-url". Run `involute config set server-url <url>` or pass `--server-url <url>`.',
    );
  }
  const token = overrides?.token?.trim() || envToken || config.token;
  const viewerAssertion = process.env.INVOLUTE_VIEWER_ASSERTION ?? config['viewer-assertion'];
  return new GraphQLClient(joinGraphqlEndpoint(serverUrl), {
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(viewerAssertion ? { [VIEWER_ASSERTION_HEADER]: viewerAssertion } : {}),
    },
  });
}

async function attachFileViaCli(
  workId: string,
  filePath: string | undefined,
  options: {
    attachmentId?: string;
    filename?: string;
    mimeType?: string;
    mode?: string;
    serverUrl?: string;
    token?: string;
  },
): Promise<{
  deleted: boolean;
  filename: string;
  id: string;
  mimeType: string;
  mode: string;
  size: number;
  url: string;
  workIdentifier: string;
}> {
  const mode = (options.mode?.trim().toLowerCase() || 'create');
  if (!['create', 'overwrite', 'append', 'delete'].includes(mode)) {
    throw new CliError('Invalid --mode. Expected one of: create, overwrite, append, delete.');
  }

  let contentBase64: string | undefined;
  let resolvedFilename = options.filename?.trim();
  if (mode !== 'delete') {
    if (!filePath) {
      throw new CliError('Missing local file path. Pass `<file>` to upload, or `--mode delete` to remove an attachment.');
    }
    const bytes = await readFile(filePath);
    contentBase64 = bytes.toString('base64');
    if (!resolvedFilename) {
      resolvedFilename = basename(filePath);
    }
  } else if (!resolvedFilename && filePath) {
    resolvedFilename = basename(filePath);
  }

  if (!resolvedFilename && !options.attachmentId) {
    throw new CliError('Pass a `<file>`, `--filename <name>`, or `--attachment-id <uuid>`.');
  }

  const resolvedMimeType =
    options.mimeType?.trim() || (resolvedFilename ? inferCliMimeType(resolvedFilename) : undefined);

  const client = await createGraphQLClientWithOverrides({
    ...(options.serverUrl ? { serverUrl: options.serverUrl } : {}),
    ...(options.token ? { token: options.token } : {}),
  });

  const result = await client.request<{
    fileUpload: {
      attachment: {
        filename: string;
        id: string;
        mimeType: string;
        size: number;
        url: string;
      } | null;
      message?: string | null;
      success: boolean;
    };
  }>(
    /* GraphQL */ `
      mutation CliWorkAttachFile($input: FileUploadInput!) {
        fileUpload(input: $input) {
          success
          message
          attachment {
            id
            filename
            mimeType
            size
            url
          }
        }
      }
    `,
    {
      input: {
        issueId: workId,
        mode,
        ...(resolvedFilename ? { filename: resolvedFilename } : {}),
        ...(resolvedMimeType ? { mimeType: resolvedMimeType } : {}),
        ...(contentBase64 !== undefined ? { content: contentBase64, encoding: 'base64' } : {}),
        ...(options.attachmentId ? { attachmentId: options.attachmentId } : {}),
      },
    },
  );

  if (!result.fileUpload.success || !result.fileUpload.attachment) {
    throw new CliError(result.fileUpload.message || 'File upload failed.');
  }

  return {
    id: result.fileUpload.attachment.id,
    filename: result.fileUpload.attachment.filename,
    mimeType: result.fileUpload.attachment.mimeType,
    size: result.fileUpload.attachment.size,
    url: result.fileUpload.attachment.url,
    mode,
    deleted: mode === 'delete',
    workIdentifier: workId,
  };
}

async function reviewWorkViaCli(
  workId: string,
  input: { decision: 'accepted' | 'rejected'; reason?: string; runId?: string },
): Promise<{ decision: string; revision: number; state: string; workIdentifier: string }> {
  const client = await createConfiguredGraphQLClient();
  const context = await fetchWorkContext(workId);
  if (!context) throw new CliError('Work not found');
  const result = await client.request<{
    workReview: {
      decision: { decision: string } | null;
      issue: { identifier: string; revision: number; state: { name: string } } | null;
      success: boolean;
    };
  }>(
    /* GraphQL */ `
      mutation CliWorkReview($id: String!, $input: WorkReviewInput!) {
        workReview(id: $id, input: $input) {
          success
          issue { identifier revision state { name } }
          decision { decision }
        }
      }
    `,
    {
      id: workId,
      input: {
        decision: input.decision.toUpperCase(),
        expectedRevision: context.work.revision,
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.runId ? { runId: input.runId } : {}),
      },
    },
  );
  if (!result.workReview.success || !result.workReview.issue || !result.workReview.decision) {
    throw new CliError('Work review failed.');
  }
  return {
    decision: result.workReview.decision.decision,
    revision: result.workReview.issue.revision,
    state: result.workReview.issue.state.name,
    workIdentifier: result.workReview.issue.identifier,
  };
}

function formatWorkContext(context: WorkContextResult): string {
  return formatKeyValues({
    identifier: context.work.identifier,
    title: context.work.title,
    state: context.work.state.name,
    kind: context.work.kind,
    commitmentStatus: context.work.commitmentStatus,
    revision: context.work.revision,
    priority: context.work.priority,
    outcome: context.work.outcome ?? '',
    scope: context.work.scope ?? '',
    constraints: context.work.constraints ?? '',
    acceptance: context.work.acceptance ?? '',
    verification: context.work.verification ?? '',
    repository: context.work.repository ?? '',
    ancestors: context.ancestors.map((issue) => `${issue.identifier} ${issue.title}`),
    blockedBy: context.blockedBy.map((issue) => `${issue.identifier} ${issue.title}`),
    blocks: context.blocks.map((issue) => `${issue.identifier} ${issue.title}`),
    claim: context.claim
      ? `${context.claim.actor.name ?? context.claim.actor.email ?? 'actor'} until ${context.claim.leaseUntil}`
      : '',
    runs: context.runs.map((run) => `${run.publicId} ${run.status} ${run.phase ?? ''} ${run.summary ?? ''}`.trim()),
    evidence: context.evidence.map((item) => `${item.kind} ${item.runId ?? ''} ${item.url} ${item.summary ?? ''}`.trim()),
    reviews: context.reviewDecisions.map((item) =>
      `${item.decision} ${item.run?.publicId ?? ''} ${item.reviewer.name ?? item.reviewer.email ?? ''} ${item.reason ?? ''}`.trim(),
    ),
    audits: context.audits.map((audit) => {
      const actor = audit.actor?.name ?? audit.actor?.email ?? audit.actorKind;
      return `${audit.createdAt} r${audit.revision} ${actor} ${audit.surface ?? ''}`.trim();
    }),
  });
}

export function createProgram(): Command {
  const program = new Command()
    .name('involute')
    .description('Involute CLI — manage your issue, team, and workspace service')
    .version('0.0.0')
    .enablePositionalOptions();

  registerGlobalOptions(program);
  registerConfigCommands(program);
  registerAuthCommands(program);

  registerBundleCommand(program, () => readConfig(getConfigPath()));
  registerDoctorCommand(program, () => readConfig(getConfigPath()));
  registerExecutorCommand(program, async () => {
    const config = await readConfig(getConfigPath());
    if (!config['server-url'] || !config.token) throw new CliError('Configure server-url and an agent token before running an executor.');
    return createExecutorMcpClient(config['server-url'], config.token);
  });
  registerRunnerCommand(program, async () => {
    const config = await readConfig(getConfigPath());
    const serverUrl = process.env.INVOLUTE_SERVER_URL?.trim() || config['server-url'];
    const token = (process.env.INVOLUTE_TOKEN ?? process.env.INVOLUTE_AGENT_TOKEN)?.trim() || config.token;
    if (!serverUrl || !token) throw new CliError('Configure server-url and an agent token before starting the runner.');
    return createExecutorMcpClient(serverUrl, token);
  });
  registerExportCommand(program);
  registerImportCommand(program);
  registerSyncCommand(program);

  const runTeamsCommand = async function (this: Command, options: JsonOption = {}) {
    await runWithCliErrorHandling(async () => {
      await probeConnection(createCommandContext({ json: options.json ?? getGlobalJsonOption(this) }));
    });
  };

  const teamsCommand = program.command('teams').description('List teams').option('--json', 'Output machine-readable JSON');
  teamsCommand.action(runTeamsCommand);
  teamsCommand.command('list').description('List teams').option('--json', 'Output machine-readable JSON').action(runTeamsCommand);

  const runStatesCommand = async function (this: Command, options: JsonOption = {}) {
    await runWithCliErrorHandling(async () => {
      const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
      process.stdout.write(formatOutput(await fetchStates(), context));
    });
  };

  const statesCommand = program
    .command('states')
    .description('List workflow states')
    .option('--json', 'Output machine-readable JSON');
  statesCommand.action(runStatesCommand);
  statesCommand.command('list').description('List workflow states').option('--json', 'Output machine-readable JSON').action(runStatesCommand);

  const runLabelsCommand = async function (this: Command, options: JsonOption = {}) {
    await runWithCliErrorHandling(async () => {
      const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
      process.stdout.write(formatOutput(await fetchLabels(), context));
    });
  };

  const labelsCommand = program.command('labels').description('List issue labels').option('--json', 'Output machine-readable JSON');
  labelsCommand.action(runLabelsCommand);
  labelsCommand.command('list').description('List issue labels').option('--json', 'Output machine-readable JSON').action(runLabelsCommand);

  const commentsCommand = program.command('comments').description('Manage issue comments');

  commentsCommand
    .command('list')
    .description('List comments for an issue')
    .argument('<issueId>', 'Issue identifier (e.g., <TEAM>-1) or UUID')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (this: Command, issueId: string, options: JsonOption) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const issue = await fetchIssueComments(issueId);
        process.stdout.write(
          formatOutput(context.json ? issue.comments.nodes : toCommentListRows(issue.comments.nodes), context),
        );
      });
    });

  commentsCommand
    .command('add')
    .description('Add a comment to an issue')
    .argument('<issueId>', 'Issue identifier (e.g., <TEAM>-1) or UUID')
    .requiredOption('--body <text>', 'Comment body text')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (this: Command, issueId: string, options: JsonOption & { body: string }) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const comment = await createCommentViaCli(issueId, options.body);
        process.stdout.write(formatOutput(context.json ? comment : { id: comment.id }, context));
      });
    });

  const issuesCommand = program.command('issues').description('Manage issues');

  issuesCommand
    .command('list')
    .description('List issues')
    .option('--team <key>', 'Filter issues by team key')
    .option('--query <iql>', 'IQL filter, e.g. "state-type:STARTED priority:>=2 -label:blocked"')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      options: JsonOption & {
        query?: string;
        team?: string;
      },
    ) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const issues = await fetchIssues(options.team, options.query);
        process.stdout.write(formatOutput(context.json ? issues : toIssueListRows(issues), context));
      });
    });

  issuesCommand
    .command('show')
    .description('Show issue details')
    .argument('<identifier>', 'Issue identifier')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (this: Command, identifier: string, options: JsonOption) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const issue = await fetchIssueByIdentifier(identifier);

        if (!issue) {
          throw new CliError('Issue not found');
        }

        process.stdout.write(formatOutput(context.json ? issue : formatIssueDetail(issue), context));
      });
    });

  issuesCommand
    .command('create')
    .description('Create an issue')
    .requiredOption('--title <title>', 'Issue title')
    .requiredOption('--team <key>', 'Team key')
    .requiredOption('--parent <identifier>', 'Where it belongs: its PROJECT (No milestone), a MILESTONE, EPIC or parent ISSUE')
    .option('--description <description>', 'Issue description')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      options: JsonOption & { description?: string; parent: string; team: string; title: string },
    ) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const createdIssue = await createIssueViaCli(options);
        process.stdout.write(
          formatOutput(
            context.json ? createdIssue : { identifier: createdIssue.identifier },
            context,
          ),
        );
      });
    });

  issuesCommand
    .command('update')
    .description('Update an issue')
    .argument('<identifier>', 'Issue identifier')
    .option('--state <state>', 'New workflow state name')
    .option('--resolution <resolution>', 'Why it is closed, when moving to a Canceled state: completed, wont_do, invalid, duplicate, cannot_reproduce or obsolete')
    .option('--reason <reason>', 'Why (recorded on the audit; required to cancel a bug)')
    .option('--title <title>', 'New issue title')
    .option('--assignee <userId>', 'New assignee user ID')
    .option('--labels <labels>', 'Comma-separated label names')
    .option('--json', 'Output machine-readable JSON')
    .action(
      async function (
        this: Command,
        identifier: string,
        options: JsonOption & {
          assignee?: string;
          labels?: string;
          reason?: string;
          resolution?: string;
          state?: string;
          title?: string;
        },
      ) {
        await runWithCliErrorHandling(async () => {
          const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
          const updatedIssue = await updateIssueViaCli(identifier, options);
          process.stdout.write(
            formatOutput(
              context.json
                ? updatedIssue
                : {
                    identifier: updatedIssue.identifier,
                    title: updatedIssue.title,
                    state: updatedIssue.state.name,
                    assignee: updatedIssue.assignee?.name ?? '',
                    labels: updatedIssue.labels.nodes.map((label) => label.name),
                  },
              context,
            ),
          );
        });
      },
    );

  const workCommand = program.command('work').description('Agent-facing work graph commands');

  workCommand
    .command('context')
    .description('Load the complete context bundle for a work item')
    .argument('<id>', 'Issue identifier or UUID')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (this: Command, id: string, options: JsonOption) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const bundle = await fetchWorkContext(id);

        if (!bundle) {
          throw new CliError('Work not found');
        }

        process.stdout.write(
          formatOutput(context.json ? bundle : formatWorkContext(bundle), context),
        );
      });
    });

  workCommand
    .command('ready')
    .description('List committed, unblocked work that can be claimed')
    .option('--repository <repository>', 'Filter by repository')
    .option('--team <key>', 'Filter by team key')
    .option('--project-id <id>', 'Filter by Work Graph PROJECT UUID/identifier or legacy Project UUID')
    .option('--priority <priority>', 'Filter by exact priority')
    .option('--query <iql>', 'IQL filter, e.g. "kind:ISSUE has:contract repository:involute"')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      options: JsonOption & {
        priority?: string;
        projectId?: string;
        query?: string;
        repository?: string;
        team?: string;
      },
    ) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        let priority: number | undefined;

        if (options.priority !== undefined) {
          priority = Number(options.priority);
          if (!Number.isInteger(priority)) {
            throw new CliError(`Invalid --priority value "${options.priority}". Expected an integer.`);
          }
        }

        const nodes = await fetchReadyWork({
          ...(options.repository ? { repository: options.repository } : {}),
          ...(options.team ? { teamKey: options.team } : {}),
          ...(options.projectId ? { projectId: options.projectId } : {}),
          ...(priority !== undefined ? { priority } : {}),
        }, options.query);
        process.stdout.write(
          formatOutput(
            context.json
              ? nodes
              : nodes.map((issue) => ({
                  identifier: issue.identifier,
                  title: issue.title,
                  state: issue.state.name,
                  priority: issue.priority,
                  repository: issue.repository ?? '',
                })),
            context,
          ),
        );
      });
    });

  workCommand
    .command('propose')
    .description('Create candidate work that does not enter the ready queue')
    .requiredOption('--title <title>', 'Work title')
    .requiredOption('--team <key>', 'Team key')
    .option('--description <description>', 'Problem or notes')
    .option('--acceptance <acceptance>', 'Acceptance criteria')
    .option('--parent <id>', 'Parent (PROJECT, MILESTONE, EPIC or ISSUE) that contains this work')
    .option('--related <id>', 'Related work identifier')
    .option('--idempotency-key <key>', 'Idempotency key')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      options: JsonOption & {
        acceptance?: string;
        description?: string;
        idempotencyKey?: string;
        parent?: string;
        related?: string;
        team: string;
        title: string;
      },
    ) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const created = await proposeWorkViaCli(options);
        process.stdout.write(
          formatOutput(
            context.json ? created : { identifier: created.identifier, commitmentStatus: created.commitmentStatus },
            context,
          ),
        );
      });
    });

  workCommand
    .command('commit')
    .description('Promote candidate work to a committed delivery contract')
    .argument('<id>', 'Issue identifier or UUID')
    .requiredOption('--acceptance <acceptance>', 'Acceptance criteria')
    .option('--assignee <userId>', 'Human owner user id')
    .option('--parent <id>', 'Place the work under this parent while committing (committed work needs one)')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      id: string,
      options: JsonOption & { acceptance: string; assignee?: string; parent?: string },
    ) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const committed = await commitWorkViaCli(id, options);
        process.stdout.write(
          formatOutput(
            context.json
              ? committed
              : {
                  identifier: committed.identifier,
                  commitmentStatus: committed.commitmentStatus,
                  revision: committed.revision,
                },
            context,
          ),
        );
      });
    });

  workCommand
    .command('reject')
    .description('Reject candidate work so it never enters the committed graph')
    .argument('<id>', 'Issue identifier or UUID')
    .requiredOption('--resolution <resolution>', 'Why it is closed: completed, wont_do, invalid, duplicate, cannot_reproduce or obsolete')
    .option('--reason <reason>', 'Why this candidate is being rejected (required for a bug)')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      id: string,
      options: JsonOption & { reason?: string; resolution: string },
    ) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const rejected = await rejectWorkViaCli(id, options);
        process.stdout.write(
          formatOutput(
            context.json
              ? rejected
              : {
                  identifier: rejected.identifier,
                  commitmentStatus: rejected.commitmentStatus,
                  revision: rejected.revision,
                },
            context,
          ),
        );
      });
    });

  workCommand
    .command('claim')
    .description('Atomically claim committed work for the current actor')
    .argument('<id>', 'Issue identifier or UUID')
    .option('--lease-seconds <seconds>', 'Lease length in seconds')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      id: string,
      options: JsonOption & { leaseSeconds?: string },
    ) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        let leaseSeconds: number | undefined;

        if (options.leaseSeconds !== undefined) {
          leaseSeconds = Number(options.leaseSeconds);
          if (!Number.isInteger(leaseSeconds) || leaseSeconds <= 0) {
            throw new CliError(`Invalid --lease-seconds value "${options.leaseSeconds}".`);
          }
        }

        const claimed = await claimWorkViaCli(id, leaseSeconds);
        process.stdout.write(
          formatOutput(
            context.json
              ? claimed
              : {
                  identifier: claimed.issue.identifier,
                  leaseUntil: claimed.claim.leaseUntil,
                  actor: claimed.claim.actor.name ?? claimed.claim.actor.email ?? '',
                },
            context,
          ),
        );
      });
    });

  workCommand
    .command('run-report')
    .description('Report a run phase or completion (never marks work Done)')
    .argument('<id>', 'Work identifier or UUID')
    .option('--status <status>', 'queued, running, blocked, completed, failed')
    .option('--run-id <runId>', 'Existing RUN-N or run UUID; omit only to start a run')
    .option('--commit-sha <sha>', 'Full lowercase Git SHA for evidence verification')
    .option('--no-commit-reason <reason>', 'With --status completed on a code repo: why no code commit was produced (INV-3509)')
    .option('--pr-number <number>', 'PR number in the bound repository')
    .option('--phase <phase>', 'High-level phase name')
    .option('--summary <summary>', 'Short status for humans')
    .option('--followups <ids>', 'With --status completed: comma-separated work this run led to (INV-1231)')
    .option('--none-left <reason>', 'With --status completed: why the run leaves nothing behind (INV-1231)')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      id: string,
      options: JsonOption & { phase?: string; runId?: string; status?: string; summary?: string; commitSha?: string; noCommitReason?: string; prNumber?: string; followups?: string; noneLeft?: string },
    ) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const reported = await reportRunViaCli(id, options);
        process.stdout.write(formatOutput(context.json ? reported : reported, context));
      });
    });

  workCommand
    .command('evidence')
    .description('Attach a PR, test, or artifact to an existing run')
    .argument('<id>', 'Work identifier or UUID')
    .requiredOption('--kind <kind>', 'pr, test, log, screenshot, artifact, or decision')
    .requiredOption('--url <url>', 'Evidence URL')
    .requiredOption('--run-id <runId>', 'Existing RUN-N or run UUID')
    .option('--summary <summary>', 'Short description')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      id: string,
      options: JsonOption & { kind: string; runId: string; summary?: string; url: string },
    ) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const attached = await attachEvidenceViaCli(id, options);
        process.stdout.write(formatOutput(context.json ? attached : attached, context));
      });
    });

  workCommand
    .command('attach-file')
    .description('Upload, overwrite, append, or delete a private attachment on work directly from a local file')
    .argument('<id>', 'Work identifier or UUID')
    .argument('[file]', 'Local file path to upload (omit when --mode delete is used with --filename or --attachment-id)')
    .option('--filename <name>', 'Attachment filename (defaults to the local file basename)')
    .option('--mime-type <type>', 'MIME type (inferred from filename extension when omitted)')
    .option('--mode <mode>', 'create (default), overwrite, append, or delete', 'create')
    .option('--attachment-id <uuid>', 'Target attachment UUID when mode is overwrite, append, or delete')
    .option('--server-url <url>', 'Override server URL (or set INVOLUTE_SERVER_URL)')
    .option('--token <token>', 'Override bearer token (or set INVOLUTE_TOKEN)')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      id: string,
      file: string | undefined,
      options: JsonOption & {
        attachmentId?: string;
        filename?: string;
        mimeType?: string;
        mode?: string;
        serverUrl?: string;
        token?: string;
      },
    ) {
      await runWithCliErrorHandling(async () => {
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const attached = await attachFileViaCli(id, file, options);
        process.stdout.write(formatOutput(attached, context));
      });
    });

  workCommand
    .command('review')
    .description('Accept or reject work awaiting human review')
    .argument('<id>', 'Work identifier or UUID')
    .requiredOption('--decision <decision>', 'accepted or rejected')
    .option('--run-id <runId>', 'RUN-N or run UUID being reviewed')
    .option('--reason <reason>', 'Review reason')
    .option('--json', 'Output machine-readable JSON')
    .action(async function (
      this: Command,
      id: string,
      options: JsonOption & { decision: string; reason?: string; runId?: string },
    ) {
      await runWithCliErrorHandling(async () => {
        const normalized = options.decision.toLowerCase();
        if (normalized !== 'accepted' && normalized !== 'rejected') {
          throw new CliError('Review decision must be accepted or rejected.');
        }
        const context = createCommandContext({ json: options.json ?? getGlobalJsonOption(this) });
        const reviewed = await reviewWorkViaCli(id, {
          decision: normalized,
          ...(options.reason ? { reason: options.reason } : {}),
          ...(options.runId ? { runId: options.runId } : {}),
        });
        process.stdout.write(formatOutput(reviewed, context));
      });
    });

  return program;
}

const currentEntryPoint = process.argv[1];

function isCliEntrypoint(entryPoint: string | undefined): boolean {
  if (!entryPoint) {
    return false;
  }

  try {
    return realpathSync(entryPoint) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return import.meta.url === pathToFileURL(entryPoint).href;
  }
}

if (isCliEntrypoint(currentEntryPoint)) {
  createProgram().parse(process.argv);
}

function inferViewerAssertionSubjectType(subject: string): ViewerAssertionSubjectType {
  return subject.includes('@') ? 'email' : 'id';
}

function parseTtlSeconds(value: string): number {
  const parsedValue = Number(value);

  if (!Number.isInteger(parsedValue) || parsedValue <= 0) {
    throw new CliError(`Invalid --ttl value "${value}". Expected a positive integer number of seconds.`);
  }

  return parsedValue;
}
