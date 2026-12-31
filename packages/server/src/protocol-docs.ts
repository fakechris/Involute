import { WORK_EVENT_TYPES } from './event-outbox.js';

// Shared, single-source protocol description served to agents through three
// surfaces: the MCP `protocol_get_guide` tool, `GET /llms.txt`, and
// `GET /llms-full.txt`. Keep it free of deployment-specific secrets.
export function buildProtocolGuide(baseUrl = ''): string {
  return `# Involute work protocol

Involute is an agent-native project-state and work-graph kernel. Agents are the
primary entrypoint; the web board is an observation and governance surface.

## Kernel rules

1. Search before creating work. Duplicates are noise.
2. Fuzzy discoveries enter as candidates (\`work_propose\`), never as committed work.
3. Committed work is created by a human (\`work_commit\`) or authorized batch delegation (\`pnpm candidates:batch-commit\`). Agents never unilaterally commit. In a team or project at autonomy L1 or higher (docs/autonomy-policy.md, INV-1491) the Autonomy Gate service actor may commit a qualifying bug / improvement candidate or accept a verification-only amendment the moment you propose it; read the result's commitmentStatus rather than assuming. The decision reaches the proposer: it appears in \`agent_inbox\` \`notifications\` (\`work.committed\`, \`work.rejected\` with the reason and its resolution (INV-1118), \`work.uncommitted\`, review outcomes, and \`delivery.approved\` / \`delivery.declined\` for a delivery authorization — start on \`delivery.approved\`) — read it there, or read \`commitmentStatus\`, before telling anyone a candidate is still waiting (INV-968). A long-running agent need not poll: a webhook created with \`agent: <your handle>\` (Ops page or \`webhookCreate\`) is your push channel and delivers exactly those inbox events, plus dispatches addressed to you (INV-992).
4. Claim before executing (\`work_claim\`); report attempts with \`run_report\`. On committed work, \`work_update\` refuses direct agent state transitions to \`STARTED\` (use \`work_claim\`) or \`REVIEW\` (use \`run_report(status: 'completed')\`, except Type: Incident with \`resolved_at\`) (INV-3509). On a code-repository \`ISSUE\` (non-research, non-incident, non-scheduled), completing a run requires \`commit_sha\` (the full 40-character SHA from \`git rev-parse HEAD\`) or \`no_commit_reason\` explaining why no code commit was produced; \`pr_number\` stays optional for local/direct-push repos and is recommended when a PR/MR exists. The claim response issues \`suggested_branch\` — use it verbatim as your git branch name. Never invent branch names containing issue identifiers: a harness-issued name is the only reference the traceability guard trusts unconditionally.
5. Run complete is not work accepted. Self-reported PR/test summaries and URLs are unverified and require human review; they cannot trigger auto-accept. GitHub merge also stops at Review. Server verification is shadow-only, including CLEAR observations; only human review accepts work.
6. Do not file local TODOs as work. If it is not worth a contract, keep it local.
7. Ready project selectors accept a Work Graph PROJECT UUID/identifier or a legacy Project UUID. A PROJECT with a repository shares the repository query scope; a PROJECT without one uses its CONTAINS/parentId subtree. Ambiguous repository declarations or conflicting selectors fail. Ready stays all-kind unless explicitly filtered (e.g. kind:ISSUE).
8. Pass \`expected_revision\` on updates; conflicts mean someone moved first — re-read.
9. Every production code modification MUST be bound to an Involute work item (INV-xxx). Unlinked PRs are blocked by CI offline lint and synchronized via GitHub Webhooks.
10. A change that makes something a person's job (a rule refusing agents, a mutation, a notification sent to people) ships with the web screen where a person does it, registered in \`packages/server/src/human-surface.ts\`. A field agents can write through MCP must be writable through GraphQL too. \`human-surface.test.ts\` and \`mcp-graphql-parity.test.ts\` fail otherwise (INV-795).

## Status is read, not remembered (INV-1246)

Work state changes asynchronously without telling you: a person may commit, decline, uncommit, accept, return, or amend work at any time in the Web UI or CLI. Never state an item's status (\`CANDIDATE\` vs \`COMMITTED\` vs \`REJECTED\`, workflow state, or review outcome) from session memory — even for items you proposed earlier in the same conversation.

1. **Read before starting and before reporting.** At the start of a work turn, and before telling anyone whether a candidate or issue is still waiting, committed, in review, or done, call \`agent_inbox\` (or read \`commitmentStatus\` and \`state\` via \`work_get_context\` / \`work_search\`).
2. **Clear handled notifications.** After acting on or reporting decisions from \`agent_inbox.notifications\`, pass their IDs in \`agent_inbox(ack: [...])\` so your inbox reflects only unhandled decisions.
3. **Piggybacked \`unread_decisions\` envelope (INV-1245).** When the caller has unread notifications (\`readAt IS NULL\`), every non-\`agent_inbox\` MCP tool response on \`/mcp\` automatically carries a top-level \`unread_decisions\` summary (\`{ count, latest: [{ identifier, identifiers, count, type, at }], hint }\`; omitted when \`count === 0\` or on \`/mcp/readonly\`). **\`latest\` holds up to 3 groups, a person's decisions first (INV-2341)**: committed / declined / uncommitted / accepted / returned, amendment and delivery decisions come before information such as \`work.claim_expired\`, and one group is one kind arriving within ten minutes, naming every item (\`identifiers\`, at most 20) — six items committed in one sitting are one group of six. **\`count\` is your unread notifications on work you can read**; a \`work.committed\` or \`work.claim_expired\` stops counting by itself (marked read) once you have claimed or run that work since, or it has reached Review, Done or Canceled. This summary is a reminder only and does **not** mark notifications read — \`agent_inbox\` and \`commitmentStatus\` remain the source of truth, and handled notifications are cleared via \`agent_inbox(ack: [...])\`, or, to drop an old backlog at once, \`agent_inbox(ack_before: '<ISO time>')\` marks read everything up to that time — rows not on the page you read included (only that project's when \`repository\` is given). **Scheduled rounds (INV-1582):** a person can put a schedule on committed work (five cron fields, a time zone, the agent that runs it; the Schedule panel on the issue page). When a round is due the agent gets a \`work.scheduled_run\` notification in \`agent_inbox\` (and on its push channel) with \`payload.round\`; it claims the item, does the round and reports it with \`run_report(status: 'completed', schedule_round: <round>)\`, which records the run and leaves the work's state alone. Rounds that fire with no run count as missed; three in a row wait for the owner in Needs you. **A delegation carries a hand-off card (INV-1583):** \`agent_request(action: 'delegate')\` takes \`base_commit\`, \`inputs\`, \`allowed_actions\` (read / edit / push / pr / merge / release) and \`acceptance\` beside \`body\`; the delegate reads it in \`agent_inbox.requests[].handoff\`. A run report that goes beyond \`allowed_actions\` (a commit SHA without push, a PR number without pr) is accepted but noted on the request as \`exceededActions\` and answered with a \`warning\`. **One identity, several projects (INV-1545):** agent tokens are issued per kind of agent, so the same identity may work in several projects at once. Read your own project's inbox with \`agent_inbox(repository: 'owner/name' | alias | PROJECT item)\` and ack only what you handled there; leave other projects' notifications for the sessions that own them. A tool call about one project's work carries \`unread_decisions\` for that project, with \`repository\` and the unread \`total\` across all.
4. **2026-10-16 counterexample (why memory fails).** An agent proposed 19 candidates (including a batch of 9 items) in one session. The human operator silently committed them in three batches (at \`01:43\`, \`06:54\`, and \`09:32\` UTC), producing 19 \`work.committed\` notifications in \`agent_inbox\`. Although the agent invoked more than a dozen Involute tools (\`work_file_bug\`, \`work_claim\`, \`run_report\`, \`evidence\`, \`work_comment\`) during that window, it never read \`agent_inbox\` or re-checked \`commitmentStatus\`, and later told the human from memory that all 9 already-\`COMMITTED\` items were "still waiting for your decision."

## Discovering actions

Call \`work_catalog(kind: "capabilities")\` before planning a workflow. Its
\`actionCatalogVersion: 1\` describes each GraphQL mutation, its MCP counterpart
or explicit exemption, web control, input schema, field mappings, prerequisite
reads, permission boundary, concurrency checks, receipt and recovery path.
The tool availability flags describe this credential and endpoint; they do not
pre-authorize a particular work item. Re-read context and pass its current revision.
Candidate approval and final acceptance stay explicit human gates. Administrative
and personal controls have stated exemptions rather than an implied agent tool.
Use the existing MCP initialization and \`tools/list\` discovery after reconnecting;
the action catalog version is not a replacement for transport protocol negotiation.

## Binding and version diagnostics

Call \`protocol_get_guide(project_id, repository)\` for its machine-readable
\`protocol\` object: schema/work/MCP versions, build SHA, endpoint origin,
canonical project binding and credential scopes. Missing/unknown versions or build
identity are unknown, not success. Run \`involute doctor --project INV-79 --json\`
for versioned checks and remediation (exit 0 passed, 2 config/compatibility, 3 unavailable).
\`work_commit.state_id\` is a workflow state UUID from \`work_catalog(kind: states)\`,
not a state enum. Revision conflicts return a readable \`currentRevision\`; re-read
and reconcile, never blindly retry with the new revision.

## Execution leases (INV-943)

A work claim returns a secret \`claim_token\` and an execution label. Keep the token in execution secret state, never in logs, comments, receipts or Git. Pass it to renew a claim, report a run, attach evidence, release your own claim with \`work_claim(action: 'release')\`, or correct your own unaccepted evidence with \`evidence(action: 'retract')\`. Both corrections require a reason and preserve history. Actor identity alone cannot authorize a second session. Lease expiry requires a fresh claim; the new claim invalidates old execution writes. Completing a run releases the lease but permits evidence attachment until a subsequent claim supersedes it. A person can force-release from the Claim panel. Existing pre-token leases must expire or be released; their tokens cannot be recovered from context.

## Work-graph norm v1 (INV-718)

1. **Placement.** Every committed item except a PROJECT has exactly one parent; \`work_commit\` refuses otherwise. Legal CONTAINS: PROJECT → MILESTONE / DECISION / EPIC / ISSUE ("No milestone"), MILESTONE → EPIC / ISSUE, EPIC → ISSUE, ISSUE → ISSUE. Pass \`parent_id\`; DISCOVERED_DURING / DERIVED_FROM proposals without it inherit the related item's nearest legal same-repository ancestor. An agent proposal with neither, or under rejected work, is refused at \`work_propose\` (INV-2193) — commit would refuse it later. So is one missing a required field: pass it in \`attributes\`.
2. **Relations.** Mentions of other work (\`INV-123\` or a project alias prefix) become RELATED_TO automatically. Dependencies the source material states must be BLOCKS (\`blocked_by\` / \`blocks\` on \`work_propose\`, or \`work_link\`). Never invent dependencies or structure.
3. **Preview before bulk.** Before proposing several related items, lay out the whole tree (parents, blockers) and check it; if the source is ambiguous, propose an outline for review instead of guessing.
4. **Research (Type: Research, INV-912).** Research / competitive analysis is an ISSUE labelled \`research\` (\`labels: ['research']\`) — the fourth Type beside Bug / Feature / Improvement; its body stays in \`research/\`. Its deliverable is the item itself, so it is the one kind of work an agent may close: propose it with \`initial_state: 'DONE'\` and it lands in Done when a person commits it, or move a committed research ISSUE to Done with \`work_update(state: 'DONE')\` — refused if it is not committed, not an ISSUE, claimed by another actor, or lacks the three-section description. Agents never set CANCELED, and everything else still stops at In Review. An overturned DECISION is marked with \`work_update(superseded_by: 'INV-<new decision>')\` (INV-1498); a person then cancels it with the reason prefilled. Field values (INV-1503): a team may define extra fields per Kind × Type; list them with \`work_catalog(kind: 'fields', team_id)\` or read \`field_definitions\` in \`work_get_context\`, and write \`attributes: { key: value }\` on work_propose / work_file_bug / work_update (not contract fields, so allowed on committed work); required ones must be set before work is committed. Actionable points are ISSUEs and "won't do" conclusions DECISIONs, each DERIVED_FROM the research item. Before research reaches Review, its downstream is proposed or it states "no actionable points"; otherwise \`run_report(completed)\` warns and \`workHygiene\` lists it. **Attachments are checked (INV-1128, INV-1273):** attach the report to the research item with \`work_attach_file(work_id, filename, content, encoding: 'utf-8', mode?: 'create' | 'overwrite' | 'append' | 'delete', attachment_id?)\` (or upload a local disk file directly via \`involute work attach-file <id> <path>\` so you do not have to read or Base64-encode it through LLM tokens). Acceptance and bug images are attachments too: a \`/uploads/…\` URL in the description or a comment is claimed onto the work, and an image on S3, Aliyun OSS, Qiniu or a host in INVOLUTE_IMAGE_HOSTS is an https URL in the body or \`evidence(kind: 'screenshot', url)\`. The page renders those addresses; the server does not fetch them. A private object without a signature does not load, and a presigned URL stops loading when it expires. Completing its run or moving it to Done with no file attached returns a \`warning\` (never a refusal) and \`workHygiene\` lists it under "Research without an attachment" until a file is attached.
5. **Bugs (Bug route v1, INV-748).** A bug is an ISSUE with the Type label \`Bug\` (\`labels: ['bug']\`, any casing). Type is one of Bug / Feature / Improvement / Research / Incident, at most one per item; a second Type is refused. An agent filing a bug (found itself or told by a person) must pass \`labels: ['bug']\`, \`priority\` (1–4) and \`steps_to_reproduce\`, plus a parent (\`parent_id\` or inherited): it is committed directly (decision INV-787) and **does not go to Candidates**. Missing any of those, the proposal is refused. Fixed on the spot: add \`initial_state: 'REVIEW'\` together with \`commit_sha\`, \`pr_number\` or \`evidence_url\` (and a \`summary\`); the server records the completed run and attaches the evidence, so the reviewer sees the fix (INV-997). Review filings without evidence are refused. Humans report through Report bug, which places the bug in its project or sends it to triage. Have a picture of the bug? Put it where a person will see it: \`![](https://…)\` in the description for S3, Aliyun OSS, Qiniu or a host in \`INVOLUTE_IMAGE_HOSTS\` (a presigned URL is fine), or \`work_attach_file\` the png/jpeg/gif/webp and then \`![](/uploads/…)\` in the description or a comment. The page renders those; the server does not fetch them. Do not leave the screenshot only on your machine. Zero-bug (INV-750): a bug is committed with a priority — its SLA, Urgent 24h / High 48h / otherwise 7 days, paused in Review — or declined with a reason; it never goes to the backlog. Pass \`priority\` to \`work_commit\` for bugs. Severity (INV-1115) is separate and optional: \`severity\` SEV1 Critical / SEV2 Major / SEV3 Minor describes the impact you see on \`work_propose\`, \`work_file_bug\` and \`work_update\` (null clears it); unsure, pick the higher one. It never changes the SLA — priority does. Reproducibility (INV-1122) is optional too: \`reproducibility\` ALWAYS / SOMETIMES / ONCE on the same tools; a SOMETIMES or ONCE bug is never auto-accepted — green CI cannot prove an intermittent bug gone — so a person accepts it. Found-in (INV-1121): \`found_in_sha\` is the deploy SHA (7–40 hex) the bug was seen in — the running build is \`protocol.buildSha\`; there are no version numbers (decision INV-1130). Never pass a fix SHA: it is derived from the merged PR GitHub reports, and /bugs lists the bugs fixed between two deploy SHAs.
6. **Incidents (Type: Incident, INV-1123).** An incident — something happening or that happened and hurt users or the service — is an ISSUE with the Type label \`Incident\`. Declare it with \`work_propose\` and \`labels: ['incident']\` (any casing): \`severity\` (SEV1–SEV3) and an impact statement in \`description\` are required, plus a parent (\`parent_id\` or inherited). Like a bug it is committed directly and does not go to Candidates, but it starts In Progress (investigating); the person who owns you is the Incident Lead, and the team's people get \`incident.declared\`. Missing any of those, the declaration is refused. Not an incident, just broken? File a bug. Humans declare from the board with Report incident. Impact timestamps (INV-1125): \`impact_started_at\`, \`detected_at\` (default: when declared), \`mitigated_at\` (optional; metrics use \`resolved_at\` when absent) and \`resolved_at\`, on \`work_propose\` and \`work_update\`, incidents only, kept in order (impact started first; mitigated and detected no later than resolved). Set \`resolved_at\` before moving it to REVIEW or completing its run — otherwise refused. **Closing (INV-1126):** an incident reaches Done only with follow-ups \`DERIVED_FROM\` it or "无可执行点" in its description, and a SEV1/SEV2 incident only with its postmortem attached. The postmortem has six sections — 摘要 / 影响 / 时间线（自动：影响时间戳 + 标星条目）/ 促成因素（多个，不追单一根因）/ 教训 / follow-ups (docs/postmortem.md); draft it with \`work_timeline(action: 'postmortem_draft', work_id)\`, complete the TODOs and attach it with \`work_attach_file\`. When every follow-up is committed you get \`incident.closable\`. **Metrics (INV-1129):** \`work_catalog(kind: 'incident_summary')\` returns the /incidents numbers — open/resolved by severity and project, MTTR and MTTM as plain averages with sample counts, follow-up completion and overdue counts; declined and duplicate incidents are not counted.

## Three-Layer Defense Pyramid (三层防御金字塔)

1. **Layer 1: Deterministic Engine Guardrail (Branch-First Convention & CI Offline Lint)**
   - Zero-touch local developer environment: local git commits are completely non-blocking and work offline.
   - Work branch naming convention (e.g. \`feat/INV-xxx-slug\`) or PR title linkage (e.g. \`feat: [INV-xxx] description\`).
   - PR gate enforced purely offline in CI via \`scripts/ci-pr-lint.sh\`; asynchronous GitHub Webhooks reconcile status to Involute kernel.
2. **Layer 2: Defensive Contract / Schema Layer (Explicit \`parent_id\`)**
   - When proposing hierarchical work, supply \`parent_id\` directly in \`work_propose\`.
   - Eliminates relationship inversion bugs and guarantees top-down \`CONTAINS\` linking.
3. **Layer 3: Cognitive Reflex (Unplanned Work & Hotfix Protocol)**
   - When modifying code outside the currently claimed task (e.g. bugfix / shared lib fix):
     1. Momentum First: Implement fix locally and verify with tests.
     2. Automatic Closure: Run \`pnpm hotfix:reflex --title "Fix description" --parent <INV-xxx>\` or propose candidate linked with \`DISCOVERED_DURING\`.
     3. Mandatory structured Chinese description.
     4. Reporting accountability: notify user with the created identifier.

## First-Time Onboarding Blueprint (首次接入黄金规范)

1. **Strict 3-Tier Hierarchy**: Root \`kind: 'PROJECT'\` (<owner/repo>) -> Mid-tier \`kind: 'MILESTONE'\` -> Leaf-tier \`kind: 'ISSUE'\`.
2. **Mandatory Rich Structured Chinese Descriptions**:
   Every proposal MUST contain:
   - \`### 1. 目标与架构定位\`: System role, rationale.
   - \`### 2. 核心功能与交付范围\`: Specific modules, UI components, APIs.
   - \`### 3. 验收标准与验证方案\`: Concrete vitest/jest commands, exit 0 criteria.
3. **Codebase Reality Alignment & Candidate Initial State (现状与代码真实进度对齐)**:
   - Pass \`initial_state: 'REVIEW' | 'STARTED' | 'UNSTARTED' | 'BACKLOG'\` when calling \`work_propose\`.
   - Historical working features passing tests must be proposed with \`initial_state: 'REVIEW'\` so they advance directly to **\`In Review\`** upon human commitment.
   - Active in-progress work uses \`initial_state: 'STARTED'\` (**\`In Progress\`**).
   - Truly unstarted work committed for the immediate active cycle uses \`initial_state: 'UNSTARTED'\` (**\`Ready\`**).
   - Future roadmap items, subsequent milestones (M2+), tech debt, or unscheduled tasks use \`initial_state: 'BACKLOG'\` (**\`Backlog\`**).
   - Candidates can NEVER be proposed with \`CANCELED\`, nor with \`COMPLETED\` (\`Done\`) unless they are a research ISSUE (Type: Research, INV-912), which lands in Done when a person commits it; all other work stops at In Review.

## Endpoints

- \`POST ${baseUrl}/mcp\` — read-write MCP (JSON-RPC, protocol 2025-03-26)
- \`POST ${baseUrl}/mcp/readonly\` — read-only MCP (search, context, ready work)
- \`GET ${baseUrl}/health\` — process liveness
- \`GET ${baseUrl}/llms.txt\` — this index; \`GET ${baseUrl}/llms-full.txt\` — full text
- \`GET ${baseUrl}/docs/api.md\` — full HTTP and GraphQL API reference

## Authentication

| Mode | Where | Credential |
|---|---|---|
| Browser session | web UI, \`/graphql\` | Google OAuth + session cookie |
| Agent token | \`/mcp*\` only | \`inv_agent_...\` token, sha256-hashed at rest, scoped |
| Trusted bearer | CLI/dev flows, all surfaces | shared \`AUTH_TOKEN\`, full access |
| Viewer assertion | CLI/dev impersonation | HMAC-signed short-lived assertion |

Agent credentials carry scopes. Scope enforcement happens on MCP tools:

| Scope | Unlocks |
|---|---|
| \`read\` | \`work_catalog\`, \`work_search\`, \`work_get_context\` (with \`section\` for one paginated section), \`work_list_ready\`, \`work_timeline\` (the issue timeline, INV-1116), \`agent_inbox\`, \`protocol_get_guide\` (always granted) |
| \`propose\` | \`work_propose\`, \`work_file_bug\`, \`work_propose_amendment\`, \`work_timeline\` (action \`star\` / \`unstar\` a key event) |
| \`update\` | \`work_update\`, \`work_comment\` |
| \`link\` | \`work_relate\` (action \`link\` / \`unlink\`) |
| \`claim\` | \`work_claim\` (action \`claim\` / \`release\`) |
| \`report\` | \`run_report\`, \`evidence\` (action \`attach\` / \`retract\`) |

Tools are grouped (INV-1046): a pair or family is one tool with an \`action\` argument — \`work_relate\`, \`work_view\`, \`work_timeline\`, \`work_claim\`, \`evidence\`, \`agent_request\`, \`delivery\`, \`executor\`. Where a default is named, the old call shape still works (\`work_claim(id)\` claims). The old names (\`work_link\`, \`evidence_attach\`, \`work_claim_release\`, \`agent_request_claim\`, \`work_executor_update\`, …) stay callable for one version and answer with a \`deprecated\` note; \`notification_mark_read\` became \`agent_inbox(ack: [...])\` and \`work_read_page\` became \`work_get_context(id, section, after)\`. \`tools/list\` is cut to what the credential can run: an agent never sees \`work_commit\` / \`work_uncommit\`, which are gated on actor kind (humans only), not tokens.

## Four state machines (do not collapse them)

| Machine | Meaning |
|---|---|
| \`commitmentStatus\` | candidate / committed / rejected |
| Workflow state | Backlog-group → Ready-group → Started-group → Review-group → Done/Canceled |
| Claim + Run | who is executing this attempt and whether the attempt finished |
| Local \`task_plan.md\` | agent working memory; never stored as Involute work |

Workflow states are team-specific rows grouped by a closed enum
(\`BACKLOG / UNSTARTED / STARTED / REVIEW / COMPLETED / CANCELED\`). Refer to
states by name or group, never by row id.

## Work graph

Work nodes carry a delivery contract (\`outcome\`, \`scope\`, \`constraints\`,
\`acceptance\`, \`verification\`) and typed links:

- \`CONTAINS\` — PROJECT → MILESTONE/DECISION/EPIC/ISSUE, MILESTONE → EPIC/ISSUE, EPIC → ISSUE, ISSUE → ISSUE (sub-issues); both endpoints require matching explicit repositories. Every committed item except a PROJECT needs exactly one parent: commit is refused without one. Proposals linked DISCOVERED_DURING/DERIVED_FROM without parent_id inherit the related item's nearest legal ancestor. A second parent is rejected; use a revision-checked parent update to move work.
- \`BLOCKS\` — dependency; ready work has no incoming \`BLOCKS\` from unresolved work. When the source material says an item depends on / must come after another, record it: \`work_propose\` accepts \`blocked_by\` / \`blocks\`, or use \`work_link\`. Do not invent dependencies. \`work_commit\` warns when text reads like a dependency but no BLOCKS exists.
- Mentioning another item (\`INV-123\`, or a project alias prefix) in a description, contract field or comment records a \`RELATED_TO\` link automatically, unless the two are already linked; removing the mention keeps the link.
- \`DERIVED_FROM\`, \`DISCOVERED_DURING\`, \`RELATED_TO\`, \`DUPLICATE_OF\`
- \`DUPLICATE_OF\` (A → B, INV-1124) — when a person links it, an open A is closed (a candidate declined, committed work Canceled) with resolution \`duplicate\`; when an agent links it, A stays open and its owner is notified to decline it, because agents never close work. Both items get a note, and A's reporter is notified of B's later state changes. Removing the link does not reopen A.
- \`REGRESSED_BY\` (A → B, INV-1120) — B introduced the regression A reports or fixes. IQL \`link:regressed_by:INV-5\` lists what INV-5 regressed; \`link:regressed_by:none\` lists work with no regression source. Moving work from Done or Canceled back to an open state is a reopen: it is recorded and counted (\`reopenCount\`), and \`bugSummary.metrics\` reports the reopen rate and how many Auto-Accept Gate acceptances were reopened.

## MCP tools

Read-only:
- \`work_search\` — search through the same keyword, segmentation, full-text and semantic ranking as the UI. Pass \`paginate: true\` for \`{nodes, pageInfo}\`; repeat the same query/filter with \`after: pageInfo.endCursor\` while \`hasNextPage\`. Without pagination the legacy array is preserved. Pages are live, exclude previously returned IDs, recheck access, and expire after one hour. Semantic recall remains bounded by the shared search policy.
- \`work_get_context\` — load the contract bundle, ancestors, blockers and active claim. The \`pages\` object provides continuation for children, typed links, comments, audits, runs, evidence, verifications, reviews and amendments; use \`work_get_context(id, section, after)\` until exhausted.
- \`work_list_ready\` — list committed, unblocked, unclaimed work in urgency order; continue with \`after: pageInfo.endCursor\`.
- \`work_catalog\` — page visible teams, states, labels, actors and cycles. Use kind \`capabilities\` for credential scopes and actor restrictions; each mutation still checks current work access and lifecycle.
- \`protocol_get_guide\` — fetch this document verbatim.

Write:
- \`work_propose\` — create candidate work; \`decision_notice\` says where the person's decision will arrive. Pass \`parent_id\` to nest under project/milestone. Pass \`initial_state: 'REVIEW' | 'STARTED' | 'UNSTARTED' | 'BACKLOG'\` to direct-route upon human commitment. Pass \`priority\` (0–4) to suggest one; the person who commits may change it. \`acceptance\` is required (INV-1449): committing refuses blank acceptance and agents cannot add it after commit, so an acceptance-less candidate would block the batch commit — draw it from section 3 (验收标准与验证方案) of the description. Type: Bug via \`labels: ['bug']\` is committed directly and never enters Candidates; it requires \`priority\` (SLA), \`steps_to_reproduce\`, and a parent.
- \`work_file_bug\` — file a Type: Bug. Required: \`priority\` (1–4, sets the SLA) and \`steps_to_reproduce\`. Committed directly; missing parent/priority/steps is refused. Prefer this over \`work_propose\` for bugs. Have a picture? Put \`![](https://…)\` in the description (S3, Aliyun OSS, Qiniu, or a host in \`INVOLUTE_IMAGE_HOSTS\`; a presigned URL is fine), or after filing call \`work_attach_file\` and add \`![](/uploads/…)\` with \`work_update\` or \`work_comment\`. The page renders those; the server does not fetch them. Do not leave the screenshot only on your machine.
- \`work_update\` — update fields with \`expected_revision\`. Omitted fields remain unchanged; nullable fields accept null to clear. \`label_ids\` replaces the set (empty clears); kind, cycle_id and alias use the same validation as the editor. On committed work agents cannot change the contract (acceptance, scope, verification, outcome, constraints).
- \`work_comment\` — append as the authenticated actor; optional parent_comment_id replies to a comment. Supply idempotency_key for safe retries (same key with different content is refused).
- \`work_propose_amendment\` — propose a change to a committed contract: the fields, their new values and a reason. A person accepts it (applied as their own edit) or rejects it with a note on the issue page; the decision arrives in \`agent_inbox\` (\`contract.amendment_accepted\` / \`contract.amendment_rejected\`) and shows in \`work_get_context\` (\`contractAmendments\`). Use this instead of asking a person to retype a fix.
- \`work_relate\` — \`action: 'link'\` creates a typed work link; \`action: 'unlink'\` removes a directed non-CONTAINS relation by from_id, to_id and type (write access to both endpoints). Unlink before replacing a reversed BLOCKS edge.
- Move existing work with \`work_update(parent_id, expected_revision)\`; identifiers and UUIDs are accepted. Graph hierarchy, repository, team and cycle constraints still apply.
- \`work_claim\` — atomically claim committed work for the current agent actor; \`action: 'release'\` yields your own lease with a reason. The lease is 2 hours unless \`lease_seconds\` says otherwise; claim long work for as long as it needs and renew with the same \`claim_token\`. Back after your lease lapsed (a sleeping machine, a model quota): claim again — within 72 hours, if nobody else took the work and its contract is unchanged, your run reopens under the new token and the result carries \`resumed_run\` (INV-2333).
- \`run_report\` — report run status (queued / running / blocked / completed). Completed moves to In Review. A completed report says what it leaves behind (INV-1231): \`followups: { work_ids: [...] }\` — work it led to, proposed or filed first, each then linked DISCOVERED_DURING to the item — or \`followups: { none_reason: '...' }\`. Without it a completed report is accepted with a \`warning\` until 2026-11-17 and refused after. Work outlived its claim while a pull request moved it to In Review (INV-1704)? File the completed run anyway, without \`claim_token\`: the agent whose claim on it expired in the last 72 hours may, while nobody else holds it; the work stays In Review and the audit records the run as late. A pull request opened before anyone claimed the work moved it to In Review (INV-2348)? \`work_claim\` it there — allowed while the PR put it in Review and no run on it has completed; it stays In Review and the audit says why — then report the completed run with that \`claim_token\`. Do not move it back to In Progress to claim it again. Code work also says what was delivered (INV-1673): pass \`commit_sha\` and \`pr_number\` — the full SHA \`git rev-parse HEAD\` printed after pushing, never typed or completed by hand; the server looks it up in the repository and refuses one GitHub says is not there, or records it with a \`warning\` when it cannot check (INV-2334) — and attach links to outside systems — a Sentry issue, a dashboard — with \`evidence(action: 'attach')\`; the issue page lists them under Commits & links. A completed run on code work with none of these gets a \`warning\`, and /hygiene lists such work in Review.
- \`work_attach_file(action: "read", work_id)\` lists work and comment files. On /mcp/readonly use \`work_read_file(work_id)\`. Pass \`attachment_id\` to get UTF-8 content, an inline image up to 2 MiB, or Base64 bytes. For downloads request \`format: "base64"\`, decode each chunk separately and pass \`next_offset\` as the next byte offset until null. Restart if the file hash changes.
- \`work_attach_file\` — put a private file on the work: a research report, a bug screenshot, or an acceptance screenshot. Markdown may be plain UTF-8; a local file should go through \`involute work attach-file <id> <path>\` instead of Base64 through the model. Returns \`/uploads/…\`. Images already on S3, Aliyun OSS or Qiniu do not need an upload — paste that https URL.
- \`evidence\` — \`action: 'attach'\` (default) adds a PR, test, log, artifact, or screenshot URL to a run; \`action: 'retract'\` withdraws your own unaccepted evidence with a reason. For a picture a person should see, use \`kind: 'screenshot'\`. The url is the \`/uploads/…\` from \`work_attach_file\`, or an https image on S3, Aliyun OSS, Qiniu or \`INVOLUTE_IMAGE_HOSTS\` (presigned query is fine). The page renders it; the server does not fetch it. A picture is not required for every completion, and code delivery still names \`commit_sha\` and \`pr_number\`.
- \`agent_request\` — \`action: 'claim'\` leases a request from \`agent_inbox\`, \`action: 'answer'\` replies. \`action: 'needinfo'\` (work_id, target_id, question) asks a named person for information — e.g. the bug reporter; it waits in their Needs you, clears when they answer or comment on the work, tells you in \`agent_inbox\` (\`needinfo.answered\`) and pauses the bug SLA while it waits on the reporter (INV-1119). \`action: 'withdraw'\` takes it back. A needinfo addressed to you shows \`need_info: true\` in \`agent_inbox\`: a comment of yours on the work answers it.
- \`delivery\` / \`executor\` — delivery packages and the external executor protocol, each with \`action: 'context'\` (default, read) and the write actions (\`propose\`, \`execution_create\`; \`update\`).

Human-only (delegated CLI or Web UI):
- \`work_commit\` / \`pnpm candidates:batch-commit\`
- \`work_reject\`
- \`work_review\`
- accepting or rejecting a contract amendment (issue page or work page, Contract section)

Call \`protocol_get_guide\` on the MCP endpoint to fetch this document verbatim.

## First-Time Onboarding Blueprint (首次接入黄金规范)

When connecting a repository to Involute for the first time:
1. **Strict 3-Tier Hierarchy (严谨三层拓扑)**:
   - Root: One \`kind: 'PROJECT'\` matching \`<owner/repo>\`.
   - Mid-tier: Delivery phases as \`kind: 'MILESTONE'\` linked via \`CONTAINS\`.
   - Leaf-tier: Independently acceptable units as \`kind: 'ISSUE'\` linked to milestone via \`CONTAINS\` (pass \`parent_id: <MILESTONE_ID>\`). No orphan issues.
2. **Mandatory Rich Structured Chinese Descriptions (强制提供结构化中文详细描述)**:
   - Absolute prohibition: \`description: null\`, empty text, or brief links like \`ref docs/foo.md\`.
   - Every proposal MUST structure \`description\` with:
     - \`### 1. 目标与架构定位\`
     - \`### 2. 核心功能与交付范围\`
     - \`### 3. 验收标准与验证方案\`
   - Title MUST NOT contain \`[已交付]\` or \`[待办]\` status tags.
3. **Codebase Reality Alignment (现状与代码真实进度对齐)**:
   - **Direct State Assignment via \`initial_state\`**:
     - For historical features already implemented and passing tests: pass \`initial_state: 'REVIEW'\` during \`work_propose\`. Upon human commitment, they land directly in **In Review**.
     - For in-flight tasks, pass \`initial_state: 'STARTED'\` (**In Progress**).
     - For genuinely unstarted work in the immediate active cycle: pass \`initial_state: 'UNSTARTED'\` (**Ready**).
     - For future milestones (M2+), technical debt, or unscheduled tasks: pass \`initial_state: 'BACKLOG'\` (**Backlog**).
     - Never propose \`COMPLETED\` or \`CANCELED\`; candidate \`initial_state\` stops at In Review — except an ISSUE labelled research (Type: Research), which may pass \`initial_state: 'DONE'\` and lands in Done when a person commits it (INV-912).
4. **Run Reporting Rule (新建 Run 规则)**:
   - When calling \`run_report\` to start a new run, **OMIT \`run_id\`**. The server assigns the run ID.
   - Do NOT pass \`claim.id\` or client-generated UUID as \`run_id\`.


## Webhook events

Subscriptions receive signed HTTP POST deliveries. Signature header:
\`involute-signature: sha256=<hmac-sha256 of raw body with the subscription secret>\`.
Also present: \`involute-event\` (type), \`involute-event-id\` (stable id for
receiver dedupe), \`involute-delivery\` (unique per attempt), \`involute-attempt\`.

Event types: ${WORK_EVENT_TYPES.join(', ')}.

Delivery retries use exponential backoff (1m, 5m, 30m, 2h, 10h, ±20% jitter).
4xx responses (except 408/429) are not retried. Subscriptions that keep
exhausting every delivery are disabled automatically.

## Query language (IQL)

List and search endpoints accept an optional \`query\` string: space-separated
terms, \`field:value\` with optional comparison (\`priority:>=2\`,
\`updated:>30d\`), negation (\`-state:done\`). Fields: \`team\`, \`state\`,
\`state-type\`, \`kind\`, \`commitment\`, \`assignee\`, \`label\`, \`priority\`,
\`severity\` (\`sev1,sev2\` or \`none\`), \`updated\`, \`link\`, \`has\`, \`project\`.
Bare words match title/description. Field definitions (INV-1505):
\`attr.<key>:value\` (\`attr.risk:low,high\`, \`attr.customer:none\` / \`any\`,
\`!=\` and \`-\` negate) on any field; ranges (\`attr.points:>=3\`) and
\`sort:attr.<key>\` / \`sort:attr.<key>:desc\` only on searchable fields —
on others they are refused with the reason. \`sort\` works in work_search
without free text and the issues query, and is refused in ready lists.
`;
}
