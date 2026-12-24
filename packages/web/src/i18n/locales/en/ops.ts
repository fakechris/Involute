import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

/**
 * The ops page and the work health check (INV-3481): sync watermarks and dead
 * letters, the inbound queue, failed outbox events, webhooks, the traceability
 * audit, import batches, and the numbers the work graph falls short on.
 */
export const ops = {
  // The ops page (routes/OpsPage.tsx).
  'ops.page.title': 'Ops',
  'ops.page.hint': 'Sync, inbound queue, outbox, webhooks and traceability · admins only',
  'ops.forbidden.body': 'Operations is for workspace admins.',
  'ops.error.title': 'Could not load ops',

  // GitHub sync and the PRs that failed it.
  'ops.sync.section': 'GitHub sync',
  'ops.sync.empty': 'No repository has synced yet.',
  'ops.sync.tableLabel': 'Sync watermarks',
  'ops.sync.repository': 'Repository',
  'ops.sync.syncedUpTo': 'Synced up to',
  'ops.sync.lastRun': 'Last run',
  'ops.deadLetters.section': 'PRs that failed to sync',
  'ops.deadLetters.hint': 'PRs that failed three times. Clearing one makes the next sync (within 10 minutes) retry it.',
  'ops.empty.none': 'None.',
  'ops.deadLetters.attempts': '{{count}} attempts · last {{when}}',
  'ops.action.clearAndRetry': 'Clear and retry',

  // The inbound queue.
  'ops.inbound.section': 'Inbound GitHub deliveries',
  'ops.inbound.countsLabel': 'Inbound counts',
  'ops.inbound.empty': 'No deliveries recorded.',
  'ops.inbound.count': '{{status}} {{count}}',
  'ops.inbound.oldestWaiting': ' · oldest waiting since {{when}}',
  'ops.inbound.attempts': '{{count}} attempts',
  'ops.inbound.errorCode': ' · {{code}}',
  'ops.inbound.received': 'received {{when}}',
  'ops.inbound.compacted': 'payload compacted; cannot replay',
  'ops.action.replay': 'Replay',

  // The outbox.
  'ops.outbox.section': 'Outbox failures',
  'ops.outbox.hint': 'Events not yet delivered that failed, newest first.',
  'ops.outbox.tableLabel': 'Outbox failures',
  'ops.outbox.event': 'Event',
  'ops.outbox.attempts': 'Attempts',
  'ops.outbox.lastError': 'Last error',
  'ops.outbox.created': 'Created',
  'ops.outbox.stoppedRetrying': 'Stopped retrying',

  // Webhooks.
  'ops.webhooks.section': 'Webhooks',
  'ops.webhooks.empty': 'No subscriptions.',
  'ops.webhook.formLabel': 'Add a webhook',
  'ops.webhook.urlAria': 'Webhook URL',
  'ops.webhook.urlPlaceholder': 'https://…',
  'ops.webhook.labelAria': 'Webhook label',
  'ops.webhook.labelPlaceholder': 'Label',
  'ops.webhook.teamAria': 'Webhook team',
  'ops.webhook.teamPlaceholder': 'Team key (blank: all teams)',
  'ops.webhook.agentAria': 'Webhook agent',
  'ops.webhook.agentPlaceholder': "Agent handle (blank: not an agent's push channel)",
  'ops.webhook.eventsAria': 'Webhook events',
  'ops.webhook.eventsPlaceholder': 'Events, comma separated (blank: all)',
  'ops.webhook.add': 'Add webhook',
  'ops.webhook.addFailed': 'Could not add the webhook.',
  'ops.webhook.secret': 'Signing secret, shown once — copy it now:',
  'ops.webhook.rowLabel': 'Webhook {{label}}',
  'ops.webhook.unlabelled': 'Unlabelled',
  'ops.webhook.oneTeam': 'one team',
  'ops.webhook.allTeams': 'all teams',
  'ops.webhook.pushChannel': 'push channel for @{{handle}}',
  'ops.webhook.enabled': 'enabled',
  'ops.webhook.disabled': 'disabled',
  'ops.webhook.disabledAfter': 'disabled after {{count}} failures',
  'ops.webhook.eventsFor': 'Events for {{url}}',
  'ops.webhook.allEvents': 'All events',
  'ops.webhook.saveEvents': 'Save events',
  'ops.webhook.disable': 'Disable',
  'ops.webhook.enable': 'Re-enable',
  'ops.webhook.rotateSecret': 'Rotate secret',
  'ops.webhook.rotateFailed': 'Could not rotate the secret.',
  'ops.webhook.updateFailed': 'Could not update the webhook.',
  'ops.webhook.delete': 'Delete webhook',
  'ops.webhook.deleteFailed': 'Could not delete the webhook.',
  'ops.webhook.deleteConfirm': 'Delete the webhook to {{url}}?',

  // A recovery action asks why before it runs.
  'ops.reason.aria': 'Why: {{label}}',
  'ops.reason.placeholder': 'Why (kept on the ops audit)',
  'ops.action.failed': 'Could not {{action}}.',

  // The traceability audit.
  'ops.trace.section': 'Traceability audit',
  'ops.trace.mergedInLast': 'Merged in the last',
  'ops.trace.daysAria': 'Days to audit',
  'ops.trace.days': 'days',
  'ops.trace.run': 'Run audit',
  'ops.trace.summary': '{{count}} merged PRs in {{days}} days · {{anomalies}} to look at',
  'ops.trace.repoError': '{{repository}} not scanned: {{message}}',
  'ops.trace.anomaliesLabel': 'Traceability anomalies',
  'ops.anomaly.noIdentifier': 'No work reference: record it as evidence on the right item.',
  'ops.anomaly.unknownIdentifier': 'The referenced item does not exist: find the real one and record the PR there.',
  'ops.anomaly.teamMismatch': 'The item belongs to another team: check the route or the reference.',
  'ops.anomaly.projectMismatch': 'The alias claims a project the item is not in.',
  'ops.anomaly.noEvidence': 'Merged but never recorded: attach the PR as evidence on the item.',

  // Import batches.
  'ops.batches.section': 'Import batches',
  'ops.batches.loading': 'Loading import batches…',
  'ops.batches.empty': 'No import batches yet.',
  'ops.batches.tableLabel': 'Import batches',
  'ops.batches.sourceOrigin': 'Source origin',
  'ops.batches.team': 'Team',
  'ops.batches.status': 'Status',
  'ops.batches.summary': 'Summary',
  'ops.batches.created': 'Created',
  'ops.batches.rollback': 'Roll back batch',
  'ops.batches.rolledBack': 'Batch rolled back.',
  'ops.batches.rollbackFailed': 'Could not roll back batch.',
  'ops.batches.status.pending': 'Pending',
  'ops.batches.status.dryRun': 'Dry run',
  'ops.batches.status.applied': 'Applied',
  'ops.batches.status.rolledBack': 'Rolled back',
  'ops.batches.status.failed': 'Failed',
  'ops.batches.summary.created': '{{count}} created',
  'ops.batches.summary.updated': '{{count}} updated',
  'ops.batches.summary.warnings': '{{count}} warnings',
  'ops.batches.summary.recorded': 'Recorded',

  // The ops audit.
  'ops.audit.section': 'Ops audit',
  'ops.audit.listLabel': 'Ops audit',
  'ops.audit.empty': 'No ops actions yet.',
  'ops.audit.system': 'system',

  // The work health check (routes/HygienePage.tsx).
  'ops.hygiene.hint': 'Team {{team}} · committed work checked against the work graph rules',
  'ops.hygiene.errorTitle': 'Could not load the health check',
  'ops.hygiene.summaryLabel': 'Summary',
  'ops.hygiene.stat.unplaced': 'Not in any project tree',
  'ops.hygiene.stat.unlinkedMentions': 'Mentions without a link',
  'ops.hygiene.stat.dependencyWithoutBlocks': 'Dependencies not linked as blocking',
  'ops.hygiene.stat.researchWithoutDownstream': 'Research with nothing derived',
  'ops.hygiene.stat.researchClosable': 'Research ready to close',
  'ops.hygiene.stat.researchWithoutAttachment': 'Research without an attachment',
  'ops.hygiene.stat.reviewWithoutDelivery': 'In Review with no commit, PR or evidence',
  'ops.hygiene.stat.incidentsWithoutDownstream': 'Incidents without follow-ups',
  'ops.hygiene.stat.incidentsWithoutPostmortem': 'SEV1/SEV2 incidents with no file attached',
  'ops.hygiene.stat.overdueFollowUps': 'Overdue incident follow-ups',
  'ops.hygiene.sectionCount': '{{label}} · {{count}}',
  'ops.hygiene.hint.unplaced':
    'No parent chain reaches a PROJECT of the same repository. Give each a parent (it may sit directly under the project as "No milestone").',
  'ops.hygiene.hint.dependencies':
    'The text reads like one depends on the other. Record it if it is true; ignore it if the mention is only an example.',
  'ops.hygiene.hint.researchDownstream':
    'Finished research should lead somewhere: propose its actionable points and "won\'t do" decisions as derived from it, or write "no actionable points" (无可执行点) in its description.',
  'ops.hygiene.hint.researchClosable':
    'Everything derived from this research is committed; nothing is left to wait for. Its proposer closes it. An agent may close Type: Research. You can also open the item and move it to Done.',
  'ops.hygiene.hint.researchAttachment':
    'Finished research keeps its report as a file on the item, so others can check it: attach it from the item\'s Files (agents: work_attach_file). It leaves this list once a file is attached.',
  'ops.hygiene.hint.unlinkedMentions': 'Written before mentions were linked automatically. New mentions link themselves.',
  'ops.hygiene.hint.reviewWithoutDelivery':
    'The person who accepts this work cannot see what was done. Add the commit and PR to a run, or attach a link. The item leaves this list when one appears.',
  'ops.hygiene.hint.overdueFollowUps':
    'Committed work derived from an incident, past its deadline (Urgent 7 days, High 14, otherwise 30 from commitment; paused in Review). Finish it, or decline it with a reason.',
  'ops.hygiene.hint.incidentsWithoutDownstream':
    'To link a follow-up, open the follow-up issue and choose {{relation}}. Enter the incident’s issue ID and select {{add}}. If no follow-up is needed, add “no actionable points” to the incident’s description before moving it to Done.',
  'ops.hygiene.hint.incidentsWithoutPostmortem':
    'A SEV1 or SEV2 incident in Review or Done needs its postmortem attached. Any file counts. Attach the postmortem from the incident\'s Files.',
  'ops.hygiene.mentions': 'mentions {{reference}}',
  'ops.hygiene.recordFailed': 'Could not record {{to}} blocks {{from}}.',
  'ops.hygiene.recordLink': '{{to}} blocks {{from}}',
  'ops.hygiene.noRepository': 'no repository',
  'ops.hygiene.noSeverity': 'no severity',
} as const satisfies Record<string, MessageTemplate>;
