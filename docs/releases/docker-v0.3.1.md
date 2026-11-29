# docker-v0.3.1

Release date: 2026-11-29

A container-image patch release on top of 0.3.0: six merged pull requests,
all server and web fixes. The CLI is unchanged, so there is no npm release
(npm 0.3.0 is still waiting for the `NPM_TOKEN` secret to be renewed).
Production is deployed by immutable `sha-<12>` image from `main`
(see [docs/ops.md](../ops.md)); this tag names the same commit.

## Fixes

### Board

- **"Board unavailable" after a refresh** (INV-2210, #372): the server's HTTP
  keep-alive now outlasts Caddy's (125 s), so a reused connection is no longer
  closed under a request (502 EOF); reads retry up to three times on a network
  error or 502 / 503 / 504 / 52x.
- **"Board unavailable" after moving several items to Done** (INV-2312, #373):
  opening or closing a drawer no longer refetches every query on the page,
  which ran into the rate limit (429); a 429 is retried after its Retry-After;
  a refresh that fails keeps the board already shown, with a Retry button; the
  server logs which identity ran out of requests.

### Agents

- **An agent proposal needs a parent and the required fields** (INV-2193,
  #371): refused at `work_propose` instead of blocking the commit later.
- **A lapsed lease reopens the same run** (INV-2333, #375): the same agent
  claiming again within 72 hours, with nobody else on the work and its contract
  unchanged, continues its run (`resumed_run` in the result, the gap in the
  audit) instead of leaving a failed run and starting another.
- **Reported commits are looked up on GitHub** (INV-2334, #374): `run_report`
  and a fixed-bug `work_file_bug` refuse a `commit_sha` GitHub says is not in
  the repository, and warn when it cannot be checked.
- **The unread reminder shows what a person decided** (INV-2341, #376):
  `unread_decisions.latest` lists a person's decisions first, each batch with
  all its identifiers; "committed" and "lease expired" on work since claimed,
  run, reviewed or closed stop counting; `agent_inbox(ack_before)` clears a
  backlog up to a time. AGENTS.md §4.4–4.5 and §4.16 describe the new rules.
