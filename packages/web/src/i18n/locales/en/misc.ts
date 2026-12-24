import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

/** The shared components and the small widgets around them (INV-3481). */
export const misc = {
  // Where a work item sits and what it is (components/WorkStructureEditor.tsx).
  'misc.structure.priority': 'Priority',
  'misc.structure.priorityAria': 'Issue priority',
  'misc.structure.severity': 'Severity',
  'misc.structure.severityAria': 'Issue severity',
  'misc.structure.severityTitle': 'Impact, apart from priority. Unsure? Pick the higher one.',
  'misc.structure.reproduces': 'Reproduces',
  'misc.structure.reproducibilityAria': 'Bug reproducibility',
  'misc.structure.reproducibilityTitle': 'How often it shows up. Sometimes / Once: a person accepts the fix; it is never auto-accepted.',
  'misc.structure.reproducibilityUnknown': 'Not known',
  'misc.structure.foundIn': 'Found in',
  'misc.structure.foundInAria': 'Found in deploy SHA',
  'misc.structure.foundInTitle': 'The deploy (commit SHA) the bug was seen on. Saved when you leave the field; empty clears it.',
  'misc.structure.foundInPlaceholder': 'Deploy SHA',
  'misc.structure.foundInError': 'A commit SHA: 7 to 40 hex characters.',
  'misc.structure.kind': 'Kind',
  'misc.structure.kindAria': 'Issue kind',
  'misc.structure.subIssueOf': 'Sub-issue of {{identifier}} — {{title}}',
  'misc.structure.inParent': 'In {{identifier}} — {{title}}',

  // The comment editor (components/RichTextEditor.tsx).
  'misc.richText.bold': 'Bold (**text**)',
  'misc.richText.italic': 'Italic (*text*)',
  'misc.richText.code': 'Code (`code`)',
  'misc.richText.insertLink': 'Insert link',
  'misc.richText.urlPlaceholder': 'https://…',
  'misc.richText.insert': 'Insert',
  'misc.richText.attachFile': 'Attach file',
  'misc.richText.uploading': { one: '↑ Uploading {{count}} file…', other: '↑ Uploading {{count}} files…' },
  'misc.richText.toSubmit': 'to submit',
  'misc.richText.mentionAria': 'Mention an agent',
  'misc.richText.boldPlaceholder': 'bold text',
  'misc.richText.italicPlaceholder': 'italic text',
  'misc.richText.codePlaceholder': 'code',
  'misc.richText.linkTextPlaceholder': 'link text',
  'misc.richText.uploadingFile': '[Uploading {{name}}…]',
  'misc.richText.uploadFailed': '[Upload failed: {{name}}]',

  // What was delivered on a work item (components/WorkLinks.tsx).
  'misc.links.section': 'Commits and links',
  'misc.links.regionLabel': 'Commits & links',
  'misc.links.title': 'Commits & links · {{count}}',
  'misc.links.empty': 'No commit, pull request or link recorded yet. Every run and every piece of evidence attached to the work show here.',
  'misc.links.emptyFor': 'No commit, pull request or link recorded yet for {{repository}}. Every run and every piece of evidence attached to the work show here.',
  'misc.links.codeLabel': 'Code',
  'misc.links.loadFailed': 'Commits and links could not be loaded: {{message}}',
  'misc.links.commitTitle': 'Commit {{sha}} on {{product}}',
  'misc.links.commit': 'commit {{sha}}',
  'misc.links.noCommit': 'No commit: {{reason}}',
  'misc.links.noCommitTitle': 'This delivery named no commit and no link.',
  'misc.links.noCommitRecorded': 'no commit recorded',
  'misc.links.externalUrl': '{{id}} external URL',
  'misc.links.localFile': 'Local file',
  'misc.links.link': 'Link',

  // Pictures (components/ImageViewer.tsx, components/SafeImage.tsx).
  'misc.image.close': 'Close image',
  'misc.image.rotateLeft': 'Rotate left',
  'misc.image.rotateRight': 'Rotate right',
  'misc.image.zoomIn': 'Zoom in',
  'misc.image.zoomOut': 'Zoom out',
  'misc.image.view': 'View image',
  'misc.image.fallback': 'Image',

  // The fields a team defines (components/IssueFieldsPanel.tsx, components/DialogFields.tsx).
  'misc.fields.required': 'required',
  'misc.fields.nobody': 'Nobody',
  'misc.fields.open': 'Open',
  'misc.fields.requiredBeforeCommit': 'Required before it is committed: {{fields}}.',
  'misc.fields.defaultWhenEmpty': 'Left empty, these take their default: {{fields}}.',

  // Pull requests (components/PullRequestLinks.tsx).
  'misc.pr.none': 'No pull request',
  'misc.pr.stateMerged': 'merged',
  'misc.pr.stateOpen': 'open',
  'misc.pr.stateLinked': 'linked',
  'misc.pr.openOn': 'Open on {{product}}',
  'misc.pr.openOnWithTitle': 'Open on {{product}}: {{title}}',
  'misc.pr.mergeCommitOn': 'Merge commit on {{product}}',
  'misc.pr.badgeTitle': 'PR #{{number}} {{state}}',
  'misc.pr.badgeName': ' — {{title}}',
  'misc.pr.badgeMore': ' (+{{count}} more)',
  'misc.pr.badgeAria': 'Pull request #{{number}} {{state}}',

  // Markdown (components/MarkdownRenderer.tsx).
  'misc.markdown.showMore': 'Show more',
  'misc.markdown.showLess': 'Show less',
  'misc.markdown.notDone': 'Not done',

  // The files on a work item (components/WorkFiles.tsx).
  'misc.files.title': 'Files · {{count}}',
  'misc.files.listLabel': 'Files',
  'misc.files.preview': 'Preview',
  'misc.files.add': 'Add file',
  'misc.files.addFailed': 'Could not add the file.',

  // Attachments (components/AttachmentChips.tsx).
  'misc.attachments.openOriginal': 'Open original file',
  'misc.attachments.loading': 'Loading the file…',
  'misc.attachments.showFailed': 'Could not show {{name}}. {{message}}',
  'misc.attachments.serverError': 'The server answered {{status}}.',
  'misc.attachments.readFailed': 'The file could not be read.',

  // The session that ended (components/SessionEndedNotice.tsx).
  'misc.session.copyBeforeSignIn': 'Your session ended. Copy any unsaved text before you sign in.',
  'misc.session.contactAdmin': 'Your session ended. Copy any unsaved text, then contact your workspace admin to sign in.',

  // A route that failed (lib/lazy-route.tsx).
  'misc.route.newVersion': 'A new version of Involute is available.',
  'misc.route.loadFailed': 'This page failed to load.',
  'misc.route.reload': 'Reload',

  // A child work item (components/AddSubIssueButton.tsx).
  'misc.subIssue.add': 'Add sub-issue',
  'misc.subIssue.addIssue': 'Add issue',
  'misc.subIssue.addTo': 'Add sub-issue to {{identifier}}',
  'misc.subIssue.addIssueTo': 'Add issue to {{identifier}}',

  // The state a work item is in (components/StatusIcon.tsx).
  'misc.status.label': 'Status: {{name}}',

  // The activity bell (components/NotificationsBell.tsx).
  'misc.bell.activity': 'Activity',
  'misc.bell.unreadTitle': 'Activity · unread',
  'misc.bell.unreadAria': 'Activity, unread',
  'misc.bell.open': 'Open Activity',
  'misc.bell.markAllRead': 'Mark all read',
  'misc.bell.empty': 'No activity yet. Decisions that wait for you are in Needs you.',

  // The hand-off card a delegation carries (components/HandoffCard.tsx).
  'misc.handoff.aria': 'Hand-off card',
  'misc.handoff.baseCommit': 'Base commit',
  'misc.handoff.inputs': 'Inputs',
  'misc.handoff.allowed': 'Allowed',
  'misc.handoff.nothing': 'nothing',
  'misc.handoff.acceptance': 'Acceptance',
  'misc.handoff.exceeded': 'Went beyond',
  'misc.handoff.exceededNote': ' — reported without being allowed',

  // Asking a person for information (components/NeedInfoControl.tsx).
  'misc.needInfo.open': 'Ask for info',
  'misc.needInfo.aria': 'Ask for info',
  'misc.needInfo.whoAria': 'Who should answer',
  'misc.needInfo.chooseWho': 'Choose who should answer',
  'misc.needInfo.agentSuffix': ' (agent)',
  'misc.needInfo.questionAria': 'What do you need to know',
  'misc.needInfo.questionPlaceholder': 'What do you need to know? Their next comment here answers it.',
  'misc.needInfo.ask': 'Ask',
  'misc.needInfo.failed': 'Could not ask.',
  'misc.needInfo.withdrawPrompt': "Why are you withdrawing someone else's question?",
  'misc.needInfo.withdraw': 'Withdraw question',
  'misc.needInfo.withdrawFailed': 'Could not withdraw it.',

  // The refusal notice (components/RefusalNotice.tsx).
  'misc.refusal.dismiss': 'Dismiss',
} as const satisfies Record<string, MessageTemplate>;
