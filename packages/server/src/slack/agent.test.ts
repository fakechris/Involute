import { describe, expect, it, vi } from 'vitest';
import type { Issue, PrismaClient } from '@prisma/client';
import { runSlackAgent, type SlackAgentCreateWorkArgs } from './agent.js';

vi.mock('../access-control.js', () => ({
  assertCanReadIssue: vi.fn().mockResolvedValue(undefined),
  assertCanWriteIssue: vi.fn().mockResolvedValue(undefined),
  buildReadableIssueWhere: vi.fn().mockReturnValue({}),
}));

vi.mock('../context-service.js', () => ({
  searchWork: vi.fn().mockResolvedValue([]),
}));

vi.mock('../issue-service.js', () => ({
  createComment: vi.fn(),
  updateIssue: vi.fn().mockImplementation(async (_prisma, _id, patch) => ({
    id: 'issue-1',
    identifier: 'INV-3880',
    title: patch.title ?? 'Existing candidate',
    acceptance: patch.acceptance ?? null,
    priority: patch.priority ?? 3,
  })),
}));

vi.mock('../work-service.js', () => ({
  writeActorFromViewer: vi.fn().mockReturnValue({ kind: 'HUMAN', userId: 'u-1', source: 'slack' }),
}));

import { updateIssue } from '../issue-service.js';

const mockIssue = {
  id: 'issue-1',
  identifier: 'INV-3880',
  title: 'Existing candidate',
  kind: 'ISSUE',
  commitmentStatus: 'CANDIDATE',
  priority: 3,
  repository: 'fakechris/Involute',
  acceptance: null,
  description: 'Initial description',
} as unknown as Issue;

const mockPrisma = {
  team: {
    findMany: vi.fn().mockResolvedValue([{ id: 'team-1', key: 'INV', name: 'Involute' }]),
  },
  issue: {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(mockIssue),
    findUnique: vi.fn().mockResolvedValue({
      ...mockIssue,
      state: { name: 'Ready' },
      assignee: null,
      labels: [],
      comments: [],
    }),
  },
  label: {
    findMany: vi.fn().mockResolvedValue([]),
  },
} as unknown as PrismaClient;

const principal = {
  user: { id: 'u-1', name: 'Chris', email: 'chris@example.com', actorKind: 'HUMAN' },
  context: { viewer: { id: 'u-1', name: 'Chris', email: 'chris@example.com', actorKind: 'HUMAN' } },
} as Parameters<typeof runSlackAgent>[0]['principal'];

const llmConfig = {
  provider: 'openai' as const,
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-test',
  model: 'gpt-5',
  wire: 'openai' as const,
  auth: 'bearer' as const,
};

describe('runSlackAgent acceptance criteria handling', () => {
  it('passes acceptance to updateIssue via update_work and exposes acceptance in get_work', async () => {
    let callIdx = 0;
    const toolResultsSeen: string[] = [];

    const fetcher: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ role: string; content?: string }>;
        tools?: Array<{ function?: { name: string; parameters?: { properties?: Record<string, unknown> } } }>;
      };
      if (callIdx === 0) {
        const createTool = body.tools?.find((t) => t.function?.name === 'create_work');
        const updateTool = body.tools?.find((t) => t.function?.name === 'update_work');
        expect(createTool?.function?.parameters?.properties).toHaveProperty('acceptance');
        expect(updateTool?.function?.parameters?.properties).toHaveProperty('acceptance');
        callIdx += 1;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  tool_calls: [
                    {
                      id: 'tc-get',
                      type: 'function',
                      function: { name: 'get_work', arguments: JSON.stringify({ identifier: 'INV-3880' }) },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (callIdx === 1) {
        const lastToolMsg = [...(body.messages ?? [])].reverse().find((m) => m.role === 'tool');
        if (lastToolMsg?.content) toolResultsSeen.push(lastToolMsg.content);
        callIdx += 1;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  tool_calls: [
                    {
                      id: 'tc-upd',
                      type: 'function',
                      function: {
                        name: 'update_work',
                        arguments: JSON.stringify({
                          identifier: 'INV-3880',
                          acceptance: '- Burndown milestone selector stays visible.\n- Unit tests pass.',
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      const lastToolMsg = [...(body.messages ?? [])].reverse().find((m) => m.role === 'tool');
      if (lastToolMsg?.content) toolResultsSeen.push(lastToolMsg.content);
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'Updated acceptance on INV-3880.' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const res = await runSlackAgent({
      prisma: mockPrisma,
      principal,
      appOrigin: 'https://involute.lumenopen.com',
      messageText: '<@U0BOT> 给 INV-3880 补齐验收标准',
      teams: [{ id: 'team-1', key: 'INV', name: 'Involute' }],
      parents: [],
      labels: [],
      llmConfig,
      fetcher,
      createWork: vi.fn(),
    });

    expect(res.ok).toBe(true);
    expect(updateIssue).toHaveBeenCalledWith(
      mockPrisma,
      'issue-1',
      { acceptance: '- Burndown milestone selector stays visible.\n- Unit tests pass.' },
      expect.anything(),
    );
    expect(JSON.parse(toolResultsSeen[0]).work.acceptance).toBeNull();
    expect(JSON.parse(toolResultsSeen[1]).acceptance).toBe(
      '- Burndown milestone selector stays visible.\n- Unit tests pass.',
    );
  });

  it('passes acceptance to createWork callback via create_work', async () => {
    let callIdx = 0;
    const createdArgs: SlackAgentCreateWorkArgs[] = [];

    const fetcher: typeof fetch = async () => {
      if (callIdx === 0) {
        callIdx += 1;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  tool_calls: [
                    {
                      id: 'tc-create',
                      type: 'function',
                      function: {
                        name: 'create_work',
                        arguments: JSON.stringify({
                          teamKey: 'INV',
                          title: 'Improve burndown milestone dropdown',
                          description: 'Move milestone selector to prominent position.',
                          acceptance: 'Dropdown is directly visible in burndown header and switches milestones.',
                          isBug: false,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'Created INV-3900 with acceptance criteria.' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const res = await runSlackAgent({
      prisma: mockPrisma,
      principal,
      appOrigin: 'https://involute.lumenopen.com',
      messageText: '<@U0BOT> 建个工单优化燃尽图里程碑下拉',
      teams: [{ id: 'team-1', key: 'INV', name: 'Involute' }],
      parents: [],
      labels: [],
      llmConfig,
      fetcher,
      createWork: async (args) => {
        createdArgs.push(args);
        return {
          issue: {
            ...mockIssue,
            id: 'issue-new',
            identifier: 'INV-3900',
            title: args.title,
            acceptance: args.acceptance ?? null,
          },
          statusName: 'Candidate',
          isBug: false,
          parentIdentifier: null,
          assigneeName: 'Chris',
          uploadedAttachments: [],
          skippedAttachments: [],
        };
      },
    });

    expect(res.ok).toBe(true);
    expect(createdArgs).toHaveLength(1);
    expect(createdArgs[0].acceptance).toBe(
      'Dropdown is directly visible in burndown header and switches milestones.',
    );
  });
});
