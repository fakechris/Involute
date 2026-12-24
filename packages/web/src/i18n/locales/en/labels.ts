import type { MessageTemplate } from '@turnkeyai/involute-shared/messages';

/** Words that name one thing everywhere: states, kinds, priorities, roles. */
export const labels = {
  // Workflow states, as the server names them by default (team-lifecycle.ts). stateLabel() maps by type.
  'state.backlog': 'Backlog',
  'state.ready': 'Ready',
  'state.inProgress': 'In Progress',
  'state.inReview': 'In Review',
  'state.done': 'Done',
  'state.canceled': 'Canceled',

  // Priority orders work and sets a bug's SLA (INV-750). priorityLabel() maps by number.
  'priority.none': 'No priority',
  'priority.urgent': 'Urgent',
  'priority.high': 'High',
  'priority.medium': 'Medium',
  'priority.low': 'Low',
  'priority.named': 'Priority {{value}}',

  // Kinds of work. kindLabel() maps by kind.
  'kind.issue': 'Issue',
  'kind.epic': 'Epic',
  'kind.milestone': 'Milestone',
  'kind.decision': 'Decision',
  'kind.project': 'Project',

  // The same kinds in capitals, as a card's badge spells them (CSS uppercases; the words stay exact).
  'kindBadge.issue': 'ISSUE',
  'kindBadge.epic': 'EPIC',
  'kindBadge.milestone': 'MILESTONE',
  'kindBadge.decision': 'DECISION',
  'kindBadge.project': 'PROJECT',

  // The Type label group (INV-748, INV-912, INV-1123). workTypeLabel() maps by label name.
  'workType.bug': 'Bug',
  'workType.feature': 'Feature',
  'workType.improvement': 'Improvement',
  'workType.research': 'Research',
  'workType.incident': 'Incident',

  // Severity (docs/severity.md). severityLabel() and severityOptions() map by value.
  'severity.none': 'No severity',
  'severity.sev1': 'SEV1 Critical',
  'severity.sev1.description': 'Outage, data loss or security exposure; no workaround.',
  'severity.sev2': 'SEV2 Major',
  'severity.sev2.description': 'A core flow broken or badly degraded; painful workaround.',
  'severity.sev3': 'SEV3 Minor',
  'severity.sev3.description': 'Limited impact; a workaround exists.',

  // How often a bug shows up (INV-1122). reproducibilityOptions() maps by value.
  'reproducibility.always': 'Always',
  'reproducibility.always.description': 'Every try shows it.',
  'reproducibility.sometimes': 'Sometimes',
  'reproducibility.sometimes.description': 'Some tries show it. A person accepts the fix; it is never auto-accepted.',
  'reproducibility.once': 'Once',
  'reproducibility.once.description': 'Seen once, not reproduced since. A person accepts the fix; it is never auto-accepted.',

  // Why work was closed without being done (INV-1118). resolutionOptions() maps by value.
  'resolution.wontDo': "Won't do",
  'resolution.invalid': 'Invalid (not a real problem)',
  'resolution.duplicate': 'Duplicate',
  'resolution.cannotReproduce': 'Cannot reproduce',
  'resolution.obsolete': 'Obsolete',
  'resolution.completed': 'Already done elsewhere',

  // Typed links between work items (work-graph norm v1).
  'relation.blockedBy': 'Blocked by',
  'relation.blocking': 'Blocking',
  'relation.related': 'Related',
  'relation.relatedTo': 'Related to',
  'relation.duplicateOf': 'Duplicate of',
  'relation.duplicatedBy': 'Duplicated by',
  'relation.regressedBy': 'Regressed by',
  'relation.regressions': 'Regressions',
  'relation.derivedFrom': 'Derived from',
  'relation.derivedInto': 'Derived into',
  'relation.discoveredDuring': 'Discovered during',
  'relation.discoveredHere': 'Discovered here',

  // Who work is assigned to, as the board, the filters and the view summaries name it.
  'assignee.label': 'Assignee',
  'assignee.unassigned': 'Unassigned',
  'project.none': 'No project',

  // The relation panel's remove button, with the relation's name and the other item.
  'relation.remove': 'Remove {{relation}} {{identifier}}',

  // Notification types, for Activity and the bell (INV-2135). formatNotificationType() maps by type.
  'notification.type.decisionRequested': 'Decision requested',
  'notification.type.runCompleted': 'Run completed',
  'notification.type.workAccepted': 'Work accepted',
  'notification.type.workCommitted': 'Candidate committed',
  'notification.type.workRejected': 'Candidate declined',
  'notification.type.workUncommitted': 'Moved back to candidates',
  'notification.type.workReviewRejected': 'Returned to Ready',
  'notification.type.workClaimExpired': 'Agent claim expired',
  'notification.type.runStale': 'Agent run went quiet',
  'notification.type.reviewOverdue': 'Fixed bug waiting too long for review',
  'notification.type.reviewDigest': 'Waiting for your review',
  'notification.type.attentionDigest': 'What needs you today',
  'notification.type.researchClosable': 'Research can be closed',
  'notification.type.incidentClosable': 'Incident can be closed',
  'notification.type.deliveryApproved': 'Delivery change approved',
  'notification.type.executorDispatched': 'Sent to an agent',
  'notification.type.deliveryDeclined': 'Delivery change declined',
  'notification.type.contractBreached': 'Contract breached',
  'notification.type.evidenceSubmitted': 'Evidence submitted',
  'notification.type.webhookDisabled': 'Webhook disabled',
  'notification.type.bugReported': 'Bug reported',
  'notification.type.contractAmendmentProposed': 'Contract change proposed',
  'notification.type.duplicateMarked': 'Marked as duplicate',
  'notification.type.duplicateOriginalChanged': 'Original of your duplicate changed',
  'notification.type.bugSlaAtRisk': 'Bug SLA at risk',
  'notification.type.bugSlaBreached': 'Bug SLA breached',
  'notification.type.incidentFollowUpAtRisk': 'Incident follow-up due soon',
  'notification.type.incidentFollowUpOverdue': 'Incident follow-up overdue',
  'notification.type.workProposedBatch': 'New candidates',
  'notification.type.deliveryProposed': 'Delivery change proposed',
  'notification.type.executorExhausted': 'Agent gave up after all attempts',
  'notification.type.contractAmendmentAccepted': 'Contract change accepted',
  'notification.type.contractAmendmentRejected': 'Contract change declined',
  // Types the generic name used to spell out of the type's own parts (INV-3479).
  'notification.type.agentRequestInputRequired': 'Agent asked for information',
  'notification.type.commentMentioned': 'Mentioned in a comment',
  'notification.type.incidentDeclared': 'Incident declared',
  'notification.type.needinfoAnswered': 'Information request answered',
  'notification.type.needinfoRequested': 'Information requested',
  'notification.type.policyCompleted': 'Finished by the autonomy policy',
  'notification.type.workClaimReleased': 'Agent claim released',
  'notification.type.workScheduledRun': 'Scheduled round ran',
} as const satisfies Record<string, MessageTemplate>;
