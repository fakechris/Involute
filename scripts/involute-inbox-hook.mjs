#!/usr/bin/env node
/**
 * Claude Code `UserPromptSubmit` hook for Involute (INV-1247).
 *
 * At the start of a user turn, queries the read-only MCP endpoint
 * (`/mcp/readonly`) for `agent_inbox` unread decisions without marking any
 * notification read.
 *
 * - When unread decisions exist: prints a single-line `additionalContext`
 *   JSON payload for Claude Code (`hookSpecificOutput.hookEventName =
 *   "UserPromptSubmit"`) and exits 0.
 * - When no unread decisions exist, credentials are absent, or the server is
 *   unreachable / times out (<= 2s): outputs 0 bytes and exits 0.
 * - Never writes or logs credentials.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_TIMEOUT_MS = 2000;
const DEFAULT_TIMEOUT_MS = 1800;

/**
 * Normalize an Involute MCP URL so the hook always queries `/mcp/readonly`.
 */
export function toReadonlyMcpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return null;
  }
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/mcp/readonly')) {
    return trimmed;
  }
  if (trimmed.endsWith('/mcp')) {
    return `${trimmed}/readonly`;
  }
  return trimmed;
}

function extractAuthHeader(entry) {
  if (!entry || typeof entry !== 'object') {
    return null;
  }
  const headers = entry.headers ?? entry.http_headers;
  if (!headers || typeof headers !== 'object') {
    return null;
  }
  const auth = headers.Authorization ?? headers.authorization;
  return typeof auth === 'string' && auth.trim() ? auth.trim() : null;
}

function pickServerEntry(mcpServers) {
  if (!mcpServers || typeof mcpServers !== 'object') {
    return null;
  }
  const candidate = mcpServers['involute-readonly'] ?? mcpServers.involute;
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }
  const url = toReadonlyMcpUrl(candidate.url ?? candidate.serverUrl);
  const authHeader = extractAuthHeader(candidate);
  if (!url || !authHeader) {
    return null;
  }
  return { url, authHeader };
}

/**
 * Resolve Involute MCP URL and Authorization header from environment overrides
 * or the user-level `~/.claude.json` configuration.
 */
export function resolveInvoluteHookConfig(options = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();

  const envUrl = toReadonlyMcpUrl(env.INVOLUTE_MCP_URL);
  const envAuth =
    typeof env.INVOLUTE_AUTH_HEADER === 'string' && env.INVOLUTE_AUTH_HEADER.trim()
      ? env.INVOLUTE_AUTH_HEADER.trim()
      : typeof env.INVOLUTE_AGENT_TOKEN === 'string' && env.INVOLUTE_AGENT_TOKEN.trim()
        ? `Bearer ${env.INVOLUTE_AGENT_TOKEN.trim().replace(/^Bearer\s+/i, '')}`
        : null;

  if (envUrl && envAuth) {
    return { url: envUrl, authHeader: envAuth };
  }

  const configPath =
    options.configPath ??
    (typeof env.INVOLUTE_CLAUDE_CONFIG === 'string' && env.INVOLUTE_CLAUDE_CONFIG.trim()
      ? env.INVOLUTE_CLAUDE_CONFIG.trim()
      : join(homedir(), '.claude.json'));

  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      const projectEntry =
        parsed.projects && typeof parsed.projects === 'object' && parsed.projects[cwd]
          ? pickServerEntry(parsed.projects[cwd].mcpServers)
          : null;
      if (projectEntry) {
        return projectEntry;
      }
      const globalEntry = pickServerEntry(parsed.mcpServers);
      if (globalEntry) {
        return globalEntry;
      }
    }
  } catch {
    // Missing or unreadable config: fail silently.
  }

  return null;
}

// What a person decided (INV-2341): named before information such as a lapsed lease.
const PERSON_DECISION_TYPES = new Set([
  'work.committed',
  'work.rejected',
  'work.uncommitted',
  'work.accepted',
  'work.review_rejected',
  'contract.amendment_accepted',
  'contract.amendment_rejected',
  'delivery.approved',
  'delivery.declined',
]);
const BATCH_WINDOW_MS = 10 * 60_000;
const BATCH_NAMES = 10;

/**
 * Format a 1-line summary for unread decisions. Leads with the newest
 * decision a person made and names every item decided with it, so six items
 * committed together are six names, not one (INV-2341).
 */
export function formatUnreadDecisionsLine(notifications) {
  if (!Array.isArray(notifications) || notifications.length === 0) {
    return null;
  }
  const count = notifications.length;
  const lead = notifications.find((row) => PERSON_DECISION_TYPES.has(row?.type)) ?? notifications[0] ?? {};
  const type = lead.type || 'decision';
  const name = (row) => row.work_identifier || row.identifier || row.work_id || 'work';
  const time = (row) => Date.parse(row.created_at || row.at || '');
  // Rows are newest first; like the server, a row joins while it arrived
  // within ten minutes of the oldest row already in the batch.
  const batch = [lead];
  let oldest = time(lead);
  for (const row of notifications.slice(notifications.indexOf(lead) + 1)) {
    if (row?.type !== type) continue;
    const at = time(row);
    if (!Number.isFinite(oldest) || !Number.isFinite(at) || oldest - at > BATCH_WINDOW_MS) break;
    batch.push(row);
    oldest = at;
  }
  const names = [...new Set(batch.map(name))];
  const shown = names.slice(0, BATCH_NAMES).join(', ') + (names.length > BATCH_NAMES ? ` +${names.length - BATCH_NAMES} more` : '');
  const rawTime = lead.created_at || lead.at || '';
  const hhmm = typeof rawTime === 'string' && rawTime.includes('T') ? rawTime.slice(11, 16) : '';
  const latestDesc = `${shown} ${type}${hhmm ? ` ${hhmm}` : ''}`;
  return `Involute: ${count} unread ${count === 1 ? 'decision' : 'decisions'} (latest ${latestDesc}) — read agent_inbox before stating any status.`;
}

/**
 * The 1-line reminder from the server's own summary (INV-2358): its count is
 * the real total and its first group is a person's decisions, so a page of
 * newer lease notices cannot hide them.
 */
export function formatUnreadSummaryLine(summary) {
  if (!summary || typeof summary !== 'object' || !(summary.count > 0)) {
    return null;
  }
  const count = summary.count;
  const lead = Array.isArray(summary.latest) ? summary.latest[0] ?? {} : {};
  const type = lead.type || 'decision';
  const names = Array.isArray(lead.identifiers) && lead.identifiers.length ? lead.identifiers : [lead.identifier || 'work'];
  const shown = names.slice(0, BATCH_NAMES);
  const more = Math.max((typeof lead.count === 'number' ? lead.count : names.length) - shown.length, 0);
  const rawTime = lead.at || '';
  const hhmm = typeof rawTime === 'string' && rawTime.includes('T') ? rawTime.slice(11, 16) : '';
  const latestDesc = `${shown.join(', ')}${more ? ` +${more} more` : ''} ${type}${hhmm ? ` ${hhmm}` : ''}`;
  return `Involute: ${count} unread ${count === 1 ? 'decision' : 'decisions'} (latest ${latestDesc}) — read agent_inbox before stating any status.`;
}

/**
 * owner/name of the working directory's `origin` remote, or null (INV-2358):
 * the reminder is that project's, as tool calls are (INV-1545).
 */
export function repositoryFromRemote(url) {
  if (typeof url !== 'string') return null;
  const match = url.trim().match(/[:/]([^/:\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  return match ? `${match[1]}/${match[2]}` : null;
}

function currentRepository(cwd) {
  try {
    const url = execFileSync('git', ['-C', cwd, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 300 });
    return repositoryFromRemote(url);
  } catch {
    return null;
  }
}

/**
 * Query Involute `/mcp/readonly` `agent_inbox` and return the Claude Code hook
 * stdout string (or `""` when there are no unread decisions or any error occurs).
 */
export async function runInvoluteInboxHook(options = {}) {
  const env = options.env ?? process.env;
  const config = resolveInvoluteHookConfig(options);
  if (!config) {
    return '';
  }

  const rawTimeout = Number(options.timeoutMs ?? env.INVOLUTE_HOOK_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.min(rawTimeout, MAX_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const callInbox = async (args) => {
    const response = await fetchImpl(config.url, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: config.authHeader,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'involute-inbox-hook',
        method: 'tools/call',
        params: { name: 'agent_inbox', arguments: args },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const rpc = await response.json();
    const text = rpc?.result?.content?.[0]?.text;
    if (rpc?.error || rpc?.result?.isError || typeof text !== 'string' || !text.trim()) return null;
    return JSON.parse(text);
  };

  try {
    const repository = options.repository !== undefined ? options.repository : currentRepository(options.cwd ?? process.cwd());
    let inbox = repository ? await callInbox({ first: 50, repository }) : null;
    // A repository Involute does not track (or an older server refusing it): the whole inbox.
    if (!inbox || inbox.unread_summary?.repository_tracked === false) {
      inbox = await callInbox({ first: 50 });
    }
    if (!inbox) {
      return '';
    }
    // The server's summary when it sends one (INV-2358); the page itself from an older server.
    const line = inbox.unread_summary ? formatUnreadSummaryLine(inbox.unread_summary) : formatUnreadDecisionsLine(inbox.notifications);
    if (!line) {
      return '';
    }

    if (options.format === 'text' || env.INVOLUTE_HOOK_FORMAT === 'text') {
      return `${line}\n`;
    }

    return `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: line,
      },
    })}\n`;
  } catch {
    return '';
  }
}

async function main() {
  // Drain stdin non-blockingly if piped by Claude Code, but never wait on it.
  if (!process.stdin.isTTY) {
    process.stdin.on('error', () => {});
    process.stdin.resume();
  }
  const output = await runInvoluteInboxHook();
  if (output) {
    process.stdout.write(output);
  }
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
