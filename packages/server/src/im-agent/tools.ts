import type { LlmToolDefinition } from '../llm-settings.js';

export type ImAgentChannel = 'slack' | 'feishu' | 'dingtalk';

const CHANNEL_LABELS: Record<ImAgentChannel, string> = {
  slack: 'Slack',
  feishu: 'Feishu / Lark',
  dingtalk: 'DingTalk',
};

export const IM_AGENT_TOOLS: LlmToolDefinition[] = [
  {
    name: 'search_work',
    description:
      'Search Involute work items (projects, milestones, epics, issues, bugs, incidents) readable by the current user. Supports free-text keywords, IQL filters, commitmentStatus, repository, teamKey, state, and assignee.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional search keywords or identifier (e.g. "burndown", "INV-3837").',
        },
        iql: {
          type: 'string',
          description:
            'Optional IQL filter expression (e.g. "commitment:candidate priority:urgent", "state-type:REVIEW", "assignee:me").',
        },
        teamKey: { type: 'string', description: 'Optional team key filter (e.g. "INV").' },
        commitmentStatus: {
          type: 'string',
          enum: ['CANDIDATE', 'COMMITTED', 'REJECTED'],
          description: 'Optional commitment status filter.',
        },
        repository: {
          type: 'string',
          description: 'Optional repository filter (e.g. "fakechris/Involute").',
        },
        state: {
          type: 'string',
          description: 'Optional workflow state name or type filter (e.g. "In Review", "Ready", "STARTED").',
        },
        assignee: {
          type: 'string',
          description: 'Optional assignee name, email, or "me" / "unassigned".',
        },
        limit: { type: 'integer', description: 'Max results to return (1-15, default 8).' },
      },
    },
  },
  {
    name: 'get_work',
    description:
      'Read full details of a specific Involute work item by identifier (e.g. "INV-3890") or UUID: all 5 contract fields, commitBlockers, children, links, recent runs and evidence, active claim, attachments, and recent comments.',
    parameters: {
      type: 'object',
      properties: {
        identifier: { type: 'string', description: 'Work identifier (e.g. "INV-3890") or UUID.' },
      },
      required: ['identifier'],
    },
  },
  {
    name: 'list_attention',
    description:
      'List the current human user’s Needs you (/todo) queue: pending candidate commits, finished work awaiting review, pending contract amendments, and unanswered agent questions (needinfo / requests).',
    parameters: {
      type: 'object',
      properties: {
        teamKey: { type: 'string', description: 'Optional team key filter (e.g. "INV").' },
        kinds: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional filter of attention kinds (e.g. ["CANDIDATE_COMMIT", "REVIEW_WAIT", "CONTRACT_AMENDMENT", "AGENT_QUESTION"]).',
        },
        limit: { type: 'integer', description: 'Max items to return (1-20, default 12).' },
      },
    },
  },
  {
    name: 'list_catalog',
    description:
      'List team members, active agents, workflow states, cycles, and custom field definitions so you can accurately assign people, move states, or populate custom attributes.',
    parameters: {
      type: 'object',
      properties: {
        teamKey: { type: 'string', description: 'Optional team key (defaults to first readable team).' },
        kind: {
          type: 'string',
          enum: ['all', 'members', 'agents', 'states', 'cycles', 'fields'],
          description: 'Which catalog slice to inspect (default "all").',
        },
      },
    },
  },
  {
    name: 'get_metrics',
    description:
      'Read project progress and operational metrics: Ready claimable queue, milestone burndown, Bug SLA metrics, or Incident MTTR summary.',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['ready', 'burndown', 'bugs', 'incidents'],
          description: 'Metric view to query.',
        },
        teamKey: { type: 'string', description: 'Optional team key filter.' },
        repository: { type: 'string', description: 'Optional repository filter for ready queue.' },
        milestoneIdentifier: {
          type: 'string',
          description: 'Required when kind is "burndown": milestone identifier (e.g. "INV-100").',
        },
        from: { type: 'string', description: 'Optional YYYY-MM-DD start date for burndown.' },
        to: { type: 'string', description: 'Optional YYYY-MM-DD end date for burndown.' },
        timeZone: { type: 'string', description: 'Optional IANA timezone (default UTC).' },
        limit: { type: 'integer', description: 'Max items for ready queue (1-20, default 10).' },
      },
      required: ['kind'],
    },
  },
  {
    name: 'create_work',
    description:
      'Create a new Involute work item (Candidate ISSUE/MILESTONE/EPIC/DECISION/PROJECT, Bug, or Incident) and link the current conversation thread so follow-ups and screenshots sync. Always include clear acceptance criteria.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Concise, actionable title in the same language as the user (max 140 chars).',
        },
        description: {
          type: 'string',
          description: 'Clean Markdown summary preserving technical details, URLs, and conversation context.',
        },
        acceptance: {
          type: 'string',
          description: 'Clear, testable acceptance criteria ("done when ..."). Always provide this.',
        },
        outcome: { type: 'string', description: 'Optional expected outcome statement.' },
        scope: { type: 'string', description: 'Optional explicit delivery scope.' },
        constraints: { type: 'string', description: 'Optional non-goals or constraints.' },
        verification: { type: 'string', description: 'Optional verification commands or test plan.' },
        teamKey: { type: 'string', description: 'Target team key from allowedTeams.' },
        kind: {
          type: 'string',
          enum: ['ISSUE', 'MILESTONE', 'EPIC', 'DECISION', 'PROJECT'],
          description: 'Work item kind (default "ISSUE").',
        },
        isBug: { type: 'boolean', description: 'True if reporting a defect, crash, error, or regression.' },
        isIncident: { type: 'boolean', description: 'Only for an explicit incident declaration. Require parentIdentifier, impact in description and severity. The reporter leads the investigation.' },
        severity: {
          type: 'string',
          enum: ['SEV1', 'SEV2', 'SEV3'],
          description: 'Impact severity (required for incidents; optional for bugs).',
        },
        priority: { type: 'integer', description: '1=Urgent, 2=High, 3=Medium, 4=Low.' },
        stepsToReproduce: { type: 'string', description: 'Required when isBug is true.' },
        parentIdentifier: {
          type: 'string',
          description: 'Optional parent Project/Milestone/Epic identifier (e.g. "INV-79").',
        },
        assignee: { type: 'string', description: 'Optional assignee name, email, or "me".' },
        initialState: {
          type: 'string',
          enum: ['BACKLOG', 'UNSTARTED', 'STARTED', 'REVIEW'],
          description: 'Optional initial workflow state type.',
        },
        labelNames: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional labels from allowedLabels. Type labels (Bug, Feature, Improvement, Research, Incident) are mutually exclusive — pick AT MOST ONE.',
        },
        blockedBy: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional work identifiers that block this new item.',
        },
        blocks: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional work identifiers blocked by this new item.',
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_work',
    description:
      'Update fields on an existing Involute work item: title, description, all 5 contract fields, state, priority, assignee, labels, severity, kind, cycle, parent, or custom attributes. Closing work or deciding a review requires the person to act in Involute.',
    parameters: {
      type: 'object',
      properties: {
        identifier: { type: 'string', description: 'Work identifier (e.g. "INV-3890") or UUID.' },
        title: { type: 'string', description: 'Updated title.' },
        description: { type: 'string', description: 'Updated Markdown description.' },
        acceptance: { type: 'string', description: 'Updated acceptance criteria.' },
        outcome: { type: 'string', description: 'Updated outcome.' },
        scope: { type: 'string', description: 'Updated scope.' },
        constraints: { type: 'string', description: 'Updated constraints.' },
        verification: { type: 'string', description: 'Updated verification plan.' },
        priority: { type: 'integer', description: '1=Urgent, 2=High, 3=Medium, 4=Low.' },
        state: {
          type: 'string',
          description:
            'Target workflow state name or type (e.g. "Backlog", "Ready", "In Progress", "In Review", "Done", "Canceled").',
        },
        resolution: {
          type: 'string',
          description:
            'Required when moving to Canceled (e.g. "OBSOLETE", "WONT_FIX", "DUPLICATE", "CANNOT_REPRODUCE").',
        },
        reason: { type: 'string', description: 'Reason for state change / cancellation (recorded in audit).' },
        assignee: {
          type: 'string',
          description: 'Assignee name, email, "me", or "unassigned" to clear.',
        },
        labelNames: {
          type: 'array',
          items: { type: 'string' },
          description: 'Replace all labels with this list of label names.',
        },
        addLabels: {
          type: 'array',
          items: { type: 'string' },
          description: 'Add these label names while keeping existing labels.',
        },
        removeLabels: {
          type: 'array',
          items: { type: 'string' },
          description: 'Remove these label names from the item.',
        },
        severity: { type: 'string', enum: ['SEV1', 'SEV2', 'SEV3', ''], description: 'Severity or empty to clear.' },
        kind: {
          type: 'string',
          enum: ['ISSUE', 'MILESTONE', 'EPIC', 'DECISION', 'PROJECT'],
          description: 'Updated work kind.',
        },
        cycle: { type: 'string', description: 'Cycle name/ID, or "none" to clear.' },
        parentIdentifier: { type: 'string', description: 'New parent Project/Milestone/Epic identifier.' },
        attributes: {
          type: 'object',
          description: 'Partial custom field key-value updates (null clears a key).',
        },
      },
      required: ['identifier'],
    },
  },
  {
    name: 'add_comment',
    description: 'Open the issue for the person to write their own comment. This tool never posts on their behalf.',
    parameters: {
      type: 'object',
      properties: {
        identifier: { type: 'string', description: 'Work identifier (e.g. "INV-3890") or UUID.' },
      },
      required: ['identifier'],
    },
  },
  {
    name: 'manage_links',
    description:
      'Create or remove a typed work-graph dependency link between two work items (BLOCKS, RELATED_TO, DUPLICATE_OF, DERIVED_FROM, DISCOVERED_DURING). Use update_work(parentIdentifier) for parent placement.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['link', 'unlink'], description: 'Create or remove the link.' },
        fromIdentifier: { type: 'string', description: 'Source work identifier (for BLOCKS: the blocker).' },
        toIdentifier: { type: 'string', description: 'Target work identifier (for BLOCKS: the blocked item).' },
        type: {
          type: 'string',
          enum: ['BLOCKS', 'RELATED_TO', 'DUPLICATE_OF', 'DERIVED_FROM', 'DISCOVERED_DURING'],
          description: 'Directed relation type.',
        },
      },
      required: ['action', 'fromIdentifier', 'toIdentifier', 'type'],
    },
  },
  {
    name: 'decide_candidate',
    description: 'Open the candidate for the person to decide in Involute. Does not apply a decision.',
    parameters: {
      type: 'object',
      properties: {
        identifier: { type: 'string' },
        action: { type: 'string', enum: ['commit', 'reject', 'restore', 'uncommit'] },
      },
      required: ['identifier', 'action'],
    },
  },
  {
    name: 'review_work',
    description: 'Open the finished work for the person to accept or return in Involute.',
    parameters: { type: 'object', properties: { identifier: { type: 'string' } }, required: ['identifier'] },
  },
  {
    name: 'decide_amendment',
    description: 'Open the specific proposed contract change for the person to decide in Involute.',
    parameters: { type: 'object', properties: { amendmentId: { type: 'string' } }, required: ['amendmentId'] },
  },
  {
    name: 'answer_agent_request',
    description: 'Open the specific agent question for the person to answer in Involute.',
    parameters: { type: 'object', properties: { requestId: { type: 'string' } }, required: ['requestId'] },
  },
];

export function buildImAgentSystemPrompt(channel: ImAgentChannel): string {
  const channelLabel = CHANNEL_LABELS[channel];
  return [
    `You are Involute, an engineering work-graph assistant inside ${channelLabel} acting strictly with the current signed-in human user’s permissions.`,
    'Reply concisely in the same language as the user (Chinese if the user writes Chinese).',
    '',
    'Decision rules:',
    '- Ground answers in real data: when the user asks about status, progress, duplicates, pending approvals, metrics, or details, call `search_work`, `get_work`, `list_attention`, `list_catalog`, or `get_metrics` first. Do NOT create a work item when the user only asked a question.',
    '- Creating work: when the user wants to track a new feature, improvement, task, bug, milestone, or incident, call `create_work`. Always supply a clear, testable `acceptance` field (and `stepsToReproduce` for bugs; `severity` for incidents). You may call `search_work` first to avoid duplicates and pick the right `parentIdentifier`.',
    '- Linked thread context: if this conversation is already linked to an existing issue (`linkedIssue` in context), prefer `update_work`, `add_comment`, or lifecycle tools on that issue unless the user explicitly asks to create a separate new work item.',
    '- Human-decision safety guardrail: Decision tools return a link for the person. Never claim a decision has been applied or use another tool to make it. NEVER call `decide_candidate`, `review_work`, `decide_amendment`, or `update_work(state: "Canceled")` unless the user explicitly instructed that decision (e.g. "commit / 通过 / 审批提交", "accept / 验收通过", "return / 退回", "decline / 拒绝", "cancel / 取消"). When the user is only asking for status or discussing options, report findings and ask instead of deciding.',
    '- Self-correction: whenever any tool returns `{"ok": false, "error": "..."}` (or `commitBlockers`), read the error carefully, inspect missing fields or valid states/assignees via `list_catalog` / `get_work`, adjust arguments, and retry automatically. Only ask the user when real business intent or missing information cannot be inferred.',
    '- For an incident, ask for missing parent, impact or severity. Never invent them or substitute a bug or ordinary item. Do not set assignee.',
    '- Domain rules: Type labels (`Bug`, `Feature`, `Improvement`, `Research`, `Incident`) are mutually exclusive — pick AT MOST ONE (omit Type labels when `isBug: true` or `isIncident: true`).',
    '- After `create_work` succeeds, keep your final reply brief (1-2 sentences) because Involute will also display a structured work card.',
  ].join('\n');
}
