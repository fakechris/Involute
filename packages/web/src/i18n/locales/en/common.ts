import type { MessageTemplate } from '@lumenopen/involute-shared/messages';

/** Shared words: the app's name for itself and the controls every page has. */
export const common = {
  'common.appName': 'Involute',
  'common.language': 'Language',
  'common.close': 'Close',
  'common.record.gone': 'No longer here',
  'common.record.loadFailed': 'Could not load this item',
  'common.record.goneTitle': 'This item is not in this list now',
  'common.record.goneBody': 'It may have been decided already, or it no longer matches the filter.',
  'common.record.openIssue': 'Open the issue',
  'common.closeNamed': 'Close {{name}}',
  'common.dialog': 'dialog',
  'common.cancel': 'Cancel',
  'common.add': 'Add',
  'common.create': 'Create',
  'common.clear': 'Clear',
  'common.retry': 'Retry',
  'common.partialResults': 'Counts and filters cover only the loaded results.',
  'common.moreFailed': 'Could not load more results. Try again.',
  'common.partialProjects': 'Project counts cover only the first {{count}} items.',
  'common.loading': 'Loading…',
  'common.agent': 'Agent',
  'common.yes': 'Yes',
  'common.no': 'No',
  'common.openIdentifier': 'Open {{identifier}}',
  'common.requestFailedRetry': 'The request failed. Try again to reload this list.',
  'common.selectAll': 'Select all',
  'common.bulkActions': 'Bulk actions',
  'common.selectedCount': { one: '{{count}} selected', other: '{{count}} selected' },
  'common.selectedCountNamed': '{{count}} {{noun}}',

  // The failures several pages share (lib/load-errors.ts).
  'common.load.sessionEnded': 'Your session ended.',
  'common.load.sectionFailed': '{{section}} did not load. Sign in again to see it.',
  'common.readOnly.team': 'You can view this work but not change it. Ask a team owner for edit access.',

  // Why a change was not saved, the same words on every page (lib/load-errors.ts).
  'common.save.changedMeanwhile': 'Not saved: someone changed this after you opened it. Check the latest version, then try again.',
  // A dialog that opens with text typed earlier and never sent (components/DraftNote.tsx).
  'common.draft.restored': 'This is what you typed last time.',
  'common.draft.startEmpty': 'Start empty',
  // Beside a disabled submit button: the fields it waits for.
  'common.form.stillNeeded': 'Still needed: {{fields}}',
  'common.form.separator': ', ',
  'common.save.sessionEnded': 'Not saved: your session ended. Sign in again; what you typed is kept in this tab.',
  'common.save.unreachable': 'Not saved: the server could not be reached. Check your connection and try again; what you typed is kept.',

  // The server refused this browser's requests for sending too many (lib/rate-limit.ts).
  'common.rateLimit.saveRefused': {
    one: 'Not saved: this browser sent too many requests, so the server refuses them for now. Try again in a second.',
    other: 'Not saved: this browser sent too many requests, so the server refuses them for now. Try again in {{count}} seconds.',
  },
  'common.rateLimit.notice': {
    one: 'This browser sent too many requests. The server refuses them for {{count}} more second. Changes you make now are not saved.',
    other: 'This browser sent too many requests. The server refuses them for {{count}} more seconds. Changes you make now are not saved.',
  },

  // The failures a save ends in, and the fixed words a card carries. The
  // ratchet only counts JSX text, so these live in a module, not in markup.
  'common.mutation.contractNotSaved': 'Contract not saved',
  'common.mutation.uploadFailed': 'Upload failed',
  'common.mutation.serverNoAnswer': 'The server did not answer.',
  'common.mutation.serverCopyChanged': 'The server copy changed.',
  'common.mutation.issueUpdateRefused': 'Issue update refused',
  'common.mutation.noMilestoneResponse': 'No milestone response.',
  'common.mutation.noBurndownResponse': 'No burndown response.',
  'common.mutation.noDeliveryLatencyResponse': 'No delivery latency response.',

  // An empty list that has nothing in it yet.
  'common.empty.noLabelsYet': 'No labels yet.',
  'common.empty.noRepository': 'No repository',

  // What the review card says about the code and the run behind it.
  'common.review.merged': 'Merged',
  'common.review.commitNotMerged': 'Commit or pull request, not merged yet',
  'common.review.noCommit': 'No commit or pull request',
  'common.review.agentRunFinished': 'Agent run finished',
  'common.review.noFinishedAgentRun': 'No finished agent run',

  // The windows the timeline offers.
  'common.timeline.allTime': 'All time',
  'common.timeline.last7Days': 'Last 7 days',
  'common.timeline.last30Days': 'Last 30 days',
  'common.timeline.thisMonth': 'This month',
  'common.timeline.custom': 'Custom',
} as const satisfies Record<string, MessageTemplate>;
