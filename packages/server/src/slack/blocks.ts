import type { Team } from '@prisma/client';

import type { SlackFileMeta } from './client.js';
import type { SlackWorkDraft } from './extractor.js';
import { textToSlackRichText } from './rich-text.js';

export const PRIORITY_OPTIONS = [
  { value: '1', label: 'Urgent', bugLabel: 'Urgent (24h SLA)' },
  { value: '2', label: 'High', bugLabel: 'High (48h SLA)' },
  { value: '3', label: 'Medium', bugLabel: 'Medium (7d SLA)' },
  { value: '4', label: 'Low', bugLabel: 'Low (7d SLA)' },
] as const;

export function priorityLabel(priority: number | null | undefined): string {
  switch (priority) {
    case 1:
      return 'Urgent';
    case 2:
      return 'High';
    case 3:
      return 'Medium';
    case 4:
      return 'Low';
    default:
      return 'No priority';
  }
}

export interface SlackParentOption {
  id: string;
  identifier: string;
  title: string;
  kind: string;
}

export interface SlackAssigneeOption {
  id: string;
  name: string;
  email: string;
}

export interface SlackLabelOption {
  id: string;
  name: string;
}

export interface SlackModalMetadata {
  isBug: boolean;
  channelId?: string | null | undefined;
  threadTs?: string | null | undefined;
  messageTs?: string | null | undefined;
  permalink?: string | null | undefined;
  sourceFiles?: SlackFileMeta[] | undefined;
  threadTranscript?: string | null | undefined;
}

/**
 * Serialize modal private_metadata safely within Slack's 3,000-character limit.
 */
export function encodeModalMetadata(meta: SlackModalMetadata): string {
  const full = JSON.stringify(meta);
  if (full.length <= 2900) return full;

  // Drop threadTranscript first (can be re-fetched via conversations.replies).
  const withoutTranscript = JSON.stringify({ ...meta, threadTranscript: null });
  if (withoutTranscript.length <= 2900) return withoutTranscript;

  // Drop sourceFiles next (can be re-fetched via conversations.replies).
  return JSON.stringify({
    isBug: meta.isBug,
    channelId: meta.channelId ?? null,
    threadTs: meta.threadTs ?? null,
    messageTs: meta.messageTs ?? null,
    permalink: meta.permalink ?? null,
  });
}

export function buildCreateWorkModal(input: {
  teams: Array<Pick<Team, 'id' | 'key' | 'name'>>;
  selectedTeamId?: string | null;
  parents?: SlackParentOption[];
  assignees?: SlackAssigneeOption[];
  labels?: SlackLabelOption[];
  isBug: boolean;
  initialTitle?: string;
  initialDescription?: string;
  initialSteps?: string | null;
  initialPriority?: number | null;
  initialParentId?: string | null;
  initialAssigneeId?: string | null;
  initialLabelIds?: string[];
  channelId?: string | null;
  threadTs?: string | null;
  messageTs?: string | null;
  permalink?: string | null;
  sourceFiles?: SlackFileMeta[] | undefined;
  threadTranscript?: string | null | undefined;
}): Record<string, unknown> {
  const selectedTeam =
    input.teams.find((t) => t.id === input.selectedTeamId) ?? input.teams[0];
  const teamOptions = input.teams.slice(0, 100).map((t) => ({
    text: { type: 'plain_text', text: `${t.key} — ${t.name}`.slice(0, 75) },
    value: t.id,
  }));
  const initialTeamOption = selectedTeam
    ? teamOptions.find((opt) => opt.value === selectedTeam.id)
    : undefined;

  const metadata = encodeModalMetadata({
    isBug: input.isBug,
    channelId: input.channelId ?? null,
    threadTs: input.threadTs ?? null,
    messageTs: input.messageTs ?? null,
    permalink: input.permalink ?? null,
    sourceFiles: input.sourceFiles,
    threadTranscript: input.threadTranscript ?? null,
  });

  const blocks: unknown[] = [];

  const fileCount = input.sourceFiles?.length ?? 0;
  if (fileCount > 0 || input.threadTranscript) {
    const hints: string[] = [];
    if (fileCount > 0) {
      hints.push(`${fileCount} Slack attachment${fileCount === 1 ? '' : 's'} detected`);
    }
    if (input.threadTranscript) {
      hints.push('thread context ready');
    }
    blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `📎 ${hints.join(' · ')}` }],
    });
  }

  blocks.push({
    type: 'input',
    block_id: 'team_block',
    dispatch_action: true,
    label: { type: 'plain_text', text: 'Team' },
    element: {
      type: 'static_select',
      action_id: 'team_id',
      options: teamOptions,
      ...(initialTeamOption ? { initial_option: initialTeamOption } : {}),
    },
  });

  blocks.push({
    type: 'input',
    block_id: 'title_block',
    label: { type: 'plain_text', text: 'Title' },
    element: {
      type: 'plain_text_input',
      action_id: 'title',
      placeholder: {
        type: 'plain_text',
        text: input.isBug ? 'Short summary of the bug' : 'Clear, actionable title',
      },
      ...(input.initialTitle ? { initial_value: input.initialTitle.slice(0, 150) } : {}),
    },
  });

  const initialDescriptionRichText = input.initialDescription
    ? textToSlackRichText(input.initialDescription)
    : undefined;
  blocks.push({
    type: 'input',
    block_id: 'description_block',
    optional: true,
    label: { type: 'plain_text', text: 'Description' },
    element: {
      type: 'rich_text_input',
      action_id: 'description',
      placeholder: { type: 'plain_text', text: 'Details, context, links, or code snippets' },
      ...(initialDescriptionRichText ? { initial_value: initialDescriptionRichText } : {}),
    },
  });

  if (input.parents && input.parents.length > 0) {
    const parentOptions = input.parents.slice(0, 100).map((p) => ({
      text: {
        type: 'plain_text',
        text: `${p.identifier} [${p.kind}] ${p.title}`.slice(0, 75),
      },
      value: p.id,
    }));
    const initialParentOption = input.initialParentId
      ? parentOptions.find((opt) => opt.value === input.initialParentId)
      : undefined;
    blocks.push({
      type: 'input',
      block_id: 'parent_block',
      optional: true,
      label: { type: 'plain_text', text: 'Project / Milestone' },
      element: {
        type: 'static_select',
        action_id: 'parent_id',
        placeholder: { type: 'plain_text', text: 'Select project, milestone, or epic' },
        options: parentOptions,
        ...(initialParentOption ? { initial_option: initialParentOption } : {}),
      },
    });
  }

  const priorityOptions = PRIORITY_OPTIONS.map((p) => ({
    text: { type: 'plain_text', text: input.isBug ? p.bugLabel : p.label },
    value: p.value,
  }));
  const initialPriorityOption = input.initialPriority
    ? priorityOptions.find((opt) => opt.value === String(input.initialPriority))
    : undefined;
  blocks.push({
    type: 'input',
    block_id: 'priority_block',
    optional: !input.isBug,
    label: {
      type: 'plain_text',
      text: input.isBug ? 'Priority (sets bug SLA)' : 'Priority',
    },
    element: {
      type: 'static_select',
      action_id: 'priority',
      placeholder: { type: 'plain_text', text: 'Select priority' },
      options: priorityOptions,
      ...(initialPriorityOption ? { initial_option: initialPriorityOption } : {}),
    },
  });

  if (input.assignees && input.assignees.length > 0) {
    const assigneeOptions = input.assignees.slice(0, 100).map((u) => ({
      text: { type: 'plain_text', text: `${u.name} (${u.email})`.slice(0, 75) },
      value: u.id,
    }));
    const initialAssigneeOption = input.initialAssigneeId
      ? assigneeOptions.find((opt) => opt.value === input.initialAssigneeId)
      : undefined;
    blocks.push({
      type: 'input',
      block_id: 'assignee_block',
      optional: true,
      label: { type: 'plain_text', text: 'Assignee' },
      element: {
        type: 'static_select',
        action_id: 'assignee_id',
        placeholder: { type: 'plain_text', text: 'Assign to team member' },
        options: assigneeOptions,
        ...(initialAssigneeOption ? { initial_option: initialAssigneeOption } : {}),
      },
    });
  }

  if (input.labels && input.labels.length > 0) {
    const labelOptions = input.labels.slice(0, 100).map((l) => ({
      text: { type: 'plain_text', text: l.name.slice(0, 75) },
      value: l.id,
    }));
    const selectedSet = new Set(input.initialLabelIds ?? []);
    const initialLabelOptions = labelOptions.filter((opt) => selectedSet.has(opt.value));
    blocks.push({
      type: 'input',
      block_id: 'labels_block',
      optional: true,
      label: { type: 'plain_text', text: 'Labels' },
      element: {
        type: 'multi_static_select',
        action_id: 'label_ids',
        placeholder: { type: 'plain_text', text: 'Add labels' },
        options: labelOptions,
        ...(initialLabelOptions.length > 0 ? { initial_options: initialLabelOptions } : {}),
      },
    });
  }

  if (input.isBug) {
    const initialStepsRichText = input.initialSteps ? textToSlackRichText(input.initialSteps) : undefined;
    blocks.push({
      type: 'input',
      block_id: 'steps_block',
      label: { type: 'plain_text', text: 'Steps to reproduce' },
      element: {
        type: 'rich_text_input',
        action_id: 'steps',
        placeholder: { type: 'plain_text', text: '1. Go to ...\n2. Click ...\n3. Observe ...' },
        ...(initialStepsRichText ? { initial_value: initialStepsRichText } : {}),
      },
    });
  }

  const syncOptions: Array<{ text: { type: 'plain_text'; text: string }; value: string }> = [];
  if (fileCount > 0 || input.threadTs) {
    syncOptions.push({
      text: {
        type: 'plain_text',
        text:
          fileCount > 0
            ? `Sync ${fileCount} Slack attachment${fileCount === 1 ? '' : 's'} to Involute`
            : 'Sync Slack files & screenshots from thread',
      },
      value: 'sync_attachments',
    });
  }
  if (input.threadTranscript) {
    syncOptions.push({
      text: { type: 'plain_text', text: 'Include Slack thread history in description' },
      value: 'include_thread',
    });
  }
  if (syncOptions.length > 0) {
    blocks.push({
      type: 'input',
      block_id: 'sync_block',
      optional: true,
      label: { type: 'plain_text', text: 'Slack context & attachments' },
      element: {
        type: 'checkboxes',
        action_id: 'sync_options',
        options: syncOptions,
        initial_options: syncOptions,
      },
    });
  }

  return {
    type: 'modal',
    callback_id: input.isBug ? 'involute_report_bug_submit' : 'involute_create_work_submit',
    private_metadata: metadata,
    title: { type: 'plain_text', text: input.isBug ? 'Report bug' : 'Create Involute work' },
    submit: { type: 'plain_text', text: input.isBug ? 'Report bug' : 'Create' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks,
  };
}

export function buildWorkCreatedBlocks(input: {
  issueId: string;
  identifier: string;
  title: string;
  issueUrl: string;
  isIncident?: boolean;
  isBug: boolean;
  statusName: string;
  priority: number | null;
  parentIdentifier?: string | null;
  assigneeName?: string | null;
  attachmentsCount?: number;
  skippedAttachmentsCount?: number;
  extractionSource?: 'llm' | 'heuristic' | null;
  threadSyncEnabled?: boolean;
  cancellation?: { revision: number; candidate: boolean } | undefined;
}): unknown[] {
  const fields: Array<{ type: 'mrkdwn'; text: string }> = [
    { type: 'mrkdwn', text: `*Type:*\n${input.isIncident ? 'Incident' : input.isBug ? 'Bug' : 'Issue'}` },
    { type: 'mrkdwn', text: `*Status:*\n${input.statusName}` },
    { type: 'mrkdwn', text: `*Priority:*\n${priorityLabel(input.priority)}` },
  ];
  if (input.parentIdentifier) {
    fields.push({ type: 'mrkdwn', text: `*Parent:*\n${input.parentIdentifier}` });
  }
  if (input.assigneeName) {
    fields.push({ type: 'mrkdwn', text: `*Assignee:*\n${input.assigneeName}` });
  }
  if (input.attachmentsCount && input.attachmentsCount > 0) {
    fields.push({
      type: 'mrkdwn',
      text: `*Attachments:*\n${input.attachmentsCount} synced`,
    });
  }

  const prioritySelectOptions = PRIORITY_OPTIONS.map((p) => ({
    text: { type: 'plain_text', text: `Priority: ${p.label}` },
    value: `${input.issueId}:${p.value}`,
  }));
  const currentPriorityOption = input.priority
    ? prioritySelectOptions.find((opt) => opt.value === `${input.issueId}:${input.priority}`)
    : undefined;

  const actionElements: unknown[] = [
    {
      type: 'static_select',
      action_id: 'involute_change_priority',
      placeholder: { type: 'plain_text', text: 'Change priority' },
      options: prioritySelectOptions,
      ...(currentPriorityOption ? { initial_option: currentPriorityOption } : {}),
    },
    {
      type: 'button',
      text: { type: 'plain_text', text: 'Open in Involute' },
      url: input.issueUrl,
      action_id: 'involute_open_issue',
    },
  ];
  if (input.cancellation) {
    actionElements.push({
      type: 'button',
      text: { type: 'plain_text', text: input.cancellation.candidate ? 'Decline' : 'Cancel' },
      style: 'danger',
      action_id: 'involute_cancel_linked_work',
      value: [input.issueId, input.cancellation.revision, input.cancellation.candidate ? 'decline' : 'cancel'].join(':'),
    });
  }

  const blocks: unknown[] = [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `${input.isBug ? '🐞' : '✅'} *<${input.issueUrl}|${input.identifier}>* · ${input.title}`,
      },
      fields,
    },
    {
      type: 'actions',
      elements: actionElements,
    },
  ];

  if (input.threadSyncEnabled) {
    const prefix =
      input.extractionSource === 'llm'
        ? '✨ Created with AI'
        : '🔗 Linked to thread';
    blocks.push({
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `${prefix} · Replies and files in this thread automatically sync to ${input.identifier}.`,
        },
      ],
    });
  }

  if (input.skippedAttachmentsCount && input.skippedAttachmentsCount > 0) {
    blocks.push({
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `⚠️ ${input.skippedAttachmentsCount} Slack file${input.skippedAttachmentsCount === 1 ? '' : 's'} could not be downloaded (check \`files:read\` scope).`,
        },
      ],
    });
  }

  return blocks;
}

export function buildMentionDraftBlocks(input: {
  draft: SlackWorkDraft;
  draftToken: string;
  attachmentsCount: number;
}): unknown[] {
  const fields: Array<{ type: 'mrkdwn'; text: string }> = [
    { type: 'mrkdwn', text: `*Type:*\n${input.draft.isBug ? 'Bug' : 'Issue'}` },
    { type: 'mrkdwn', text: `*Team:*\n${input.draft.teamKey}` },
    { type: 'mrkdwn', text: `*Priority:*\n${priorityLabel(input.draft.priority)}` },
  ];
  if (input.draft.parentIdentifier) {
    fields.push({ type: 'mrkdwn', text: `*Parent:*\n${input.draft.parentIdentifier}` });
  }
  if (input.draft.labelNames.length > 0) {
    fields.push({ type: 'mrkdwn', text: `*Labels:*\n${input.draft.labelNames.join(', ')}` });
  }
  if (input.attachmentsCount > 0) {
    fields.push({
      type: 'mrkdwn',
      text: `*Attachments:*\n${input.attachmentsCount} file${input.attachmentsCount === 1 ? '' : 's'}`,
    });
  }

  const descPreview = input.draft.description.trim();
  const clippedDesc = descPreview.length > 400 ? `${descPreview.slice(0, 397)}...` : descPreview;

  return [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Draft ${input.draft.isBug ? 'Bug' : 'Work Item'}:* ${input.draft.title}`,
      },
      fields,
    },
    ...(clippedDesc
      ? [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: clippedDesc,
            },
          },
        ]
      : []),
    {
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text:
            input.draft.source === 'llm'
              ? '✨ Extracted with AI · Review before creating in Involute'
              : '⚡ Quick draft · Review or edit fields before creating in Involute',
        },
      ],
    },
    {
      type: 'actions',
      elements: [
        {
          type: 'button',
          text: { type: 'plain_text', text: 'Confirm & Create' },
          style: 'primary',
          action_id: 'involute_draft_confirm',
          value: input.draftToken,
        },
        {
          type: 'button',
          text: { type: 'plain_text', text: 'Edit in Modal' },
          action_id: 'involute_draft_edit',
          value: input.draftToken,
        },
        {
          type: 'button',
          text: { type: 'plain_text', text: 'Cancel' },
          style: 'danger',
          action_id: 'involute_draft_cancel',
          value: 'cancel',
        },
      ],
    },
  ];
}
