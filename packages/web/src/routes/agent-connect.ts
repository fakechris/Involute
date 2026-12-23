/**
 * What a person needs to connect a client to this Involute once a credential
 * is issued: the MCP address and, per client, the entry for its user-level
 * file with the address and the token already filled in.
 *
 * The shapes mirror the table in docs/agent-setup.md §2; keep the two in step
 * (agent-connect.test.ts checks every file and key against that document).
 */

import type { PlainMessageKey } from '../i18n';

/** A server address and the token that opens it. */
export interface AgentConnection {
  url: string;
  token: string;
}

export interface AgentClientRecipe {
  id: string;
  label: string;
  /** The client's user-level file. */
  file: string;
  /** The key the entry goes under: a JSON path, or a TOML section. */
  key: string;
  /** The entry for that key. */
  entry: (connection: AgentConnection) => string;
  /** A command that writes the same entry, where the client has one. */
  command?: ((connection: AgentConnection) => string) | undefined;
  /** What the command cannot do by itself, named by its message key. */
  note?: PlainMessageKey | undefined;
}

function bearer(token: string): string {
  return `Bearer ${token}`;
}

/** A JSON entry: the transport fields, the address and the bearer header. */
function jsonEntry(connection: AgentConnection, fields: Record<string, string> = {}, addressKey = 'url'): string {
  return JSON.stringify(
    { ...fields, [addressKey]: connection.url, headers: { Authorization: bearer(connection.token) } },
    null,
    2,
  );
}

function httpEntry(connection: AgentConnection): string {
  return jsonEntry(connection, { type: 'http' });
}

/** The id of the choice for a client that has no entry of its own: address and header only. */
export const ANY_CLIENT_ID = 'any';

export const AGENT_CLIENTS: readonly AgentClientRecipe[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    file: '~/.claude.json',
    key: 'mcpServers.involute',
    entry: httpEntry,
    command: (connection) =>
      `claude mcp add --scope user --transport http involute ${connection.url} --header "Authorization: ${bearer(connection.token)}"`,
  },
  {
    id: 'codex',
    label: 'Codex',
    file: '~/.codex/config.toml',
    key: 'mcp_servers.involute',
    entry: (connection) =>
      `[mcp_servers.involute]\nurl = "${connection.url}"\nhttp_headers = { "Authorization" = "${bearer(connection.token)}" }`,
    command: (connection) => `codex mcp add involute --url ${connection.url}`,
    note: 'settings.agents.codexCommandNote',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    file: '~/.cursor/mcp.json',
    key: 'mcpServers.involute',
    entry: (connection) => jsonEntry(connection),
  },
  {
    id: 'zcode',
    label: 'ZCode',
    file: '~/.zcode/cli/config.json',
    key: 'mcp.servers.involute',
    entry: httpEntry,
  },
  {
    id: 'opencode',
    label: 'Opencode',
    file: '~/.config/opencode/opencode.json',
    key: 'mcp.involute',
    entry: (connection) => jsonEntry(connection, { type: 'remote' }),
  },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    file: '~/.gemini/settings.json',
    key: 'mcpServers.involute',
    entry: (connection) => jsonEntry(connection),
  },
  {
    id: 'antigravity',
    label: 'Antigravity CLI (agy)',
    file: '~/.gemini/config/mcp_config.json',
    key: 'mcpServers.involute',
    entry: (connection) => jsonEntry(connection, {}, 'serverUrl'),
  },
  {
    id: 'droid',
    label: 'Droid (Factory)',
    file: '~/.factory/mcp.json',
    key: 'mcpServers.involute',
    entry: httpEntry,
  },
  {
    id: 'grok',
    label: 'Grok CLI',
    file: '~/.grok/config.toml',
    key: 'mcp_servers.involute',
    entry: (connection) =>
      `[mcp_servers.involute]\nurl = "${connection.url}"\nenabled = true\n\n[mcp_servers.involute.headers]\nAuthorization = "${bearer(connection.token)}"`,
    command: (connection) => `grok mcp add --transport http involute ${connection.url} --header "Authorization: ${bearer(connection.token)}"`,
  },
  {
    id: 'kimi',
    label: 'Kimi Code',
    file: '~/.kimi-code/mcp.json',
    key: 'mcpServers.involute',
    entry: (connection) => jsonEntry(connection),
  },
];

/**
 * The MCP endpoint of the deployment serving this page. In production the
 * web app and the API share an origin, so the page's own address is right;
 * where the API lives elsewhere (a dev server proxying to it), the GraphQL
 * address names it.
 */
export function mcpAddress(graphqlUrl: string, pageOrigin: string): string {
  try {
    return `${new URL(graphqlUrl || '/graphql', pageOrigin).origin}/mcp`;
  } catch {
    return '/mcp';
  }
}
