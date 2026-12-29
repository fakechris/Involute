import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { useMutation } from '@apollo/client/react';
import { useEffect, useRef } from 'react';

import { ISSUE_UPDATE_MUTATION } from '../board/queries';
import type { IssueSummary, IssueUpdateMutationData, IssueUpdateMutationVariables } from '../board/types';
import { useT } from '../i18n';
import { WORK_REJECT_MUTATION, WORK_RESTORE_MUTATION, WORK_REVIEW_MUTATION } from '../work/queries';
import type { WorkRejectMutationData, WorkRejectMutationVariables, WorkReviewMutationData, WorkReviewMutationVariables } from '../work/types';
import { ISSUE_UNDO_APPLIED_EVENT, type IssueUndoAppliedDetail } from './FieldUndoHost';
import { registerDecisionUndoApply, type DecisionUndoApply, type DecisionUndoItem } from './status-undo';

/** Takes back, or makes again, the last decline, accept or return, from any page. */
export function DecisionUndoHost() {
  const t = useT();
  const [runRestore] = useMutation<{ workRestore: { success: boolean; issue?: { id: string; revision: number } | null } }, { id: string; reason: string; expectedRevision: number }>(WORK_RESTORE_MUTATION);
  const [runReject] = useMutation<WorkRejectMutationData, WorkRejectMutationVariables>(WORK_REJECT_MUTATION);
  const [runReview] = useMutation<WorkReviewMutationData, WorkReviewMutationVariables>(WORK_REVIEW_MUTATION);
  const [runIssueUpdate] = useMutation<IssueUpdateMutationData, IssueUpdateMutationVariables>(ISSUE_UPDATE_MUTATION);
  const applyRef = useRef<DecisionUndoApply>(async () => ({ applied: [], conflicts: [] }));

  applyRef.current = async (items) => {
    const issues: IssueSummary[] = [];
    async function reverse(item: DecisionUndoItem): Promise<number | null> {
      if (item.decision === 'DECLINED') {
        if (item.phase === 'decided') {
          const restored = (await runRestore({ variables: { id: item.issueId, expectedRevision: item.revision, reason: t('issue.undo.declineTakenBack') } })).data?.workRestore;
          return restored?.success ? restored.issue?.revision ?? null : null;
        }
        const declined = (await runReject({
          variables: { id: item.issueId, input: { expectedRevision: item.revision, resolution: item.resolution!, ...(item.reason ? { reason: item.reason } : {}) } },
        })).data?.workReject;
        return declined?.success ? declined.issue?.revision ?? null : null;
      }
      if (item.phase === 'decided') {
        const moved = (await runIssueUpdate({ variables: { id: item.issueId, input: { stateId: item.reviewStateId!, expectedRevision: item.revision } } })).data?.issueUpdate;
        if (!moved?.success || !moved.issue) return null;
        issues.push(moved.issue);
        return moved.issue.revision;
      }
      const reviewed = (await runReview({
        variables: { id: item.issueId, input: { decision: item.decision === 'ACCEPTED' ? 'ACCEPTED' : 'REJECTED', expectedRevision: item.revision, ...(item.maxComments != null ? { maxComments: item.maxComments } : {}), ...(item.reason ? { reason: item.reason } : {}) } },
      })).data?.workReview;
      return reviewed?.success ? reviewed.issue?.revision ?? null : null;
    }

    const applied: Array<{ issueId: string; revision: number }> = [];
    const conflicts: string[] = [];
    const retryable: string[] = [];
    for (const item of items) {
      try {
        const revision = await reverse(item);
        if (revision === null) conflicts.push(item.identifier);
        else applied.push({ issueId: item.issueId, revision });
      } catch (failure) {
        // The server said no, or it never answered: then keep the decision, so the
        // next undo tries it again instead of taking back an older one.
        if (CombinedGraphQLErrors.is(failure)) conflicts.push(item.identifier);
        else retryable.push(item.issueId);
      }
    }
    window.dispatchEvent(new CustomEvent<IssueUndoAppliedDetail>(ISSUE_UNDO_APPLIED_EVENT, { detail: { issues, issueIds: items.map((item) => item.issueId) } }));
    return { applied, conflicts, retryable };
  };

  useEffect(() => registerDecisionUndoApply((items) => applyRef.current(items)), []);
  return null;
}
