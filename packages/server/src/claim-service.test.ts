import { PrismaClient as PrismaClientConstructor } from '@prisma/client';
import type { PrismaClient, Team, User, WorkflowState } from '@prisma/client';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, seedDatabase } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import {
  WORK_ALREADY_CLAIMED_MESSAGE,
  WORK_COMMIT_FORBIDDEN_MESSAGE,
  WORK_UNCOMMIT_CLAIMED_MESSAGE,
  WORK_UNCOMMIT_FORBIDDEN_MESSAGE,
  WORK_UNCOMMIT_RUN_MESSAGE,
  WORK_COMMIT_REQUIRES_ACCEPTANCE_MESSAGE,
  WORK_NOT_CANDIDATE_MESSAGE,
  WORK_OWNER_MUST_BELONG_TO_TEAM_MESSAGE,
  WORK_READY_STATE_MISSING_MESSAGE,
  WORK_REJECT_FORBIDDEN_MESSAGE,
  WORK_REVISION_CONFLICT_MESSAGE,
  WORK_IDEMPOTENCY_CONFLICT_MESSAGE,
  AGENT_DESCRIPTION_REQUIRED_MESSAGE,
  AGENT_ACCEPTANCE_REQUIRED_MESSAGE,
  AGENT_PROPOSE_PARENT_REJECTED_MESSAGE,
  AGENT_PROPOSE_PARENT_REQUIRED_MESSAGE,
  RESEARCH_INITIAL_DONE_ONLY_MESSAGE,
  WORK_UPDATE_STARTED_REQUIRES_CLAIM_MESSAGE,
} from './errors.ts';
import { claimWork, commitWork, proposeWork, rejectWork } from './claim-service.ts';
import { commitBlockers } from './commit-blockers.ts';
import { setFieldDefinition } from './field-definitions.ts';
import { uncommitWork } from './work-uncommit.ts';
import { listReadyWork } from './context-service.ts';
import { updateIssue } from './issue-service.ts';
import { testParentId } from './test-placement.ts';
import { createIssue } from './issue-service.ts';

loadProjectEnvironment();

const prisma = new PrismaClientConstructor();

describe('claim service', () => {
  let team: Team;
  let ready: WorkflowState;
  let inProgress: WorkflowState;
  let human: User;
  let agent: User;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    ready = await prisma.workflowState.findFirstOrThrow({
      where: { teamId: team.id, name: 'Ready' },
    });
    inProgress = await prisma.workflowState.findFirstOrThrow({
      where: { teamId: team.id, name: 'In Progress' },
    });
    human = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    agent = await prisma.user.create({
      data: {
        actorKind: 'AGENT',
        email: 'codex@involute.local',
        name: 'Codex',
      },
    });
  });

  it('proposes candidates that stay out of the ready queue and is idempotent', async () => {
    const first = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), idempotencyKey: 'discover-cycle',
      teamId: team.id,
      title: 'History links may contain a cycle',
    });
    const second = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), idempotencyKey: 'discover-cycle',
      teamId: team.id,
      title: 'History links may contain a cycle',
    });

    expect(first.id).toBe(second.id);
    expect(first.commitmentStatus).toBe('CANDIDATE');
    expect(first.identifier).toMatch(/^INV-/);

    const readyQueue = await listReadyWork(prisma);
    expect(readyQueue.nodes.map((issue) => issue.id)).not.toContain(first.id);
  });

  it('scopes idempotency by team and rejects reuse with a different payload', async () => {
    const otherTeam = await prisma.team.create({
      data: {
        key: 'OTHER',
        name: 'Other',
        states: { create: { name: 'Backlog', position: 0, type: 'BACKLOG' } },
      },
    });
    const first = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), idempotencyKey: 'same-key', teamId: team.id, title: 'First payload',
    });
    const other = await proposeWork(prisma, { parentId: await testParentId(prisma, otherTeam.id), idempotencyKey: 'same-key', teamId: otherTeam.id, title: 'Other team payload',
    });
    expect(other.id).not.toBe(first.id);
    await expect(proposeWork(prisma, { parentId: await testParentId(prisma, team.id), idempotencyKey: 'same-key', teamId: team.id, title: 'Changed payload',
    })).rejects.toThrow(WORK_IDEMPOTENCY_CONFLICT_MESSAGE);
  });

  it('creates one candidate for concurrent propose retries', async () => {
    const input = { idempotencyKey: 'concurrent-propose', teamId: team.id, title: 'One candidate' };
    const [left, right] = await Promise.all([
      proposeWork(prisma, input),
      proposeWork(prisma, input),
    ]);
    expect(left.id).toBe(right.id);
    expect(await prisma.issue.count({ where: { title: 'One candidate' } })).toBe(1);
  });

  describe('placement (norm v1, INV-719)', () => {
    const repo = 'acme/placement';
    const humanActor = () => ({ actorId: human.id, actorKind: 'HUMAN' as const, surface: 'test' });
    const commitInput = (revision: number, extra: Record<string, unknown> = {}) => ({
      acceptance: 'placed', assigneeId: human.id, expectedRevision: revision, ...extra,
    });

    async function tree() {
      const project = await createIssue(prisma, { teamId: team.id, kind: 'PROJECT', title: repo, repository: repo });
      const milestone = await createIssue(prisma, { teamId: team.id, kind: 'MILESTONE', title: 'M1', repository: repo, parentId: project.id });
      const task = await createIssue(prisma, { teamId: team.id, kind: 'ISSUE', title: 'Task', repository: repo, parentId: milestone.id });
      return { project, milestone, task };
    }

    it('refuses to commit work without a parent, but commits a PROJECT', async () => {
      const loose = await proposeWork(prisma, { teamId: team.id, title: 'Loose', repository: repo });
      await expect(commitWork(prisma, loose.id, commitInput(loose.revision), humanActor())).rejects.toThrow('requires a parent');
      expect((await prisma.issue.findUniqueOrThrow({ where: { id: loose.id } })).commitmentStatus).toBe('CANDIDATE');

      const root = await proposeWork(prisma, { teamId: team.id, title: 'acme/other', kind: 'PROJECT', repository: 'acme/other' });
      await expect(commitWork(prisma, root.id, commitInput(root.revision), humanActor())).resolves.toMatchObject({ commitmentStatus: 'COMMITTED' });
    });

    it('places a candidate while committing it, directly under a PROJECT when there is no milestone', async () => {
      const { project } = await tree();
      const loose = await proposeWork(prisma, { teamId: team.id, title: 'No milestone yet', repository: repo });
      const committed = await commitWork(prisma, loose.id, commitInput(loose.revision, { parentId: project.identifier }), humanActor());
      expect(committed).toMatchObject({ commitmentStatus: 'COMMITTED', parentId: project.id });
      expect(await prisma.workLink.count({ where: { fromId: project.id, toId: loose.id, type: 'CONTAINS' } })).toBe(1);
    });

    it('keeps an existing parent: the same parentId is fine, a different one is refused clearly', async () => {
      const { project, milestone } = await tree();
      const placed = await proposeWork(prisma, { teamId: team.id, title: 'Already placed', parentId: milestone.id });
      await expect(commitWork(prisma, placed.id, commitInput(placed.revision, { parentId: project.id }), humanActor()))
        .rejects.toThrow('already has a different parent');
      await expect(commitWork(prisma, placed.id, commitInput(placed.revision, { parentId: milestone.identifier }), humanActor()))
        .resolves.toMatchObject({ commitmentStatus: 'COMMITTED', parentId: milestone.id });
    });

    it('refuses a rejected parent', async () => {
      const { milestone } = await tree();
      await prisma.issue.update({ where: { id: milestone.id }, data: { commitmentStatus: 'REJECTED' } });
      const child = await proposeWork(prisma, { teamId: team.id, title: 'Under rejected', parentId: milestone.id });
      await expect(commitWork(prisma, child.id, commitInput(child.revision), humanActor())).rejects.toThrow('cannot be rejected');
    });

    it('puts work discovered during an issue in that issue\'s milestone and keeps the typed link', async () => {
      const { milestone, task } = await tree();
      const found = await proposeWork(prisma, {
        teamId: team.id, title: 'Found while doing Task', relatedWorkId: task.identifier, relatedWorkType: 'DISCOVERED_DURING',
      });
      expect(found).toMatchObject({ parentId: milestone.id, repository: repo });
      expect(await prisma.workLink.count({ where: { fromId: found.id, toId: task.id, type: 'DISCOVERED_DURING' } })).toBe(1);
      await expect(commitWork(prisma, found.id, commitInput(found.revision), humanActor())).resolves.toMatchObject({ commitmentStatus: 'COMMITTED' });
    });

    it('inherits the nearest legal ancestor for the proposed kind', async () => {
      const { project, milestone } = await tree();
      const derived = await proposeWork(prisma, { teamId: team.id, title: 'Derived from M1', relatedWorkId: milestone.id, relatedWorkType: 'DERIVED_FROM' });
      expect(derived.parentId).toBe(milestone.id);
      const decision = await proposeWork(prisma, {
        teamId: team.id, title: 'Decided during M1', kind: 'DECISION', relatedWorkId: milestone.id, relatedWorkType: 'DISCOVERED_DURING',
      });
      expect(decision.parentId).toBe(project.id);
    });

    it('does not inherit across repositories or for other link types', async () => {
      const { task } = await tree();
      const elsewhere = await proposeWork(prisma, {
        teamId: team.id, title: 'Other repo bug', repository: 'acme/other', relatedWorkId: task.id, relatedWorkType: 'DISCOVERED_DURING',
      });
      expect(elsewhere.parentId).toBeNull();
      const related = await proposeWork(prisma, { teamId: team.id, title: 'Just related', relatedWorkId: task.id, relatedWorkType: 'RELATED_TO' });
      expect(related.parentId).toBeNull();
    });

    it('places work discovered in a tree without a repository under that tree (INV-1918)', async () => {
      const project = await createIssue(prisma, { teamId: team.id, kind: 'PROJECT', title: 'Loose project', repository: null });
      const task = await createIssue(prisma, { teamId: team.id, kind: 'ISSUE', title: 'Loose task', repository: null, parentId: project.id });
      const found = await proposeWork(prisma, {
        teamId: team.id, title: 'Found in loose task', relatedWorkId: task.identifier, relatedWorkType: 'DISCOVERED_DURING',
      });
      expect(found).toMatchObject({ parentId: project.id, repository: null });
      const blankInLoose = await proposeWork(prisma, {
        teamId: team.id, title: 'Blank in loose task', repository: '', relatedWorkId: task.id, relatedWorkType: 'DISCOVERED_DURING',
      });
      expect(blankInLoose).toMatchObject({ parentId: project.id, repository: null });
      const { milestone, task: boundTask } = await tree();
      const blankInBound = await proposeWork(prisma, {
        teamId: team.id, title: 'Blank in bound task', repository: '', relatedWorkId: boundTask.id, relatedWorkType: 'DISCOVERED_DURING',
      });
      expect(blankInBound).toMatchObject({ parentId: milestone.id, repository: repo });
      const elsewhere = await proposeWork(prisma, {
        teamId: team.id, title: 'Bound elsewhere', repository: 'acme/other', relatedWorkId: task.id, relatedWorkType: 'DISCOVERED_DURING',
      });
      expect(elsewhere.parentId).toBeNull();
    });

    it('records both the parent and the typed link when both are given', async () => {
      const { milestone, task } = await tree();
      const both = await proposeWork(prisma, {
        teamId: team.id, title: 'Both', parentId: milestone.identifier, relatedWorkId: task.identifier, relatedWorkType: 'DISCOVERED_DURING',
      });
      expect(both.parentId).toBe(milestone.id);
      expect(await prisma.workLink.count({ where: { fromId: both.id, toId: task.id, type: 'DISCOVERED_DURING' } })).toBe(1);
    });

    it('accepts sub-issues under an issue', async () => {
      const { task } = await tree();
      const sub = await proposeWork(prisma, { teamId: team.id, title: 'Sub-issue', parentId: task.id });
      expect(sub).toMatchObject({ parentId: task.id, repository: repo });
    });

    it('returns a commit to the candidate it was, including a parent the commit added', async () => {
      const { project } = await tree();
      const loose = await proposeWork(prisma, { teamId: team.id, title: 'No milestone yet', repository: repo });
      const before = await prisma.issue.findUniqueOrThrow({ where: { id: loose.id } });
      const committed = await commitWork(prisma, loose.id, commitInput(loose.revision, { parentId: project.identifier }), humanActor());

      const restored = await uncommitWork(prisma, loose.id, { expectedRevision: committed.revision }, humanActor());

      expect(restored).toMatchObject({
        acceptance: before.acceptance,
        assigneeId: before.assigneeId,
        commitmentStatus: 'CANDIDATE',
        parentId: before.parentId,
        priority: before.priority,
        stateId: before.stateId,
      });
      expect(await prisma.workLink.count({ where: { toId: loose.id, type: 'CONTAINS' } })).toBe(0);
      const event = await prisma.eventOutbox.findFirst({ where: { type: 'work.uncommitted' }, orderBy: { createdAt: 'desc' } });
      expect(JSON.stringify(event?.payload)).toContain(loose.identifier);
    });

    it('refuses to uncommit for an agent, a lease, a run, or a stale revision', async () => {
      const { project } = await tree();
      const loose = await proposeWork(prisma, { teamId: team.id, title: 'Stay committed', repository: repo });
      const committed = await commitWork(prisma, loose.id, commitInput(loose.revision, { parentId: project.identifier }), humanActor());
      await expect(uncommitWork(prisma, loose.id, { expectedRevision: committed.revision }, { actorId: agent.id, actorKind: 'AGENT' }))
        .rejects.toThrow(WORK_UNCOMMIT_FORBIDDEN_MESSAGE);

      await prisma.workClaim.create({
        data: { actorId: agent.id, leaseUntil: new Date(Date.now() + 60_000), workId: committed.id },
      });
      await expect(uncommitWork(prisma, loose.id, { expectedRevision: committed.revision }, humanActor()))
        .rejects.toThrow(WORK_UNCOMMIT_CLAIMED_MESSAGE);
      await prisma.workClaim.deleteMany({ where: { workId: committed.id } });

      await prisma.workRun.create({ data: { publicId: `RUN-${committed.id.slice(0, 8)}`, workId: committed.id } });
      await expect(uncommitWork(prisma, loose.id, { expectedRevision: committed.revision }, humanActor()))
        .rejects.toThrow(WORK_UNCOMMIT_RUN_MESSAGE);
      await prisma.workRun.deleteMany({ where: { workId: committed.id } });

      await expect(uncommitWork(prisma, loose.id, { expectedRevision: committed.revision + 3 }, humanActor()))
        .rejects.toThrow(WORK_REVISION_CONFLICT_MESSAGE);
      expect((await prisma.issue.findUniqueOrThrow({ where: { id: loose.id } })).commitmentStatus).toBe('COMMITTED');
    });
  });

  it('proposes work with explicit parentId establishing correct CONTAINS hierarchy', async () => {
    const parent = await proposeWork(prisma, { kind: 'MILESTONE',
      teamId: team.id,
      title: 'M1: Test Milestone', repository: 'fakechris/Involute',
    });

    const child = await proposeWork(prisma, {
      kind: 'ISSUE',
      parentId: parent.identifier,
      teamId: team.id,
      title: 'Task under M1', repository: 'fakechris/Involute',
    });

    expect(child.parentId).toBe(parent.id);

    const link = await prisma.workLink.findFirst({
      where: {
        fromId: parent.id,
        toId: child.id,
        type: 'CONTAINS',
      },
    });
    expect(link).not.toBeNull();
  });

  it('commits only with acceptance and a human owner, then allows claim', async () => {
    const candidate = await proposeWork(
      prisma,
      { parentId: await testParentId(prisma, team.id), teamId: team.id,
        title: 'Add ready queue',
      },
      { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
    );

    await expect(
      commitWork(
        prisma,
        candidate.id,
        { expectedRevision: candidate.revision },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
      ),
    ).rejects.toThrow(WORK_COMMIT_REQUIRES_ACCEPTANCE_MESSAGE);
    // The old batch placeholder is not acceptance either (INV-998).
    await expect(
      commitWork(
        prisma,
        candidate.id,
        { expectedRevision: candidate.revision, acceptance: 'Accepted and committed for execution: Add ready queue' },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
      ),
    ).rejects.toThrow(WORK_COMMIT_REQUIRES_ACCEPTANCE_MESSAGE);

    const committed = await commitWork(
      prisma,
      candidate.id,
      {
        acceptance: 'readyWork excludes claimed and blocked items',
        assigneeId: human.id,
        expectedRevision: candidate.revision,
      },
      { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
    );

    expect(committed.commitmentStatus).toBe('COMMITTED');
    expect(committed.assigneeId).toBe(human.id);
    expect(committed.stateId).toBe(ready.id);

    const claimed = await claimWork(
      prisma,
      committed.id,
      {},
      { actorId: agent.id, actorKind: 'AGENT', surface: 'test' },
    );
    expect(claimed.claim.actorId).toBe(agent.id);
    expect(claimed.work.assigneeId).toBe(human.id);

    const readyQueue = await listReadyWork(prisma);
    expect(readyQueue.nodes.map((issue) => issue.id)).not.toContain(committed.id);

    await expect(
      claimWork(
        prisma,
        committed.id,
        {},
        { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
      ),
    ).rejects.toThrow(WORK_ALREADY_CLAIMED_MESSAGE);

    const refreshed = await claimWork(
      prisma,
      committed.id,
      { claimToken: claimed.claimToken },
      { actorId: agent.id, actorKind: 'AGENT', surface: 'test' },
    );
    expect(refreshed.claim.actorId).toBe(agent.id);
    expect(refreshed.claim.leaseUntil.getTime()).toBeGreaterThanOrEqual(
      claimed.claim.leaseUntil.getTime(),
    );
  });

  it('atomically rejects concurrent commits with the same expected revision', async () => {
    const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'CAS commit' });
    const mutation = () => commitWork(
      prisma,
      candidate.id,
      { acceptance: 'exactly one commit wins', assigneeId: human.id, expectedRevision: candidate.revision },
      { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
    );
    const results = await Promise.allSettled([mutation(), mutation()]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected).toBeDefined();
    expect((rejected as PromiseRejectedResult).reason.message).toMatch(
      new RegExp(`${WORK_REVISION_CONFLICT_MESSAGE}|Only candidate work`),
    );
  });

  it('rejects a human owner who is not a member of the work team', async () => {
    const outsider = await prisma.user.create({
      data: { actorKind: 'HUMAN', email: 'outsider@example.test', name: 'Outsider' },
    });
    const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Team-scoped ownership' });

    await expect(commitWork(
      prisma,
      candidate.id,
      {
        acceptance: 'owner is selected from the work team',
        assigneeId: outsider.id,
        expectedRevision: candidate.revision,
      },
      { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
    )).rejects.toThrow(WORK_OWNER_MUST_BELONG_TO_TEAM_MESSAGE);
  });

  it('refuses to commit when the team has no unstarted state', async () => {
    // Candidates now default to Ready, which would hold an FK reference and
    // block the delete below; park this one in Backlog explicitly instead.
    const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'No ready state', initialState: 'BACKLOG' });
    await prisma.workflowState.delete({ where: { id: ready.id } });

    await expect(commitWork(
      prisma,
      candidate.id,
      { acceptance: 'must remain claimable', assigneeId: human.id, expectedRevision: candidate.revision },
      { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
    )).rejects.toThrow(WORK_READY_STATE_MISSING_MESSAGE);
  });

  it('lists and claims ready committed work of every work kind', async () => {
    const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), kind: 'EPIC', teamId: team.id, title: 'Claimable epic' });
    const committed = await commitWork(
      prisma,
      candidate.id,
      { acceptance: 'epic is executable', assigneeId: human.id, expectedRevision: candidate.revision },
      { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
    );

    expect((await listReadyWork(prisma)).nodes.map((work) => work.id)).toContain(committed.id);
    await expect(claimWork(
      prisma,
      committed.id,
      {},
      { actorId: agent.id, actorKind: 'AGENT', surface: 'test' },
    )).resolves.toMatchObject({ work: { id: committed.id, kind: 'EPIC' } });
  });

  it('forbids agents from committing and does not treat In Progress as a claim', async () => {
    const candidate = await proposeWork(
      prisma,
      { acceptance: '测试验收可复核。', parentId: await testParentId(prisma, team.id), teamId: team.id,
        title: 'Agent discovered',
        description: '### 1. 目标与架构定位\n测试定位\n### 2. 核心功能与交付范围\n测试范围\n### 3. 验收标准与验证方案\n测试验证',
      },
      { actorId: agent.id, actorKind: 'AGENT', surface: 'codex' },
    );

    await expect(
      commitWork(
        prisma,
        candidate.id,
        {
          acceptance: 'should not commit',
          assigneeId: human.id,
          expectedRevision: candidate.revision,
        },
        { actorId: agent.id, actorKind: 'AGENT', surface: 'codex' },
      ),
    ).rejects.toThrow(WORK_COMMIT_FORBIDDEN_MESSAGE);

    await expect(
      commitWork(
        prisma,
        candidate.id,
        {
          acceptance: 'now a contract',
          assigneeId: human.id,
          expectedRevision: candidate.revision + 1,
        },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
      ),
    ).rejects.toThrow();

    const committed = await commitWork(
      prisma,
      candidate.id,
      {
        acceptance: 'now a contract',
        assigneeId: human.id,
        expectedRevision: candidate.revision,
      },
      { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
    );

    await expect(
      updateIssue(
        prisma,
        committed.id,
        { stateId: inProgress.id },
        { actorId: agent.id, actorKind: 'AGENT', surface: 'mcp' },
      ),
    ).rejects.toThrow(WORK_UPDATE_STARTED_REQUIRES_CLAIM_MESSAGE);

    await updateIssue(
      prisma,
      committed.id,
      { stateId: inProgress.id },
      { actorId: human.id, actorKind: 'HUMAN', surface: 'web' },
    );

    expect(await prisma.workClaim.findUnique({ where: { workId: committed.id } })).toBeNull();
    expect(committed.commitmentStatus).toBe('COMMITTED');
  });

  it('rejects committing work that is already committed', async () => {
    const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Once' });
    await commitWork(
      prisma,
      candidate.id,
      {
        acceptance: 'once',
        assigneeId: human.id,
        expectedRevision: candidate.revision,
      },
      { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
    );

    await expect(
      commitWork(
        prisma,
        candidate.id,
        {
          acceptance: 'twice',
          assigneeId: human.id,
          expectedRevision: candidate.revision + 1,
        },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'test' },
      ),
    ).rejects.toThrow(WORK_NOT_CANDIDATE_MESSAGE);
  });

  it('rejects candidates without putting them on the ready queue', async () => {
    const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id,
      title: 'Noise from a failed probe',
    });

    await expect(
      rejectWork(
        prisma,
        candidate.id,
        { expectedRevision: candidate.revision, resolution: 'DUPLICATE', reason: 'duplicate of existing work' },
        { actorId: agent.id, actorKind: 'AGENT', surface: 'codex' },
      ),
    ).rejects.toThrow(WORK_REJECT_FORBIDDEN_MESSAGE);

    const rejected = await rejectWork(
      prisma,
      candidate.id,
      { expectedRevision: candidate.revision, resolution: 'DUPLICATE', reason: 'duplicate of existing work' },
      { actorId: human.id, actorKind: 'HUMAN', surface: 'web' },
    );

    expect(rejected.commitmentStatus).toBe('REJECTED');
    expect(rejected.revision).toBe(candidate.revision + 1);

    const readyQueue = await listReadyWork(prisma);
    expect(readyQueue.nodes.map((issue) => issue.id)).not.toContain(rejected.id);

    await expect(
      rejectWork(
        prisma,
        rejected.id,
        { expectedRevision: rejected.revision },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'web' },
      ),
    ).rejects.toThrow(WORK_NOT_CANDIDATE_MESSAGE);

    const audit = await prisma.workAudit.findFirstOrThrow({
      where: { workId: rejected.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit.reason).toBe('duplicate of existing work');
  });

  describe('defensive title sanitization and agent description gate', () => {
    it('sanitizes status prefixes from titles automatically in proposeWork and updateIssue', async () => {
      const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id,
        title: '[已交付] 修复底层通信协议',
      });
      expect(candidate.title).toBe('修复底层通信协议');

      const updated = await updateIssue(prisma, candidate.id, {
        title: '[TODO] 新的工单标题',
        expectedRevision: candidate.revision,
      });
      expect(updated.title).toBe('新的工单标题');
    });

    it('rejects lazy ref docs/... descriptions for all callers', async () => {
      await expect(
        proposeWork(
          prisma,
          { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Lazy work', description: 'ref docs/milestones/INV-2.md' },
          { actorId: human.id, actorKind: 'HUMAN', surface: 'web' },
        ),
      ).rejects.toThrow(AGENT_DESCRIPTION_REQUIRED_MESSAGE);
    });

    it('enforces mandatory 3-section Chinese description on AGENT proposals', async () => {
      const agentActor = { actorId: agent.id, actorKind: 'AGENT' as const, surface: 'mcp' };
      const validDesc = [
        '### 1. 目标与架构定位',
        '实现底层通信协议加固',
        '### 2. 核心功能与交付范围',
        '支持 Claim-Scoped Run Resolution',
        '### 3. 验收标准与验证方案',
        'pnpm test 全部通过',
      ].join('\n');

      // Empty description rejected for agent
      await expect(
        proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Agent work with no desc', acceptance: '协议加固可复跑验证' }, agentActor),
      ).rejects.toThrow(AGENT_DESCRIPTION_REQUIRED_MESSAGE);

      // Incomplete description missing 3 sections rejected for agent
      await expect(
        proposeWork(
          prisma,
          { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Agent work', description: 'Just a short note', acceptance: '协议加固可复跑验证' },
          agentActor,
        ),
      ).rejects.toThrow(AGENT_DESCRIPTION_REQUIRED_MESSAGE);

      // Valid 3 sections accepted for agent
      const proposed = await proposeWork(
        prisma,
        { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Agent valid work', description: validDesc, acceptance: '协议加固可复跑验证' },
        agentActor,
      );
      expect(proposed.description).toBe(validDesc);
    });

    it('refuses an AGENT proposal without acceptance (INV-1449)', async () => {
      const agentActor = { actorId: agent.id, actorKind: 'AGENT' as const, surface: 'mcp' };
      const validDesc = [
        '### 1. 目标与架构定位',
        '定位',
        '### 2. 核心功能与交付范围',
        '范围',
        '### 3. 验收标准与验证方案',
        '测试全绿',
      ].join('\n');

      // A structured description alone is not acceptance: blank refused.
      await expect(
        proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Agent work, no acceptance', description: validDesc }, agentActor),
      ).rejects.toThrow(AGENT_ACCEPTANCE_REQUIRED_MESSAGE);

      // Whitespace-only is blank too.
      await expect(
        proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Agent work, blank acceptance', description: validDesc, acceptance: '   ' }, agentActor),
      ).rejects.toThrow(AGENT_ACCEPTANCE_REQUIRED_MESSAGE);

      // People keep filling the box on the card instead.
      await expect(
        proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Human work, no acceptance' }, { actorId: human.id, actorKind: 'HUMAN' as const, surface: 'web' }),
      ).resolves.toMatchObject({ commitmentStatus: 'CANDIDATE' });

      // The remediation path stays open: an agent may backfill acceptance on
      // its own candidate before a person commits it.
      const backfilled = await proposeWork(
        prisma,
        { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Agent backfill target', description: validDesc, acceptance: '先补一条' },
        agentActor,
      );
      const updated = await updateIssue(prisma, backfilled.id, { acceptance: '回补后的验收标准', expectedRevision: backfilled.revision }, agentActor);
      expect(updated.acceptance).toBe('回补后的验收标准');
    });

    it('refuses an AGENT proposal with nowhere to go, as commit would (INV-2193)', async () => {
      const agentActor = { actorId: agent.id, actorKind: 'AGENT' as const, surface: 'mcp' };
      const humanActor = { actorId: human.id, actorKind: 'HUMAN' as const, surface: 'web' };
      const desc = ['### 1. 目标与架构定位', '定位', '### 2. 核心功能与交付范围', '范围', '### 3. 验收标准与验证方案', '测试全绿'].join('\n');
      const parentId = await testParentId(prisma, team.id);

      await expect(
        proposeWork(prisma, { teamId: team.id, title: 'Agent work, no parent', description: desc, acceptance: '可核对' }, agentActor),
      ).rejects.toThrow(AGENT_PROPOSE_PARENT_REQUIRED_MESSAGE);

      // Work found while doing placed work inherits its parent, so it passes.
      const placed = await proposeWork(prisma, { parentId, teamId: team.id, title: 'Placed work', description: desc, acceptance: '可核对' }, agentActor);
      const inherited = await proposeWork(
        prisma,
        { teamId: team.id, title: 'Found along the way', description: desc, acceptance: '可核对', relatedWorkId: placed.id, relatedWorkType: 'DISCOVERED_DURING' },
        agentActor,
      );
      expect(inherited.parentId).toBe(placed.parentId);

      // A rejected parent would be refused at commit too.
      const doomed = await proposeWork(prisma, { parentId, teamId: team.id, title: 'Declined container', acceptance: 'x' }, humanActor);
      await rejectWork(prisma, doomed.id, { expectedRevision: doomed.revision, reason: 'not now', resolution: 'WONT_DO' }, humanActor);
      await expect(
        proposeWork(prisma, { parentId: doomed.id, teamId: team.id, title: 'Under declined work', description: desc, acceptance: '可核对' }, agentActor),
      ).rejects.toThrow(AGENT_PROPOSE_PARENT_REJECTED_MESSAGE);

      // People may still leave placement to the commit.
      await expect(
        proposeWork(prisma, { teamId: team.id, title: 'Human work, no parent', acceptance: 'x' }, humanActor),
      ).resolves.toMatchObject({ commitmentStatus: 'CANDIDATE', parentId: null });
    });

    it('refuses an AGENT proposal missing a required field, which commit would refuse (INV-2193)', async () => {
      const agentActor = { actorId: agent.id, actorKind: 'AGENT' as const, surface: 'mcp' };
      const desc = ['### 1. 目标与架构定位', '定位', '### 2. 核心功能与交付范围', '范围', '### 3. 验收标准与验证方案', '测试全绿'].join('\n');
      await setFieldDefinition(prisma, { scope: 'TEAM', scopeId: team.id, key: 'risk', label: 'Risk', type: 'ENUM', options: [{ value: 'low', label: 'Low' }], appliesTo: { kinds: ['ISSUE'] }, required: true, reason: 'r' }, human.id);
      const parentId = await testParentId(prisma, team.id);

      await expect(
        proposeWork(prisma, { parentId, teamId: team.id, title: 'No risk given', description: desc, acceptance: '可核对' }, agentActor),
      ).rejects.toThrow(/Fill the required field "Risk" \(risk\) before this work is committed\. An agent proposal passes them in attributes/);
      await expect(
        proposeWork(prisma, { parentId, teamId: team.id, title: 'Risk given', description: desc, acceptance: '可核对', attributes: { risk: 'low' } }, agentActor),
      ).resolves.toMatchObject({ commitmentStatus: 'CANDIDATE' });
    });

    it('lists the reasons a candidate commit would be refused, in commit\'s own words (INV-2193)', async () => {
      const humanActor = { actorId: human.id, actorKind: 'HUMAN' as const, surface: 'web' };
      const loose = await proposeWork(prisma, { teamId: team.id, title: 'Loose candidate' }, humanActor);
      const blockers = await commitBlockers(prisma, loose);
      expect(blockers.map((blocker) => blocker.code)).toEqual(['MISSING_PARENT', 'MISSING_ACCEPTANCE']);
      await expect(
        commitWork(prisma, loose.id, { expectedRevision: loose.revision, assigneeId: human.id }, humanActor),
      ).rejects.toThrow(blockers.find((blocker) => blocker.code === 'MISSING_ACCEPTANCE')!.message);
      await expect(
        commitWork(prisma, loose.id, { expectedRevision: loose.revision, assigneeId: human.id, acceptance: 'done when done' }, humanActor),
      ).rejects.toThrow(blockers.find((blocker) => blocker.code === 'MISSING_PARENT')!.message);

      const ready = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Ready candidate', acceptance: 'x' }, humanActor);
      expect(await commitBlockers(prisma, ready)).toEqual([]);
      const committed = await commitWork(prisma, ready.id, { expectedRevision: ready.revision, assigneeId: human.id }, humanActor);
      expect(await commitBlockers(prisma, committed)).toEqual([]);
    });

    it('enforces description gate when updating candidate work as an agent', async () => {
      const agentActor = { actorId: agent.id, actorKind: 'AGENT' as const, surface: 'mcp' };
      const validDesc = [
        '### 1. 目标与架构定位',
        '初始定位',
        '### 2. 核心功能与交付范围',
        '初始范围',
        '### 3. 验收标准与验证方案',
        '初始验证',
      ].join('\n');

      const candidate = await proposeWork(
        prisma,
        { parentId: await testParentId(prisma, team.id), teamId: team.id, title: 'Candidate for update', description: validDesc, acceptance: '初始验收标准' },
        agentActor,
      );

      // Attempting to bypass by updating to unstructured text is rejected
      await expect(
        updateIssue(
          prisma,
          candidate.id,
          { description: 'bypassed description', expectedRevision: candidate.revision },
          agentActor,
        ),
      ).rejects.toThrow(AGENT_DESCRIPTION_REQUIRED_MESSAGE);

      // Attempting to bypass by updating to ref docs/ is rejected
      await expect(
        updateIssue(
          prisma,
          candidate.id,
          { description: 'ref docs/milestones/INV-2.md', expectedRevision: candidate.revision },
          agentActor,
        ),
      ).rejects.toThrow(AGENT_DESCRIPTION_REQUIRED_MESSAGE);
    });
  });

  describe('candidate initial_state and direct commit workflow', () => {
    it('defaults candidates without initialState to Ready, not the team default Backlog', async () => {
      const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id,
        title: 'Work without explicit initial state',
      });

      expect(candidate.stateId).toBe(ready.id);

      const committed = await commitWork(
        prisma,
        candidate.id,
        {
          acceptance: 'Verified',
          assigneeId: human.id,
          expectedRevision: candidate.revision,
        },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'web' },
      );
      expect(committed.stateId).toBe(ready.id);
    });

    it('proposes work with initialState REVIEW and commits directly into REVIEW state', async () => {
      const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id,
        title: 'Work targeting review',
        initialState: 'REVIEW',
      });

      const reviewState = await prisma.workflowState.findFirstOrThrow({
        where: { teamId: team.id, type: 'REVIEW' },
      });
      expect(candidate.stateId).toBe(reviewState.id);

      const committed = await commitWork(
        prisma,
        candidate.id,
        {
          acceptance: 'Verified in review',
          assigneeId: human.id,
          expectedRevision: candidate.revision,
        },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'web' },
      );
      expect(committed.commitmentStatus).toBe('COMMITTED');
      expect(committed.stateId).toBe(reviewState.id);
    });

    it('proposes work with initialState STARTED and commits directly into STARTED state', async () => {
      const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id,
        title: 'Work targeting started',
        initialState: 'IN_PROGRESS',
      });

      const startedState = await prisma.workflowState.findFirstOrThrow({
        where: { teamId: team.id, type: 'STARTED' },
      });
      expect(candidate.stateId).toBe(startedState.id);

      const committed = await commitWork(
        prisma,
        candidate.id,
        {
          acceptance: 'Verified in progress',
          assigneeId: human.id,
          expectedRevision: candidate.revision,
        },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'web' },
      );
      expect(committed.stateId).toBe(startedState.id);
    });

    it('proposes work with initialState BACKLOG and commits directly into BACKLOG state', async () => {
      const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id,
        title: 'Work targeting backlog',
        initialState: 'BACKLOG',
      });

      const backlogState = await prisma.workflowState.findFirstOrThrow({
        where: { teamId: team.id, type: 'BACKLOG' },
      });
      expect(candidate.stateId).toBe(backlogState.id);

      const committed = await commitWork(
        prisma,
        candidate.id,
        {
          acceptance: 'Verified in backlog',
          assigneeId: human.id,
          expectedRevision: candidate.revision,
        },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'web' },
      );
      expect(committed.commitmentStatus).toBe('COMMITTED');
      expect(committed.stateId).toBe(backlogState.id);
    });

    it('says why Backlog work cannot be claimed, and an agent can move it to Ready and claim it (INV-808)', async () => {
      const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id,
        title: 'Parked in backlog',
        initialState: 'BACKLOG',
      });
      const committed = await commitWork(
        prisma,
        candidate.id,
        { acceptance: 'Claimable once ready', assigneeId: human.id, expectedRevision: candidate.revision },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'web' },
      );
      const asAgent = { actorId: agent.id, actorKind: 'AGENT' as const, surface: 'test' as const };
      await expect(claimWork(prisma, committed.id, {}, asAgent)).rejects.toThrow(/in Backlog\). Move it to Ready first: MCP work_update with state "UNSTARTED"/);

      const ready = await prisma.workflowState.findFirstOrThrow({ where: { teamId: team.id, type: 'UNSTARTED' }, orderBy: { position: 'asc' } });
      await updateIssue(prisma, committed.id, { stateId: ready.id }, asAgent);
      const claimed = await claimWork(prisma, committed.id, {}, asAgent);
      expect(claimed.claim.actorId).toBe(agent.id);
    });

    it('names the missing owner or the blocker instead of a bare "not ready" (INV-808)', async () => {
      const asAgent = { actorId: agent.id, actorKind: 'AGENT' as const, surface: 'test' as const };
      const make = async (title: string) => {
        const proposed = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id, title });
        return commitWork(prisma, proposed.id, { acceptance: 'done', assigneeId: human.id, expectedRevision: proposed.revision },
          { actorId: human.id, actorKind: 'HUMAN', surface: 'web' });
      };
      const unowned = await make('No owner');
      await prisma.issue.update({ where: { id: unowned.id }, data: { assigneeId: null } });
      await expect(claimWork(prisma, unowned.id, {}, asAgent)).rejects.toThrow(/not assigned to a person/);

      const blocker = await make('Blocker');
      const blocked = await make('Blocked');
      await prisma.workLink.create({ data: { type: 'BLOCKS', fromId: blocker.id, toId: blocked.id } });
      await expect(claimWork(prisma, blocked.id, {}, asAgent)).rejects.toThrow(/an open item blocks it/);
    });

    it('rejects proposing candidate with COMPLETED or CANCELED initial_state', async () => {
      // Done on commit is reserved for Type: Research (INV-912).
      await expect(
        proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id,
          title: 'Illegal completed proposal',
          initialState: 'COMPLETED',
        }),
      ).rejects.toThrow(RESEARCH_INITIAL_DONE_ONLY_MESSAGE);

      await expect(
        proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id,
          title: 'Illegal canceled proposal',
          initialState: 'CANCELED',
        }),
      ).rejects.toThrow('Candidate initial_state cannot be COMPLETED or CANCELED');
    });

    it('allows commitWork to explicitly specify stateId override', async () => {
      const candidate = await proposeWork(prisma, { parentId: await testParentId(prisma, team.id), teamId: team.id,
        title: 'Default candidate',
      });

      const inProgressState = await prisma.workflowState.findFirstOrThrow({
        where: { teamId: team.id, type: 'STARTED' },
      });

      const committed = await commitWork(
        prisma,
        candidate.id,
        {
          acceptance: 'Verified explicit state',
          assigneeId: human.id,
          expectedRevision: candidate.revision,
          stateId: inProgressState.id,
        },
        { actorId: human.id, actorKind: 'HUMAN', surface: 'web' },
      );
      expect(committed.stateId).toBe(inProgressState.id);
    });
  });
});

async function resetDatabase(prismaClient: PrismaClient): Promise<void> {
  await prismaClient.comment.deleteMany();
  await prismaClient.issue.deleteMany();
  await prismaClient.workflowState.deleteMany();
  await prismaClient.team.deleteMany();
  await prismaClient.issueLabel.deleteMany();
  // ActorAudit references users with Restrict (INV-586/604): it goes first.
  await prismaClient.actorAudit.deleteMany();
  await prismaClient.user.deleteMany();
  await prismaClient.legacyLinearMapping.deleteMany();
  await seedDatabase(prismaClient);
}
