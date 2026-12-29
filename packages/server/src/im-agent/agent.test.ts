import type { Issue, PrismaClient, WorkflowState } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../access-control.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../access-control.js')>()),
  assertCanReadIssue: vi.fn().mockResolvedValue(undefined),
  assertCanWriteIssue: vi.fn().mockResolvedValue(undefined),
  assertCanWriteTeam: vi.fn().mockResolvedValue(undefined),
  buildReadableDeletionWhere: vi.fn().mockReturnValue({}),
  buildReadableIssueWhere: vi.fn().mockReturnValue({}),
  buildReadableTeamWhere: vi.fn().mockReturnValue({}),
}));

vi.mock('../context-service.js', () => ({
  searchWork: vi.fn().mockResolvedValue([
    {
      id: 'issue-1',
      identifier: 'INV-3890',
      title: 'DingTalk DWS Bridge',
      kind: 'ISSUE',
      commitmentStatus: 'CANDIDATE',
      stateId: 'state-ready',
      priority: 2,
      repository: 'fakechris/Involute',
    },
  ]),
  listReadyWork: vi.fn().mockResolvedValue({
    hasNextPage: false,
    nodes: [
      {
        id: 'issue-2',
        identifier: 'INV-3891',
        title: 'Ready task',
        priority: 1,
        repository: 'fakechris/Involute',
      },
    ],
  }),
}));

vi.mock('../commit-blockers.js', () => ({
  commitBlockers: vi.fn().mockResolvedValue([
    { field: 'acceptance', message: 'Acceptance criteria is required before commit.' },
  ]),
}));

vi.mock('../attention-service.js', () => ({
  loadAttention: vi.fn().mockResolvedValue([
    {
      id: 'att-1',
      kind: 'CANDIDATE_COMMIT',
      subjectId: 'issue-1',
      workId: 'issue-1',
      reason: 'Candidate waiting for commit',
      overdue: false,
      since: new Date('2026-12-28T00:00:00Z'),
      actions: ['COMMIT', 'DECLINE'],
    },
  ]),
  summarizeAttention: vi.fn().mockReturnValue({
    total: 1,
    byKind: [{ kind: 'CANDIDATE_COMMIT', count: 1, oldestSince: new Date('2026-12-28T00:00:00Z') }],
  }),
}));

vi.mock('../claim-service.js', () => ({
  commitWork: vi.fn().mockImplementation(async (_prisma, _id, input) => {
    if (!input.acceptance) {
      throw new Error('Acceptance criteria is required.');
    }
    return { id: 'issue-1', identifier: 'INV-3890', commitmentStatus: 'COMMITTED' };
  }),
  rejectWork: vi.fn().mockResolvedValue({
    id: 'issue-1',
    identifier: 'INV-3890',
    commitmentStatus: 'REJECTED',
  }),
}));

vi.mock('../work-restore.js', () => ({
  restoreWork: vi.fn().mockResolvedValue({
    id: 'issue-1',
    identifier: 'INV-3890',
    commitmentStatus: 'CANDIDATE',
  }),
}));

vi.mock('../work-uncommit.js', () => ({
  uncommitWork: vi.fn().mockResolvedValue({
    id: 'issue-1',
    identifier: 'INV-3890',
    commitmentStatus: 'CANDIDATE',
  }),
}));

vi.mock('../run-service-review.js', () => ({
  reviewWork: vi.fn().mockResolvedValue({
    decision: { id: 'rev-1', decision: 'ACCEPTED' },
    work: { id: 'issue-1', identifier: 'INV-3890' },
    undoStateId: 'state-review',
  }),
}));

vi.mock('../contract-amendment.js', () => ({
  acceptContractAmendment: vi.fn().mockResolvedValue({
    amendment: { id: 'amd-1', status: 'ACCEPTED' },
    work: { id: 'issue-1', identifier: 'INV-3890' },
  }),
  rejectContractAmendment: vi.fn().mockResolvedValue({
    amendment: { id: 'amd-1', status: 'REJECTED' },
    work: { id: 'issue-1', identifier: 'INV-3890' },
  }),
}));

vi.mock('../agent-request-service.js', () => ({
  answerAgentRequestAsHuman: vi.fn().mockResolvedValue({
    request: { id: 'req-1', state: 'COMPLETED' },
  }),
}));

vi.mock('../link-service.js', () => ({
  createWorkLink: vi.fn().mockResolvedValue({ id: 'link-1' }),
  deleteWorkLink: vi.fn().mockResolvedValue({ id: 'link-1' }),
}));

vi.mock('../bug-metrics.js', () => ({
  loadBugMetrics: vi.fn().mockResolvedValue({ openCount: 3, breachedCount: 1 }),
}));

vi.mock('../incident-metrics.js', () => ({
  loadIncidentSummary: vi.fn().mockResolvedValue({ openCount: 0, resolvedCount: 2 }),
}));

vi.mock('../scope-query.js', () => ({
  loadMilestoneBurndown: vi.fn().mockResolvedValue({
    milestone: { id: 'ms-1', identifier: 'INV-100' },
    points: [{ date: '2026-12-28', remaining: 2, completed: 8 }],
  }),
}));

vi.mock('../field-definitions.js', () => ({
  resolveDefinitionsFor: vi.fn().mockResolvedValue([
    { key: 'env', name: 'Environment', type: 'SELECT', required: false, options: ['prod', 'staging'] },
  ]),
}));

vi.mock('../issue-service.js', () => ({
  createComment: vi.fn().mockResolvedValue({ id: 'c-1' }),
  updateIssue: vi.fn().mockImplementation(async (_prisma, _id, patch) => ({
    id: 'issue-1',
    identifier: 'INV-3890',
    title: patch.title ?? 'DingTalk DWS Bridge',
    acceptance: patch.acceptance ?? null,
    priority: patch.priority ?? 2,
  })),
}));

vi.mock('../work-service.js', () => ({
  writeActorFromViewer: vi.fn().mockReturnValue({ actorKind: 'HUMAN', actorId: 'u-1', surface: 'dingtalk' }),
}));

import { answerAgentRequestAsHuman } from '../agent-request-service.js';
import { commitWork } from '../claim-service.js';
import { searchWork } from '../context-service.js';
import { acceptContractAmendment } from '../contract-amendment.js';
import { assertCanWriteIssue } from '../access-control.js';
import { createComment, updateIssue } from '../issue-service.js';
import { createWorkLink, deleteWorkLink } from '../link-service.js';
import { reviewWork } from '../run-service-review.js';
import { IM_AGENT_TOOLS, runImAgent } from './agent.js';
import { buildImAgentSystemPrompt } from './tools.js';

const mockIssue = {
  id: 'issue-1',
  identifier: 'INV-3890',
  teamId: 'team-1',
  title: 'DingTalk DWS Bridge',
  kind: 'ISSUE',
  commitmentStatus: 'CANDIDATE',
  revision: 3,
  priority: 2,
  severity: null,
  stateId: 'state-ready',
  repository: 'fakechris/Involute',
  description: 'Bridge details',
  acceptance: null,
  outcome: 'Natural group chat context',
  scope: 'Server + Sidecar',
  constraints: 'Strict per-user RBAC',
  verification: 'pnpm test',
  attributes: {},
} as unknown as Issue;

const mockPrisma = {
  issue: {
    findFirst: vi.fn(async ({ where }: { where?: { identifier?: { equals?: string } } }) => {
      const id = where?.identifier?.equals?.toUpperCase();
      if (id === 'INV-3999') return { ...mockIssue, commitmentStatus: 'REJECTED' };
      if (id === 'INV-3890') return mockIssue;
      if (id === 'INV-3891') return { ...mockIssue, id: 'issue-2', identifier: 'INV-3891' };
      return null;
    }),
    findUnique: vi.fn(async () => ({
      ...mockIssue,
      state: { name: 'Ready', type: 'UNSTARTED' },
      assignee: { name: 'Chris', email: 'chris@example.com' },
      parent: { identifier: 'INV-79', title: 'Involute' },
      cycle: null,
      labels: [{ id: 'lbl-1', name: 'Feature' }],
      children: [],
      outgoingLinks: [],
      incomingLinks: [],
      claim: null,
      runs: [],
      evidence: [],
      attachments: [],
      contractAmendments: [{ id: 'amd-1', reason: 'Update verification', changes: {}, status: 'PENDING' }],
      comments: [],
    })),
    findMany: vi.fn(async () => [{ id: 'issue-1', identifier: 'INV-3890', title: 'DingTalk DWS Bridge' }]),
  },
  workflowState: {
    findUnique: vi.fn(async () => ({ type: 'UNSTARTED' })),
    findMany: vi.fn(async () => [
      { id: 'state-ready', name: 'Ready', type: 'UNSTARTED' },
      { id: 'state-review', name: 'In Review', type: 'REVIEW' },
      { id: 'state-canceled', name: 'Canceled', type: 'CANCELED' },
      { id: 'state-done', name: 'Done', type: 'COMPLETED' },
    ]),
  },
  user: {
    findMany: vi.fn(async () => [{ id: 'u-2', name: 'Alice', email: 'alice@example.com', handle: 'alice' }]),
  },
  teamMembership: {
    findMany: vi.fn(async () => [
      { role: 'OWNER', user: { name: 'Chris', email: 'chris@example.com', actorKind: 'HUMAN' } },
    ]),
  },
  cycle: {
    findMany: vi.fn(async () => [{ id: 'cyc-1', name: 'Sprint 12', startsAt: new Date(), endsAt: new Date() }]),
  },
  workLink: {
    findUnique: vi.fn(async () => ({ id: 'link-1' })),
  },
  contractAmendment: {
    findUnique: vi.fn(async () => ({ id: 'amd-1', workId: 'issue-1' })),
  },
  agentRequest: {
    findUnique: vi.fn(async () => ({ id: 'req-1', workId: 'issue-1' })),
  },
} as unknown as PrismaClient;

const principal = {
  user: {
    id: 'u-1',
    name: 'Chris',
    email: 'chris@example.com',
    actorKind: 'HUMAN',
    globalRole: 'ADMIN',
  },
  context: {
    locale: 'zh-CN',
    viewer: { id: 'u-1', name: 'Chris', email: 'chris@example.com', actorKind: 'HUMAN', globalRole: 'ADMIN' },
  },
} as Parameters<typeof runImAgent>[0]['principal'];

const llmConfig = {
  provider: 'openai' as const,
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-test',
  model: 'gpt-5',
  wire: 'openai' as const,
  auth: 'bearer' as const,
};

function makeSequencedFetcher(
  turns: Array<{ status?: number; text?: string; toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }> }>,
  onRequest?: (step: number, body: Record<string, unknown>) => void,
): typeof fetch {
  let idx = 0;
  return (async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    onRequest?.(idx, body);
    const current = turns[idx] ?? { text: '完成。' };
    idx += 1;
    if (current.status) return new Response('unavailable', { status: current.status });
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              role: 'assistant',
              content: current.text ?? '',
              ...(current.toolCalls
                ? {
                    tool_calls: current.toolCalls.map((tc) => ({
                      id: tc.id,
                      type: 'function',
                      function: { name: tc.name, arguments: JSON.stringify(tc.args) },
                    })),
                  }
                : {}),
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
}

describe('shared 13-tool IM Agent (INV-3893)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const request = {
    channel: 'feishu' as const, prisma: mockPrisma, principal, appOrigin: 'https://involute.test',
    messageText: '处理工作', teams: [{ id: 'team-1', key: 'INV', name: 'Involute' }],
    parents: [], labels: [], llmConfig,
  };

  const incident = { title: 'Service outage', isIncident: true, severity: 'SEV1', parentIdentifier: 'INV-3890', description: 'All orders fail.' };
  it.each([{ title: '', description: '' }, { parentIdentifier: 'INV-3999' }, { parentIdentifier: '' }, { severity: 'unknown' }, { description: ' ' }, { isBug: true }])(
    'asks for a complete incident before any write when given %j', async (missing) => {
      const createWork = vi.fn();
      const fetcher = makeSequencedFetcher([{ toolCalls: [
        { id: 'incident', name: 'create_work', args: { ...incident, ...missing } },
        { id: 'fallback', name: 'create_work', args: { title: 'Ordinary candidate' } },
      ] }]);
      const result = await runImAgent({ ...request, fetcher, createWork });
      expect(createWork).not.toHaveBeenCalled();
      expect(result).toMatchObject({ ok: true, replyText: expect.stringContaining('事故') });
    },
  );

  it.each(['slack', 'feishu', 'dingtalk'] as const)('preserves the incident lead on %s', async (channel) => {
    const createWork = vi.fn().mockResolvedValue({ issue: { ...mockIssue, severity: 'SEV1', assigneeId: 'u-1' }, uploadedAttachments: [] });
    const fetcher = makeSequencedFetcher([
      { toolCalls: [
        { id: 'declare', name: 'create_work', args: { ...incident, assignee: 'another member' } },
        { id: 'again', name: 'create_work', args: incident },
      ] },
      { text: 'Declared' },
    ]);
    await runImAgent({ ...request, channel, fetcher, createWork });
    expect(createWork).toHaveBeenCalledTimes(1);
    expect(createWork).toHaveBeenCalledWith(expect.objectContaining({ isIncident: true, parentId: 'issue-1', severity: 'SEV1' }));
    expect(updateIssue).not.toHaveBeenCalled();
  });

  it.each([{ severity: 'SEV2' }, { description: 'New impact' }])('does not confirm changed incident details %j', async (changes) => {
    const createWork = vi.fn().mockResolvedValue({ issue: { ...mockIssue, severity: 'SEV1' }, uploadedAttachments: [] });
    const fetcher = makeSequencedFetcher([{ toolCalls: [
      { id: 'declare', name: 'create_work', args: incident },
      { id: 'changed', name: 'create_work', args: { ...incident, ...changes } },
    ] }]);
    const result = await runImAgent({ ...request, fetcher, createWork });
    expect(createWork).toHaveBeenCalledTimes(1);
    expect(result.replyText).toContain('INV-3890');
    expect(result.replyText).toContain('未修改已有事故');
    expect(updateIssue).not.toHaveBeenCalled();
  });

  it('leaves removed fields and dependencies alone when an incident is replayed', async () => {
    const createWork = vi.fn().mockResolvedValue({ issue: { ...mockIssue, outcome: null }, replayed: true });
    const fetcher = makeSequencedFetcher([{ toolCalls: [{
      id: 'replay', name: 'create_work', args: { ...incident, outcome: 'Original', blockedBy: ['INV-3891'] },
    }] }]);
    const result = await runImAgent({ ...request, fetcher, createWork });
    expect(result.replyText).toContain('该事故已申报');
    expect(result.replyText).toContain('INV-3890');
    expect(updateIssue).not.toHaveBeenCalled();
    expect(createWorkLink).not.toHaveBeenCalled();
  });

  it('recognizes a repeat with reordered labels even at the creation limit', async () => {
    const createWork = vi.fn().mockResolvedValue({ issue: { ...mockIssue, severity: 'SEV1' }, uploadedAttachments: [] });
    const labels = [{ id: 'a', name: 'Billing' }, { id: 'b', name: 'Checkout' }];
    const fetcher = makeSequencedFetcher([
      { toolCalls: [
        { id: 'one', name: 'create_work', args: { ...incident, labelNames: ['Billing', 'Checkout'] } },
        { id: 'two', name: 'create_work', args: { title: 'Other' } },
        { id: 'three', name: 'create_work', args: { title: 'Third' } },
        { id: 'repeat', name: 'create_work', args: { ...incident, labelNames: ['Checkout', 'Billing'] } },
      ] },
      { text: 'Saved' },
    ]);
    const result = await runImAgent({ ...request, fetcher, createWork, labels });
    expect(createWork).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ ok: true, replyText: 'Saved' });
  });

  it.each([{ status: 503 }, { text: 'Done.' }])('never reports a rejected write as complete after %j', async (last) => {
    const createWork = vi.fn();
    const fetcher = makeSequencedFetcher([
      { text: 'Done.', toolCalls: [{ id: 'invalid', name: 'create_work', args: {} }] }, last,
    ]);
    const result = await runImAgent({ ...request, fetcher, createWork });
    expect(result).toMatchObject({ ok: false, replyText: expect.stringContaining('未执行') });
    expect(createWork).not.toHaveBeenCalled();
  });

  it('preserves a created identifier when supplemental fields fail and stops before another create', async () => {
    const createWork = vi.fn().mockResolvedValue({ issue: { ...mockIssue, outcome: null }, uploadedAttachments: [] });
    vi.mocked(updateIssue).mockRejectedValueOnce(new Error('private database error'));
    const call = { name: 'create_work', args: { title: 'One', outcome: 'Expected' } };
    const fetcher = makeSequencedFetcher([{ toolCalls: [{ ...call, id: 'first' }, { ...call, id: 'repeat' }] }]);
    const result = await runImAgent({ ...request, fetcher, createWork });
    expect(result).toMatchObject({ ok: false, replyText: expect.stringContaining('INV-3890') });
    expect(result.replyText).toContain('补充字段');
    expect(result.replyText).not.toContain('private database error');
    expect(createWork).toHaveBeenCalledTimes(1);
  });

  it('stops on an unknown create outcome instead of retrying it', async () => {
    const createWork = vi.fn().mockRejectedValue(new Error('connection reset'));
    const call = { name: 'create_work', args: { title: 'One' } };
    const fetcher = makeSequencedFetcher([{ toolCalls: [{ ...call, id: 'first' }, { ...call, id: 'repeat' }] }]);
    const result = await runImAgent({ ...request, fetcher, createWork });
    expect(result).toMatchObject({ ok: false, replyText: expect.stringContaining('结果未确认') });
    expect(createWork).toHaveBeenCalledTimes(1);
  });

  it('retains the confirmed identifier if the channel cannot link the thread', async () => {
    const createWork = vi.fn(async ({ onCreated }) => {
      onCreated('INV-3890');
      throw new Error('thread error');
    });
    const fetcher = makeSequencedFetcher([{ toolCalls: [{ id: 'new', name: 'create_work', args: { title: 'One' } }] }]);
    const result = await runImAgent({ ...request, fetcher, createWork });
    expect(result).toMatchObject({ ok: false, createdIdentifiers: ['INV-3890'], replyText: expect.stringContaining('INV-3890 建单后的同步') });
  });

  it.each([
    [{ assignee: 'Alice', identifier: 'INV-3890' }, true],
    [{ assignee: 'Alice', identifier: 'INV-3891' }, false],
    [{ title: 'Changed', identifier: 'INV-3890' }, false],
  ])('distinguishes a corrected assignment from an unrelated success %j', async (args, expected) => {
    mockPrisma.user.findMany.mockResolvedValueOnce([]);
    const fetcher = makeSequencedFetcher([
      { toolCalls: [{ id: 'bad', name: 'update_work', args: { identifier: 'INV-3890', assignee: 'missing' } }] },
      { toolCalls: [{ id: 'fix', name: 'update_work', args }] },
      { text: 'Saved' },
    ]);
    const result = await runImAgent({ ...request, fetcher, createWork: vi.fn() });
    expect(updateIssue).toHaveBeenCalledOnce();
    expect(result.ok).toBe(expected);
  });

  it.each([
    [{ assignee: 'Alice', title: 'One', parentIdentifier: 'INV-3890' }, true],
    [{ title: 'One', parentIdentifier: 'INV-3890' }, false],
    [{ title: 'One', parentIdentifier: 'INV-3891', assignee: 'Alice' }, false],
  ])('only a matching create with the rejected field supplied resolves an assignment failure %j', async (args, expected) => {
    mockPrisma.user.findMany.mockResolvedValueOnce([]);
    const createWork = vi.fn().mockResolvedValue({ issue: { ...mockIssue, assigneeId: 'u-2' }, uploadedAttachments: [] });
    const fetcher = makeSequencedFetcher([
      { toolCalls: [{ id: 'bad', name: 'create_work', args: { title: 'One', assignee: 'missing', parentIdentifier: 'INV-3890' } }] },
      { toolCalls: [{ id: 'fix', name: 'create_work', args }] },
      { text: 'Saved' },
    ]);
    const result = await runImAgent({ ...request, fetcher, createWork });
    expect(createWork).toHaveBeenCalledOnce();
    expect(result.ok).toBe(expected);
    if (!expected) expect(result.replyText).toContain('指派未执行');
  });

  it('scopes both assignee matches and the agent catalog to people visible to the sender', async () => {
    const user = { ...principal.user, globalRole: 'MEMBER' as const };
    const context = { ...principal.context, viewer: user };
    const fetcher = makeSequencedFetcher([
      { toolCalls: [
        { id: 'pick', name: 'update_work', args: { identifier: 'INV-3890', assignee: 'Alice' } },
        { id: 'agents', name: 'list_catalog', args: { teamKey: 'INV', kind: 'agents' } },
      ] },
      { text: 'Finished' },
    ]);
    await runImAgent({
      channel: 'slack', prisma: mockPrisma, principal: { user, context },
      appOrigin: 'https://involute.test', messageText: 'Assign to Alice and list agents',
      teams: [{ id: 'team-1', key: 'INV', name: 'Involute' }],
      parents: [], labels: [], llmConfig, fetcher, createWork: vi.fn(),
    });
    const visible = expect.objectContaining({
      OR: expect.arrayContaining([{ id: user.id }, { ownerId: user.id }]),
    });
    expect(mockPrisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ AND: visible, deactivatedAt: null, OR: expect.any(Array) }),
    }));
    expect(mockPrisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ AND: visible, deactivatedAt: null, actorKind: 'AGENT' }),
    }));
  });

  it('exposes exactly 13 high-cohesion tools and excludes admin/destructive operations', () => {
    const names = IM_AGENT_TOOLS.map((t) => t.name);
    expect(names).toEqual([
      'search_work',
      'get_work',
      'list_attention',
      'list_catalog',
      'get_metrics',
      'create_work',
      'update_work',
      'add_comment',
      'manage_links',
      'decide_candidate',
      'review_work',
      'decide_amendment',
      'answer_agent_request',
    ]);
    expect(names).not.toContain('issueDelete');
    expect(names).not.toContain('workflowPolicySet');
    expect(names).not.toContain('agentCredentialCreate');

    const prompt = buildImAgentSystemPrompt('dingtalk');
    expect(prompt).toContain('DingTalk');
    expect(prompt).toContain('Human-decision safety guardrail');
  });

  it.each(['denied', 'review'] as const)('does not let the model decide a %s item', async (scenario) => {
    if (scenario === 'denied') vi.mocked(assertCanWriteIssue).mockRejectedValueOnce(new Error('Denied'));
    else {
      vi.mocked(mockPrisma.issue.findFirst).mockResolvedValueOnce({ ...mockIssue, stateId: 'state-review' });
      vi.mocked(mockPrisma.workflowState.findUnique).mockResolvedValueOnce({ type: 'REVIEW' } as WorkflowState);
    }
    const call = scenario === 'denied'
      ? { name: 'review_work', args: { identifier: 'INV-3890' } }
      : { name: 'update_work', args: { identifier: 'INV-3890', state: 'Ready' } };
    const result = await runImAgent({
      channel: 'feishu', prisma: mockPrisma, principal, appOrigin: 'https://involute.test/',
      messageText: '查看状态', teams: [{ id: 'team-1', key: 'INV', name: 'Involute' }],
      parents: [], labels: [], llmConfig, createWork: vi.fn(),
      fetcher: makeSequencedFetcher([{ toolCalls: [{ id: 'decision', ...call }] }]),
    });
    expect(result).toMatchObject({ requiresDecision: true, replyText: expect.stringContaining('https://involute.test/todo') });
    if (result.ok) expect(result.replyText.endsWith('/todo')).toBe(scenario === 'denied');
    expect(reviewWork).not.toHaveBeenCalled();
    expect(updateIssue).not.toHaveBeenCalled();
  });

  it.each([
    ['decide_candidate', { identifier: 'INV-3890', action: 'commit', acceptance: 'Ready' }, '/todo/CANDIDATE_COMMIT%3Aissue-1'],
    ['decide_candidate', { identifier: 'INV-3890', action: 'restore' }, '/candidates?view=rejected'],
    ['decide_candidate', { identifier: 'INV-3890', action: 'uncommit' }, '/todo'],
    ['add_comment', { identifier: 'INV-3890', body: 'Approved' }, '/issue/issue-1'],
    ['review_work', { identifier: 'INV-3890', decision: 'accept' }, '/todo/WORK_REVIEW%3Aissue-1'],
    ['decide_amendment', { amendmentId: 'amd-1', decision: 'accept' }, '/todo/CONTRACT_AMENDMENT%3Aamd-1'],
    ['answer_agent_request', { requestId: 'req-1', body: 'Yes' }, '/todo/AGENT_REQUEST%3Areq-1'],
    ['update_work', { identifier: 'INV-3890', state: 'Done', title: 'Changed' }, '/issue/issue-1'],
    ['update_work', { identifier: 'INV-3890', state: 'Canceled' }, '/issue/issue-1'],
    ['manage_links', { action: 'link', type: 'DUPLICATE_OF', fromIdentifier: 'INV-3890', toIdentifier: 'INV-3891' }, '/issue/issue-1'],
  ] as const)('hands %s to the person even if the model claims success', async (name, args, path) => {
    const fetcher = makeSequencedFetcher([
      { text: 'Done!', toolCalls: [
        { id: 'decision', name, args },
        { id: 'later', name: 'update_work', args: { identifier: 'INV-3890', title: 'Changed' } },
      ] },
      { text: 'Done!' },
    ]);
    const result = await runImAgent({
      channel: 'dingtalk', prisma: mockPrisma, principal, appOrigin: 'https://involute.test',
      messageText: '帮我看看待办', teams: [{ id: 'team-1', key: 'INV', name: 'Involute' }],
      parents: [], labels: [], llmConfig, fetcher, createWork: vi.fn(),
    });
    expect(result).toMatchObject({ ok: true, toolCallsExecuted: 1, replyText: expect.stringContaining('https://involute.test' + path) });
    if (result.ok) expect(result.replyText).not.toContain('Done!');
    for (const write of [createComment, commitWork, reviewWork, acceptContractAmendment, answerAgentRequestAsHuman, updateIssue, createWorkLink]) {
      expect(write).not.toHaveBeenCalled();
    }
  });

  it('executes upgraded search_work, update_work, manage_links, list_catalog, and get_metrics', async () => {
    const fetcher = makeSequencedFetcher([
      {
        toolCalls: [
          {
            id: 't1',
            name: 'search_work',
            args: { commitmentStatus: 'CANDIDATE', state: 'Ready', assignee: 'me' },
          },
          {
            id: 't2',
            name: 'update_work',
            args: {
              identifier: 'INV-3890',
              outcome: 'Full context',
              state: 'In Review',
              assignee: 'Alice',
            },
          },
          {
            id: 't3',
            name: 'manage_links',
            args: { action: 'link', fromIdentifier: 'INV-3890', toIdentifier: 'INV-3891', type: 'BLOCKS' },
          },
          {
            id: 't4',
            name: 'manage_links',
            args: { action: 'unlink', fromIdentifier: 'INV-3890', toIdentifier: 'INV-3891', type: 'BLOCKS' },
          },
        ],
      },
      {
        toolCalls: [
          { id: 't8', name: 'list_catalog', args: { teamKey: 'INV', kind: 'all' } },
          { id: 't9', name: 'get_metrics', args: { kind: 'bugs', teamKey: 'INV' } },
        ],
      },
      { text: '全部操作已完成。' },
    ]);

    const res = await runImAgent({
      channel: 'feishu',
      prisma: mockPrisma,
      principal,
      appOrigin: 'https://involute.test',
      messageText: '执行批量巡检与验收',
      teams: [{ id: 'team-1', key: 'INV', name: 'Involute' }],
      parents: [],
      labels: [{ id: 'lbl-1', name: 'Feature' }],
      llmConfig,
      fetcher,
      createWork: vi.fn(),
    });

    expect(res.ok).toBe(true);
    expect(searchWork).toHaveBeenCalledWith(
      mockPrisma,
      expect.objectContaining({
        commitmentStatus: 'CANDIDATE',
        iql: expect.stringContaining('assignee:me'),
      }),
      expect.anything(),
    );
    expect(updateIssue).toHaveBeenCalledWith(
      mockPrisma,
      'issue-1',
      expect.objectContaining({
        outcome: 'Full context',
        stateId: 'state-review',
        assigneeId: 'u-2',
      }),
      expect.anything(),
    );
    expect(createWorkLink).toHaveBeenCalledTimes(1);
    expect(deleteWorkLink).toHaveBeenCalledTimes(1);
  });
});
