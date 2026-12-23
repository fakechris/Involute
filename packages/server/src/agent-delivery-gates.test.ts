import type { Issue, Team, User, WorkflowState } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_ADMIN_EMAIL, DEFAULT_TEAM_KEY, resetAndSeed } from '../prisma/seed-helpers.ts';
import { loadProjectEnvironment } from '../prisma/env.ts';
import { claimWork, proposeWork } from './claim-service.ts';
import { setCommitCheckerForTests } from './commit-check.ts';
import { deliveryLinksMissingWarning } from './delivery-links.ts';
import {
  WORK_RUN_COMMIT_AND_NO_COMMIT_CONFLICT_MESSAGE,
  WORK_RUN_COMMIT_OR_REASON_REQUIRED_MESSAGE,
  WORK_RUN_NO_COMMIT_REASON_BLANK_MESSAGE,
  WORK_RUN_NO_COMMIT_REASON_NOT_COMPLETED_MESSAGE,
  WORK_UPDATE_REVIEW_REQUIRES_RUN_REPORT_MESSAGE,
  WORK_UPDATE_STARTED_REQUIRES_CLAIM_MESSAGE,
} from './errors.ts';
import { createIssue, updateIssue } from './issue-service.ts';
import { callMcpTool } from './mcp-tools.ts';
import { reportRun } from './run-service-report.ts';
import { attachEvidence } from './run-service-evidence.ts';
import { loadWorkTimeline } from './work-activity-timeline.ts';
import { writeActorFromViewer } from './work-service.ts';
import { EMPTY_SHARE_SCOPE } from './project-sharing.ts';
import type { GraphQLContext } from './auth.ts';

loadProjectEnvironment();
const prisma = new PrismaClient();
const SHA = 'a'.repeat(40);
const REPO = 'fakechris/local-only-repo';
const DESC = '### 1. 目标与架构定位\n说明。\n\n### 2. 核心功能与交付范围\n范围。\n\n### 3. 验收标准与验证方案\n验证。';

describe('agent claim & delivery gates (INV-3509)', () => {
  let team: Team;
  let admin: User;
  let agent: User;
  let project: Issue;
  let backlog: WorkflowState;
  let ready: WorkflowState;
  let started: WorkflowState;
  let review: WorkflowState;
  let done: WorkflowState;

  const asHuman = () => writeActorFromViewer(admin, 'web');
  const asAgent = () => writeActorFromViewer(agent, 'mcp');
  const agentContext = (): GraphQLContext => ({
    authMode: 'agent-token',
    agentCredentialId: null,
    agentScopes: ['read', 'propose', 'claim', 'report', 'update', 'answer'],
    agentTeamId: team.id,
    isTrustedSystem: false,
    prisma,
    semanticIndex: null,
    shareScope: EMPTY_SHARE_SCOPE,
    viewer: agent,
  });

  beforeEach(async () => {
    setCommitCheckerForTests(async () => 'unknown');
    await resetAndSeed(prisma);
    team = await prisma.team.findUniqueOrThrow({ where: { key: DEFAULT_TEAM_KEY } });
    admin = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_ADMIN_EMAIL } });
    agent = await prisma.user.create({
      data: { email: 'kcode@agents.local', name: 'KCode', actorKind: 'AGENT', ownerId: admin.id },
    });
    const states = await prisma.workflowState.findMany({ where: { teamId: team.id } });
    backlog = states.find((s) => s.type === 'BACKLOG')!;
    ready = states.find((s) => s.type === 'UNSTARTED')!;
    started = states.find((s) => s.type === 'STARTED')!;
    review = states.find((s) => s.type === 'REVIEW')!;
    done = states.find((s) => s.type === 'COMPLETED')!;
    project = await createIssue(prisma, {
      teamId: team.id,
      kind: 'PROJECT',
      title: 'Local Repo Project',
      repository: REPO,
      assigneeId: admin.id,
      stateId: ready.id,
    }, asHuman());
  });

  afterAll(async () => {
    setCommitCheckerForTests(null);
    await prisma.$disconnect();
  });

  describe('work_update state gate', () => {
    it('refuses AGENT moving COMMITTED work to STARTED or REVIEW via work_update', async () => {
      const work = await createIssue(prisma, {
        teamId: team.id,
        title: 'Add feature',
        parentId: project.id,
        repository: REPO,
        assigneeId: admin.id,
        acceptance: 'Passes tests',
        stateId: ready.id,
      }, asHuman());

      await expect(
        updateIssue(prisma, work.id, { expectedRevision: work.revision, stateId: started.id }, asAgent()),
      ).rejects.toThrow(WORK_UPDATE_STARTED_REQUIRES_CLAIM_MESSAGE);

      await expect(
        updateIssue(prisma, work.id, { expectedRevision: work.revision, stateId: review.id }, asAgent()),
      ).rejects.toThrow(WORK_UPDATE_REVIEW_REQUIRES_RUN_REPORT_MESSAGE);

      // Humans can still move work directly.
      const movedStarted = await updateIssue(prisma, work.id, { expectedRevision: work.revision, stateId: started.id }, asHuman());
      expect(movedStarted.stateId).toBe(started.id);
      const movedReview = await updateIssue(prisma, work.id, { expectedRevision: movedStarted.revision, stateId: review.id }, asHuman());
      expect(movedReview.stateId).toBe(review.id);
    });

    it('still allows BACKLOG <-> UNSTARTED, CANDIDATE edits, Research -> DONE, and Incident -> REVIEW', async () => {
      const work = await createIssue(prisma, {
        teamId: team.id,
        title: 'Backlog work',
        parentId: project.id,
        repository: REPO,
        assigneeId: admin.id,
        acceptance: 'Works',
        stateId: backlog.id,
      }, asHuman());
      const movedReady = await updateIssue(prisma, work.id, { expectedRevision: work.revision, stateId: ready.id }, asAgent());
      expect(movedReady.stateId).toBe(ready.id);

      // Candidate state changes stay allowed.
      const candidate = await proposeWork(prisma, {
        teamId: team.id,
        title: 'Candidate item',
        parentId: project.id,
        description: DESC,
        acceptance: 'Acceptable',
      }, asAgent());
      const candReview = await updateIssue(prisma, candidate.id, { expectedRevision: candidate.revision, stateId: review.id }, asAgent());
      expect(candReview.stateId).toBe(review.id);

      // Type: Research -> DONE stays allowed.
      const researchLabel = await prisma.issueLabel.upsert({
        where: { name: 'research' },
        update: {},
        create: { name: 'research' },
      });
      const research = await createIssue(prisma, {
        teamId: team.id,
        title: 'Research topic',
        parentId: project.id,
        repository: REPO,
        assigneeId: admin.id,
        description: `${DESC}\n\n无可执行点`,
        acceptance: 'Reviewed',
        labelIds: [researchLabel.id],
        stateId: ready.id,
      }, asHuman());
      const closedResearch = await updateIssue(prisma, research.id, { expectedRevision: research.revision, stateId: done.id }, asAgent());
      expect(closedResearch.stateId).toBe(done.id);

      // Type: Incident -> REVIEW (with resolvedAt) stays allowed.
      const incident = await proposeWork(prisma, {
        teamId: team.id,
        title: 'Outage',
        parentId: project.id,
        labels: ['incident'],
        severity: 'SEV3',
        description: DESC,
      }, asAgent());
      const resolvedIncident = await updateIssue(
        prisma,
        incident.id,
        { expectedRevision: incident.revision, resolvedAt: new Date(Date.now() + 1_000), stateId: review.id },
        asAgent(),
      );
      expect(resolvedIncident.stateId).toBe(review.id);
    });
  });

  describe('run_report commit_sha or no_commit_reason gate', () => {
    it('refuses completed code ISSUE without commit_sha or no_commit_reason even when evidence is attached', async () => {
      const work = await createIssue(prisma, {
        teamId: team.id,
        title: 'Code task',
        parentId: project.id,
        repository: REPO,
        assigneeId: admin.id,
        acceptance: 'Shipped',
        stateId: ready.id,
      }, asHuman());
      const { claimToken } = await claimWork(prisma, work.id, {}, asAgent());
      const { run } = await reportRun(prisma, { workId: work.id, claimToken, status: 'running', phase: 'implement' }, asAgent());
      await attachEvidence(prisma, { workId: work.id, runId: run.id, claimToken, kind: 'SCREENSHOT', url: '/uploads/shot.png' }, asAgent());

      await expect(
        reportRun(prisma, {
          workId: work.id,
          runId: run.id,
          claimToken,
          status: 'completed',
          summary: 'Done, see screenshot',
          followups: { noneReason: 'None' },
        }, asAgent()),
      ).rejects.toThrow(WORK_RUN_COMMIT_OR_REASON_REQUIRED_MESSAGE);

      // Uppercase COMPLETED hits the exact same gate.
      await expect(
        reportRun(prisma, {
          workId: work.id,
          runId: run.id,
          claimToken,
          status: 'COMPLETED',
          summary: 'Done',
          followups: { noneReason: 'None' },
        }, asAgent()),
      ).rejects.toThrow(WORK_RUN_COMMIT_OR_REASON_REQUIRED_MESSAGE);
    });

    it('accepts commit_sha without pr_number (local repo / direct push) and accepts explicit no_commit_reason', async () => {
      const localWork = await createIssue(prisma, {
        teamId: team.id,
        title: 'Local repo fix',
        parentId: project.id,
        repository: REPO,
        assigneeId: admin.id,
        acceptance: 'Fixed',
        stateId: ready.id,
      }, asHuman());
      const claim1 = await claimWork(prisma, localWork.id, {}, asAgent());
      const doneLocal = await reportRun(prisma, {
        workId: localWork.id,
        claimToken: claim1.claimToken,
        status: 'completed',
        commitSha: SHA,
        summary: 'Committed locally',
        followups: { noneReason: 'None' },
      }, asAgent());
      expect(doneLocal.run.commitSha).toBe(SHA);
      expect(doneLocal.run.noCommitReason).toBeNull();
      expect(doneLocal.commitUnverified).toBe(true);

      const configWork = await createIssue(prisma, {
        teamId: team.id,
        title: 'Toggle env flag',
        parentId: project.id,
        repository: REPO,
        assigneeId: admin.id,
        acceptance: 'Flag enabled',
        stateId: ready.id,
      }, asHuman());
      const claim2 = await claimWork(prisma, configWork.id, {}, asAgent());
      const mcpResult = (await callMcpTool(agentContext(), 'run_report', {
        work_id: configWork.identifier,
        claim_token: claim2.claimToken,
        status: 'COMPLETED',
        no_commit_reason: 'Updated staging environment variable only; no code changes.',
        summary: 'Verified staging toggle.',
        followups: { none_reason: 'No follow-ups.' },
      }, false)) as { run: { noCommitReason: string | null }; warning?: string };
      expect(mcpResult.run.noCommitReason).toBe('Updated staging environment variable only; no code changes.');
      expect(await deliveryLinksMissingWarning(prisma, configWork.id)).toBeNull();

      const timeline = await loadWorkTimeline(prisma, configWork.id);
      const ended = timeline.entries.find((entry) => entry.kind === 'RUN_ENDED');
      expect(ended?.detail).toBe('Verified staging toggle. No commit: Updated staging environment variable only; no code changes.');
    });

    it('validates no_commit_reason conflicts, blanks, and non-completed status', async () => {
      const work = await createIssue(prisma, {
        teamId: team.id,
        title: 'Validation checks',
        parentId: project.id,
        repository: REPO,
        assigneeId: admin.id,
        acceptance: 'Checked',
        stateId: ready.id,
      }, asHuman());
      const { claimToken } = await claimWork(prisma, work.id, {}, asAgent());

      await expect(
        reportRun(prisma, { workId: work.id, claimToken, status: 'running', noCommitReason: 'Not finished' }, asAgent()),
      ).rejects.toThrow(WORK_RUN_NO_COMMIT_REASON_NOT_COMPLETED_MESSAGE);

      await expect(
        reportRun(prisma, { workId: work.id, claimToken, status: 'completed', noCommitReason: '   ', followups: { noneReason: 'None' } }, asAgent()),
      ).rejects.toThrow(WORK_RUN_NO_COMMIT_REASON_BLANK_MESSAGE);

      await expect(
        reportRun(prisma, { workId: work.id, claimToken, status: 'completed', commitSha: SHA, noCommitReason: 'None', followups: { noneReason: 'None' } }, asAgent()),
      ).rejects.toThrow(WORK_RUN_COMMIT_AND_NO_COMMIT_CONFLICT_MESSAGE);

      // Setting commitSha while running, then passing noCommitReason on completed is also a conflict.
      const { run } = await reportRun(prisma, { workId: work.id, claimToken, status: 'running', commitSha: SHA }, asAgent());
      await expect(
        reportRun(prisma, { workId: work.id, runId: run.id, claimToken, status: 'completed', noCommitReason: 'Changed mind', followups: { noneReason: 'None' } }, asAgent()),
      ).rejects.toThrow(WORK_RUN_COMMIT_AND_NO_COMMIT_CONFLICT_MESSAGE);

      // Completing without repeating commitSha succeeds because the run already recorded it.
      const completed = await reportRun(prisma, { workId: work.id, runId: run.id, claimToken, status: 'completed', followups: { noneReason: 'None' } }, asAgent());
      expect(completed.run.commitSha).toBe(SHA);
    });

    it('exempts repo-less work, Research, Incident, and scheduled rounds', async () => {
      // Repo-less project (INV-1918)
      const looseProject = await createIssue(prisma, { teamId: team.id, kind: 'PROJECT', title: 'Ops', repository: null, assigneeId: admin.id, stateId: ready.id }, asHuman());
      const looseWork = await createIssue(prisma, { teamId: team.id, title: 'Checklist', parentId: looseProject.id, repository: null, assigneeId: admin.id, acceptance: 'Done', stateId: ready.id }, asHuman());
      const c1 = await claimWork(prisma, looseWork.id, {}, asAgent());
      await expect(
        reportRun(prisma, { workId: looseWork.id, claimToken: c1.claimToken, status: 'completed', followups: { noneReason: 'None' } }, asAgent()),
      ).resolves.toMatchObject({ run: { status: 'COMPLETED', commitSha: null } });

      // Type: Research
      const researchLabel = await prisma.issueLabel.upsert({ where: { name: 'research' }, update: {}, create: { name: 'research' } });
      const researchWork = await createIssue(prisma, { teamId: team.id, title: 'Compare tools', parentId: project.id, repository: REPO, assigneeId: admin.id, acceptance: 'Report', labelIds: [researchLabel.id], stateId: ready.id }, asHuman());
      const c2 = await claimWork(prisma, researchWork.id, {}, asAgent());
      await expect(
        reportRun(prisma, { workId: researchWork.id, claimToken: c2.claimToken, status: 'completed', summary: '无可执行点', followups: { noneReason: 'None' } }, asAgent()),
      ).resolves.toMatchObject({ run: { status: 'COMPLETED', commitSha: null } });

      // Scheduled round (INV-1582)
      const scheduled = await createIssue(prisma, { teamId: team.id, title: 'Nightly audit', parentId: project.id, repository: REPO, assigneeId: admin.id, acceptance: 'Checked', stateId: ready.id }, asHuman());
      await prisma.workSchedule.create({
        data: { workId: scheduled.id, cron: '0 9 * * *', timezone: 'UTC', agentId: agent.id, round: 1, nextRunAt: new Date(Date.now() + 86_400_000) },
      });
      const c3 = await claimWork(prisma, scheduled.id, {}, asAgent());
      await expect(
        reportRun(prisma, { workId: scheduled.id, claimToken: c3.claimToken, status: 'completed', scheduleRound: 1, summary: 'All clean', followups: { noneReason: 'None' } }, asAgent()),
      ).resolves.toMatchObject({ run: { status: 'COMPLETED', scheduleRound: 1, commitSha: null } });
    });
  });
});
