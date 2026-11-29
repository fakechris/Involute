# docker-v0.3.2

Release date: 2026-11-29

A container-image patch release on top of 0.3.1: two agent-protocol fixes.
The CLI is unchanged, so there is no npm release. Production is deployed by
immutable `sha-<12>` image from `main` (see [docs/ops.md](../ops.md)); this
tag names the same commit.

## Fixes

- **Work a pull request moved to Review before anyone claimed it can be
  claimed there** (INV-2348, #378): an agent that opened its PR before
  claiming could neither claim the work nor record its run. `work_claim` now
  succeeds while the PR put the work in Review and no run on it has
  completed; the work stays In Review and the audit says why. Work a person
  put in Review, or whose run is in, is still refused, with the reason.
- **The turn-start reminder reads the server's summary** (INV-2358, #379):
  `agent_inbox` returns `unread_summary` on `/mcp/readonly` too, and the
  Claude Code hook uses it — the real unread count and a person's decisions
  first, scoped to the working directory's repository — instead of picking
  from the 50 newest raw notifications, where newer lease notices could hide
  earlier commits entirely. Pull `main` to update the hook script.
