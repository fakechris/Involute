import { t, type PlainMessageKey } from '../i18n/messages';

const TYPE_MESSAGE: Record<string, PlainMessageKey> = {
  'decision.requested': 'notification.type.decisionRequested',
  'run.completed': 'notification.type.runCompleted',
  'work.accepted': 'notification.type.workAccepted',
  'work.committed': 'notification.type.workCommitted',
  'work.rejected': 'notification.type.workRejected',
  'work.uncommitted': 'notification.type.workUncommitted',
  'work.review_rejected': 'notification.type.workReviewRejected',
  'work.claim_expired': 'notification.type.workClaimExpired',
  'run.stale': 'notification.type.runStale',
  'review.overdue': 'notification.type.reviewOverdue',
  'review.digest': 'notification.type.reviewDigest',
  'attention.digest': 'notification.type.attentionDigest',
  'research.closable': 'notification.type.researchClosable',
  'incident.closable': 'notification.type.incidentClosable',
  'delivery.approved': 'notification.type.deliveryApproved',
  'executor.dispatched': 'notification.type.executorDispatched',
  'delivery.declined': 'notification.type.deliveryDeclined',
  'contract.breached': 'notification.type.contractBreached',
  'evidence.submitted': 'notification.type.evidenceSubmitted',
  'webhook.disabled': 'notification.type.webhookDisabled',
  'bug.reported': 'notification.type.bugReported',
  'contract.amendment_proposed': 'notification.type.contractAmendmentProposed',
  'duplicate.marked': 'notification.type.duplicateMarked',
  'duplicate.original_changed': 'notification.type.duplicateOriginalChanged',
  'bug.sla_at_risk': 'notification.type.bugSlaAtRisk',
  'bug.sla_breached': 'notification.type.bugSlaBreached',
  'incident.follow_up_at_risk': 'notification.type.incidentFollowUpAtRisk',
  'incident.follow_up_overdue': 'notification.type.incidentFollowUpOverdue',
  'work.proposed_batch': 'notification.type.workProposedBatch',
  'delivery.proposed': 'notification.type.deliveryProposed',
  'executor.exhausted': 'notification.type.executorExhausted',
  'contract.amendment_accepted': 'notification.type.contractAmendmentAccepted',
  'contract.amendment_rejected': 'notification.type.contractAmendmentRejected',
  'agent.request_input_required': 'notification.type.agentRequestInputRequired',
  'comment.mentioned': 'notification.type.commentMentioned',
  'incident.declared': 'notification.type.incidentDeclared',
  'needinfo.answered': 'notification.type.needinfoAnswered',
  'needinfo.requested': 'notification.type.needinfoRequested',
  'policy.completed': 'notification.type.policyCompleted',
  'work.claim_released': 'notification.type.workClaimReleased',
  'work.scheduled_run': 'notification.type.workScheduledRun',
};

/** A notification type in words, for Activity and the notification bell (INV-2135). */
export function formatNotificationType(type: string): string {
  const key = TYPE_MESSAGE[type];
  if (key) return t(key);
  return type
    .split('.')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
