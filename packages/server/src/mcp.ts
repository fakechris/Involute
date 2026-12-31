import type { IncomingMessage, ServerResponse } from 'node:http';

import type { PrismaClient } from '@prisma/client';

import { createGraphQLContext, type GraphQLContextOptions } from './auth.js';
import { getExposedError, NOT_AUTHENTICATED_MESSAGE } from './errors.js';
import { callMcpTool, listMcpTools } from './mcp-tools.js';
import { requiredFieldsSummary } from './field-definitions.js';

import { MCP_PROTOCOL_VERSION, serverBuild } from './protocol-info.js';
import { WORK_REVISION_CONFLICT_MESSAGE } from './errors.js';
import { buildReadableIssueWhere } from './access-control.js';

export interface McpHandlerOptions extends Omit<GraphQLContextOptions, 'request'> {
  request: IncomingMessage;
  response: ServerResponse;
}

export async function handleMcpRequest(options: McpHandlerOptions): Promise<boolean> {
  const pathname = getPathname(options.request.url);
  const readonly = pathname === '/mcp/readonly';

  if (pathname !== '/mcp' && !readonly) {
    return false;
  }

  if (options.request.method === 'OPTIONS') {
    options.response.statusCode = 204;
    options.response.setHeader('access-control-allow-origin', '*');
    options.response.setHeader('access-control-allow-headers', 'authorization, content-type, mcp-session-id');
    options.response.setHeader('access-control-allow-methods', 'POST, OPTIONS');
    options.response.end();
    return true;
  }

  if (options.request.method !== 'POST') {
    options.response.statusCode = 405;
    options.response.setHeader('allow', 'POST, OPTIONS');
    options.response.setHeader('content-type', 'application/json; charset=utf-8');
    options.response.end(JSON.stringify({ error: 'MCP endpoints accept POST JSON-RPC only.' }));
    return true;
  }

  const rawBody = await readRequestBody(options.request);
  const fetchRequest = toFetchRequest(options.request, rawBody);
  const contextOptions: GraphQLContextOptions = {
    authToken: options.authToken,
    prisma: options.prisma,
    request: fetchRequest,
  };
  if (options.allowAdminFallback !== undefined) {
    contextOptions.allowAdminFallback = options.allowAdminFallback;
  }
  if (options.viewerAssertionSecret !== undefined) {
    contextOptions.viewerAssertionSecret = options.viewerAssertionSecret;
  }
  if (options.semanticIndex) {
    contextOptions.semanticIndex = options.semanticIndex;
  }
  const context = await createGraphQLContext(contextOptions);

  if (context.authMode === 'none') {
    writeJson(options.response, 401, jsonRpcError(null, -32001, NOT_AUTHENTICATED_MESSAGE));
    return true;
  }

  let message: JsonRpcRequest;
  try {
    message = JSON.parse(rawBody) as JsonRpcRequest;
  } catch {
    writeJson(options.response, 400, jsonRpcError(null, -32700, 'Parse error'));
    return true;
  }

  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    writeJson(options.response, 400, jsonRpcError(message?.id ?? null, -32600, 'Invalid request'));
    return true;
  }

  if (message.id === undefined || message.id === null) {
    options.response.statusCode = 202;
    options.response.end();
    return true;
  }

  try {
    const result = await dispatchMcpMethod(context.prisma, context, message, readonly);
    writeJson(options.response, 200, { jsonrpc: '2.0', id: message.id, result });
  } catch (error) {
    const exposed = getExposedError(error);
    const rpcError = jsonRpcError(
      message.id,
      -32000,
      exposed?.message ?? (error instanceof Error ? error.message : 'Internal error'),
    );
    if (exposed?.message === WORK_REVISION_CONFLICT_MESSAGE) {
      const params = message.params as { arguments?: { id?: unknown; work_id?: unknown } } | undefined;
      const id = params?.arguments?.id ?? params?.arguments?.work_id;
      if (typeof id === 'string') {
        const key = /^[a-f0-9-]{36}$/i.test(id) ? { id } : { identifier: id };
        const work = await context.prisma.issue.findFirst({ where: { AND: [key, buildReadableIssueWhere(context) ?? {}] }, select: { revision: true } });
        if (work) Object.assign(rpcError.error, { message: `${rpcError.error.message} currentRevision: ${work.revision}. Re-read context and reconcile; never blindly overwrite.`, data: { code: 'REVISION_CONFLICT', currentRevision: work.revision, remediation: 'Re-read context and reconcile; never blindly overwrite.' } });
      }
    }
    const status = exposed?.extensions.code === 'UNAUTHENTICATED' ? 401 : 200;
    writeJson(options.response, status, rpcError);
  }

  return true;
}

async function dispatchMcpMethod(
  _prisma: PrismaClient,
  context: Awaited<ReturnType<typeof createGraphQLContext>>,
  message: JsonRpcRequest,
  readonly: boolean,
): Promise<unknown> {
  switch (message.method) {
    case 'initialize':
      return {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: 'involute',
          version: serverBuild().serverVersion,
          buildSha: serverBuild().buildSha,
        },
        instructions:
          'Involute is a project-state kernel. Work state changes without telling you: a person may commit, decline or amend at any time. Before stating any item\'s status, read it (agent_inbox notifications or commitmentStatus) — never from memory, and check agent_inbox instead of asking. Search before creating work. Propose candidates instead of committed issues, except bugs: work_file_bug commits a bug on filing, so fix it without asking anyone to commit it. Do not file local TODOs. Run complete is not work accepted. Call protocol_get_guide for the full protocol. Machine-readable docs: GET /llms.txt.',
      };
    case 'ping':
      return {};
    case 'tools/list': {
      // An agent sees its team's required fields where it writes attributes (INV-1505).
      const required = await requiredFieldsForCaller(context);
      return {
        tools: listMcpTools(readonly, context).map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: required ? withRequiredFields(tool.inputSchema, required) : tool.inputSchema,
          annotations: {
            readOnlyHint: tool.annotations.readOnlyHint,
            destructiveHint: tool.annotations.destructiveHint,
            ...(tool.annotations.idempotentHint !== undefined
              ? { idempotentHint: tool.annotations.idempotentHint }
              : {}),
          },
        })),
      };
    }
    case 'tools/call': {
      const params = (message.params ?? {}) as { arguments?: Record<string, unknown>; name?: string };
      if (!params.name) {
        throw new Error('tools/call requires params.name');
      }
      const result = await callMcpTool(context, params.name, params.arguments ?? {}, readonly);
      if ((params.name === 'work_read_file' || params.name === 'work_attach_file') && result && typeof result === 'object' && 'image' in result) {
        const { image, ...metadata } = result;
        return { content: [{ type: 'text', text: JSON.stringify(metadata, jsonReplacer, 2) }, image] };
      }
      const unreadOnArray =
        Array.isArray(result) && 'unread_decisions' in result
          ? (result as { unread_decisions?: unknown }).unread_decisions
          : undefined;
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, jsonReplacer, 2),
          },
          ...(unreadOnArray
            ? [
                {
                  type: 'text',
                  text: JSON.stringify({ unread_decisions: unreadOnArray }, jsonReplacer, 2),
                },
              ]
            : []),
        ],
        ...(unreadOnArray ? { unread_decisions: unreadOnArray } : {}),
      };
    }
    default:
      throw new Error(`Method not found: ${message.method}`);
  }
}

interface JsonRpcRequest {
  id?: number | string | null;
  jsonrpc?: string;
  method?: string;
  params?: unknown;
}

function jsonRpcError(id: number | string | null, code: number, message: string) {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  };
}

function writeJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('access-control-allow-origin', '*');
  response.end(JSON.stringify(body));
}

function getPathname(url: string | undefined): string {
  if (!url) {
    return '/';
  }

  try {
    return new URL(url, 'http://127.0.0.1').pathname;
  } catch {
    return url.split('?')[0] ?? '/';
  }
}

function toFetchRequest(request: IncomingMessage, body: string): Request {
  const host = request.headers.host ?? '127.0.0.1';
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(', '));
    }
  }

  const init: RequestInit = {
    method: request.method ?? 'POST',
    headers,
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = body;
  }
  return new Request(`http://${host}${request.url ?? '/'}`, init);
}

function readRequestBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function jsonReplacer(_key: string, value: unknown): unknown {
  if (_key === "executionTokenHash") return undefined;
  return value instanceof Date ? value.toISOString() : value;
}

async function requiredFieldsForCaller(context: Awaited<ReturnType<typeof createGraphQLContext>>): Promise<string | null> {
  if (!context.agentCredentialId) return null;
  const credential = await context.prisma.agentCredential.findUnique({ where: { id: context.agentCredentialId }, select: { teamId: true } });
  return credential?.teamId ? requiredFieldsSummary(context.prisma, credential.teamId) : null;
}

/** Appends the summary to an `attributes` property's description without touching the shared schema object. */
function withRequiredFields(schema: unknown, summary: string): unknown {
  const typed = schema as { properties?: Record<string, { description?: string }> };
  const attributes = typed?.properties?.attributes;
  if (!attributes) return schema;
  return { ...typed, properties: { ...typed.properties, attributes: { ...attributes, description: `${attributes.description ?? ''} ${summary}`.trim() } } };
}
