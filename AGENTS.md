# Involute Agent Guide & Protocol

This repository is bound to the **Involute Work-Graph Kernel** for task tracking, milestone delivery, and auditable agent collaboration.

## 1. Project Binding

- **Repository**: `fakechris/Involute`
- **Team Key**: `INV`
- **Root Project Identifier**: `INV-79`
- **Root Project UUID**: `ee47bd7b-5aa4-4ca4-95b3-701b4ab4ecef`
- **Web UI**: [https://involute.lumenopen.com/](https://involute.lumenopen.com/)
- **Candidate Review Queue**: [https://involute.lumenopen.com/candidates](https://involute.lumenopen.com/candidates)
- **Work Graph Observation**: [https://involute.lumenopen.com/graph](https://involute.lumenopen.com/graph)

## 2. MCP Connection Configuration

Pick the endpoint matching where the agent is running:

| Agent Environment | MCP Endpoint URL | Notes |
|---|---|---|
| **Public / Remote / Developer Machine** (e.g. Mac, Cursor, Codex, Claude Code) | `https://involute.lumenopen.com/mcp` (or `/mcp/readonly`) | Global HTTPS via Cloudflare |
| **Tailscale Direct** | `http://100.97.55.41:80/mcp` | Direct connection via Tailnet to oracle_5 |
| **Local on Box (oracle_5)** | `http://127.0.0.1:4200/mcp` (or `/mcp/readonly`) | Loopback connection on the host |

- **Auth Header**: `Authorization: Bearer <AGENT_TOKEN>`
- **Token Format**: `inv_agent_...` minted via Settings → Agents or `pnpm --filter @lumenopen/involute-server agent:create`.
- **Security Rule**: Tokens are stored strictly in agent secret storage. **Never commit tokens or write them to repository files.**

## 3. Work-Graph Hierarchy & Lifecycle

Involute enforces a strict boundary between automated agent suggestions and committed execution:

```mermaid
flowchart TD
    A["Agent calls work_propose"] --> B["CANDIDATE Queue (/candidates)"]
    B -->|"Human reviews & commits (work_commit)"| C["COMMITTED Queue (Board & Backlog)"]
    C -->|"Agent leases task (work_claim)"| D["In Progress (Leased)"]
    D -->|"run_report & evidence(attach)"| E["In Review (/in-review)"]
    E -->|"Human Review"| F["Done"]
```

### Why items appear in Candidates first
- `work_propose` creates work with `commitmentStatus: 'CANDIDATE'`.
- The active **Board** (`/`) and **Backlog** (`/backlog`) intentionally query `commitmentStatus: 'COMMITTED'` only to prevent automated agents from polluting the active queue.
- All proposed milestones and tasks wait at [https://involute.lumenopen.com/candidates](https://involute.lumenopen.com/candidates) for human approval.
- Once committed by a human, items become active and eligible for `work_claim`.

## 4. Agent Operational Rules

1. **Search Before Proposing**: Always execute `work_search` to avoid duplicate titles or redundant milestones.
2. **Propose, Never Unilaterally Commit**: Agents propose candidates (`kind: 'MILESTONE'` or `'ISSUE'`); only humans commit them. Every proposal carries the `acceptance` contract field (INV-1449, §5.2 — the server refuses agent proposals without it). Specify `initial_state: 'REVIEW' | 'STARTED' | 'UNSTARTED'` on `work_propose` so committed items route directly to the proper phase upon human approval. **Two exceptions — bugs (decision INV-787, §12.5)**: a bug filed with a parent, a priority and steps to reproduce is committed at once; **incidents (INV-1123, §14)**: an incident declared with a parent, a severity and an impact statement is committed at once, In Progress. **Autonomy policy (INV-1486 / INV-1491)**: in a team or project set to L1 or higher (docs/autonomy-policy.md), a bug / improvement candidate with steps, acceptance and priority High or lower is committed by the **Autonomy Gate** service actor the moment it is proposed, and an amendment that only changes `verification` is accepted at once; the agent still never commits or accepts anything itself, the audit names the policy and its version, and a person can return the item from Needs you → Handled for you. Anything the policy does not cover waits for a person as before. At **L3** (INV-1493, decision INV-1497 superseding INV-571) a candidate the team's intake rule matches is committed and handed to an agent trusted at L3 as a request in its `agent_inbox`; an agent may delegate part of committed work to another agent **only** with `agent_request(action: 'delegate', work_id, target_id, body, budget_units)` — a root request or policy commit, a hop count under the chain limit and a budget deducted from the chain are required, a cycle or an exhausted budget is refused (the owner is then asked in Needs you); mentioning an agent still only comments. When an L3 item reaches Done the Autonomy Gate posts one templated completion reply and the filer gets one notification.
3. **No Scratchpad Pollution**: Do not dump local grep output, shell logs, or transient scratchpad thoughts into Involute. Only track discrete, independently acceptable deliverables.
4. **Claim-Driven Execution**: Call `work_claim` to lease a specific task after confirmation — on committed work, `work_update` refuses direct agent transitions to `STARTED` (use `work_claim`) or `REVIEW` (use `run_report(status: 'completed')`; Type: Incident with `resolved_at` is exempted, INV-3509). **A lease runs out while you cannot act** — the machine sleeps, the model quota answers 429 — and the server then fails your run and returns the work to Ready (INV-991). So:
   - claim long work with a lease that covers it (`lease_seconds: 28800` for a working day; the default is 2 hours), and renew it with `work_claim` (same `claim_token`) when you pass a checkpoint;
   - keep the machine awake while you work (`caffeinate -i <agent command>` on macOS); a closed lid still sleeps;
   - commit and push as you go, so a stop never strands unpushed work;
   - to be woken while your session is closed, register it with the local runner (`involute runner register … -- <wake command>`, then `involute runner start` on that machine; docs/agent-setup.md): it reads your `agent_inbox` and runs the wake command with what is waiting on stdin — handle each row and ack it. Two failed wake runs in a row put one item in your owner's Needs you (INV-4028);
   - when you know you will wait (quota, a person, CI), say so first: `run_report(status: 'blocked', summary: 'waiting for … until …')`;
   - back after a lapse, `work_claim` again: within 72 hours, when nobody else has taken the work and its contract is unchanged, **the same run reopens** under the new token — the result carries `resumed_run` and the audit records the gap (INV-2333). Keep reporting on that run; do not explain the gap by hand. Otherwise the claim starts a new run as before.
5. **Report Runs with Evidence**: As execution progresses, record phases with `run_report`. A `work.scheduled_run` notification (INV-1582) is a round of a scheduled item: claim it, do the round, report `run_report(status: 'completed', schedule_round: <round>)` — recorded as a run, the work's state unchanged; a person sets, pauses or removes the schedule on the issue page. A completed report names what it leaves behind (INV-1231): `followups: { work_ids: [...] }` for the work it led to (propose or file it first; each is linked DISCOVERED_DURING), or `followups: { none_reason: '...' }` — warned until 2026-11-17, refused after. If the work outlived your claim and a PR already moved it to In Review, file the completed run without `claim_token` — allowed for the agent whose claim expired in the last 72 hours while nobody else holds it; the work stays In Review and the audit marks the run late (INV-1704). Do not move it back to In Progress to re-claim. A pull request opened before anyone claimed the work moved it to In Review (claim first — the branch name comes from the claim, §8.5)? `work_claim` still works there while the PR put it in Review and no run on it has completed; the work stays In Review, the audit says why, and you report the completed run under that claim (INV-2348). Code work names what was delivered (INV-1673, INV-3509): on a code-repository `ISSUE` (non-research, non-incident, non-scheduled), a completed report **must** carry either `commit_sha` — the full 40-character SHA `git rev-parse HEAD` printed after pushing, never typed or completed from a short one: the server looks the commit up in the repository and refuses one GitHub/GitLab says is not there, or records it with a warning when it cannot check (INV-2334) — or an explicit `no_commit_reason` explaining why no code commit was produced (e.g. config-only change, no code change needed, or change in another repository); `pr_number` stays optional for local/direct-push repos and is recommended whenever a PR/MR exists. Links to outside systems (a Sentry issue, a dashboard) are attached with `evidence(action: 'attach')` — the issue page shows them under Commits & links; without any, run_report warns and /hygiene lists the item. On completion, attach durable evidence (PR, commit SHA, test exit code, or artifact URL) with `evidence(action: 'attach')` (the old name `evidence_attach` still works for one version, INV-1046).
6. **In Review, Never Done — except research (INV-912)**: Agents transition tasks to `In Review`. Moving work to `Done` is reserved for human review. Evidence verification is shadow-only, even when its grade is `CLEAR`. **One exception — Type: Research**: a research ISSUE's deliverable is the item itself, so once a person has committed it an agent may move it to `Done` (`work_update(state: 'DONE')`), or propose it with `initial_state: 'DONE'` so committing it lands in Done. Refused when the item is not a committed ISSUE, is claimed by another actor, or lacks the three-section description. Agents never set `CANCELED`; every other Type and kind still stops at `In Review`.
7. **Competitive Research Isolation (竞品分析隔离铁律)**:
   - **绝对禁令**：严禁将任何外部竞品（如 Linear、Plane、Jira 等）的调研文档、逆向代码、架构借用分析提交到 Git 版本库，严禁放在 `docs/` 等公开文档目录中。
   - **专属隔离目录**：所有竞品分析与调研报告必须统一存放在仓库根目录的 `research/` 目录中。
   - **强制 Git 忽略**：`research/` 目录必须在 `.gitignore` 中被严格忽略，确保零代码污染、零合规与版权风险。
8. **Placement — every item has one parent (工作图规范 v1, INV-718)**:
   - Legal `CONTAINS`: PROJECT → MILESTONE / DECISION / EPIC / ISSUE; MILESTONE → EPIC / ISSUE; EPIC → ISSUE; ISSUE → ISSUE (sub-issue). An ISSUE directly under a PROJECT is shown as **No milestone**.
   - Move existing work with `work_update(parent_id, expected_revision)`; the parent accepts an identifier or UUID and must pass existing access, team, repository, hierarchy and cycle checks. Never remove CONTAINS to detach work.
   - Pass `parent_id` on `work_propose`. Committing is **refused** without exactly one parent (every kind but PROJECT), so an agent proposal with no parent — no `parent_id` and no related item to inherit one from — or under rejected work is **refused at `work_propose`** (INV-2193); so is one missing a required field. A person may still leave placement to the commit. The Candidates page lists each candidate's `commitBlockers` and a batch commit stops before sending when any selected item has one.
   - `DISCOVERED_DURING` / `DERIVED_FROM` proposals without `parent_id` inherit the related item's nearest legal same-repository ancestor; the result says where they landed.
9. **Relations — record what the text says (INV-720)**:
   - Mentioning `INV-123` (or a project alias prefix) in a description, contract field or comment records `RELATED_TO` automatically.
   - If the source material says an item depends on / must come after another, record `BLOCKS`: `work_propose(blocked_by: [...], blocks: [...])` or `work_relate(action: 'link')`. `work_commit` warns about dependency wording without `BLOCKS`. **Never invent dependencies or structure.**
   - Correct an erroneous directed relation with `work_relate(action: 'unlink', from_id, to_id, type)` before creating its replacement. CONTAINS is refused; use the explicit parent update above. Both endpoints require write access.
   - Before proposing several related items, lay out the whole tree (parents, blockers) and check it; when the source is ambiguous, propose an outline for review instead of guessing.
10. **Research is an ISSUE labelled `research` (INV-721)**: see §11.4.
11. **Bugs carry the Type label Bug (INV-748/749)**: `labels: ['bug']` (any casing). Type is Bug / Feature / Improvement / Research (INV-912) / Incident (INV-1123), at most one per item; a second Type is refused. See §12 (bugs) and §14 (incidents).
12. **Permissions are specified in `docs/permissions.md` (INV-846)**: who can sign in (invite-only plus approved domains), workspace roles Admin / Member / Guest, team roles Viewer / Editor (EDITOR) / Owner, team lifecycle and where each control lives. Read it before changing any access rule; every rule there has a server test.
13. **Every person's job has a screen (INV-795)**: when a change makes something a person's job — a rule that refuses agents ("ask a human"), a new mutation, a notification sent to people — the same change ships the web entry point where a person does it and registers it in `packages/server/src/human-surface.ts` (or records it as a gap with the open item tracking it). A field agents can write through MCP must also be writable through the GraphQL input the web app uses. `human-surface.test.ts` and `mcp-graphql-parity.test.ts` enforce both in CI. Every mutation payload carries `message`, so a refused save can say why. **The rule runs both ways (INV-1004)**: a GraphQL query or mutation with no MCP tool needs an entry in `QUERY_EXEMPTIONS` / `MCP_EXEMPTIONS` naming the work item or DECISION behind it; a MCP tool with no GraphQL counterpart needs `AGENT_ONLY_TOOLS` / `AGENT_ONLY_READ_TOOLS`; a field present on both must be typed the same (`FIELD_TYPE_EXCEPTIONS` for a deliberate difference); every `web` entry in `human-surface.ts` names the web test that clicks it (or `{ tracking: 'INV-…' }`). **A person's job also waits where people look (INV-1095)**: a new "must be done by a person" rule must, in the same change, appear in the Needs you queue (`/todo`) and its count — declare `attention` (an attention kind, or `{ none: '<reason> (INV-…)' }`) on its `HUMAN_GATES` entry and `actionable` (an attention kind or `'info'`, matching `ACTIONABLE_NOTIFICATION_KINDS`) on its `NOTIFICATION_SURFACES` entry; `human-surface.test.ts` also checks that every attention kind has a loader, a test that sees it appear and go, and a decision that resolves its notifications. The tables in `packages/server/src/action-capabilities.ts` and `human-surface.ts` are owned (CODEOWNERS).
14. **Each agent has a push channel (INV-992)**: a webhook subscription created with `agent: <handle>` (Ops page → Add webhook → *Agent handle*, or `webhookCreate`) delivers only what reaches that agent's `agent_inbox` (commit / reject / review / delivery decisions, claim expiry) and the `executor.*` dispatches addressed to it. A long-running agent listens there instead of polling; on a push it reads `agent_inbox`, then `work_get_context`, and continues.
15. **A wrong contract is amended, not retyped (INV-869)**: agents cannot rewrite the contract of committed work (acceptance / scope / verification / outcome / constraints). When it is wrong, call `work_propose_amendment` with the new values and a reason that says where the right rule is written; the owner is notified and accepts (applied as their own edit) or rejects with a note in the Contract section of the issue or work page. The decision arrives in your `agent_inbox` (`contract.amendment_accepted` / `contract.amendment_rejected`, INV-1093) and stays in `work_get_context` (`contractAmendments`). Do not leave the fix only in a run summary.
16. **Status is read, not remembered (INV-1245 / INV-1246)**: work state changes asynchronously without telling you — a person may silently commit, decline, uncommit, accept, return, or amend work at any time in the Web UI or CLI. Before starting a turn or stating any item's status (`CANDIDATE` vs `COMMITTED` vs `REJECTED`, workflow state, or review outcome), read `agent_inbox` (and pass `ack: [...]` to clear handled notifications) or read `commitmentStatus` with `work_get_context` — never report status from session memory. When you have unread notifications, non-`agent_inbox` MCP tool responses on `/mcp` piggyback an `unread_decisions` reminder (`{ count, latest, hint }`): `latest` lists a person's decisions first, each batch with all its `identifiers`, and "committed" / "lease expired" on work you have since claimed or run, or that reached Review / Done / Canceled, stop counting by themselves (INV-2341); ack what you have read with `agent_inbox(ack: [...])`; to drop an old backlog at once, `agent_inbox(ack_before: <time>, repository)` marks read everything up to that time, including rows not on the page you read. `agent_inbox` and `commitmentStatus` remain the source of truth. Tokens are issued per kind of agent, not per project, so one identity may work in several projects: read and ack your own project's notifications with `agent_inbox(repository: 'owner/name' | alias | PROJECT item)` and leave the rest (INV-1545); a call about one project's work gets that project's `unread_decisions` (with `repository` and the overall `total`).

17. **Web UI follows `docs/design-system.md` (INV-1311 / INV-1536)**: before changing anything under `packages/web`, read it and reuse its primitives (§4 catalogue) instead of writing a new one — page skeleton, controls, buttons, dialogs, list rows, status, Markdown, work references (`WorkReference` / `WorkReferenceText`: a work identifier in any text) and `ProjectBadge` (the project a piece of work belongs to). A new shared component is added to the §4 catalogue in the same change. `styles/design-guard.test.ts` enforces the mechanical rules in CI. **Words on screen follow §3 rule 12 of the same doc (INV-2134)**: one word per concept from its vocabulary table (Accept / Return for finished work, Commit / Decline for candidates, Approve / Decline for contract and delivery changes, the workflow state names as written), a button says its result, and no tool names, enum values, ticket numbers or repository paths in text a person reads — the guard checks JSX text and text attributes.

## 5. First-Time Onboarding Blueprint (首次接入黄金规范)

When an agent onboards a repository for the first time, it MUST get everything right in one pass to avoid unreadable, blank, or falsely unstarted work:

1. **Strict 3-Tier Hierarchy (严谨三层拓扑)**:
   - Root: One `kind: 'PROJECT'` matching `<owner/repo>`.
   - Mid-tier: `kind: 'MILESTONE'` (delivery phases) linked to PROJECT via `CONTAINS`.
   - Leaf-tier: `kind: 'ISSUE'` (independently acceptable units) linked to corresponding MILESTONE via `CONTAINS` (or directly under the PROJECT as "No milestone"). No orphan issues — committing an item without a parent is refused (§4.8).
2. **Mandatory Rich Structured Chinese Descriptions (强制提供结构化中文详细描述)**:
   - **Absolute prohibition**: `description: null`, empty text, or brief `ref docs/...` links.
   - Every proposal MUST structure `description` with:
     - `### 1. 目标与架构定位`: Role in system architecture, why it is needed.
     - `### 2. 核心功能与交付范围`: Exact modules, UI components, APIs, behavior changes.
     - `### 3. 验收标准与验证方案`: Concrete vitest/jest commands, exit 0 criteria, PR checks.
   - **Mandatory `acceptance` field (INV-1449)**: every agent proposal MUST also pass the `acceptance` contract field — commit refuses blank acceptance and agents cannot add it after commit, so an acceptance-less candidate blocks the batch commit until a person fills the box by hand. The server refuses such proposals at `work_propose` time (same rule as bugs since INV-836). Draw `acceptance` from §3 of the description (a condensed version works well); bugs and incidents keep their own rules.
3. **Codebase Reality Alignment & Candidate Initial State (现状与代码真实进度对齐)**:
   - **Direct State Routing via `initial_state` in `work_propose`**:
     `work_propose` accepts `initial_state: 'REVIEW' | 'STARTED' | 'UNSTARTED' | 'BACKLOG'` (or `'IN_REVIEW' | 'IN_PROGRESS' | 'READY'`).
     - **For historical features already working and passing tests**: MUST pass `initial_state: 'REVIEW'` when calling `work_propose`! When the human commits (via Web UI `/candidates` or CLI batch-commit), the work item is **directly committed into `In Review`**, without needing a secondary claim->report cycle.
     - **For in-flight / ongoing work**: Pass `initial_state: 'STARTED'` to land directly in `In Progress`.
     - **For genuinely unstarted work in immediate active cycle**: Pass `initial_state: 'UNSTARTED'` (default) to land in `Ready`.
     - **For future roadmap items, subsequent milestones (M2+), tech debt, or unscheduled tasks**: Pass `initial_state: 'BACKLOG'` to land in `Backlog`. This prevents polluting the active board's Ready column and avoids premature agent auto-claiming.
     - **Hard Guardrail**: Candidate `initial_state` can NEVER be `CANCELED`, nor `COMPLETED` (`Done`) except for a research ISSUE (Type: Research, INV-912). Agents stop at `In Review`; `Done` is human-gated.
4. **Batch Presentation**:
   - Present a formatted Markdown tree of proposed items to the user.
   - Point the human to the Candidate queue with project filter pre-selected: `https://involute.lumenopen.com/candidates?project=<owner/repo>`.

## 6. Human-Delegated Batch Commitment Protocol

When a human operator explicitly instructs the agent:
> *"这批全部通过，帮我批量 commit"* (or *"commit all candidates for repo X"*)

The agent acts as an authorized batch executor under direct human delegation. The execution paths are:

1. **Agent CLI Execution Path**:
   ```bash
   pnpm --filter @lumenopen/involute-server candidates:batch-commit [--repo <owner/repo>] [--team <teamKey>]
   ```
   - Commits all matching candidates on behalf of the human owner.
   - Enqueues `work.committed` events and records an immutable `WorkAudit` trail.
   - Assigns work to the designated human team member.

2. **Web UI Batch Actions (Linear-Style)**:
   - Operators can visit [https://involute.lumenopen.com/candidates](https://involute.lumenopen.com/candidates).
   - Use the **Project Switcher** pills to isolate a repository (`fakechris/Involute`, `fakechris/lumenbox`, or `All Projects`).
   - Click **Select all visible** (or select specific cards).
   - Select the target Human Owner and click **Batch Commit (N)** on the floating batch bar to commit the whole batch in 1 click.

## 7. Unplanned Work & Hotfix Protocol (即时热修与计划外工作自动闭环法则)

Any bugfix or unplanned modification touching product source code MUST adhere to this automatic reflex:

1. **触发时机 (Trigger)**:
   当 Agent 在排查、重构或交付其他任务时，修改了**超出当前 Claim 任务原始范围**的代码（例如修复了底层公共库、修了系统服务 Bug、更新了通信协议）。
2. **执行原则（动量优先 - Momentum First）**:
   Agent 可以先就地改好代码、通过本地类型检查与自动化测试，绝不打断工程修复的心流与动量。
3. **自动化闭环（禁止幽灵代码 - No Ghost Fixes）**:
   - **在向用户输出回复前，Agent 必须强制调用 `work_propose`**；
   - 参数固定为：
     - `kind: 'ISSUE'`
     - `acceptance`：必带（INV-1449）——commit 拒绝空验收标准且 agent 事后不能补，缺了只会卡住批量提交；从描述 §3 提炼即可
     - `related_work_id: <当前处理任务ID 或 所属父里程碑ID>`
     - `related_work_type: 'DISCOVERED_DURING'`
     - `parent_id`：可省略——省略时自动继承被关联项所在的里程碑（同仓库）；跨仓库发现的问题必须显式给出目标仓库的父级（§4.8）
     - 若是 bug，调用 `work_file_bug`（或 `work_propose` 带 `labels: ['bug']`），必带 `priority`（1–4，设 SLA）、`steps_to_reproduce` 与 `acceptance`（直接承诺后 agent 不能再补验收标准，缺了就无法 claim）：有父级（显式或继承）时直接承诺，不进 Candidates；缺任一项则拒绝（见 §12.5）。当场已修好的再加 `initial_state: 'REVIEW'`，并带 `commit_sha` / `pr_number` / `evidence_url`（可加 `summary`）：服务端自动生成已完成的 run 并挂上证据，审阅者能直接看到修复（INV-997）；只带 REVIEW 不带证据会被拒绝
   - 必须自动生成标准的结构化中文描述：
     - `### 1. 目标与架构定位`
     - `### 2. 核心功能与交付范围`
     - `### 3. 验收标准与验证方案`
4. **汇报义务 (Reporting Accountability)**:
   在最终向用户回复时，必须明确附带一条：
   > *“排查过程中顺带修复了底层 Bug，已自动向 Involute 提报 `INV-xxx`（DISCOVERED_DURING），证据已挂载。”*

## 8. Git & GitHub Integration Architecture (Linear-Style 异步协同体系)

为了彻底根除本地 Git 提交阻断风险、保障离线开发者体验，并实现与 Linear 相同级别的工程鲁棒性，Involute 采用全异步的双轨驱动架构：

```mermaid
flowchart LR
    A["Local Git Client<br/>(Zero-Touch, No Hooks)"] -->|"git push"| B["GitHub Repository"]
    B -->|"PR Actions Lint (Offline Regex)"| B
    B -->|"Webhook POST /api/webhooks/github"| C["Involute Ingestion Queue"]
    C -->|"Atomic CAS State Machine"| D[("Involute DB")]
    E["Persistent Watermark Sync<br/>(Periodic & Cold-Start)"] -.->|"Fallback Reconciliation"| D
    F["SyncDeadLetter Quarantine<br/>(Poison PR Isolation)"] -.->|"Ops Alert Notification"| G["Human Admin / Webhook"]
```

### 8.1 零侵入本地 Git 客户端 (Zero-Touch Local Git Client)
- **绝对禁令**：本地仓库严禁安装任何阻断 `git commit` 或 `git push` 的 Hook，严禁在本地 Git 钩子中向 Involute 服务发起 HTTP 阻塞请求。
- **离线自由**：开发者与 Agent 可以在断网或 Involute 服务离线状态下自由执行本地提交、变基与分支切换，提交操作零等待、零失败。

### 8.2 离线 CI PR 正则校验 (Offline CI PR Regex Lint)
- **CI 级门禁**：通过 `.github/workflows/ci.yml`（步骤：`Verify PR Work Graph Reference`）在 GitHub Actions 中执行 PR 静态校验。
- **通用形式校验（INV-459 起）**：正则放宽为词界通用形式 `(^|[^A-Za-z])[A-Za-z]+-[0-9]+`，任何 `TEAM-123` 风格引用（含项目别名前缀如 `LUM-398`）均通过形式检查；**引用的真实性校验已全部下沉服务端**（§9.5 溯源防线 + §8.6 别名路由）。
- **解析优先级**：`PR Branch Name > PR Title`（优先从分支名提取，缺失时回退至 PR 标题）。
- **零网络依赖**：CI 校验仅作纯静态正则判定，不向 Involute 发起任何网络调用，CI 流程极速稳定。

### 8.3 双轨原子 CAS 状态机 (Dual-Track Atomic CAS State Machine)
系统支持两条并行的工作项流转轨道，状态迁移具备原子互斥与可重入保证：
- **Track A（人工/Agent 显式协同轨）**：通过 MCP 工具或 Web UI 执行 `work_claim` -> `run_report` -> `evidence(action: 'attach')`。
- **Track B（Git / GitHub Webhook 自动化生命周期轨）**：
  - **分支创建 (`create` 事件)**：将处于 `UNSTARTED` / `READY` 的工作项 CAS 推进至 `IN_PROGRESS`。
  - **PR 开启 (`pull_request.opened` / `reopened`)**：将处于 `UNSTARTED` / `READY` / `IN_PROGRESS` 的工作项推进至 `REVIEW`，并原子关联 PR 链接至 `workEvidence`。
  - **PR 合并 (`pull_request.closed` 且 `merged: true`)**：将工作项推进/保留在 `REVIEW`，追加 Merge Commit SHA 与 PR 证明，并记录同一 shadow 验收策略的评估；合并不等于验收。已人工 Done/Canceled 的吸收态不回退。
  - **PR 未合并关闭 (`pull_request.closed` 且 `merged: false`)**：仅当状态源归属于该 PR (`stateSourcePrId === pr.id`) 时执行受限回退至 `IN_PROGRESS`，并清空 `stateSourcePrId`，防止意外冲刷人工介入状态。
- **单语句原子 CAS**：底层使用 Prisma `updateMany` 结合语义状态等级（Rank 枚举过滤）与 LWW 时间戳守卫，消除了读-改-写并发竞争引起的丢更新（Lost Update）漏洞。
- **物理幂等与内存保序**：每个 Issue 拥有独立的进程内串行任务队列，并在数据库中通过 `[issueId, eventSourceKey]` 复合唯一键保证乱序或重复交付时的绝对幂等。

### 8.4 水位线对账引擎与死信隔离 (Watermark Cursor Sync & Dead-Letter Quarantine)
为了防范 Webhook 偶发丢失或网络分区，服务端部署了持久化水位线对账引擎（`github-sync.ts`）：
- **凭据按 team（INV-1677）**：每个仓库用其 PROJECT 所属 team 的 GitHub 连接读取（实例 GitHub App 的 installation，或 team 粘贴的只读 token），最后才回退服务器的 `GITHUB_TOKEN`；连接由人在 Settings → GitHub 向导里建立，凭据用 `INVOLUTE_SECRET_KEY` 加密存库，agent 从不持有或传递 GitHub 凭据。见 docs/github-connection.md。
- **低水位线保护（LWM Safety）**：游标推进绝不越过任何未隔离的失败更新（`earliestUnquarantinedFailureTimestamp`），从数学上根除中间项失败引发的“孤儿漏洞”（Orphan Hole）。
- **倒序分页回溯（Direction=desc）**：始终从最新更新开始逐页抓取，遇到早于水位线的数据立即截断终止，保障每次轮询以最小开销捕获最新变更。单周期上限为 10 页（1,000 个 PR）。
- **毒消息死信隔离（SyncDeadLetter Quarantine）**：连续重试失败达到阈值（3 次）的 PR 自动沉降至 `SyncDeadLetter`，释放低水位线游标以避免阻断全仓对账，并触发 `github_sync.dead_letter` 运维告警。

### 8.5 分支名由系统签发 (Harness-Issued Branch Names)
为根除 Agent 自造含工单号分支名导致的引用伪造（撞号）问题，分支命名权收归系统：
- `work_claim` 的返回（GraphQL `WorkClaimPayload.suggestedBranch` 与 MCP `suggested_branch` 字段）统一签发分支名，格式 `feat/<identifier>-<ascii-slug>`（非 ASCII 标题退化为 `feat/<identifier>`，小写 identifier 仍可被 webhook 词界正则解析）；
- Agent **必须原样使用**签发值创建分支，禁止自造任何含 `INV-\d+` / `LUM-\d+` 的分支名；
- 仅有签发名才是溯源防线（§9.5）无条件信任的引用；PR 标题补充 `[INV-xxx]` 仍按 §8.2 的离线正则校验执行。

### 8.6 项目别名路由 (Project Alias Routing, INV-459)
仓库路由不再依赖静态表，而是从工作图推导：**PROJECT 类 Issue 节点的 `repository` 字段即该仓库的归属声明**。
- **路由推导**：`resolveRepoRoute(prisma, repo)` 查找拥有该仓库的 PROJECT 节点（优先 COMMITTED，排除 REJECTED）——路由的 `teamKey` 取节点所在团队，`projectId` 取节点 ID；无 PROJECT 节点的仓库回退到静态表 / `GITHUB_REPO_ROUTES` 环境变量（向后兼容，`setCustomRepoRoutes` 测试钩子不受影响）。`listAllRepoRoutes(prisma)` 输出图路由与静态表的并集（按仓库去重，图优先），供对账引擎与溯源审计使用。
- **别名前缀（Alias）**：PROJECT 节点可设置 `alias`（如 lumenbox 项目节点 `alias: LUM`）。该仓库的引用解析同时接受团队前缀与别名前缀：`LUM-398` 规范化为 `INV-398` 并标记 `viaAlias`——语义是"工单 INV-398，且声明属于 lumenbox 项目"。
- **成员校验**：`viaAlias` 引用会强制校验工单的 `repository` 与路由仓库一致；不一致（含 repository 为空）即触发 `project-mismatch` 告警并跳过处理（PR `opened`/`reopened`/`edited` 与分支 `create`）；溯源审计中别名引用合法，仅当成员声明不实时记为 `project-mismatch` 异常。团队前缀直接引用（`INV-398`）不做成员断言，行为不变。
- **设置别名**：在 Web UI 的 Projects 页编辑项目（“GitHub repository” 与 “Reference alias”，INV-793），或通过 GraphQL `issueUpdate`（`IssueUpdateInput.alias`）写入 PROJECT 节点。别名为 2–10 个字母（存为大写），只能设在 PROJECT 上，且不得与任何团队 key 或其它项目的别名重复，否则拒绝并给出原因；例如把 `INV-96`（lumenbox 项目节点）的 `alias` 设为 `LUM`（其 `repository` 已为 `fakechris/lumenbox`）后，lumenbox 仓库的 `LUM-xxx` 引用即刻生效；清空传 `alias: null`。

## 9. Operations & Observability Runbook (运维巡检与故障排查手册)

### 9.1 对账引擎运行状态巡检 (Inspect Watermark Sync Health)
检查各代码仓库的最新对账水位线与更新时间，确认对账引擎是否健康运行：
```sql
SELECT
  key AS sync_key, -- 格式形如 'github_sync_fakechris/Involute'
  watermark,
  "updatedAt"
FROM "SyncWatermark"
ORDER BY "updatedAt" DESC;
```

### 9.2 毒消息死信队列排查 (Inspect Poisoned PR Dead Letters)
检查是否存在被隔离的死信 PR 及其详细失败堆栈：
```sql
SELECT
  repository,
  "itemRef",
  attempts,
  error,
  "lastFailedAt"
FROM "SyncDeadLetter"
ORDER BY "lastFailedAt" DESC;
```

### 9.3 死信恢复标准操作程序 (Dead-Letter Resolution Runbook)
1. **定位根因**：根据 `SyncDeadLetter.error` 排查原因（如数据库临时死锁、网络异常、非法的关联 Issue Key）。
2. **修复根因**：完成底层修复或调整 PR 关联描述。
3. **清除死信标记**：
   ```sql
   -- 删除该 PR 的死信记录，下一轮对账周期（默认 10 分钟内）引擎将自动重新拉取并重试该 PR
   DELETE FROM "SyncDeadLetter"
   WHERE repository = 'fakechris/Involute' AND "itemRef" = 'pr#20';
   ```

### 9.4 灾后手动分段追赶 (Manual Watermark Catch-Up Procedure)
若系统经历极端长时间离线（例如数周内产生了超过 1,000 个更新的 PR），运维人员可通过手动分段调整水位线实施逐段追赶：
```sql
-- 将水位线游标强制重置至目标时间戳（例如 7 天前，注意 key 前缀为 github_sync_）
UPDATE "SyncWatermark"
SET watermark = '2026-09-02T00:00:00.000Z', "updatedAt" = NOW()
WHERE key = 'github_sync_fakechris/Involute';
```
调整后，等待下一轮对账定时器触发或重启服务触发冷启动对账，引擎即可将该时间段后的所有 PR 事件平滑补齐至 Involute 状态机中。

### 9.5 溯源异常巡检 (Traceability Guard Runbook)

CI 的 PR lint 只做离线正则匹配（`INV-\d+`），无法验证引用的真实性——Agent 可以在 PR 标题/分支名里引用一个不存在或不相关的既有工单（历史事故：PR #64-66 引用了无关的 INV-391/392/393）。INV-449 引入两道服务端实质检查：

**实时告警（`ops.github.pr_unverified_reference`）**：Webhook 处理 PR `opened` / `reopened` / `edited` 及分支 `create` 事件时，对解析出的 Identifier 做实质校验，异常时向全体 HUMAN ADMIN 发送 Inbox 通知（并 POST 到 `OPS_WEBHOOK_URL`，若配置）。`synchronize` / `closed` 不触发（推送不改变引用，避免告警风暴）。三种 reason：
- `unknown-identifier`：引用的工单在数据库中不存在；处理流程跳过（与之前一致）。
- `team-mismatch`：工单存在但属于其他团队（跨仓污染）；处理流程跳过。
- `terminal-issue-reference`：新 PR 引用了已 Done/Canceled 的工单；**仅告警，流程不变**（吸收态 CAS 自然 no-op，事件日志照常记录）。

排查动作：在 Inbox 中查看通知详情（repository / prNumber / branch / identifier / reason / sender），与 PR 作者确认真实工单；若为笔误，编辑 PR 标题或重命名分支（`edited` 事件会重新校验）。

**合并后审计（`traceabilityAudit`）**：GraphQL 查询扫描各路由仓库最近 N 天（默认 7，上限 90）内合并的 PR，分类溯源异常。示例：

```graphql
query {
  traceabilityAudit(days: 14) {
    scannedPrCount
    days
    anomalies { repository prNumber prTitle prUrl identifier reason }
    repoErrors { repository message }
  }
}
```

异常类处置：
- `no-identifier`：合并的 PR 完全没有工单引用（直接推送绕过了 lint）→ 补齐工单或在工单上手动 `evidence(action: 'attach')` 记录该 PR。
- `unknown-identifier`：引用不存在 → 同上，确认真实工单并修正记录。
- `team-mismatch`：跨团队引用 → 检查路由表配置或确认是否引错仓库的工单。
- `no-evidence`：工单存在但从未挂载该 PR 的 evidence（合并未被回溯）→ 在该工单上手动 `evidence(action: 'attach')` PR 链接补账。

`repoErrors` 非空表示对应仓库的 GitHub API 调用失败（如限流），该仓库本轮未被扫描，其余仓库结果不受影响。

### 9.6 仓库持续 404 的跳过与恢复 (Unreachable Repo Skip, INV-1842)
对账引擎每 10 分钟按路由表全量 reconciliation。仓库在 GitHub 不存在（或当前凭据不可见）时 list PRs 每轮都 404；引擎在首次 404 时写入跳过标记（`SyncWatermark` 表，key 形如 `github_sync_skip_<owner>/<repo>`，仓库名一律小写），此后 24 小时内的周期静默跳过该仓库（debug 级日志），不再每轮刷错误栈；满 24 小时重试一次，仍 404 则再跳过一天。非 404 错误（401/403/5xx/网络）不跳过，保持每轮重试。

- **自动恢复**：该仓库有任何带 `repository.full_name` 的已鉴权 webhook 到达时，标记自动清除、对账即刻恢复（大小写不敏感）；凭据在 Settings → GitHub 修好但没有 webhook 到达时（粘贴 token、App 安装事件不带 `repository`），最迟一天后的重试恢复。
- **人工强制重试**：删除对应行即可，下一轮重新尝试：
  ```sql
  DELETE FROM "SyncWatermark" WHERE key = 'github_sync_skip_<owner>/<repo 小写>';
  ```
- **巡检**：`SELECT key, watermark, "updatedAt" FROM "SyncWatermark" WHERE key LIKE 'github_sync_skip_%';` 列出所有被跳过的仓库及跳过时间。


## 10. 决策记录协议 (DECISION Work Kind：做什么 / 明确不做什么)

`WorkKind.DECISION` 是一等公民（`work_propose` 的 `kind` 枚举已支持），用于沉淀**执行级决策**，尤其是"明确不做（wont-do）"的功能判断——这类记录此前无处可查，导致团队反复重新讨论同一问题。

### 10.1 何时必须创建 DECISION 节点
- 竞品调研、文章分析或讨论中得出"我们明确不做 X"的结论时；
- 做与不做之间存在真实取舍、未来可能被重新质疑的功能判断；
- 架构选型层面"选 A 弃 B"且影响后续工单拆解的决定。

### 10.2 创建规范
- `kind: 'DECISION'`，通过 `CONTAINS` 挂到对应产品的 PROJECT 节点下，不得孤儿化；
- 由调研得出的决策以 `DERIVED_FROM` 指向该调研工单（§11.4）；
- 标题即结论，禁止模糊表述：`不做：自动同步竞品定价页（依据：与人工报价流程冲突）`；
- `description` 沿用三段式结构，其中 `### 2. 核心功能与交付范围` 改写为"决策内容与依据"，必须引用来源（竞品 matrix 行、文章 URL、讨论日期）；
- 状态语义：`COMPLETED` = 决策生效中；决策被推翻时不得删除节点：agent 用 `work_update(superseded_by: 'INV-新决策')` 记下取代关系（INV-1498；同团队、非自身、不成环，不是合同字段，已承诺的 DECISION 也可写），issue 页随即显示"Overturned by INV-…"横幅，人点 Cancel 时 resolution（Obsolete）与 reason（"Superseded by INV-…: 标题"）已预填，只需确认；不再要求把推翻原因手写进描述。agent 仍不设 `CANCELED`。

### 10.3 查询方式
IQL `kind = DECISION` 即可列出全部执行级决策；战略级取舍（跨项目资源分配、roadmap 优先级）仍归 planofplan，不在此重复记录。

## 11. 研究资产目录协议 (research/ 隔离约定)

竞品调研与文章分析属于**持续演化的知识资产**，不进入 Involute 工单本体（避免 scratchpad 污染），统一写入各产品仓库的 `research/` 目录。该目录在多数项目中被 `.gitignore` 隔离，可自由存放未定稿材料；若某项目希望将研究资产纳入版本管理，移除对应 ignore 条目即可，结构不变。

### 11.1 竞品调研：`research/competitive/`
```
research/competitive/
├── matrix.yml              # 结构化 feature 矩阵（唯一事实源）
├── competitors/
│   ├── <competitor-a>.md   # 每家一份持续调研笔记
│   └── <competitor-b>.md
└── articles.md             # 见 11.2（也可放 research/ 根目录，按项目习惯）
```

**`matrix.yml` 规范**（机器可读，agent 必须精确 diff，禁止自由改写结构）：
```yaml
product: <owner/repo>
updated_at: 2026-09-10
competitors: [<name-a>, <name-b>]
features:
  - name: <能力点>
    us: yes | no | partial | planned | wont-do
    <name-a>: yes | no | partial | unknown
    note: 一行说明；wont-do 必须附对应 DECISION 的 INV 号
```
- 每个产品维护 5~10 家核心竞品；`us: wont-do` 必须与 §10 的 DECISION 节点互相引用；
- `competitors/<name>.md` 头部必须带 `last_verified_at: YYYY-MM-DD`，超过 14 天未刷新即视为过期；
- **刷新动作是 Involute 工作**：每双周由调度（cron / agent 定时触发）对每个竞品执行刷新，产出以 evidence（matrix 的 commit 或文件 diff 摘要）挂载到对应调研工单。

### 11.2 文章分析：`research/articles.md`
- 一行一条：`| 日期 | 标题 | URL | 三行以内要点 | 衍生的 INV 号（无则填 -） |`；
- **闭环铁律**：agent 分析完一篇文章后，凡提取出可执行点，必须当场 `work_propose` 为候选工单（描述中回链文章 URL）；只分析不转化视为任务未完成；
- 文章本体与分析全文留在 pinboard / 本目录，不为每篇文章单独建 Involute 工单。

### 11.3 系统边界速查
| 内容 | 归属 |
|---|---|
| 原始收藏、灵感剪藏 | pinboard |
| 跨项目 roadmap、战略取舍 | planofplan |
| feature matrix、竞品笔记、文章日志 | 产品仓库 `research/` |
| "明确不做"的执行级决策 | Involute DECISION 节点（§10） |
| 刷新调研、转化行动项、bug、交付 | Involute 工单 |

### 11.4 调研在工作图中的表示（工作图规范 v1 C 条，INV-718 / INV-721）
- 调研正文留在 `research/`（纳入版本管理的仓库可用 `docs/research/`），不进工单；**要让人或其他 agent 核对时，用 `work_attach_file(work_id, filename, content, encoding: 'utf-8', mode?: 'create' | 'overwrite' | 'append' | 'delete', attachment_id?)`（或对本地已有文件直接运行 `involute work attach-file <id> <path>`，无需经 LLM token 朗读或 Base64 编码）把报告作为私有附件挂到调研工单（INV-1003, INV-1273）**——存在服务端 uploads，只有能读该工单的人能从 issue 页 Files 打开，不进 git、不进镜像；CI 的 `scripts/ci-research-guard.sh` 对被 track 的 `research/` 文件报错。
- **每次调研是一张带 `research` 标签的 ISSUE**（`work_propose(labels: ['research'], parent_id: <里程碑或 PROJECT>)`），描述写要点与文档路径；产出文件路径作为 evidence。research 提案同样必带 `acceptance`（INV-1449，写清"产出文件路径/结论可核对"即可）。
- **Type: Research 可由 agent 收尾（INV-912）**：调研的交付物就是条目本身。提案时可带 `initial_state: 'DONE'`，人承诺即进入 Done；已承诺的调研 ISSUE，agent 可用 `work_update(state: 'DONE')` 收尾（未承诺、非 ISSUE、被他人认领或描述不合三段式时拒绝）。CANCELED 仍只有人能设；派生的开发项不随之关闭。
- 可执行点以 ISSUE、"明确不做"以 DECISION 提案，二者均 `DERIVED_FROM` 指向调研工单。
- 调研进入 Review 前：下游已提案，或在 summary / verification 写明"无可执行点"；否则 `run_report(completed)` 会给出提醒，并出现在 `/hygiene` 巡检视图。
- **收尾需有下游（INV-1001）**：既无 `DERIVED_FROM` 派生项、描述里也没写"无可执行点"的调研，agent 收尾（`work_update(state: 'DONE')`）被拒并说明；带 `initial_state: 'DONE'` 的此类提案在人承诺时落在 Review 而非 Done。派生项全部承诺后，提案者的 `agent_inbox` 收到一条 `research.closable`——这时收尾；`/hygiene` 的"Research ready to close"列出同样的条目。
- **收尾检查附件（INV-1128）**：调研 `run_report(completed)` 或 `work_update(state: 'DONE')` 时若工单上没有任何附件，结果带 `warning` 提醒用 `work_attach_file` 挂报告（只提醒、不拒绝）；`/hygiene` 的"Research without an attachment"列出处于 Review / Done 而无附件的调研，挂上文件即消失。SEV1/SEV2 事故无复盘附件进 Done 被拒，见 §14（INV-1126）。
- `source` 字段不再承担溯源。
- **跨系统引用（INV-1434，决定 INV-1433）**：调研的结论归 Involute；所依据的外部原文若已被 OVP 收录，在描述或评论里写 `ovp://source/<sha256>`（OVP 自己的 URI）；产生它的会话写 `pop:<session_id>`（planofplan 的 session_id 原样，已含 provider，如 `pop:claude:agent-…`）。只存引用文本，服务端之间不互相调用，由客户端（agent 或 recall）一跳解析。格式与解析对照表见 `docs/cross-system-refs.md`。

## 12. Bug Management Flow (缺陷上报与处理闭环)

Involute ships a Linear-style bug pipeline: humans report through the UI, agents discover and fix through the standard work-graph protocol.

1. **Human reports via Report Bug UI (Bug route v1, INV-748/749)**: The board toolbar's **Report bug** button opens a dialog: title (open bugs with similar titles are shown while typing, from the `similarBugs` query), **steps to reproduce (required)**, rich-text description, **priority (required)**, **where it belongs** (project, then No milestone / a milestone or epic; the board's project filter or the last choice is preselected), and extra labels. Submitting calls `bugReport`, which always adds the Type label `Bug` (find-or-create, case-insensitive) and tags `source: 'bug-report'`:
   - **Placed** (`parentId`): committed directly under that parent, like any created work.
   - **Not sure where it belongs**: created as a **CANDIDATE** in triage (`/candidates`); whoever commits it chooses the project and location, and the bug takes that project's repository.
   - Missing priority or steps are refused with the reason in `message`.
   - **Type labels** Bug / Feature / Improvement / Research form one group: an item has at most one (the server refuses a second; the UI swaps).
   - **Zero-bug triage (INV-750)**: a bug is either committed to be fixed or declined with a reason — never parked. Committing a bug needs a **priority** (`work_commit(priority)`, the card's priority field); declining needs a **reason**; a committed bug cannot be moved to a Backlog state, and placed reports start in Ready. `/candidates?type=bug` (**Bugs only**) is the triage queue.
   - **Resolution (INV-1118)**: rejecting a candidate and moving any work to a Canceled state require a resolution — completed / wont_do / invalid / duplicate / cannot_reproduce / obsolete (`workReject.resolution`, `issueUpdate.resolution` + `reason`); a bug also needs the reason. It is stored on the item (`Issue.resolution`, cleared on reopen or restore), the audit and the `work.rejected` / `work.state_changed` payloads, and `/bugs` counts it per reporter (people / agents / other) with a false-report rate.
   - **SLA**: Urgent 24h / High 48h / otherwise 7 days from commitment; the clock stops in Review and when closed and resumes on reopen. `Issue.bugSla` shows it on cards and issue pages; at 20% left and when breached the owner and this week's triager get one `bug.sla_at_risk` / `bug.sla_breached` notification and outbox event each.
   - **Weekly triage rotation**: Settings → Bug triage (`teamTriageRotationUpdate`) sets who is on duty each week; triage reports go to that person (to all team humans when no rotation is set).
2. **Discovery by agents**: Every report emits a `bug.reported` inbox notification to team humans **and** a `bug.reported` outbox webhook event (subscribable via `WORK_EVENT_TYPES`), so external agents can discover new bugs and `work_claim` them like any other committed work.
3. **Fixing agents follow the standard protocol**: claim → `run_report` → `evidence(action: 'attach')` → In Review. Bugs are ordinary committed issues; `Done` remains strictly human-gated.
4. **Statistics**: The `/bugs` page (backed by the `bugSummary` query) shows open/closed counts, per-project and per-type-label breakdowns, unclaimed open count, open-age stats, and an 8-week creation trend for triage.
5. **Bugs filed by agents (INV-751, decision INV-787)** — whether the agent found it or a person told it: prefer MCP `work_file_bug` (required `priority` 1–4, `steps_to_reproduce` and `acceptance`; JSON schema rejects omit — the bug is committed on filing and agents cannot add acceptance to committed work, so without it nobody could claim it). Equivalent: `work_propose` with `labels: ['bug']`, **`priority` (1–4 — it sets the SLA: Urgent 24h / High 48h / otherwise 7 days)**, and `steps_to_reproduce`, placed like any work (`parent_id`, or `related_work_id` + `DISCOVERED_DURING` to inherit the parent). **It is committed directly and does not go to Candidates** — owner is the agent's human owner, it starts in Ready (or Review with `initial_state: 'REVIEW'` when already fixed), its SLA runs and `bug.reported` + `work.committed` are emitted. Missing parent, priority, steps or acceptance, **the proposal is refused**. The result says where it landed (`placed_under`, with a note when the parent was inherited) and lists `possible_duplicates` close in meaning (INV-1000) — a duplicate is linked `DUPLICATE_OF` and declined, not left open; extra domain `labels` may ride along, a second Type label is refused. Committed bugs are fixed or declined with a reason, never parked (zero-bug). Humans who are unsure where a bug belongs still use Report bug, which may send that report to triage.
6. **Metrics**: `/bugs` (the `bugSummary.metrics` block) adds triage time p50/p90, bugs waiting in triage, SLA met rate, open bugs past their SLA and at risk, source (people / agents / other) and open bugs with no parent (goal 0).


## 13. 可信证据验证（INV-474）

run 启动时冻结 scope/acceptance/constraints/repository 的内容哈希版本，保留原始租约身份；状态与优先级变更不改变语义版本。完成前用 run_report 的 commit_sha/pr_number 绑定执行对象。原始 WorkEvidence 是声明，EvidenceVerification 是服务端追加的观察，两者不可混用。

当前统一采用 shadow 模式：显式 run/evidence 与 GitHub merge 均停在 Review；即使所有 required 条件均被官方 API 验证，CLEAR 也只记录 SKIPPED 评估，必须人工验收。未知/限流/错误 repo、SHA、run、过期合同均不满足验收。历史证据不回填为可信。运维与结构化验收格式见 docs/evidence-verification.md。

**唯一例外：项目开启的 bug 自动验收（INV-1075）**。人在 Projects 页为项目打开 Auto-accept verified bug fixes 后，该仓库处于 Review 的 Type: Bug，若 GitHub 自己显示修复已合并（或已在默认分支）且 CI checks 全绿，由系统 actor Auto-Accept Gate 移到 Done；agent 自报的任何内容都不算数，agent 也不能打开这个开关。其余情况仍停在 Review，原因写在 /in-review。复现频率为 SOMETIMES / ONCE（`reproducibility`，INV-1122）的 bug 一律留给人验收：偶发 bug 不能靠 PR 合并 + CI 绿证明已修好。

**发现版本用部署 SHA（INV-1121）**：bug 的 `found_in_sha`（7–40 位 hex）记录在哪个部署上发现，web Report bug 默认填当前构建 SHA，agent 可从 `protocol_get_guide` 的 `protocol.buildSha` 取得后显式传入；不设版本号字段（DECISION INV-1130）。修复 SHA 不存储，只从 GitHub 报告的合并推出；/bugs 的 "Fixed between deploys" 按两个部署 SHA 列出其间修复的 bug，GitHub 无法列出区间时明确显示 unknown。

## 14. Incident Flow (事故申报，INV-1123)

An incident — something happening, or that happened, that hurt users or the service — is an ISSUE with the Type label `Incident` (`labels: ['incident']`, any casing). It is the fifth Type beside Bug / Feature / Improvement / Research; at most one Type per item, so an item is never both Bug and Incident. Like a bug it is a fact, not a proposal, so it follows the direct-commit rule of decision INV-787 — and it starts investigating at once. Not an incident, just broken? File a bug (§12).

1. **Agents declare with `work_propose` and `labels: ['incident']`** (no separate tool: the agent tool list stays at twenty, INV-1046). Required: `severity` (SEV1 Critical / SEV2 Major / SEV3 Minor, docs/severity.md — unsure, pick the higher), an impact statement in `description` (who or what is affected, how, since when; the usual three-section Chinese structure), and a parent (`parent_id`, or `related_work_id` + `DISCOVERED_DURING` to inherit one). `priority` is optional. **It is committed directly into In Progress (investigating) and does not go to Candidates**; its owner is the declaring agent's human owner, who is the **Incident Lead**. Without `acceptance` it gets "the impact described above has ended and the Incident Lead has confirmed recovery". Missing parent, severity or impact, **the declaration is refused** with the reason; so is a declaring agent whose owner is not on the team.
2. **People declare from the board**: the toolbar's **Report incident** button opens a dialog — title, impact (required), severity (required), where it belongs (project, then No milestone / a milestone or epic; there is no triage for incidents) and extra labels. It calls the GraphQL `workPropose` mutation with `labels: ['incident']`, so the same rules apply (source `incident-report`); the person declaring is the Incident Lead.
3. **Event**: every declaration emits `incident.declared` in the outbox (subscribable via `WORK_EVENT_TYPES`) and an Inbox notification to every person on the team except the one who declared it. It is information, not a pending decision: it does not wait in Needs you.
4. **Working it**: incidents are ordinary committed issues — claim → `run_report` → `evidence(action: 'attach')` → In Review; `Done` stays human-gated. In code, the "is incident" checks are `isIncidentWork(prisma, workId)` and `namesIncident(labels)` in `packages/server/src/labels.ts`; incident timestamps, postmortem and follow-up rules build on them.
5. **Impact timestamps (INV-1125)** — no new workflow states: investigating = In Progress; fixed = `resolved_at` set and In Review (postmortem); Done stays human. `impact_started_at` (when it began; may be moved earlier), `detected_at` (defaults to the declaration time), `mitigated_at` (optional; metrics use `resolved_at` when absent) and `resolved_at` are set on `work_propose` / `work_update` (web: the issue page's Impact panel, which shows how long the impact lasted). Incidents only; out-of-order values are refused (impact started first; mitigated and detected no later than resolved); an incident without `resolved_at` cannot move to In Review, by state change or completed run. Every change is audited. Metrics helpers: `incidentDurations` / `countsInIncidentMetrics` in `packages/server/src/incident-timestamps.ts` (declined, duplicate and invalid incidents do not count).
6. **Postmortem and closing (INV-1126)**: the postmortem has six sections — 摘要 / 影响 / 时间线（自动：影响时间戳 + 标星条目）/ 促成因素（多个，不追单一根因）/ 教训 / follow-ups (docs/postmortem.md). Draft it with `work_timeline(action: 'postmortem_draft', work_id)`: it returns markdown prefilled with the impact statement, impact timestamps, starred timeline entries and DERIVED_FROM follow-ups; complete it and attach it with `work_attach_file` (never git). **An incident reaches Done only with follow-ups DERIVED_FROM it or "无可执行点" in its description, and a SEV1/SEV2 incident only with an attachment** — enforced on every path into Done (issue page, board, review acceptance, create), whoever closes it, refused with the reason. When all follow-ups are committed, the declarer and the Incident Lead get `incident.closable`; `/hygiene` lists incidents missing follow-ups or a postmortem.
7. **Follow-up deadlines (INV-1127)**: a committed ISSUE with a `DERIVED_FROM` link to an incident is a **follow-up**. It runs the bug SLA clock (§12: from commitment, paused in Review and while waiting on its reporter, stopped when closed, resumed on reopen) with a longer budget by priority — Urgent 7 days / High 14 / otherwise 30; operators override with `FOLLOW_UP_DEADLINE_DAYS="<urgent>,<high>,<other>"`. `Issue.followUpDeadline` shows it on cards and issue pages. At 20% left and when passed, the follow-up's owner and each source incident's Lead (its owner) get one `incident.follow_up_at_risk` / `incident.follow_up_overdue` notification and outbox event each. `/hygiene` lists open follow-ups past their deadline. A follow-up closed without doing it (canceled, e.g. resolution WONT_DO with a reason) is **declined**, never overdue. Metrics helper: `loadIncidentFollowUpStats` in `packages/server/src/follow-up-deadline.ts` (total / completed / declined / overdue / overdueOpen per incident).
8. **Incident metrics (INV-1129)**: the `/incidents` page (GraphQL `incidentSummary`; agents: `work_catalog(kind: 'incident_summary')`) counts readable committed incidents open / resolved, by severity and by project; **MTTR** = impact started → resolved and **MTTM** = impact started → mitigated (resolved when mitigation is absent), as plain averages with their sample counts over resolved incidents; follow-up total / completed / declined / overdue and completion rate = completed / (total − declined). Declined, duplicate and invalid incidents are left out (`excludedCount`). No percentiles or period comparisons — a month brings single-digit incidents (decision INV-1130). The list shows each incident's severity, impact duration (or ongoing), whether its postmortem is attached and follow-up progress. Loader: `loadIncidentSummary` in `packages/server/src/incident-metrics.ts`.
