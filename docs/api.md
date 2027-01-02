# API Reference

## Overview

Involute exposes three HTTP surfaces today:

- REST-like auth and health endpoints on the same server origin
- a GraphQL API at `/graphql`
- a Streamable HTTP MCP endpoint at `/mcp` (read-write) and `/mcp/readonly`

The GraphQL schema is the compatibility facade used by the web app and CLI. Agent-facing reads should prefer `workContext` and `readyWork` over composing `issues` filters. Writes for the kernel are `workPropose`, `workCommit`, `workReject`, and `workClaim`. `runReport` and `evidenceAttach` move work to In Review, never Done. Comments are a human observation surface, not an agent heartbeat.

See [vision.md](./vision.md) and [milestones.md](./milestones.md) for the kernel direction.

Default local endpoints:

- `http://localhost:4200/health`
- `http://localhost:4200/auth/*`
- `http://localhost:4200/graphql`
- `http://localhost:4200/mcp`
- `http://localhost:4200/mcp/readonly`

Production example:

- `https://involute.example.com/health`
- `https://involute.example.com/auth/*`
- `https://involute.example.com/graphql`
- `https://involute.example.com/mcp`
- `https://involute.example.com/mcp/readonly`

## Authentication model

Supported auth modes:

- browser session cookie via Google OAuth
- trusted bearer token via `Authorization: Bearer <AUTH_TOKEN>`
- trusted viewer assertion via the configured viewer assertion header

Typical browser flow:

1. `GET /auth/google/start`
2. Google redirects back to `/auth/google/callback`
3. server sets the session cookie
4. browser calls `GET /auth/session`
5. browser uses the session cookie for `/graphql`

## HTTP endpoints

### `GET /health`

Returns plain text health status (process liveness; always `200` when the
process is up).

Response:

```text
OK
```

### `GET /ready`

Readiness probe: pings PostgreSQL. Orchestrators should gate traffic on this,
not `/health`.

- `200` with `{"database":"ok","status":"ready"}` when the database answers
- `503` with `{"database":"unavailable","status":"not-ready"}` otherwise

### `GET /llms.txt`, `GET /llms-full.txt`, `GET /docs/<file>.md`

Machine-readable documentation for agents. `/llms.txt` is a generated index;
`/llms-full.txt` concatenates the protocol guide and the whitelisted docs.
`/docs/` serves an allowlist of repository docs (`api.md`, `agent-setup.md`,
`ops.md`, `milestones.md`, `vision.md`) as `text/markdown`; everything else is
`404`. No authentication.

### `GET /auth/session`

Returns the current session state.

Response shape:

```json
{
  "authMode": "session",
  "authenticated": true,
  "googleOAuthConfigured": true,
  "viewer": {
    "email": "user@example.com",
    "globalRole": "ADMIN",
    "id": "uuid",
    "name": "User Name"
  }
}
```

Unauthenticated example:

```json
{
  "authMode": "none",
  "authenticated": false,
  "googleOAuthConfigured": true,
  "viewer": null
}
```

### `GET /auth/google/start`

Starts the Google OAuth login flow.

Behavior:

- returns `302`
- sets the temporary OAuth state cookie
- redirects to Google authorization

### `GET /auth/google/callback`

OAuth callback endpoint.

Behavior:

- validates the OAuth state
- exchanges the authorization code
- upserts the user
- creates the session
- redirects back to `APP_ORIGIN`

Failure behavior:

- redirects to `APP_ORIGIN?authError=<reason>`

### `POST /auth/logout`

Clears the session cookie and deletes the backing session.

Response:

```json
{
  "success": true
}
```

## GraphQL endpoint

### `POST /graphql`

The GraphQL API uses a single endpoint.

Example:

```bash
curl https://involute.example.com/graphql \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer YOUR_AUTH_TOKEN' \
  --data '{"query":"query { teams { nodes { id key name visibility } } }"}'
```

## GraphQL queries

### `viewer`

Returns the authenticated viewer or `null`.

```graphql
query Viewer {
  viewer {
    id
    name
    email
    globalRole
    isMe
  }
}
```

### `issue(id: String!)`

Looks up an issue by UUID or business identifier.

```graphql
query Issue($id: String!) {
  issue(id: $id) {
    id
    identifier
    title
    description
    createdAt
    updatedAt
    state { id name }
    team { id key name visibility }
    assignee { id name email }
    labels { nodes { id name } }
    parent { id identifier title }
    children {
      nodes { id identifier title }
    }
    kind
    commitmentStatus
    revision
    outcome
    scope
    constraints
    acceptance
    verification
    repository
    links(type: CONTAINS) {
      nodes {
        type
        from { id identifier }
        to { id identifier }
      }
    }
    comments(first: 50) {
      nodes {
        id
        body
        createdAt
        user { id name email }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
```

### `issuePreviews(identifiers: [String!]!)`

Resolves the work references a reader finds in prose (INV-1466): the small card the web app shows when a reader hovers `INV-1446` in a description, a comment or a run summary.

Identifiers are given as the reader wrote them (`INV-1446`, `inv-1446`, or a project alias such as `LUM-398`, which resolves to `INV-398` and asserts the item belongs to that project). Only work the caller may read is returned — a reference to someone else's item simply does not come back, so it stays plain text on the page.

```graphql
query WorkPreviews($identifiers: [String!]!) {
  issuePreviews(identifiers: $identifiers) {
    id
    reference        # the reference as it was written
    identifier       # the item's own identifier
    title
    stateName
    stateType
    commitmentStatus
    priority
    kind
    repository
    teamKey
    typeLabel
    excerpt
    updatedAt
  }
}
```

### `issueGraph(id: String!, depth: Int)`

One work item's neighbourhood (INV-1496): the CONTAINS chain above it, its direct children, its siblings, and the BLOCKS chain around it — the same typed work graph the project graph draws, read from a single item instead of from a whole project.

`id` accepts an identifier (`INV-1496`) or a UUID. `depth` is how many BLOCKS steps the read may follow from the focus (0–4, default 1). Only work the caller may read is returned, and an edge is returned only when both of its ends are shown — a dependency that leads into another team simply does not appear, and neither does the work behind it, because the walk stops at the first item the caller may not see.

When a cap is hit, the read keeps unfinished work first (state type other than completed or canceled), then the most recently updated, with the id breaking a tie (INV-1765). Siblings stop at 80, direct children at 120. Each BLOCKS direction is offered 200 places first; spare places move to the other direction, and the two together stop at 400. `omitted` counts what was left out in each of those groups, plus readable ancestors past 16 levels and milestone or epic ancestors past the three nearest rollups. An ancestor the caller may not see is a gap, not an omission. `truncated` is true when any of those counts is above zero. The same rows read twice return the same items.

The walk follows the link table only (a "related" note never drags the neighbourhood along) and it walks one direction at a time: blockers form a chain upwards, dependents a chain downwards. A path that mixes the two — A blocks the focus *and* A blocks B — is not a dependency of the focus, so B is left out; this is the same rule the graph draws with.

`rollups` carries the progress of the nearest milestone and epic ancestors, nearest first. The counts are over the **leaves** of each subtree, so a milestone holding an epic with three issues reads as three pieces of work, not four. Only committed leaves count: a candidate is a proposal nobody has agreed to yet, and it stays out of the denominator.

```graphql
query IssueGraph($id: String!, $depth: Int) {
  issueGraph(id: $id, depth: $depth) {
    focus { id identifier title kind state { name type } }
    nodes { id identifier title kind state { name type } assignee { name } }
    ancestors { id identifier title kind }
    edges { id type fromId toId }
    rollups {
      id identifier title kind
      total completed inProgress blocked canceled
    }
    truncated
    omitted { siblings children blockers dependents ancestors rollups }
  }
}
```

### `issues(first: Int!, after: String, filter: IssueFilter)`

Returns the issue connection. The server clamps `first` to a safe limit.

Supported filters:

- team key
- workflow state name
- `assignee.isMe`
- label name via `some` / `every`
- nested `and`
- `kind`
- `commitmentStatus`
- `priority.eq`
- `updatedAt.gte`

The web board and backlog always send `commitmentStatus: COMMITTED`. Candidates are reviewed at `/candidates`, not on the board.

### `workContext(id: String!)`

Returns the Agent context bundle for an issue identifier or UUID: contract fields, contains-ancestors, blockers, and recent audits.

```graphql
query WorkContext($id: String!) {
  workContext(id: $id) {
    work {
      identifier
      title
      kind
      commitmentStatus
      revision
      outcome
      acceptance
    }
    ancestors { identifier title }
    blockedBy { identifier title }
    blocks { identifier title }
    audits { revision actorKind surface reason createdAt }
    runs { publicId status phase summary }
    evidence { kind url summary }
  }
}
```

### `readyWork(filter: ReadyWorkFilter)`

Returns committed, unblocked, unfinished work in urgency order (Urgent → High → Medium → Low → none). Excludes `In Progress` / `In Review` / `Done` / `Canceled`, `BLOCKS` targets, and `blocked` / `needs-clarification` labels.

```graphql
query ReadyWork {
  readyWork(filter: { repository: "fakechris/involute", first: 20 }) {
    nodes {
      identifier
      title
      priority
      state { name }
    }
  }
}
```

CLI:

```bash
involute work context INV-142
involute work ready --repository fakechris/involute --json
```

```graphql
query Issues($first: Int!, $after: String, $filter: IssueFilter) {
  issues(first: $first, after: $after, filter: $filter) {
    nodes {
      id
      identifier
      title
      updatedAt
      state { id name }
      assignee { id name }
      labels { nodes { id name } }
      team { id key name }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
```

Example variables:

```json
{
  "first": 100,
  "filter": {
    "team": {
      "key": {
        "eq": "SON"
      }
    }
  }
}
```

### `deliveryLatency(teamKey: String!, from: String, to: String, timeZone: String, start: DateTime, end: DateTime, first: Int = 50, after: String, repository: String, sample: DeliveryLatencySample)`

Supply exactly one window form: inclusive `YYYY-MM-DD` `from`/`to` with
optional IANA `timeZone` (default UTC), or legacy `start`/`end` instants.
Calendar windows use the same resolver as `milestoneBurndown`: local midnight
on `from` through midnight after `to`, as `[start,end)` (1–366 days).
The timeline and Delivery page use UTC calendar days with the same inclusive
end-day rule. Result and percentile windows echo nullable `from`, `to`,
`timeZone` (null for legacy instants), plus resolved `start`/`end`.
Both/neither forms and incomplete forms are validation errors.

INV-267, definition version `1`. This signed-in, read-only query returns
delivery metrics for the team's issues the caller may read, including
project shares. Nodes use issue-ID keyset pagination (1–100 per page).
The same team and resolved `start`/`end` must be supplied with a cursor. Summary
statistics cover the whole readable cohort, not just the current page.

INV-269: `repository` matches `Issue.repository` case-insensitively;
`__none__` selects null repositories. Both repository and sample are part
of cursor scope. `sample` only filters nodes, never summary statistics:
`LEAD_TIME`, `CYCLE_TIME`, `REVIEW_WAIT` select works with a non-null metric
on an episode accepted in `[start,end)`; `OPEN` selects open episodes at
the cutoff. Each node exposes title, repository, current state and
`sampleEpisodeCount` (the number of matching episodes, not items). Sum
this count across all pages to reconcile with the selected metric's
`sampleCount` (or `coverage.openEpisodeCount` for OPEN). Without a sample,
the count is all accepted episodes in the window. Results echo the
normalized repository. State is current, not reconstructed at cutoff.

- Replay `WorkAudit` by `createdAt`, then audit ID. The current issue state
  is not a historical event; repeated state types do not start new spells.
  Acceptance is an effective transition into the `COMPLETED` state with a
  matching `ACCEPTED` review decision at that revision. Done on its own is
  not evidence of acceptance.
- Lead time goes from first commitment to the first acceptance, including
  when that commitment was undone and later restored. Cycle time goes
  from the first entry into `STARTED` in that episode to acceptance. Review
  wait sums the elapsed time in every `REVIEW` spell in that episode, up to
  acceptance. Leaving Done or Canceled for an open state starts a separate
  episode with the reopen timestamp as its lead-time anchor; prior metrics
  stay unchanged.
- Replay stops before `end`. Open episodes show age from the known anchor
  to `end`, never a completion duration. Missing history is not filled
  from the current state: gaps or unresolvable historical states can make
  timings unknown. A missing `STARTED` entry is not replaced with the
  commitment timestamp.
- P50/P90 include only episodes accepted in `[start, end)`, excluding
  missing values for the relevant metric. Sort elapsed values ascending
  and take the one-based rank `ceil(p × sampleCount)`: for values 1–10,
  P50 is 5 and P90 is 9. Each distribution returns the window, sample
  count, definition version, covered acceptance counts and null percentiles
  with `NO_ACCEPTED_EPISODES` or `INSUFFICIENT_HISTORY` when empty.
- Run elapsed is `WorkRun.endedAt − startedAt` in milliseconds. For runs
  finished before `end`, `wallClockSumMs` counts each run independently
  and `wallClockUnionMs` counts overlapping time only once, per issue.
  Invalid and unfinished runs have null elapsed times and separate counts;
  actual human work and agent compute time are unknown.

Timestamps are UTC instants and durations are elapsed milliseconds. Pass
explicit offsets when constructing the window (including DST changes)
and display returned timestamps with the viewer's timezone; do not
subtract formatted local times to compute durations.

### `milestoneBurndown(milestoneId: String!, from: String!, to: String!, timeZone: String, idealStart: String, idealEnd: String)`

INV-268, definition version `1`. Signed-in, read-only; `milestoneId` accepts a
MILESTONE UUID or identifier. MCP advertises this read as
`work_timeline(action: "burndown")`, with `milestone_id`, `from`, `to`,
`time_zone`, `ideal_start` and `ideal_end`. The underlying `work_burndown`
action remains callable with a deprecation note pointing to the grouped tool;
it stays in the read-only action allowlist and paired with `milestoneBurndown`.
The read-only endpoint includes the burndown action but not timeline writes. Only
readable work contributes; a missing or unreadable target is refused. MCP
timestamps are ISO 8601 strings, including nested window, gap, ideal and event
timestamps.

- Scope counts **ISSUE descendants**, including nested epic issues and subissues,
  not EPIC/MILESTONE containers. Replayed parent chains define membership;
  moving an epic emits derived ADD/REMOVE events for its affected issues.
  Scope is committed members excluding CANCELED; remaining excludes COMPLETED
  as well. Cancel removes scope, reopen restores it. This is a count, not points
  or effort, and differs from leaf-only progress rollups.
- Candidates are current descendants (parentId or CONTAINS), plus the fixed-point
  closure of historical before/after parent references into that set. Discovery
  fetches readable child IDs one frontier at a time using parent/link and audit
  JSON predicates; only the final candidate set's audit payloads are loaded. Current
  state is never substituted for a historical snapshot. Replay sorts all audits
  by recorded `createdAt`, then audit ID, and assigns stable zero-based event
  sequences, breaking derived-event ties by work ID and transition type order.
  Candidates provably created at or after window end are excluded, so adding
  work later does not invalidate an already observed historical window.
- Events are ADD/REMOVE/COMMIT/UNCOMMIT/COMPLETE/CANCEL/REOPEN, with milestone,
  work, identifier, effectiveAt, recordedAt and source audit/actor/surface/reason.
  **effectiveAt always equals recordedAt (audit createdAt)**. The explicit
  `BACKFILL_AUDIT_SURFACES` set contains `graph-migration` and
  `graph-migration-rollback`; only these exact surfaces are flagged `backfilled`.
  This is evidence of a recorded repair, never an invented original occurrence
  timestamp. Work-graph import preserves original audits and their surfaces;
  it does not introduce an import audit surface.
- `from` and `to` are inclusive YYYY-MM-DD calendar dates, at most 366 days.
  `timeZone` is an IANA timezone, default UTC. Window start is local midnight of
  from; end is local midnight after to. Each point's `at` is the next local
  midnight, **exclusive**: only events strictly before it count. DST days may
  contain 23 or 25 hours. Days without a resolvable midnight are refused.
- Coverage returns FULL/PARTIAL/NONE, baseline, gaps, candidate `memberCount`
  (including containers), unknownWorkCount and backfilledEventCount. A candidate
  with a creation audit is known to be absent before creation; otherwise it is
  known only from its first audit. Baseline starts at the earliest audit and
  advances past gaps covering that instant, null if no common known instant
  exists or any candidate has no history. A mid-window creation does not erase
  earlier daily values. Missing creation opens an unbounded-start gap; no audits opens
  an unbounded gap. Disagreement between replay state and audit before on parent,
  commitment or state opens `[previous audit, this audit)`. An unmappable state
  opens a gap until a mapped state is observed. Null gap endpoints mean unbounded.
  Points before baseline, inside a gap or after now have null scope/remaining.
  No candidates returns NO_MEMBERS; candidates without any audits return
  NO_HISTORY. Events include all recorded transitions before window end.
- **Deleted work stays in history (INV-1929).** Deleting work still removes the
  live item and its audit rows, so ordinary reads no longer list it, but first
  records a `WorkDeletion`: the scope fields (parent, commitment, state, kind)
  of every audit and of the final state, the parents they name, and who
  deleted it, when and from which surface. No title, description or comment is
  kept. Discovery follows those parents like historical audit parents, and
  replay adds a deletion step at `deletedAt` that detaches the item, so a
  deleted member emits REMOVE that day (`source.auditId` is the deletion record)
  and every earlier day is unchanged. Restoring within the undo window stamps
  `restoredAt` and replays as ADD at the restore. A deletion reaches burndown
  only for readers of its team; a project share follows the live tree and does
  not reveal deleted work. A deletion with no recorded audits (backfilled after
  its trail was gone) opens a `DELETED_WITHOUT_HISTORY` gap up to its
  deletion, and an audit placing a candidate under a parent that neither
  exists nor left a deletion record opens one from that audit until it moves,
  instead of silently dropping the member.
- Ideal is only a **REFERENCE**, never a forecast. Both ideal dates must be
  supplied, start before end, with a known baseline at or before idealStart's
  local midnight. It interpolates remaining at that exclusive instant to zero
  at idealEnd's local midnight; points outside that interval or after now are
  null. Otherwise result `ideal` and point ideals are null.

### `teams(filter: TeamFilter)`

Returns visible teams.

```graphql
query Teams {
  teams {
    nodes {
      id
      key
      name
      visibility
      states {
        nodes {
          id
          name
        }
      }
    }
  }
}
```

### `issueLabels(filter: IssueLabelFilter)`

Returns issue labels.

```graphql
query Labels {
  issueLabels {
    nodes {
      id
      name
    }
  }
}
```

### `users`

Returns users visible to the current viewer.

```graphql
query Users {
  users {
    nodes {
      id
      name
      email
      globalRole
      isMe
    }
  }
}
```

## GraphQL mutations

### `issueCreate`

Creates committed work inside a team. Everything except a `kind: PROJECT` needs `parentId` (INV-744): the id or identifier of its PROJECT (shown as "No milestone"), a MILESTONE, EPIC or parent ISSUE. The repository is inherited from the parent when omitted. A refusal returns `success: false` with the reason in `message`.

```graphql
mutation IssueCreate($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    message
    issue {
      id
      identifier
      title
      state { id name }
      team { id key name }
    }
  }
}
```

Example variables:

```json
{
  "input": {
    "teamId": "team-uuid",
    "title": "Refine workspace shell spacing",
    "description": "Tighten toolbar alignment and chip density.",
    "stateId": "workflow-state-uuid",
    "parentId": "INV-80"
  }
}
```

### `bugReport`

Reports a bug (Bug route v1, INV-748/749). Required: `title`, `priority` (1 Urgent – 4 Low) and `stepsToReproduce` (appended to the description under "Steps to reproduce"). The Type label `Bug` is always added; an item carries at most one of Bug / Feature / Improvement. With `parentId` (id or identifier of the project, a milestone, epic or issue) the bug is committed there; without it the bug becomes a triage candidate that is placed when committed. Refusals return `success: false` and `message`. Either way `bug.reported` is emitted (payload `triage: true` for candidates).

```graphql
mutation BugReport($input: BugReportInput!) {
  bugReport(input: $input) { success message issue { id identifier commitmentStatus } }
}
```

`similarBugs(teamId, title, first)` returns open bugs whose titles share words with `title` (CJK by character pairs), best match first.

Zero-bug triage (INV-750): `workCommit` of a bug needs `priority` (1–4) and never lands in Backlog; `workReject` of a bug needs `reason` (refusals in `message`); `issueUpdate` refuses moving a committed bug to a Backlog state. `Issue.bugSla { status budgetHours elapsedMs remainingMs dueAt startedAt }` (ON_TRACK / AT_RISK / BREACHED / PAUSED / MET) — Urgent 24h, High 48h, otherwise 7 days, paused in Review. `Team.triageRotation` / `Team.currentTriager`, set with `teamTriageRotationUpdate(input: { teamId, userIds, startsAt })` (team managers; empty `userIds` clears). Events `bug.sla_at_risk` and `bug.sla_breached` fire once per bug.

Agent-filed bugs (INV-751 / decision INV-787): `workPropose` / `work_propose` accept `priority` and `stepsToReproduce` (`steps_to_reproduce`). A proposal labelled `bug` with a parent (explicit or inherited), a priority and steps is created **COMMITTED** (owner: the agent's human owner; Ready, or `initial_state` STARTED / REVIEW; never Backlog) and emits `work.committed` + `bug.reported`; otherwise it is a triage candidate. `bugSummary.metrics { triageHoursP50 triageHoursP90 triagedCount untriagedCount slaMetCount slaBreachedClosedCount slaMetRate atRiskOpenCount breachedOpen { identifier overdueHours } bySource { source count } unplacedOpenCount }`.

Incidents (INV-1123): `workPropose` / `work_propose` labelled `incident` (any casing; the board's Report incident dialog sends the same) need a parent (explicit or inherited), a `severity` and an impact statement in `description`; the item gets Type `Incident`, is created **COMMITTED** in the team's first started state (In Progress), owned by the declarer's human (the Incident Lead), with a default acceptance when none is given. It emits `work.committed` and `incident.declared` (outbox, and an Inbox notification to the team's people except the declarer). Missing fields are refused with the reason in `message`.

Incident impact timestamps (INV-1125): `Issue.impactStartedAt`, `detectedAt`, `mitigatedAt`, `resolvedAt` (`DateTime`, Type: Incident only — written through `issueUpdate` / `workPropose` and MCP `work_update` / `work_propose` as `impact_started_at`, `detected_at`, `mitigated_at`, `resolved_at`; on other work they are refused). A declaration stamps `detectedAt` with its time unless given, and `impactStartedAt` with `detectedAt`; both can be moved but not cleared, `mitigatedAt` / `resolvedAt` take `null`. Order: impact started ≤ detected ≤ resolved and impact started ≤ mitigated ≤ resolved; a violation is refused with the reason in `message`. An incident moves to In Review (state change or completed run) only with `resolvedAt` set. Changes are audited and shown in the timeline. Metrics (INV-1129) use `incidentDurations` / `countsInIncidentMetrics` in `packages/server/src/incident-timestamps.ts`: a missing `mitigatedAt` counts as `resolvedAt`; declined, duplicate and invalid incidents do not count.

Incident follow-up deadlines (INV-1127): a committed ISSUE with `DERIVED_FROM` to a Type: Incident is a follow-up. `Issue.followUpDeadline { status budgetHours elapsedMs remainingMs dueAt startedAt incidents }` (ON_TRACK / AT_RISK / BREACHED / PAUSED / MET / DECLINED; null on anything else) — the bug SLA clock with budget Urgent 7 days, High 14, otherwise 30 (env `FOLLOW_UP_DEADLINE_DAYS="7,14,30"`), paused in Review; canceled follow-ups are DECLINED, never overdue. Events `incident.follow_up_at_risk` (20% left) and `incident.follow_up_overdue` fire once per follow-up, to its owner and the incidents' Leads. `workHygiene { overdueFollowUpCount overdueFollowUps }` lists open overdue ones, most overdue first. `Issue.bugSla` is unchanged.

Severity (INV-1115): `Issue.severity: IssueSeverity` (`SEV1` Critical / `SEV2` Major / `SEV3` Minor, nullable) is impact, kept apart from `priority`, which alone orders work and sets a bug's SLA. Written through `issueUpdate`, `bugReport`, `workPropose` and MCP `work_update` / `work_propose` / `work_file_bug` (`severity`; `null` clears it on update); other values are refused (MCP answers with the definitions). Every change is a `WorkAudit` row whose `before` / `after` snapshots carry the old and new severity. `bugSummary.bySeverity { severity count }` counts open bugs, SEV1 first and unjudged (`null`) last. Definitions: `docs/severity.md`.

Reopens and regressions (INV-1120): a move from Done or Canceled to an open state, from any surface, writes a `WorkReopen` row with its `WorkAudit` and adds one to `Issue.reopenCount`; the row records whether the closed spell was entered by the Auto-Accept Gate (INV-1075). `bugSummary.metrics { closedEverCount reopenedCount reopenRate autoAcceptedCount reopenedAfterAutoAcceptCount reopenedAfterAutoAcceptRate }` counts committed bugs; rates are null with no denominator. `REGRESSED_BY` (A → B: B introduced the regression in A) is created like any typed link (`workLink`, MCP `work_relate`); IQL `link:regressed_by:INV-5` lists what INV-5 regressed and `link:regressed_by:none` lists work with no regression source.

Reproducibility (INV-1122): `Issue.reproducibility: BugReproducibility` (`ALWAYS` / `SOMETIMES` / `ONCE`, nullable) says how often a bug shows up. Written through `issueUpdate`, `bugReport`, `workPropose` and MCP `work_update` / `work_propose` / `work_file_bug` (`reproducibility`; `null` clears it on update) and carried in audit snapshots. The bug gate (INV-1075) never auto-accepts a `SOMETIMES` or `ONCE` bug: it records a SKIPPED evaluation whose reason /in-review shows, without asking GitHub.

### Autonomy (INV-1488)

`Issue.autonomy: Autonomy!` is the resolved autonomy of a work item (docs/autonomy-policy.md): `level` 0–3 after the workspace ceiling and the acting agent's trust, `source` (`default` / `workspace` / `team` / `project` / `ceiling` / `agent_trust`), the level's `name` with `descriptionEn` / `descriptionZh`, `requested` / `requestedBy`, `observing`, the six `gates` (`gate`, `decider` human / auto / none, typed `condition`, `from`, `locked`) and `locked`. MCP `work_get_context` returns the same object as `autonomy`. In this step nothing acts on it: every gate still waits for a person; the deciders open in INV-1491 (L1), INV-1492 (L2) and INV-1493 (L3).

`workflowPolicySet(input)` writes a new policy version for `scope` WORKSPACE (Admin; `scopeId` is the workspace id; may set `locked`), TEAM (team Owner or Admin; `scopeId` a team id) or PROJECT (team Owner or Admin; a committed PROJECT work id). `level` 0–3, optional `gates` overrides (`{ gate: { decider, condition? } }`, conditions only over the fields listed in `autonomy-policy.ts` `CONDITION_FIELDS`, unknown fields refused), optional L3 `intake` predicate, required `reason`, optional `observeDays` (0 or absent turns the level on now; observing is advice, never forced, decision INV-1486). Each write deactivates the previous row and records OpsAudit `policy.changed`. Agents have no MCP tool for it (`MCP_EXEMPTIONS`, INV-1486). Setting `PROJECT.autoAcceptBugs` (INV-1075) also writes or removes an L2 / Type Bug project override so the two never disagree; the bug gate still reads the column.

Settings pages (INV-1489): `autonomySettings(scope, scopeId)` (signed-in people) returns the scope's active row and history, the workspace frame (`ceiling`, `paused`, `defaultLevel`, `templates`), the level catalogue with English and Chinese descriptions and each level's preset deciders, the built-in locks, the gate list and the allowed condition fields. `workflowPolicySet` accepts, for WORKSPACE only, `paused` (every scope reads as L0 while true; audited), `defaultLevel` and `templates` (`[{ name, level, gates? }]`, at most 20); omitted fields keep the previous version's value. `workflowPolicyClear(scope, scopeId, reason)` removes a TEAM or PROJECT override so it inherits again (team Owner or Admin; the history stays). `AttentionItem.wouldBeAutomatic` names what an observed level would have done for a Needs you row ("Would be handled under L1: type bug, priority 2") and is null outside an observe window or when the level would not act; the decision stays with the person. Web: Settings → Administration → Autonomy, Team settings → Autonomy, Projects → Edit → Autonomy (replacing the Auto-accept checkbox), and a grey chip on /todo.

Agent trust (INV-1490): `AgentProfile.trust` carries the agent's `level` (OBSERVE / L1 / L2 / L3; OBSERVE when never set), English and Chinese descriptions, who set it and why, `allowed` (claim work, file bugs, have qualifying candidates committed, have CLEAR deliveries accepted, delegate), 30-day `metrics` (deliveries, bugs filed, false reports and rate using the /bugs rule invalid / cannot reproduce / duplicate, reopens of delivered work, policy overrides on it), a `suggestedLevel` after 30 clean days with at least 5 deliveries and a `warning` after 3 overrides in a week; neither is applied by the server. `agentTrustSet(actorId, level, reason)` is for the actor's owner, a team Owner over it or an Admin, never an agent; it is audited on the actor (`ActorAudit` action `policy.changed`). A newly issued agent gets an OBSERVE row. The resolver clamps the effective autonomy of an agent's action to its trust (`Issue.autonomy.source: agent_trust`). Web: Agents → agent → Trust level.

L1 gates (INV-1491): when an agent proposes work or an amendment and the item's resolved autonomy (`Issue.autonomy`) has `candidate_commit` / `contract_amendment` as `auto` with its condition met and no built-in lock matching, the **Autonomy Gate** service actor commits the candidate (owner = the proposing agent's accountable human; every ordinary commit rule still applies) or accepts the amendment, in a WorkAudit whose reason starts with `policy.auto_decision: <gate> by <scope> policy v<n> (L<level>) — matched: …`. A miss stays a person's decision; `AttentionItem.wouldBeAutomatic` then carries the escalation reason ("Escalated: candidate_commit condition not met.", or the lock's reason). `handledForYou(days)` lists those automatic decisions on readable work (gate, work, reason, at, policyVersion, amendmentId, undone, reversible). Undo: `workUncommit` on an auto-committed candidate and `contractAmendmentReopen(amendmentId, reason)` on an auto-accepted amendment (contract reverts to its `before` values and a new PENDING copy waits for the owner) both write a `policy.override` audit, which INV-1490 counts against the policy and the agent. Observe mode never acts; the gate only runs when the policy is live.

L2 gate (INV-1492): the five-minute Auto-Accept sweep now covers every committed ISSUE in Review in a team or project whose resolved level for the delivering agent is L2+, any Type. GitHub's observation completes the condition (`auto_accept_grade CLEAR`, `pr_merged`, `checks green`); the decision reason starts with `policy.auto_decision: review_accept …`. Skips record `POLICY_LEVEL_TOO_LOW`, `AGENT_TRUST_TOO_LOW` or `LOCKED_GATE` (SEV1/SEV2, deploy, Sometimes/Once) in `Issue.autoAccept.reasons`. The per-project `autoAcceptBugs` switch keeps its bug-only behaviour. A later move out of Done (Return to Review on the issue page or on /todo Handled for you) writes `policy.override`.

L3 gates (INV-1493 / decision INV-1497): after the Autonomy Gate commits a candidate at L3, a team `intake` predicate that matches hands the item to an agent trusted at L3 on the team as an `AgentRequest` in its `agent_inbox` (requested by the gate, root of its own chain, `budgetUnits` = 100), with a comment on the item; no eligible agent leaves it in Ready and says so in the commit's reason. MCP `agent_request(action: 'delegate', work_id, target_id, body, budget_units)` is the only way an agent opens a request to another agent: the caller must hold a live request on the work (the parent) or the work must carry a policy commit (then the new request is the root); `rootRequestId`, `hopCount` (< `MAX_HANDOFF_HOPS`) and `budgetUnits` (deducted from the parent) are recorded; a target already in the chain, a chain over the hop limit, a level below L3 for the caller or a bad budget is refused with the reason; an exhausted budget raises a needinfo to the work owner ("Budget exhausted …") and refuses. Mentions never open agent→agent requests. When an item whose effective level is L3 reaches Done, the gate posts one comment from the workspace `completionReply` template (`{identifier} {title} {summary} {evidence} {verification} {followups}`, set with `workflowPolicySet`, WORKSPACE only) and the human filer gets one `policy.completed` notification; never twice for the same item.

Superseded by (INV-1498): `issueUpdate(input: { supersededById })` and MCP `work_update(superseded_by)` record which item replaced this one (identifier or UUID; `null` clears). Same team, not itself, no loop, not a rejected candidate; it is not a contract field, so an agent may set it on committed work — the way an overturned DECISION names the decision that superseded it (AGENTS.md §10.2). `Issue.supersededBy` reads it. A superseded item may still be moved to Canceled or Done; reopening it is refused. The web close dialog starts prefilled from it (Obsolete for a DECISION, Duplicate otherwise; reason "Superseded by INV-…: title") and the issue page shows an "Overturned by / Superseded by" banner.

Field values (INV-1503, docs/field-definitions.md): `Issue.attributes` (JSON `{ key: value }`) holds the values of field definitions — work-item fields that are configuration, not columns — and `Issue.fieldDefinitions` lists the active definitions that apply to the item's Kind × Type (project → team → workspace, nearest scope wins on a key clash). Write them with `attributes` on `issueCreate`, `issueUpdate` (partial: merged onto stored values, `null` clears a key), `bugReport`, `workPropose` and `workCommit`; MCP `work_propose`, `work_file_bug`, `work_update` and `work_commit` take the same `attributes`, and `work_get_context` returns `attributes` and `field_definitions`. One validator checks every write: unknown key, wrong type, option outside the list or archived, TEXT / URL over 2000 characters, MULTI_ENUM over 50 values, WORK_REF not found or on another team (stored as the work id; an identifier is accepted), USER_REF not a team member. A required field may stay empty on a candidate (MCP adds a `warning`); committed work is refused until it is set, so commit, a placed bug report and a directly committed bug or incident must carry it (a definition's default fills it). Attributes are not contract fields, so an agent may write them on committed work; the WorkAudit snapshot records them before and after. Definitions are read with `fieldDefinitions(scope, scopeId, includeInactive)` and MCP `work_catalog(kind: 'fields', team_id)`, and written by people only with `fieldDefinitionSet` / `fieldDefinitionDeactivate` (Admin for WORKSPACE, team Owner or Admin for TEAM / PROJECT; a reason is required; each change is a new version and an OpsAudit `field.changed` row). Limits: 30 active definitions per scope, 50 options per enum; a definition's type cannot change; deactivation keeps values, and defining the key again brings them back. People manage them on Settings → Administration → Fields (workspace) and Team settings → Fields (team or one of its projects), INV-1504: `fieldDefinitions(includeInactive: true)` returns the latest version of every key with `usageCount` (items in the scope holding a value), `lastWrittenAt`, `stale` (not written for 90 days), `indexJob` / `indexProcessed` (a searchable field's background backfill or cleanup) and `previousKey`; `fieldLimits` gives the caps. `fieldDefinitionRename(input: { scope, scopeId, from, to, reason })` moves stored values and index rows to the new key in one transaction and keeps accepting the old key on write until the next version; a key used before in the scope is refused. A `searchable` field also keeps typed rows in `FieldValueIndex` (btree per type) for ranges, sorting and grouping (INV-1505). Consumers (INV-1505): IQL `attr.<key>` (see the IQL section); the board groups by any searchable ENUM, BOOLEAN or person field (`applicableFieldDefinitions(teamId, parentId, kind, type, allTypes)` lists what applies); autonomy conditions may name `attr.<key>` for searchable fields the scope can see, and `autonomySettings.conditionFields` lists them (a policy naming another field is refused); the create, Report bug and candidate commit dialogs show the fields of the chosen Kind × Type and hold the button until required ones are set; MCP `tools/list` appends "Required fields for your team: …" to the `attributes` description for an agent's team; the Redmine export carries custom fields by name and the importer maps each onto the definition of the same snake_case key, keeping the rest as text in a team `imported_extra` field (Linear has no custom fields).

Found-in (INV-1121): `Issue.foundInSha: String` (nullable, 7–40 lowercase hex) is the deploy a bug was found in — Involute deploys by SHA and has no version numbers (decision INV-1130). Written through `issueUpdate`, `bugReport`, `workPropose` and MCP `work_update` / `work_propose` / `work_file_bug` (`found_in_sha`; a `sha-` prefix is accepted, `null` clears it on update) and carried in audit snapshots and the timeline. The web Report bug dialog defaults it to `serverBuild.buildSha`, the server's `INVOLUTE_BUILD_SHA` (the published images set it to the source commit). The fix SHA is not stored: `bugsFixedBetween(repository, fromSha, toSha)` asks GitHub for the commits of `fromSha...toSha` (verifier credentials, `GITHUB_VERIFICATION_REPOSITORIES`; at most 1000 commits) and returns the readable bugs whose fix — a merge commit from a `pull_request.merged` webhook/sync, the head of evidence verified merged, or the bug gate's GitHub check — lies in it, in deploy order. When GitHub cannot list the range (unknown SHA, reversed range, too long, not configured, rate limit) the result has `known: false`, a `failureCode` and a `message`, never an empty success. /bugs has a "Fixed between deploys" form.

### `issueUpdate`

A person moving work into a Done (COMPLETED) state through `issueUpdate` — status dropdown, drawer, board drag or API — is an acceptance (INV-790): it records an `ACCEPTED` review decision bound to the latest completed run and emits `work.accepted` (payload `viaStateChange: true`), exactly like `workReview`. `Issue.contractDigest` is the current contract hash; a run whose `contractRevision` differs ran against an older contract. `workReview`, `workReject` and `evidenceRetract` return the refusal reason in `message`.

`workClaimRelease(workId, reason)` (INV-789): a person ends an agent's claim now instead of waiting for the lease. Open runs under the claim are closed as `FAILED` ("Claim released by …: reason"), so the agent's next `run_report` is refused; the holder and its owner get a `work.claim_released` Inbox notification and outbox event; the work can be claimed again. Agents cannot release claims (`FORBIDDEN`); a reason is required.

A lease that runs out without renewal is released by the server within five minutes (INV-991): open runs under it fail ("Lease expired … without renewal"), work the agent had moved to In Progress returns to Ready (Review or Done reached through a PR stays), the change is audited, and the work's owner, the holder and the holder's owner get a `work.claim_expired` Inbox notification and outbox event.

Updates any combination of:

- `stateId`
- `labelIds`
- `parentId`
- `title`
- `description`
- `assigneeId`

```graphql
mutation IssueUpdate($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) {
    success
    issue {
      id
      identifier
      title
      updatedAt
      state { id name }
      assignee { id name }
      labels { nodes { id name } }
    }
  }
}
```

### `issueDelete`

Deletes an issue. The item's fields, labels, comments, links, shares, audit trail with decision receipts and the children's parent are kept in a `WorkTombstone` keyed by the original id so the deletion can be undone (INV-840); the snapshot is dropped after 7 days. Leases, runs, evidence and notifications are not kept. With `expectedRevision`, the delete is refused when the item has been edited since (used when a restore is redone).

```graphql
mutation IssueDelete($id: String!, $expectedRevision: Int) {
  issueDelete(id: $id, expectedRevision: $expectedRevision) {
    success
    issueId
  }
}
```

### `issueUndelete`

Undoes a deletion: the same item comes back under its original id and identifier (INV-840). Refused when nothing was deleted under that id, when the deletion is older than 7 days, when the id or identifier is in use again, or when the workflow state is gone; a parent, assignee, project or cycle that no longer exists is dropped rather than invented. The web app's session undo (⌘Z after a delete) calls this; agents do not delete work.

```graphql
mutation IssueUndelete($id: String!) {
  issueUndelete(id: $id) {
    success
    message
    issue { id identifier parent { id } }
  }
}
```

### `workPropose`

Creates candidate work. It does not enter `readyWork`. Retries with the same `idempotencyKey` return the original candidate.

```graphql
mutation Propose($input: WorkProposeInput!) {
  workPropose(input: $input) {
    success
    issue { identifier commitmentStatus }
  }
}
```

### `workCommit`

Promotes a candidate to a committed contract. Requires `expectedRevision`, acceptance criteria, and a human `assigneeId`. Agents receive `FORBIDDEN`.

```graphql
mutation Commit($id: String!, $input: WorkCommitInput!) {
  workCommit(id: $id, input: $input) {
    success
    issue { identifier commitmentStatus revision }
  }
}
```

### `workReject`

Rejects a candidate so it never enters the committed graph. Requires `expectedRevision`. Agents receive `FORBIDDEN`.

```graphql
mutation Reject($id: String!, $input: WorkRejectInput!) {
  workReject(id: $id, input: $input) {
    success
    issue { identifier commitmentStatus revision }
  }
}
```

### `workClaim`

Atomically leases committed work to the current actor. Does not change `assignee`. Unexpired claims are excluded from `readyWork`.

```graphql
mutation Claim($id: String!) {
  workClaim(id: $id) {
    success
    issue { identifier }
    claim { leaseUntil actor { id name } }
  }
}
```

CLI:

```bash
involute work propose --team SON --title "..." --json
involute work commit INV-142 --acceptance "..." --assignee <userId>
involute work reject INV-142 --reason "out of scope"
involute work claim INV-142
```

### `commentCreate`

Creates a comment on an issue, and resolves its `@handle` mentions server-side
in the same transaction (INV-558).

```graphql
mutation CommentCreate($input: CommentCreateInput!) {
  commentCreate(input: $input) {
    success
    comment {
      id
      body
      createdAt
      user { id name email }
      mentions { id actor { id name handle actorKind } }
    }
  }
}
```

#### Mention resolution

`@handle` in a comment body is resolved to an `actorId` by the server, not by
the consumer. Matching strings in a client would double-fire when a second
consumer comes online, and would treat `@foo` inside a pasted snippet as a real
mention.

- **Handle** — `User.handle`, lowercase, `^[a-z0-9][a-z0-9_-]{0,31}$`, unique
  across all actors. `agent:create` assigns one automatically (slugified from
  the agent name, numeric suffix on collision); `--handle mia` sets it
  explicitly. Re-issuing a credential backfills a handle for agents created
  before INV-558.
- **Only AGENT actors resolve.** A handle owned by a HUMAN produces no mention
  row; mentioning humans is a separate notification surface.
- **Code is never a mention.** `@` inside a fenced block (triple backtick or
  triple tilde, including an unterminated one) or an inline code span is
  ignored.
- **Not every `@` is a mention.** An `@` preceded by a word character, `.`, `-`,
  `/`, or another `@` is skipped, so `admin@involute.local` and `@@unique` do
  not resolve. A run longer than 32 characters resolves to nothing rather than
  being truncated onto a real actor.
- **Unknown handles are silently dropped** — a typo must not fail the write.
- **Repeats collapse** — `(commentId, actorId)` is unique, so `@mia @mia` is one
  mention row.

Mentions are stored by difference, so an edit that withdraws an `@` deletes that
row while leaving untouched mentions (and their `createdAt`) alone.

### `commentDelete`

Deletes a comment.

```graphql
mutation CommentDelete($id: String!) {
  commentDelete(id: $id) {
    success
    commentId
  }
}
```

### `teamUpdateAccess`

Changes team visibility.

```graphql
mutation TeamUpdateAccess($input: TeamUpdateAccessInput!) {
  teamUpdateAccess(input: $input) {
    success
    team {
      id
      key
      name
      visibility
    }
  }
}
```

### `teamMembershipUpsert`

Creates or updates a membership by email.

```graphql
mutation TeamMembershipUpsert($input: TeamMembershipUpsertInput!) {
  teamMembershipUpsert(input: $input) {
    success
    membership {
      id
      role
      user {
        id
        name
        email
        globalRole
      }
    }
  }
}
```

### `teamMembershipRemove`

Removes a team membership.

```graphql
mutation TeamMembershipRemove($input: TeamMembershipRemoveInput!) {
  teamMembershipRemove(input: $input) {
    success
    membershipId
  }
}
```

## Core enums

### `TeamVisibility`

- `PRIVATE`
- `PUBLIC`

### `TeamMembershipRole`

- `VIEWER`
- `EDITOR`
- `OWNER`

### `GlobalRole`

- `ADMIN`
- `USER`

## Pagination

Issue and comment connections return:

```graphql
type PageInfo {
  hasNextPage: Boolean!
  endCursor: String
}
```

Use `endCursor` as the next `after` value.

## Authorization rules

### Read rules

- `ADMIN` can read all teams
- members can read their teams
- signed-in users can read `PUBLIC` teams
- `PRIVATE` teams stay hidden from non-members

### Write rules

- `ADMIN` can manage all teams
- `OWNER` can manage team visibility and memberships
- `EDITOR` and `OWNER` can modify issues and comments
- `VIEWER` is read-only

## Work graph (read-only facade)

Existing issues are work nodes. New fields are queryable; `issueCreate` requires `parentId` for every kind except PROJECT (INV-744).

- `kind` defaults to `ISSUE`
- `kind: PROJECT` means a work-graph project contract. It is not the legacy GraphQL `Project` row and is not synchronized with `projectId`; use `CONTAINS` links for new graph hierarchy.
- Ready selectors (`readyWork.filter.projectId`, MCP `project_id`, CLI `--project-id`) accept a Work Graph PROJECT UUID or identifier, as well as a legacy Project UUID. A graph root declaring `repository` selects the same repository-declared work as the repository filter, including work awaiting hierarchy repair. A root without a repository selects its readable, same-team CONTAINS/parentId subtree; an explicit repository filter further narrows it. Resolving a scope does not change stored membership.
- Repository roots prefer COMMITTED over CANDIDATE declarations; multiple preferred readable roots return `PROJECT_SCOPE_AMBIGUOUS`. A selector naming a noncanonical candidate root or a different repository returns `PROJECT_SCOPE_CONFLICT`; an unknown, rejected, wrong-kind or inaccessible root returns `NOT_FOUND`. Legacy Project UUIDs continue to filter `Issue.projectId` and intersect the caller's read scope. A repository without a graph root keeps the existing repository filter.
- Ready retains the shared commitment/owner/state/claim/blocker checks and all-kind default. Use `kind:ISSUE` (IQL) or GraphQL `kind: ISSUE` for executable leaves. `first` limits the same ordered prefix for every selector; `hasNextPage` indicates more results (this change does not introduce a cursor parameter).
- `commitmentStatus` defaults to `COMMITTED` (imported and currently created issues are already commitments)
- `revision` starts at `1` and increments on each domain update
- `links` returns incident `WorkLink` rows (`CONTAINS`, `BLOCKS`, `DERIVED_FROM`, `DISCOVERED_DURING`, `RELATED_TO`, `DUPLICATE_OF`, `REGRESSED_BY` — A REGRESSED_BY B: B introduced the regression in A, INV-1120)
- setting `parentId` through `issueCreate` or `issueUpdate` also writes a `CONTAINS` link (parent → child) and records a `WorkAudit` row
- `CONTAINS` requires explicit matching repositories and allows PROJECT → MILESTONE/DECISION/EPIC/ISSUE, MILESTONE → EPIC/ISSUE, EPIC → ISSUE and ISSUE → ISSUE (sub-issues). An ISSUE directly under a PROJECT is shown as "No milestone". Committing a candidate, or creating committed work with `issueCreate`, requires a parent (every kind except PROJECT). Adding a second parent fails; use a revision-checked `issueUpdate` for an intentional move. Kind/repository edits validate incident edges. See [graph migration operations](graph-migration.md) for historical repairs.
- Mentions of other work (`INV-123` or a project alias prefix) in descriptions, contract fields and comments create `RELATED_TO` automatically when the two are not linked yet. `workPropose` / `work_propose` accept `blockedBy` / `blocks` (`blocked_by` / `blocks`) to record dependencies with the proposal; `Issue.dependencyHints` lists references that read like dependencies but have no `BLOCKS`.
- `viewer.actorKind` is `HUMAN`, `AGENT`, or `SERVICE`

## MCP

Streamable HTTP JSON-RPC at `POST /mcp` and `POST /mcp/readonly`. Same bearer token / session / viewer assertion as GraphQL.

```bash
codex mcp add involute --url https://involute.example.com/mcp
codex mcp add involute-readonly --url https://involute.example.com/mcp/readonly
```

Tools (INV-1046): an agent credential sees twenty-one — `protocol_get_guide`, `work_search`, `work_catalog`, `work_get_context`, `work_list_ready`, `agent_inbox`, `work_propose`, `work_file_bug`, `work_update`, `work_propose_amendment`, `work_comment`, `work_attach_file`, `work_relate`, `work_view`, `work_timeline`, `work_claim`, `run_report`, `evidence`, `agent_request`, `delivery`, `executor`. A pair or family is one tool with an `action` argument: `work_relate(action: link | unlink)`, `work_view(list | save | delete)`, `work_timeline(list | star | unstar)`, `work_claim(claim | release)`, `evidence(attach | retract)`, `agent_request(claim | answer)`, `delivery(context | propose | execution_create)`, `executor(context | update)`; where a default is named the old call shape still works. Each grouped argument's description is prefixed with the action it belongs to and carries `x-actions`. `work_commit` and `work_uncommit` are listed only to human and system credentials. Old names (`work_link`, `evidence_attach`, `work_claim_release`, `agent_request_claim`, `work_executor_update`, …) stay callable for one version and answer with a `deprecated` field; `notification_mark_read` is now `agent_inbox(ack: [ids])` and `work_read_page` is `work_get_context(id, section, first, after)`. The readonly endpoint exposes the read-only tools and grouped tools with their read-only actions only. `tools/list` is the authoritative current catalog and advertises `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`) per tool. `work_search` and `work_list_ready` accept an IQL `filter` argument. Agent behavior is in `skills/involute/SKILL.md`.

`work_search(paginate: true)` returns `{nodes, pageInfo}`; without it the existing array response is preserved. Continue with the same arguments and `after: pageInfo.endCursor`. `work_list_ready` also returns `pageInfo` and a cursor. Continuations expire after one hour, bind to the authenticated principal and query, recheck visibility, and exclude previously returned IDs. They are live queries rather than frozen snapshots. Keyword, segmentation, full-text and bounded semantic recall share the UI search implementation.

`work_get_context.pages` advertises truncation and cursors. `work_get_context(id, section, first, after)` reads one section — children, links, comments, audits, runs, evidence, verifications, reviews and amendments. `work_catalog(kind, first, after, team_id)` lists visible teams, states, labels, actors or cycles. `kind: capabilities` describes credential, actor and endpoint restrictions; access to a particular work item is checked by each operation.

`work_update` accepts `label_ids` (replace the complete set; `[]` clears), `kind`, `cycle_id` and `alias`. Omitted values are preserved; nullable fields accept explicit null. Existing revision, type-label, hierarchy and committed-contract rules apply. `work_comment(work_id, body, parent_comment_id?, idempotency_key?)` appends as the authenticated author. Replaying a key with the same body returns the original comment; changed content is refused. GraphQL `commentCreate` accepts the same `idempotencyKey`.


**Contract amendments (INV-869).** Agents cannot rewrite a committed contract. `work_propose_amendment { id, changes: { acceptance?, scope?, verification?, outcome?, constraints? }, reason }` records the fields to change, what they said when proposed, and why; a newer proposal supersedes the open one. A person decides it with GraphQL `contractAmendmentAccept(input: { amendmentId, note? })` — applied through the same `issueUpdate` path as a manual edit, as that person — or `contractAmendmentReject(input: { amendmentId, note })`. Accepting is refused when a field the amendment changes was edited since it was proposed (`Issue.pendingContractAmendment.stale`); unrelated updates such as a run moving the work to Review do not make it stale. Events: `contract.amendment_proposed` (also an inbox notification to the owner), `contract.amendment_accepted`, `contract.amendment_rejected`. `work_get_context` returns `contractAmendments`.

Completed runs and attached evidence move work to In Review, never Done. Outbound webhooks use `INVOLUTE_WEBHOOK_URL` and `INVOLUTE_WEBHOOK_SECRET`.

### Webhook delivery contract

See the **payload v2** section above for the full envelope. Summary:

- Delivery is **at-least-once**: a crash between a successful POST and the
  delivery bookkeeping row causes redelivery of the same event.
- Receivers **dedupe on `event_id` / `involute-event-id`** (stable across
  retries); `involute-delivery` and `delivery_id` are unique per attempt.
- Authenticity: `involute-signature` is `sha256=` + HMAC-SHA256 of the raw
  body with the subscription's secret. `involute-event` carries the event
  type (`run.completed`, `work.accepted`, …).
- Each target is retried independently on an exponential backoff (1m → 10h,
  5 attempts); 4xx except 408/429 is terminal; one slow or failing target
  does not block the others. An event is dead-lettered only when **every**
  target has either been delivered or exhausted its retries.
- Review events (`work.accepted`, `work.review_rejected`) include
  `selfReviewed: true` when the reviewer is also the work owner or run actor.
- Returning a delivery package returns each implementation unit with its own
  `work.review_rejected` (`packageWorkId`, `packageIdentifier`, `unitKey`,
  `reason`), and the unit's approved executor and last run actor get the same
  notification in their `agent_inbox` (INV-995) — the feedback is no longer
  only in the dispatch row's `feedback`.
- `review.overdue` (INV-1002): a committed bug has waited in Review longer
  than `REVIEW_OVERDUE_MS` (default 3 days; a separate clock from the bug SLA,
  which pauses in Review). Once per Review spell, to the owner's inbox too.
  `Issue.reviewWait { since, waitMs, overdue, thresholdMs }` shows the wait on
  any committed work in Review; `/in-review` prints it.
- `attention.digest` (INV-1094, replaces `review.digest`): once a day, every
  person with something in Needs you (`attention`) gets one inbox note —
  `total`, `overdue`, `byKind`, the three longest waits (`oldest`, overdue
  first) and the work trees with most waiting (`packs`). Nothing waiting,
  nothing sent; no outbox event, the email digest carries it. An item is
  `overdue` after 24h (contract change, delivery change, operations), 4h
  (agent request, decision requested) or 3 days (candidate, finished work).
- `run.stale` (INV-996): a RUNNING run wrote nothing (no `run_report`, no
  evidence on the run, no comment by its actor) for `RUN_STALE_AFTER_MS`
  (default 30 min); payload `runId`, `publicId`, `actorId`, `lastActivityAt`,
  `silentMinutes`, `phase`. Sent once per quiet spell to the work owner and the
  executor's owner; `WorkRunRecord.presence` is `live` / `stale` / `settled` and
  `lastActivityAt` says when it last wrote.
- `research.closable` (INV-1001): every item derived (`DERIVED_FROM`) from a
  research item is now committed and the research still sits in Review; its
  proposer gets the same notification and closes it. Sent once per research
  item; `workHygiene.researchClosable` lists the same items.
- Delivery authorization decisions (`delivery.approved`, `delivery.declined`,
  INV-990) carry `changeSetId`, `decision`, `note`, `grantRevision` and the
  authorized `unitKeys`; the delivery proposer also gets an Inbox notification
  of the same type, whether or not the root work was still a candidate.
- `deliveryChanges(workId)` narrows the pending queue to one work item (id or
  identifier). The web app renders one delivery section — authorization plus
  this item's changes with Approve / Decline — on the work page, the issue page
  and the board drawer (INV-1023); /candidates keeps the cross-item queue.
- Approving a policy also creates every implementation unit of the package
  (INV-993): N approved units → N committed sub-issues in Ready, in BLOCKS
  order, each with a queued `ExecutorDispatch` when the unit names an
  executor. `executor.dispatched` goes to the outbox **and** to the executor
  agent's `agent_inbox` (same `dispatchId`, `generation`), so a push channel
  (INV-992) or a poll finds it. `work_execution_create` stays as an
  idempotent fallback and returns the existing unit.

### Comment events (INV-559)

Two event types ride the same outbox as everything else — same HMAC signing,
same claim lease, same backoff, same dead-lettering.

- **`comment.created`** — one per comment. Payload `data`: `comment { id, body,
  createdAt, rootCommentId }`, `speaker { actorId, actorKind, handle, name }`,
  `mentionedActorIds`.
- **`agent.mentioned`** — one per **mentioned actor**, not one per comment, so a
  consumer filters on the addressee and B3's per-target ledger lines up. Payload
  `data`: the same `comment` and `speaker`, plus `target { actorId, handle }`
  and `promptContext`.

`promptContext` is the assembled briefing (Linear's field of the same name): the
work identifier and state, its parent chain, the contract (`description`), the
acceptance criteria, and the most recent runs and evidence — as markdown, capped
at 8,000 characters. The point is that a consumer can answer without first
going and collecting context itself; when it needs more than the briefing it
calls `work_get_context`.

`rootCommentId` is the thread root — the comment's `parentCommentId` when it is
a reply, the comment itself when it is a root.

Both events are enqueued **inside the comment's transaction**: an event never
announces a comment that was then rolled back, and the mentions it references
are already resolved.

When the mention opened a ledger row, `agent.mentioned` also carries
`requestId` — the row to claim. See the request ledger below.

### The agent request ledger (INV-560)

A question put to one actor, with a state, a deadline and an owner. Claiming and
answering happen on the server, so two consumers polling the same actor cannot
both answer.

**States — A2A's task lifecycle, borrowed rather than invented:**

```
submitted ─claim─► working ─┬─ answer ────────► completed
                            ├─ answer(failed) ► failed
                            ├─ answer(input-required) ► input-required ─claim─► working
                            ├─ cancel ────────► canceled
                            └─ deadline ──────► failed
```

`completed`, `failed` and `canceled` are terminal. Because the hyphen in
`input-required` cannot be a Prisma enum identifier, storage spells the states
`SUBMITTED` / `WORKING` / `INPUT_REQUIRED` / … and maps them; every API surface
uses the A2A spelling.

**Who may open one.** A request is opened when a **human** mentions an agent. An
agent mentioning another agent posts an ordinary comment and nothing more —
agent↔agent questions are an echo risk, and the first version keeps a human at
the head of every chain. Opening that up will take an explicit delegation action
carrying a root request id, a budget and a hop limit, not a relaxed check here.

**Tools** (agent tokens need the new `answer` scope; `agent_inbox` needs `read`):

| Tool | Does |
|---|---|
| `agent_inbox(since?, cursor?, first?, repository?, ack?, ack_before?, wake_report?)` | Requests addressed to you that are still open, and `notifications`: your unread decisions (INV-968). Reading reserves nothing. `ack` marks ids read; `ack_before` marks read everything up to that time, in that project when `repository` is given, and returns `acked` (INV-2341), rows not on the page included. It also returns `unread_summary` — the same summary, on `/mcp/readonly` too, with `repository_tracked` when a repository is given (INV-2358). Other tools' `unread_decisions.count` is your unread notifications on work you can read; `latest` is up to 3 groups, a person's decisions first, each one kind arriving within ten minutes with its `identifiers` (at most 20) and `count`. |
| `notification_mark_read(id)` | Mark one of your notifications read (scope `read`). Same rule as `notificationMarkRead`: your own only, idempotent. |
| `agent_request_claim(id, claim_token?)` | Take the claim, moving the request to `working`. Returns a `claim_token`. |
| `agent_request_answer(id, claim_token, body, state?, evidence[]?)` | Post the answer and move the request. |

- **A runner says when it cannot wake you (INV-4028).** `involute runner start`
  reads this inbox for a closed session and runs its wake command
  (docs/agent-setup.md). After two failed wake runs in a row it sends
  `agent_inbox(repository, wake_report: { registration, status: 'failing', failures, reason })`
  — agent tokens only, not on the read-only endpoint. The server keeps one row
  per agent and registration; the agent's human owner (and Admins) see it in
  Needs you as attention kind `AGENT_UNREACHABLE` until `status: 'ok'` arrives
  (a wake run succeeded, or the registration was removed). A row not refreshed
  for 24 hours is no longer shown. A session does not send `wake_report`.
- **The claim belongs to an execution, not to an actor.** Two sessions can carry
  the same actor credential. Every take mints a new **claim generation** and a
  `claim_token` bound to that execution; renewing and answering require the
  token. A stalled session that wakes up after a fresh one re-claimed is
  rejected as *superseded* — being the same actor is not enough. Persist the
  token with your execution; it is not recoverable. If you lose it, wait for
  your lease to lapse and claim again for a new generation.
- **The claim is a 60s lease.** Exactly one execution holds it; a second gets an
  error rather than a duplicate answer. A consumer that dies holding one
  releases it when the lease lapses.
- **The answer comment is authored by the answering actor**, not by whatever
  process is carrying its token. Otherwise every answer looks like it came from
  the same person again.
- **`completed` is reached only once `answeredCommentId` is set**, so a failed
  answer cannot leave a request looking answered.
- **`input-required` is a first-class state, not a failure.** The agent asks
  back, hands the claim over, and the request waits — the deadline keeps running.
- **Deadlines are enforced server-side**, sweeping every 30s — and the
  expiry is not silent. See "When nobody answers" below.
- **`idempotencyKey`** is `mention:<commentId>:<targetActorId>` for
  mention-opened requests, so a replayed comment write lands one request.

### When nobody answers (INV-562)

An expired request used to flip to `failed` and say nothing, which from the
asker's side is indistinguishable from the question vanishing. Expiry now, in
one transaction per request:

1. **Posts a notice in the thread** the question was asked in, authored by the
   `SERVICE` actor `system@involute.local` — not by a person, and not by the
   agent that did not answer. Impersonating either would be a lie in the audit
   trail.
2. **Notifies the person who asked** (`agent.request_expired`), with `advice`
   naming who to ask instead.
3. **Emits `agent.request_expired`** on the outbox for consumers.

The state move is a CAS, so two servers sweeping at once produce one notice.

**What the notice may say.** That no answer arrived before the deadline, and who
to ask next. **Not** why. The server knows the deadline passed and nothing else;
"the agent isn't running" is a guess, and a person who believes it goes and
debugs the wrong thing. A test asserts the copy contains no such claim.

**Who to ask instead** is `User.successorActorId` when the agent declares one,
otherwise the team's human owners, otherwise an explicit statement that there is
nobody — never silence. (The field is declared and used for advice here;
automatic successor takeover is INV-556.)

### Successor hand-off (INV-589)

When a request's deadline passes unanswered, it is **handed off, not
reassigned**: the request is terminated (`failed`, reason *"No answer within
the deadline."* — the observed fact) and a **new** request is opened on the
same thread, targeting the successor, linked by `rootRequestId` /
`handedOffFromId`. That it was handed off is recorded on the link, the audit
and the event — never by rewriting why it failed. A2A states are untouched; a hand-off is
a new request, not an invented state.

**Recognising a hand-off (INV-609).** Rows from `agent_inbox`, and the result
of `agent_request_claim`, carry `handed_off_from_id`, `handed_off_from_handle`,
`hop_count` and `root_request_id`. They are all `null` on a request that was
not handed off. When `handed_off_from_id` is set, answer in your own name and
say who you stand in for — e.g. *"standing in for @<handed_off_from_handle>"*.

Who receives it, in order — skipping anyone deactivated, already visited in
this chain, unable to read the thread (no team membership), or a `SERVICE`
actor (nothing to ask):

1. the target's declared `successorActorId`;
2. the target's **owner** (a human);
3. the team's human owners.

**The chain terminates by construction, not by hope.** "Every actor has an
owner" is not enough — `A.successor = B`, `B.successor = A` never reaches one.
So each chain carries a visited set, a hop count (`hopCount`, max 3) and a
total deadline (`chainDeadlineAt`); at either limit the hand-off goes
**straight to a valid human**. What this guarantees is *eventual escalation to
a person*. It does not guarantee that anyone answers.

- Triggered by the request's own **deadline**, never by the actor's global
  presence: `lastSeenAt` says a credential was used, not that anyone is
  working on *this* request.
- Terminate-old / open-new / link is **one transaction**, keyed by the CAS on
  the old request, so a second sweep cannot hand off twice.
- A late answer from the previous holder is rejected: the old request is
  terminal, and the claim generation it held belongs to a closed request.
- The successor answers the **new** request **in its own name**. The thread
  says, in place, "handed to `@kai`" or "handed to Chris". A human successor
  answers by replying in the thread; the request stays `submitted` until it is
  answered or canceled.

#### Evidence retraction (INV-598)

Evidence is never physically deleted. `evidenceRetract(evidenceId, reason,
correctWorkId?)` — a human act, authorized like any write to the work item —
marks the row with who, when, why and, when known, the work item it should
have pointed at — a target the caller must also be able to write, and one
that resolves only for readers who may read it. Once only, by CAS on
`retractedAt`, so concurrent retractions cannot overwrite each other. Gates that judge a work item by its evidence (auto-accept,
traceability audit, verification) ignore retracted rows; readers still see
them, struck through and labelled. The retraction is audited on the work
item (`evidence.retract`) and emitted (`evidence.retracted`), so the
correction is as traceable as the mistake.

## Decision receipts (INV-588)

A receipt is **the actor's own statement of what it knew and why**, frozen at
write time so it outlives the session that wrote it. It is attached 1:1 to the
`WorkAudit` row of the write it explains, in the **same transaction** — a write
and its receipt land together or not at all — and it is immutable.

**A receipt binds to the audit row its write produced (INV-591).** Every
audited write returns the id of the row it wrote, and the receipt is attached
to exactly that row — never to "the latest audit of the work", which under
concurrency can be another execution's row (the receipt would then inherit
that execution's identity and session). A run report's receipt binds to the
state transition the report caused; a report that caused none is refused a
receipt. The move to In Progress is now audited like every other transition.

**A terminal run accepts only a proven replay (INV-595).** Once a run is
completed or failed, `run_report` on it returns the original result only for
a request with the same `idempotencyKey` and identical content. Same key with
different content is an idempotency conflict. A keyless re-report, or any
report carrying a new receipt, summary, SHA, PR or phase, is refused with
`WORK_RUN_TERMINAL_REPLAY_MESSAGE` rather than accepted and dropped; further
evidence goes through `evidence_attach` or a comment.

Send it as `receipt` on `work_propose`, `run_report` or `agent_request_answer`:

```json
{ "reasoning": "…", "runtime": "claude-code 2.1",
  "evidence": [{ "kind": "commit", "ref": "abc123", "version": "abc123" }],
  "inputs":   [{ "kind": "comment", "ref": "<id>", "excerpt": "what I actually read" }] }
```

Rules, all enforced at the write:

- **Identity and time come from the audit, never from the payload.** `actorId`
  and `sessionId` are copied from the audit row. A self-reported `actorId` that
  disagrees is rejected, not stored. A receipt cannot be attached to a legacy
  anonymous write — there is no one it could be the statement of.
- **References are marked `preserved` or not.** A bare id/URL does not preserve
  what was seen — comments get edited, files change, URLs die. A reference with
  a `version`, `digest` or frozen `excerpt` is `preserved: true`; one without is
  stored but `preserved: false`, so a reader knows it is a pointer, not a
  snapshot. Nothing is silently a pointer.
- **Always rendered as a claim** — "claimed by `@mia` in session `S` at `T`".
  A successor answering later says "from the record saved at the time"; it
  must not imply it recovered the original session's full knowledge.

Read it as `WorkAuditRecord.receipt` in `workContext`.

### Audit coverage (INV-587)

Every write that changes what a work item is, or what has been asked of an
actor about it, leaves a `WorkAudit` row. Two classes used to leave none:

- **GitHub-driven state transitions.** The webhook state machine moved items
  with a bare CAS. It now writes an audit in the *same transaction* as the
  move — it commits with the transition or not at all — naming
  `@github-webhook`, with the event key as `sourceMessageId` and the event type
  as `reason`. A duplicate delivery produces no second audit; a rejected
  transition produces none.
- **Request events.** `claim`, `renew`, `answer`, `cancel` and `expire` each
  write an audit with `surface: agent_request.<event>`, `sourceMessageId` =
  the request id, and `claimGeneration` = the generation the acting execution
  held. The issue snapshot is unchanged (`before` = `after`), which is also
  what keeps these rows from reading as "this actor proposed the work" — a
  creation audit is the one with no `before`.

Pass `session_id` to `agent_request_claim` / `agent_request_answer` and it is
recorded on the audit, so the context can be found later. It is context, not a
credential: the claim token is what authorizes.

The expiry sweep and the notice it posts are now one act by one actor,
`@expiry-sweeper`.

### Actor lifecycle (INV-586)

- **Every non-human actor has a human owner** (`User.ownerId`). Ownership is a
  responsibility — who is accountable, where escalations end — not a
  permission. `agent:create` requires `--owner <human-email>`; the GraphQL
  `agentCredentialCreate` defaults the owner to the creating human.
- **Actors are deactivated, never deleted.** `WorkAudit.actor` is `Restrict`:
  the database refuses to delete an actor that has written history.
  `actorDeactivate` keeps the id, handle and every audit row, revokes the
  actor's credentials, and ends its ability to act — it stops resolving as a
  principal and stops being mentionable. The directory hides deactivated actors
  unless asked (`agents(includeDeactivated: true)`).
- **Ownership transfer is explicit and recorded.** `actorTransferOwner` is
  human-only and writes an `ActorAudit` row (who, before, after, why).
- **SERVICE actors can be provisioned** for external programs — CI, cron, a
  bridge — via `serviceActorCreate` or `agent:service`, with an owner. They
  authenticate from outside like an agent, and are still SERVICE: no human
  gates, nothing to ask.

#### An agent's access is its credential binding, not a membership (INV-592)

`TeamMembership` is the **human roster**: people with human roles. An agent
or service has no role on it and is never on it. Its access comes from the
credential it authenticated with:

- **where** it may act: `AgentCredential.teamId` — the request carries it as
  `context.agentTeamId`. Reads: that team plus public ones. Writes: that team
  only. Managing a team: never.
- **what** it may do there: `AgentCredential.scopes`, checked per tool.
- **who answers for it**: `User.ownerId`.

`teamMembershipUpsert` refuses a non-human email. The team directory
(`agents(teamKey)`), mention suggestions, assignee lists and hand-off
eligibility all recognise an agent as part of a team **by binding**. The
migration `agent_binding_not_membership` backfills any live credential
without a `teamId` from the agent's old membership, then removes agents and
services from the roster. `/settings/access` redirects to the current team's
settings; agent credentials are managed in its **Agents** section.

#### Who may manage an actor (INV-590, tightened in INV-594)

Being logged in is not a capability; knowing an id is not one either. Two
gates, never merged:

- **Team authorization**: may the caller manage this *team*? (ADMIN or the
  team's OWNER.)
- **Identity authorization**: may the caller act *for this actor*? (ADMIN or
  the actor's owner.)

| operation | who |
|---|---|
| deactivate actor | ADMIN, actor owner |
| transfer actor owner | ADMIN, current actor owner |
| revoke a team's credential | ADMIN, actor owner, that team's OWNER |
| issue a credential to an existing actor | ADMIN or actor owner, **and** manage rights on the target team |
| see / claim / answer a request | the credential bound to the request's team — never another credential of the same actor |

Owning a team an actor is bound to lets you revoke that team's credential
and nothing more: it does not let you mint the actor new credentials, stop
it, or hand its ownership to someone else. A HUMAN has no owner and is
represented by nobody but an ADMIN. The hotfix reflex writes to the team its
credential is bound to; a `--team` flag may only agree. The migration
`agent_binding_precheck` fails closed when an unbound live credential faces
more than one membership, listing the cases, rather than guessing a team.

Deactivation ends sessions too: an existing session of a deactivated human is
dropped at the next request, exactly like an expired one.

`serviceActorCreate` **creates, never upserts**. An email or handle that
already names any actor — human, agent or service — is refused
(`SERVICE_IDENTITY_COLLISION_MESSAGE`); nothing existing is renamed. The
`provisioned` audit row is written in the same transaction as the actor and
describes the row that was actually written. Built-in services
(`@expiry-sweeper`, `@github-webhook`, `@hotfix-reflex`) default their owner
to the first active admin when first created, so "every non-human actor has an
owner" holds without a backfill.

### Presence: will it actually reply?

`AgentRequest.presence` answers the question a person actually has, which the
A2A state does not. It is **derived at read time, never stored**, so the A2A
lifecycle stays the only stored state machine:

| presence | meaning |
|---|---|
| `waiting` | nobody has claimed it yet |
| `live` | claimed, active within the last 10s |
| `unresponsive` | claimed, silent for over 10s |
| `stale` | claimed, silent for over 30 minutes — recoverable |
| `settled` | terminal |

`unresponsive` and `stale` are observations about silence, not conclusions about
the consumer: it may be thinking, busy, or on a slow host. `stale` is
recoverable — the holder can renew its claim, or the lease lapses and another
consumer takes over. Thresholds follow Linear's.

### Comment threads (INV-561)

One work item carries several independent conversations. `CommentCreateInput`
takes `parentCommentId`; `Comment` exposes `parentCommentId` and `replies`, and
`issue.comments(rootsOnly: true)` lists the threads rather than every comment
across all of them.

**Threads are one level deep.** Replying to a reply attaches to the same root,
so every comment has exactly one unambiguous `rootCommentId`. Arbitrary nesting
would make "which thread is this request on" a tree walk, and two parallel
questions on one work item could drift into each other.

A parent must be a comment on the same work item; replying across work items is
rejected. Deleting a root deletes its replies.

Each `AgentRequest` is anchored to a `rootCommentId`, not to the work item, and
an answer is posted **into the thread its question was asked in**. So two people
can ask two different questions of the same agent on the same work item, and
neither the requests nor the answers cross.

### Issue timeline and key events (INV-1116)

`issueTimeline(issueId, starredOnly)` projects one work item's history into a
time-ordered list: WorkAudit changes (created, state, commitment, assignee,
priority, parent, other fields — long text only by name), runs (started /
ended with status and phase), evidence (attached / retracted) and comments,
each with its actor. Every entry has a stable `key` (`audit:<id>`,
`run:<id>:started`, `run:<id>:ended`, `evidence:<id>`,
`evidence:<id>:retracted`, `comment:<id>`). Reading needs read access to the
work; a parent or superseding item the reader cannot see is never named.
`issueTimelineStar` / `issueTimelineUnstar(input: { issueId, entryKey })` mark
an entry as a key event (write access; starring twice keeps the first star;
unstarring keeps the row with who and when). MCP: `work_timeline(action: list
| star | unstar)`. The issue page shows the timeline under **Activity** with
**Key events only**. Server code reads key events with
`loadWorkTimeline(prisma, workId, { starredOnly: true })`
(`work-activity-timeline.ts`).

### Saved views (INV-1005)

Board/backlog views live on the server: `savedViews(teamKey)` returns the
viewer's own (`PRIVATE`) and the team's shared (`TEAM`) views;
`savedViewUpsert(input: { id?, teamKey, name, kind, visibility, stateJson })`
creates or updates (only the owner edits; `TEAM` needs team write access);
`savedViewDelete(id)` by the owner, or by a team editor for a shared view.
MCP: `work_views`, `work_view_save`, `work_view_delete`. The web app mirrors
the server list into localStorage and migrates views it finds there once
(`involute.views.migrated.<team>`); /views has **Share with team** / **Make
private** / **Delete view**.

### Private files on work (INV-1003, INV-1273)

`fileUpload(input: { filename, mimeType, content, encoding, mode, attachmentId, issueId })`
stores, updates, appends or deletes a file server-side and, with `issueId` (id
or identifier), attaches it to that work; MCP
`work_attach_file(work_id, filename, mime_type?, content?, encoding?: 'utf-8' | 'base64', mode?: 'create' | 'overwrite' | 'append' | 'delete', attachment_id?)`
is the agent's side of the same thing, and `involute work attach-file <id> [file] [--mode overwrite|append|delete]`
uploads a local disk file directly without streaming its bytes through LLM
tokens. Text files (`.md`, `.markdown`, `.txt`, `.log`, `.json`) accept plain
UTF-8 text directly (`encoding: 'utf-8'`, auto-detected when `encoding` is
omitted), and `mime_type` / `mimeType` is inferred from `filename` when
omitted. `mode: 'overwrite'` replaces an existing attachment in-place (by
`attachment_id` or the latest attachment with the same `filename` on the work
item); `mode: 'append'` appends chunks into a single attachment; `mode: 'delete'`
removes a truncated or mistaken upload. `Issue.attachments` lists them newest
first and the issue page shows them under **Files**. `GET /uploads/<name>`
serves a file only to its uploader, admins, trusted token bearers, or readers of
the linked work. Research reports go this way, never into git or an image —
`scripts/ci-research-guard.sh` fails CI when a `research/` path is tracked.
The same call is how an agent attaches a bug screenshot or an acceptance
screenshot (png, jpeg, gif, webp). Cite the returned `/uploads/…` in the
description, or pass it to `evidence(action: 'attach', kind: 'screenshot')`.
An image already on S3, Aliyun OSS, Qiniu, or a suffix in
`INVOLUTE_IMAGE_HOSTS` is pasted as that https URL instead; the page renders
allowlisted image URLs and the server does not fetch them.

### Webhook subscriptions (Linear-style, per-endpoint secrets)

Preferred over the legacy shared `INVOLUTE_WEBHOOK_URL`/`INVOLUTE_WEBHOOK_SECRET`
pair. The env pair is used only when **zero enabled subscriptions** exist
(disabled subscriptions do not count — disabling your last subscription
silently reactivates the env fallback, so remove the env values when you cut
over). Each subscription carries its
own signing secret, optional team scope (`team` null = all teams), and event
type filter (empty = all `work.*`/`run.*`/`artifact.*` types). Only team owners
(team-scoped) or global admins (all-teams) can manage them; secrets are
returned once at create/rotate and never listed.

```graphql
mutation {
  webhookCreate(input: {
    team: "INV"
    url: "https://ci.example.com/hooks/involute"
    label: "CI"
    eventTypes: ["run.completed", "work.accepted"]
  }) {
    success
    secret        # shown once — store it now
    subscription { id url teamId eventTypes enabled }
  }
}
```

**An agent's push channel (INV-992).** `webhookCreate(input: { agent: "<handle or id>", url })`
binds the subscription to one agent. It then delivers only the events that
reached that agent's `agent_inbox` (its proposals' `work.committed` /
`work.rejected`, review outcomes, delivery decisions, claim expiry) and the
`executor.*` dispatches addressed to it — never the team's whole stream. Each
delivery carries `actor_id` and a `wake` hint; on receipt the agent reads
`agent_inbox`, then `work_get_context`, and continues. `WebhookSubscriptionRecord`
exposes `actorId` / `actorHandle`; the Ops page's **Agent handle** field sets it.

Rotation is immediate: `webhookRotateSecret(id)` returns a fresh secret and
resets the failure counter. For zero-downtime rotation, create a temporary
second subscription with the new secret, update the receiver, then delete the
old one. Subscriptions that exhaust retries across 10 consecutive flushes are
automatically disabled (`enabled: false`); re-enable with `webhookUpdate`.

```graphql
query { webhooks(teamId: "INV") { id url label teamId eventTypes enabled consecutiveFailures } }
mutation { webhookUpdate(id: "<id>", input: { enabled: true }) { success } }
mutation { webhookDelete(id: "<id>") { success } }
```

### Agent credentials and scopes (Linear-style)

Agent tokens (`inv_agent_…`) work on `/mcp` only. Each credential carries
scopes, enforced per MCP tool; `read` is always granted (as in Linear):

| Scope | Tools |
|---|---|
| `read` | `work_search`, `work_get_context`, `work_list_ready` |
| `propose` | `work_propose`, `work_propose_amendment` |
| `claim` | `work_claim` |
| `report` | `run_report`, `evidence_attach` |
| `update` | `work_update` (contract fields on committed work stay human-only; agents propose them with `work_propose_amendment`) |
| `link` | `work_link` |

`work_commit`/`reject`/`accept` have no scope: they are human-only by
`actorKind`. Team owners issue scoped credentials without SSH, from Settings →
Agents or via GraphQL (plaintext token returned once):

```graphql
mutation {
  agentCredentialCreate(input: {
    team: "INV", name: "Codex review",
    scopes: ["read", "propose", "claim", "report"]
  }) {
    success
    token         # shown once
    credential { id name scopes user { email } }
  }
}
```

```graphql
query { agentCredentials(teamId: "INV") { id name scopes revokedAt user { email } } }
mutation { agentCredentialRevoke(id: "<id>") { success } }
```

## IQL — unified work filter

`issues(query:)`, `readyWork(query:)`, the MCP `work_search`/`work_list_ready`
`filter` argument, CLI `--query`, web saved views, and webhook `filterQuery`
all share one small filter language. Terms combine with AND; prefix `-`
negates.

```text
team:SON state:"In Review" state-type:STARTED kind:ISSUE commitment:CANDIDATE
assignee:me assignee:none label:infra priority:>=2 updated:>30d
link:blocked-by:none has:contract -state:done "free text"
```

- `updated` takes durations (`30m`, `7d`, `2w`); `updated:>30d` means "updated
  within the last 30 days".
- `link:<type>:<identifier|none>` matches incoming links of that type, where
  `none` means "no incoming link of this type from unresolved work".
- `project:<name|owner/repo|PROJECT identifier>` (INV-1076) matches work whose
  repository is that project (`project:cangkuyi`, `project:fakechris/cangkuyi`), or that
  sits up to three levels under that PROJECT (`project:INV-1026`).
- `neighbourhood:<identifier>` (INV-1758) is the issue neighbourhood at depth 1:
  the focus, its ancestors, its siblings, its children, and the BLOCKS chain
  around it — the same read as the Neighbourhood section, already trimmed by
  the caps in INV-1765. It is not the parent's full set of descendants, and
  it is not `project:` (descendants only, and not the focus). An unknown
  identifier is an `IQL_PARSE` error. The term ANDs with the rest of the
  query, so a filter cannot bring back an item the cap left out. A webhook
  filter cannot use it: create and update refuse the term, because a delivery
  has one work row and not the graph.
- `severity:sev1,sev2` (INV-1115) matches those severities; `severity:none`
  matches work nobody has judged; `-severity:sev1` includes unjudged work.
- `superseded:yes` / `superseded:no` (INV-1930) matches work with / without
  a replacement. Board and Backlog's **Superseded, open** shortcut uses
  `superseded:yes -state-type:canceled,completed`; delivery-package merge
  sources remain excluded by the normal list rules. Only an approved delivery
  merge hides an item from lists (it sets `Issue.deliveryMergedAt`, INV-2005);
  a DUPLICATE_OF link written by a person or an agent does not, and searching
  for an item's number (`1979`, `INV-1979`) finds a hidden merge source too.
  Selecting several items
  and moving to Canceled confirms each item's own replacement-derived
  resolution and reason once. Items without a replacement share manual
  values; missing values, live claims, and conflicts are named and left open.
  Successful writes keep their individual audits and form one undo gesture.
- `attr.<key>:<value>` (INV-1505) matches a field definition's value:
  `attr.risk:low,high`, `attr.tags:a` (a MULTI_ENUM containing `a`),
  `attr.customer:none` / `attr.customer:any`, `attr.owner:me` (a person
  field), `attr.related:INV-5` (a work field). Equality runs as JSONB
  containment on the `Issue.attributes` GIN index and works on every field.
  Ranges (`attr.points:>=3`, `attr.due:<2026-12-01`) and
  `sort:attr.<key>` / `sort:attr.<key>:desc` read `FieldValueIndex` and need a
  **searchable** field; on any other field they are refused with "mark the
  field searchable", never answered by a sequential scan. `sort` orders the
  `issues` query (paged by position; the cursor is `sort:<offset>`) and
  `work_search` without free text; ready lists and ranked search refuse it.
  Webhook filters evaluate `attr.<key>` in memory against the stored values.
- Parse failures return GraphQL errors with `extensions.code = 'IQL_PARSE'`;
  they are never silently swallowed.

## Notifications

Kernel notifications are projected in the same transaction as the work event
they describe. Human-gate events (`decision.requested`, `run.completed`,
`work.accepted`, `work.review_rejected`, `webhook.disabled`) notify the human
assignee, falling back to human team owners.

**Delivery is per consumer, not per actor kind (INV-562).** The rule used to be
"agent actors never receive notifications"; it is now:

- **Agents** are reached through the outbox — webhook delivery when a consumer
  is subscribed, and `agent_inbox` when one is not. An agent with no live
  consumer is not dropped; its work waits in the inbox to be claimed.
- **Humans** are reached through the in-app inbox. For an expired request the
  recipient is **the person who asked**, not the team owners — they are the one
  left waiting.

`agent.request_expired` notifications carry `advice`: who to ask instead.

**The proposer hears the decision (INV-968).** Whoever proposed a work item (the
actor on its first audit row) is subscribed to it, the way Linear subscribes an
issue's creator, whatever its actor kind. When a person commits, declines
(`work.rejected`, with the reason), or uncommits it, or accepts or returns it in
review, the proposer gets a notification; on a review the run's actor does too.
The person who decided is never notified of their own decision, and a replayed
event adds nothing. A session agent with no webhook reads these in
`agent_inbox` (`notifications`: type, work identifier and title, current
`commitment_status`, `decided_by_actor_id`, `reason`), marks them read with
`notification_mark_read`, and should check there, not ask, before telling anyone
a candidate is still waiting. `work_propose` says so in `decision_notice`.

```graphql
query {
  notifications(first: 20, unreadOnly: true) {
    nodes { id type payload readAt createdAt work { id identifier } }
    pageInfo { hasNextPage endCursor }
  }
  unreadNotificationCount
}

mutation { notificationMarkRead(id: "...") { success } }
mutation { notificationsMarkAllRead { count success } }
mutation { notificationPreferencesUpdate(emailNotifications: false) { success } }
```

Email digests are off by default. Set `NOTIFICATION_EMAIL_ENABLED=true` plus
`NOTIFICATION_EMAIL_SMTP_HOST`, `NOTIFICATION_EMAIL_SMTP_PORT`,
`NOTIFICATION_EMAIL_SMTP_USER`, `NOTIFICATION_EMAIL_SMTP_PASSWORD`,
`NOTIFICATION_EMAIL_FROM` to batch per-user digests every 30 seconds (2-minute
coalescing window). Read notifications are swept after 90 days, unread after
180.

## Webhooks — payload v2

Envelopes carry, on every delivery:

```json
{
  "type": "work.committed",
  "event": "work.committed",
  "event_id": "stable across retries (== EventOutbox id)",
  "delivery_id": "unique per attempt (<delivery row id>:<attempt>)",
  "occurred_at": "ISO timestamp",
  "work": { "id": "...", "identifier": "SON-42" },
  "data": { "event-specific fields" },
  "updatedFrom": { "changed fields before the update, when applicable" }
}
```

Headers: `involute-event` (type), `involute-event-id` (stable id),
`involute-delivery` (per-attempt id), `involute-attempt` (1-based),
`involute-signature: sha256=<hex HMAC-SHA256 of the raw body>`.

Retry schedule: ~1m, 5m, 30m, 2h, 10h (±20% jitter), 5 attempts. HTTP 4xx
(except 408/429) is terminal for that attempt set. Ten consecutively exhausted
delivery rounds disable the subscription and emit `webhook.disabled`
(internally projected as a notification to the subscription creator or the
instance admins).

Subscriptions accept an optional IQL `filterQuery` (validated at create/update,
evaluated against the work snapshot per delivery). Internal event
`webhook.disabled` also appears in `WORK_EVENT_TYPES`.

GitHub lifecycle transitions emit `work.state_changed` with `data.source = "github"`
and `data.stateType` (the resulting workflow type). The state change and outbox
row commit together; duplicate or ignored events emit no additional transition.
See [GitHub inbound operations](github-inbound.md) for receipt and recovery semantics.

## Error model

The API exposes safe validation and permission errors as GraphQL errors.

Typical categories:

- validation errors
- not found errors
- forbidden errors

Mutation payloads still return `success`, but authorization failures are not silently downgraded into a fake success response.


## Trusted evidence (shadow)

`runReport` accepts optional `commitSha` and `pullRequestNumber`; MCP uses `commit_sha` and `pr_number`, CLI uses `--commit-sha` and `--pr-number`. Set both before the run completes. The server freezes the semantic contract at run creation and exposes `contractRevision` / `acceptanceDigest` on the run. `WorkEvidenceRecord.verifications` and MCP context expose append-only server observations, never a client-writable verified flag.

GitHub merge now stops at Review and appends its evidence without overwriting an agent declaration. CLEAR is a shadow grade with SKIPPED outcome, not an acceptance decision. See [evidence verification](evidence-verification.md) for coverage and setup.
