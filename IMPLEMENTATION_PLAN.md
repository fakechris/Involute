# Implementation plan — Agent as a first-class identity (INV-584)

Design: `docs/actor-model.md` (v2, externally reviewed) and
`docs/agent-identity-principle.md`. One PR per stage, each stacked on the last
until merged. Every stage carries its own acceptance tests; `pnpm lint` and the
server suite must exit 0 before a PR opens.

Order is the reviewer's, not mine: trusted principal + execution claims first,
then reflex attribution, then lifecycle, then audit coverage, then receipts,
then hand-off. Each later stage depends on the one before it being true.

## Stage 1: Identity principle and execution-bound claims — INV-585
**Goal**: no actor kind but HUMAN passes the human gates; a claim belongs to an
execution, not an actor; the hotfix reflex attributes by authentication.
**Success Criteria**: `assertActorCan` denies SERVICE and unknown kinds;
the P1 counterexample (stale session answers after re-claim) is a failing test
that now passes; `--commit` gone; invalid token fails rather than degrades.
**Status**: Complete — PR #87, #88 (open, stacked)

## Stage 2: Identity lifecycle — INV-586
**Goal**: every non-human actor has a human owner; actors are deactivated,
never deleted; SERVICE actors can be provisioned and listed.
**Success Criteria**: `User.ownerId` + `User.deactivatedAt`; deleting an actor
with history is refused (`WorkAudit.actor` no longer `SetNull`); `agent:create`
can provision a SERVICE actor with an owner; the directory lists SERVICE actors
with owners; owner transfer is an explicit, audited operation; the four fields
`ownerId` / `assignee` / `requestedBy` / execution authorizer stay separate.
**Status**: Complete — PR pending (stacked on #88); 522/522 server tests

## Stage 3: Audit coverage — INV-587
**Goal**: the events a receipt will attach to are all audited, with actor,
session, surface and claim generation.
**Success Criteria**: `agent_request_answer`, claim, expiry and hand-off each
write a `WorkAudit`; the GitHub state machine writes one in the same
transaction as its CAS, naming `@github-webhook`; a test asserts a webhook
state transition produces an audit row.
**Status**: Not Started

## Stage 4: Decision receipts — INV-588
**Goal**: what the actor knew at write time survives the session.
**Success Criteria**: `DecisionReceipt` attaches to exactly one immutable event
(audit, comment, or run); written in the same transaction via
`work_propose` / `run_report` / `agent_request_answer`; server fills identity
and time, agent supplies reasoning and references; a self-reported actor that
disagrees with the audit is rejected; references without a version/digest are
marked unknown; shown on the audit entry and the agent page, always as a claim.
**Status**: Complete — PR pending (stacked on #90); 541/541 server

## Stage 5: Successor hand-off — INV-589
**Goal**: an unanswered request escalates to a person, by construction.
**Success Criteria**: triggered by the request's deadline/lease, not actor
presence; visited set + max hops + total deadline; forced to a valid human at
the limit; terminate-old / open-new / link is atomic and idempotent; a late
answer from the previous holder loses on claim generation; successor must
already have read access; impersonating the original actor is rejected at the
write.
**Status**: Complete — PR pending (stacked on #91); 551/551 server

## Cross-cutting
- Web UI for receipts and hand-off state lands with Stages 4 and 5.
- Deploy to the box after each merge (pull → migrate → build server + web →
  restart), with a backup first.
- Evidence attaches to INV-585…589, never to a guessed number.

---

## Milestone 2 — permissions and attribution hardening (INV-590…593)

From the post-merge review of INV-584: three P1 authorization holes, one
receipt-binding race, the agent-in-TeamMembership debt, and closing items.

## Stage 1: Actor lifecycle authorization (INV-590)
**Goal**: Only an ADMIN, the actor's owner, or an OWNER of a team the actor belongs to may deactivate it or transfer its owner; deactivated humans lose their sessions; SERVICE provisioning never touches an existing identity and audits what it wrote, in one transaction; built-in services get an owner by default.
**Success Criteria**: `actor-authorization.test.ts` — bystander refused, owner/team-owner/ADMIN pass, EDITOR refused, HUMAN subject ADMIN-only, deactivated session null, collisions refused with no audit row.
**Status**: Complete — PR pending

## Stage 2: Receipt binds to its own audit row (INV-591)
**Goal**: `recordWorkAudit` returns the audit id; propose/answer/report attach the receipt to that row, never to "the latest audit of the work".
**Success Criteria**: receipt lands on its own audit when two audits exist; existing receipt tests green.
**Status**: Complete — PR pending (stacked on INV-590)

## Stage 3: Agent authorization from the credential binding (INV-592)
**Goal**: Agents are authorized by `AgentCredential.teamId` + scopes, not by a fake EDITOR membership. Backend first, then backfill + migration removing AGENT memberships, then hand-off/mention use the binding, then `/settings/access` shows humans only plus a Team Agents section.
**Success Criteria**: an agent with no membership can read/write its bound team and nothing else; hand-off and mention suites green; live agent write path verified after deploy.
**Status**: Complete — PR pending (stacked on INV-591); live write-path check happens at deploy

## Stage 4: Hand-off grace window, chain in GraphQL/UI, legacy cleanup (INV-593)
**Goal**: A forced-to-human hand-off gets a real deadline; `AgentRequest` exposes hop/root/handed-off-from; work context and agent pages show the chain and receipts; legacy agents get an owner or are deactivated.
**Success Criteria**: grace-window test; live GraphQL returns chain fields; directory shows no ownerless active agent.
**Status**: Not Started

---

## Milestone 3 — second review round (INV-594…598)

Merged so far: INV-590 #94, INV-591 #95, INV-592 #96, INV-593 #97 (main 7fbeb5e, deployed 2026-09-17 06:58 UTC). The second review reproduced five authorization and three spec gaps against that state.

## Stage 1: Cross-team authorization (INV-594)
**Goal**: Request tools authorized against the request's team; two independent gates (team vs identity); lifecycle owner/ADMIN only; revoke by team OWNER for their credential only; reflex bound to its credential's team; fail-closed migration precheck.
**Success Criteria**: cross-team matrix (same actor, A/B credentials, A/B private requests, two OWNERs) — every counterexample refused.
**Status**: Complete — PR pending

## Stage 2: Terminal run replays (INV-595)
**Goal**: same key + same content → replay; same key + different content → conflict; terminal without proven replay → refused; new receipt never silently dropped.
**Status**: Complete — PR pending (stacked on INV-594)

## Stage 3: Human hand-off completion (INV-596)
**Goal**: the person handed a request is notified; `agentRequestAnswer` completes it atomically (target, or ADMIN with override reason); Web offers "Answer" on the request row.
**Status**: Complete — PR pending (stacked on INV-595)

## Stage 4: Chain and receipt display (INV-597)
**Goal**: issue page groups requests by chain (root first, hops ordered, previous/next and answered comment clickable); work context shows the chain; agent page lists receipts as the actor's claims with who/session/when/write, reasoning, inputs, evidence and preserved state, expandable.
**Status**: Complete — PR pending (stacked on INV-596)

## Stage 5: Housekeeping (INV-598) — @mia retirement, INV-573 evidence retraction, plan accuracy, flaky test root cause
**Goal**: evidence retraction record (never delete) + mutation; retract the ten Involute PR links wrongly attached to INV-573 (lumen-learn), pointing #87/#88 at INV-585 and #84–#86 at INV-584; revoke @mia's credential and deactivate it (history kept); plan carries merge SHAs and deploy state; flaky-test root cause established from a saved loop, not asserted.
**Status**: Code complete — PR pending (stacked on INV-597). Third-review fixes applied on each branch: #103 (reflex unbound token, run fallback, precheck expiry; merged 59f1793), #100 (successor must be able to answer: answer scope only, global ADMIN counts), #101 (profile bounded by readable teams; request cap keeps the newest chains whole), #102 (target write/read authorization, CAS, verifier ignores retracted). Fourth review cleared #103; #100–#102 wait on CI, then final merge and deploy review; the data actions follow the deploy.
**Local DB note**: the shared `involute_test` database is a hazard for parallel sessions until each session gets its own schema.
**Flaky test finding (2026-09-17)**: two 12-run loops of `graphql-mutations.test.ts` were saved. Every failure was `PrismaClientInitializationError: Can't reach database server` from `test-setup.ts`, and Docker's event log shows the local DB compose project stopped and the `involute-db-localproxy` container killed/destroyed at 09:12 UTC while a run was in flight — the operator's own manual stop, not an unknown external action. The earlier "non-JSON body / 404 / fetch failed" failures on this machine are consistent with the same cause (the server losing its DB mid-request), not with ephemeral-port reuse. No failure has yet been reproduced with the DB stable; the loop must be rerun on a machine where nothing else manages these containers before the file is called flaky.

---

# Implementation plan — Permissions redesign (docs/permissions.md)

Decisions (2026-09-28): invite-only sign-in plus approved domains; workspace
roles Admin / Member / Guest; team roles stay Viewer / Editor / Owner (shown as
Viewer / Member / Owner); only Admins create teams unless a toggle allows
Members. One PR per stage, each deployed before the next starts.

## Stage 1: Workspace access (server)
**Goal**: sign-in gate, Guest role, invites as pending users, allowlist bootstrap-only, suspend/reactivate people.
**Success Criteria**: an uninvited Google account is refused; an approved-domain account joins as Member in the default teams; a demoted allowlisted admin stays demoted; suspending signs a person out and blocks sign-in; the last Admin cannot be demoted or suspended; Guests do not see public teams. Server suite exits 0.
**Status**: Complete — PR #150

## Stage 2: Team lifecycle and roles (server)
**Goal**: teamCreate / teamUpdate / archive, join public team, leave team, roster visible to members, Guests never Owner, workflow states gated by team Owner.
**Success Criteria**: creator becomes Owner with default states; archived team refuses writes; last Owner cannot leave; a Viewer sees roles of teammates; Member toggle for team creation honoured. Server suite exits 0.
**Status**: Complete — PR #151

## Stage 3: Administration UI
**Goal**: Settings → Administration → Members, Teams, Security; retire AdminsTab and "Members & access".
**Success Criteria**: Admin invites, changes role, suspends and reactivates from Members; creates and archives teams from Teams; edits domains and toggles in Security; non-admins see none of it. Web suite exits 0.
**Status**: Complete — PR #152

## Stage 4: Team pages
**Goal**: /teams/<KEY>/members and /teams/<KEY>/settings; redirect /settings/access and /members; fix the old roster bugs (non-members listed, unchecked results).
**Success Criteria**: roster shows only team members with roles; Owner actions only for Owners/Admins; Join/Leave work; workflow states, triage, agents and webhooks live under team settings. Web suite exits 0.
**Status**: Complete — PR #153

## Stage 5: Hardening and rollout
**Goal**: human-surface registry and MCP parity updated, e2e for invite → sign-in → join, AGENTS.md pointer, production migration check (existing users keep access, songsr008 stays Member with no team).
**Success Criteria**: CI green including e2e; production verified with a real sign-in by an invited and an uninvited account.
**Status**: In Progress — docs aligned; production rollout pending

---

# Implementation plan — Contract amendments (INV-869)

Agents may not rewrite a committed contract (issue-service guard, #40). They can
now *propose* a change; a person accepts or rejects it in one click, and
acceptance goes through the same `updateIssue` path as a manual edit. One PR.

Staleness is judged on the amended fields, not on `revision`: revision moves on
every update (a `run_report` moving work to Review bumps it), so a revision check
would make almost every amendment stale. Each amendment stores the values it
replaces; accept refuses if any of those fields changed since.

## Stage 1: Server core
**Goal**: `ContractAmendment` model + migration; propose / accept / reject service; `updateIssue` accepts a transaction client.
**Success Criteria**: only the five contract fields, reason required, committed work only, no-op and empty-acceptance refused; a second proposal supersedes the first; accept writes the same fields, revision and audit as a manual edit; accept refused when an amended field changed; agents refused on accept/reject; the old guard still refuses `work_update` and names the new tool.
**Status**: Complete

## Stage 2: Surfaces
**Goal**: MCP `work_propose_amendment`; GraphQL `Issue.pendingContractAmendment`, `contractAmendmentAccept/Reject`; context bundle; `contract.amendment_*` events and the proposal notification; human-surface and parity registries.
**Success Criteria**: `human-surface.test.ts`, `mcp-graphql-parity.test.ts` and the server suite exit 0.
**Status**: Complete

## Stage 3: Web
**Goal**: the Contract section shows a pending amendment (field before/after, reason, proposer, "holds the claim" flag) with Accept / Reject; In Review marks rows with a pending amendment.
**Success Criteria**: web tests for render, accept, reject and the marker; web suite exits 0.
**Status**: Complete

## Stage 4: Protocol and docs
**Goal**: AGENTS.md, `protocol_get_guide`, skills say "propose an amendment" instead of "ask a person to edit".
**Success Criteria**: `pnpm lint`, full test suites, CI green.
**Status**: Complete

---

# Implementation plan — Web UI 一致性回归 Lumen（INV-1311）

Design: `docs/design-system.md`（规则 §3、原语目录 §4、审计证据 §2）。
每个阶段一个 PR，可独立合并；阶段 1 的 design-guard 测试先落地，后续阶段在守卫下进行。
阶段 1 与阶段 2 并行（文件按 app.css / 新建 controls.css 分区），阶段 3、4 依次进行。

## Stage 1: 基础修复 + 守卫 — INV-1312
**Goal**: 工单号永不折行；未定义类与 token 全部补齐或映射；Graph 节点裁剪；Needs you 父子行一套样式；design-guard 进 CI。
**Success Criteria**: 截图中 Bugs / Health / Issue / Work / Needs you / Graph 的折行与重叠消失；`design-guard.test.ts` 全绿且能拦住新加的未定义 className；web test / typecheck exit 0。
**Status**: Complete — PR #255 merged 85a779c

## Stage 2: 控件与对话框 — INV-1313
**Goal**: Field / TextInput / TextArea / Select / Checkbox + class-based Btn + DialogShell + DataTable；四个对话框与全部 Settings 表格迁移。
**Success Criteria**: 裸 `<select` 为 0；`inputStyle` 常量为 0；Report bug 字段有统一间距与 footer；Members 的 actions 列对齐；web test / typecheck exit 0。
**Status**: Complete — PR #256 merged 4d9906a

## Stage 3: 页面骨架与筛选 — INV-1314
**Goal**: PageHeader / PageToolbar / PageBody；六个列表页筛选区同一顺序同一缩进；BulkActionBar / SegmentedControl / StatTile / EmptyState 各一种。
**Success Criteria**: 无自建 header；内联 style < 300；现有 Board / Backlog / In Review / Candidates 测试与 e2e 通过。
**Status**: Complete — PR #257 merged 5924b0d

## Stage 4: 内容呈现 — INV-1315
**Goal**: MarkdownRenderer 块级语法并接入七处裸文本面板；ListRow 收敛工单行；Projects / Cycles / Views 卡片改 Card。
**Success Criteria**: In Review 卡片三段式渲染为标题 + 列表；工单行只剩 IssueCard / IssueRow；三页内联 style 各 < 10。
**Status**: Complete — PR #258 merged 49e2b99

## Stage 5: 收尾 — INV-1385
**Goal**: 暗色主题逐页检查并修复可读性；最后四处离开骨架的界面（Issue 页头、Candidates 提交摘要、BootstrapErrorNotice、ClaimControl 的 Unclaimed）回到原语；`--warn-weak` / `--accent-solid` token；Incidents 隐藏无数据筛选；Search 查询框与其它列表页一致；Settings → Administration → Agents 入口；design-guard 内联 style 基线。
**Success Criteria**: 13 个页面亮 / 暗截图无低于 WCAG AA 的文字对比度（自动对比度扫描为 0）；web typecheck / test exit 0。
**Status**: Complete — INV-1385 Done; follow-ups through INV-1544 (shared ProjectBadge / WorkReference / RefusalNotice / useWorkHoverCard, design-system rule 11) Done or In Review. Epic metrics 2026-11-03: inline `style={{` 125 (< 150), bare `<select>` 0 outside the Select primitive, design-guard green in CI.

# Implementation plan — Local runner that wakes a closed agent session (INV-4028)

Derived from the research in INV-4027. The inbox already holds what an absent
agent missed; the runner is the receiving end that turns it into a wake run.

## Stage 1: CLI runner
**Goal**: `involute runner register | unregister | list | start`: read each registration's `agent_inbox` on a timer and run its wake command with what is waiting on stdin.
**Success Criteria**: one wake at a time per registration; an unacknowledged item gets one more run, then is logged as undelivered; the registration file is private and holds no token; `runner.test.ts` passes.
**Status**: Complete

## Stage 2: Tell the owner when waking keeps failing
**Goal**: after two failed wake runs in a row the runner reports it; the agent's owner sees one item in Needs you, which goes when a wake run succeeds.
**Success Criteria**: server test for report → one attention item → cleared on recovery, never twice for one streak; registered in `human-surface.ts`; MCP/GraphQL parity tests pass.
**Status**: Complete — `agent_inbox(wake_report)`, `AgentWakeFailure`, attention kind `AGENT_UNREACHABLE`, Needs you section, `runner redeliver`

## Stage 3: Drill and docs
**Goal**: a closed Claude Code session that holds a claim is woken by a decision made in the web app and carries on.
**Success Criteria**: runner event log and the session's run report attached as evidence; CI green.
**Status**: Complete — drill on 2027-01-02 against the live inbox: one wake run, the resumed session acknowledged the 13 waiting decisions, no second run. The decisions predated the session; a decision made while it is closed takes the same path.
