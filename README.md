# Involute

[![npm version](https://img.shields.io/npm/v/@lumenopen/involute?label=npm)](https://www.npmjs.com/package/@lumenopen/involute)
[![CI](https://github.com/fakechris/Involute/actions/workflows/ci.yml/badge.svg)](https://github.com/fakechris/Involute/actions/workflows/ci.yml)
[![Docker Publish](https://github.com/fakechris/Involute/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/fakechris/Involute/actions/workflows/docker-publish.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](./LICENSE)

English | [中文](README.zh.md) | [User manual](docs/manual/README.md)

> **Agent-native project-state and work-graph kernel.**
> Involute stores long-lived work identity, delivery contracts, typed links, decisions, and evidence.
> Codex, Claude Code, and other agents connect over MCP. People use the web app to plan,
> edit, and review work. Headless operation is supported; no LLM is required.

**Status** latest npm release **`@lumenopen/involute@0.4.0`** (auto-published via OIDC Trusted Publishing; previous [`npm-v0.3.0`](docs/releases/npm-v0.3.0.md)) · running in production at [involute.lumenopen.com](https://involute.lumenopen.com/) · work-graph kernel, autonomy policy L0–L3, bug and incident flows shipped · Apache-2.0

## 🖥️ Preview

| Kanban board (committed issues only) |
|---|
| ![Involute kanban board](assets/board.jpg) |

## ✨ Highlights

- 🧠 **Work-graph kernel** — every work item is a node with a stable identity (`SON-18`, `INV-142`), a delivery contract (outcome, scope, constraints, acceptance, verification), and typed links (`contains`, `blocks`, `derived_from`, `discovered_during`).
- 🤖 **MCP-native agent protocol** — 21 grouped tools over Streamable HTTP MCP at `/mcp` (read-only mirror at `/mcp/readonly`): `work_search` / `work_get_context` / `work_list_ready` / `work_propose` / `work_file_bug` / `work_claim` / `work_update` / `run_report` / `evidence` / `agent_inbox` and more. `protocol_get_guide` returns the full protocol; `/llms.txt` indexes the docs.
- 🛡️ **Human gates where they matter** — proposals normally enter as *candidates* for a decision. **Run complete is not work accepted**; people decide unless an explicit rule such as an enabled [autonomy policy](docs/autonomy-policy.md) applies.
- 🧾 **Runs + evidence** — every execution attempt is a run with phase reports, blockers, and attached PR / test / artifact URLs; self-reported evidence stays in review until a human accepts it.
- 🖥️ **Web workspace** — create, edit, and move committed work on Board and Backlog; decide on proposals in Candidates, review evidence in In Review, and find every decision waiting on you in **Needs you**. Undo, custom fields, saved views, keyboard-first navigation, one design system.
- ⚖️ **Autonomy policy L0–L3** — per team and project, an [autonomy policy](docs/autonomy-policy.md) decides what an agent may commit, accept or delegate on its own; every automatic decision is audited and a person can return it.
- 🐞 **Bugs and incidents** — zero-bug triage with SLA and triage rotation, regressions and duplicates, Type: Incident with severity, impact timestamps, postmortem and follow-up deadlines; the **Involute Capture** Chrome extension files a bug from any page.
- 🔎 **Search and graph** — one ranked search (keywords, Chinese full text, local semantic) for ⌘K, boards and agents; issue neighbourhood maps, project graphs, timelines, delivery latency and burndown.
- 📥 **Linear import loop** — export one Linear team snapshot, import, verify, and view it on the board; historical commitments load in once, then the kernel takes over.
- 📦 **Self-hostable** — single `involute-aio` container, full compose stack, published Docker Hub images, Ansible playbooks, a private Kubernetes deployment, per-team GitHub App connections, and verified backup / restore scripts.
- 🔐 **Auth & RBAC** — Google OAuth sessions, invite-only sign-in with approved domains, workspace roles Admin / Member / Guest, team roles Viewer / Editor / Owner, project sharing, revocable MCP-only agent credentials ([docs/permissions.md](docs/permissions.md)).
- 🧰 **CLI** — `involute` for config, teams, issues, labels, comments, import/export, and viewer assertions.

## 🚀 Quick start

### 1. Run it (single container)

```bash
./setup.sh --local    # generate .env, start docker-compose.aio.yml, wait for /ready
```

One `involute-aio` image runs the API, applies migrations, and serves the web app; only Postgres is external. For the full multi-container stack, see [Local stack quick start](#local-stack-quick-start).

### 2. Become the first administrator

Open the app and follow the setup guide at `/onboarding`:

1. **Prove you own this deployment.** The server prints a setup code in its log
   when the workspace has no administrator yet. Copy it into the page.
2. **Choose the account system.** Google, DingTalk or Feishu — everybody in this
   workspace signs in with the one you pick.
3. **Sign in.** That account becomes the administrator.

The guide offers Google unless `.env` says otherwise. For Feishu, set
`AUTH_PROVIDERS=feishu` (or `dingtalk`, or a comma-separated list) in `.env`
and run `./setup.sh --local` again; the application details can then be typed
into the guide. A Feishu organisation without Feishu Mail also needs
`FEISHU_TRUST_CONTACT_EMAIL=true` — read
[what that means](docs/permissions.md#1-who-can-sign-in) first.

The code is derived from `ONBOARDING_SETUP_SECRET` (or `VIEWER_ASSERTION_SECRET`),
so it is stable across restarts and is never stored in the database. Set
`ONBOARDING_SETUP_CODE` to choose the code yourself. Without either, the
deployment runs open: the first person who signs in becomes the administrator,
and the server says so in its log. Read more in [First administrator](#first-administrator).

### 3. Connect an agent

```bash
codex mcp add involute --url http://localhost:4200/mcp
```

Claude Code, Cursor, Opencode, and other clients, tokens, and rotation are covered in [docs/agent-setup.md](docs/agent-setup.md). The agent-facing protocol discipline lives in the skill pack: [skills/involute/SKILL.md](skills/involute/SKILL.md).

### 4. Or drive it from the CLI

```bash
npm install -g @lumenopen/involute
involute config set server-url https://involute.example.com/graphql
involute config set token YOUR_AUTH_TOKEN
involute teams list
```

## 🌐 Where to find things

| What | Where |
|---|---|
| Hosted instance (this project's own tracker) | <https://involute.lumenopen.com/> |
| User manual | [docs/manual/README.md](docs/manual/README.md) |
| Agent setup (MCP clients, tokens) | [docs/agent-setup.md](docs/agent-setup.md) · skill pack [skills/involute/SKILL.md](skills/involute/SKILL.md) |
| Agent protocol (rules every agent follows) | [AGENTS.md](AGENTS.md) · `protocol_get_guide` over MCP · `GET /llms.txt` |
| API reference | [docs/api.md](docs/api.md) |
| Operator runbook (deploy, backup, restore, smoke) | [docs/ops.md](docs/ops.md) · [docs/upgrading.md](docs/upgrading.md) |
| Release notes | [docs/releases/](docs/releases/) — latest [npm-v0.3.0](docs/releases/npm-v0.3.0.md) |

Screens in the web app (paths are relative to your server):

| Path | Screen |
|---|---|
| `/` · `/backlog` | Board and Backlog — committed work only |
| `/candidates` | Candidates — proposals waiting to be committed or declined |
| `/in-review` | In Review — finished work to accept or return |
| `/todo` | Needs you — every decision waiting on you |
| `/search` · `/views` | Search (IQL) and saved views |
| `/graph` · `/projects` · `/milestones` · `/delivery` | Work graph, projects, milestones, delivery latency and burndown |
| `/bugs` · `/incidents` | Bug triage and metrics, incidents with MTTR / MTTM |
| `/agents` | Agent directory and profiles |
| `/hygiene` · `/ops` | Work health, operations (sync, queues, webhooks, traceability) |
| `/settings` | Workspace, teams, agents, GitHub, autonomy, fields |

Server endpoints: `/graphql`, `/mcp`, `/mcp/readonly`, `/health` (liveness), `/ready` (readiness), `/llms.txt`.

## 🔁 The agent loop

```text
work_list_ready / work_search → work_get_context → work_claim
(local plan — do not upload)
work_update or work_propose for newly confirmed work
run_report(completed, followups) + evidence(action: 'attach') → In Review (a person accepts → Done)
```

Four state machines, deliberately not collapsed:

| Machine | Meaning |
|---|---|
| `commitmentStatus` | candidate / committed / rejected |
| Issue workflow state | Backlog → Ready → In Progress → In Review → Done / Canceled |
| Claim + Run | who is executing this attempt, and whether that attempt finished |
| Local `task_plan.md` | Agent working memory; not stored as Involute work |

In shadow mode, GitHub merges and CLEAR observations do not change the workflow state. See [verification setup](docs/evidence-verification.md) and [autonomy policy](docs/autonomy-policy.md) for decision rules.

## 🗺️ Current status

- Latest release: [`npm-v0.3.0`](docs/releases/npm-v0.3.0.md) (2026-11-24), about 330 pull requests after `npm-v0.2.0`.
- `M0` single-team migration and `M2` auth / RBAC are done; `M1` VPS self-hosting is operational — production runs `main` by immutable `sha-<12>` image with a pre-deploy backup and a daily verified backup ([docs/ops.md](docs/ops.md)).
- `M5` work-graph kernel: K0–K6 plus autonomy policy L0–L3, bug and incident flows, Needs you, search, delivery packages and external executors.
- Open: an off-box copy of the daily backups.

See [docs/current-status.md](docs/current-status.md), [docs/milestones.md](docs/milestones.md), [docs/vision.md](docs/vision.md), and [docs/api.md](docs/api.md) for the current product state and API surface.

## Workspace layout

- `packages/server` — GraphQL API, MCP endpoint, Prisma-backed data model, import pipeline, validation helpers
- `packages/web` — React + Vite kanban UI
- `packages/cli` — `involute` CLI for config, import/export, teams, issues, labels, and comments
- `packages/shared` — shared TypeScript utilities
- `packages/extension` — Involute Capture, a Chrome extension that files bugs from any page
- `ops/` — Ansible playbooks and the Kubernetes deployments (`ops/k8s/involute-private`, `ops/k8s/involute-lan`)
- `skills/` — agent skill pack (search, propose, claim, report, evidence, setup)
- `docs/api.md` — HTTP and GraphQL API reference
- `docs/ops.md` — production deploy, rollback, logs, backup, restore, smoke
- `docs/vision.md` — current product vision
- `docs/milestones.md` — active milestones and sequencing
- `docs/manual/` — task-oriented user manual

## Environment

Create a repo-root `.env` file based on `.env.example`:

```env
DATABASE_URL=postgresql://involute:involute@127.0.0.1:5434/involute?schema=public
AUTH_TOKEN=changeme-set-your-token
VIEWER_ASSERTION_SECRET=compose-viewer-secret
APP_ORIGIN=http://localhost:4201
GOOGLE_OAUTH_CLIENT_ID=...
GOOGLE_OAUTH_CLIENT_SECRET=...
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:4200/auth/google/callback
ADMIN_EMAIL_ALLOWLIST=you@example.com
PORT=4200
```

Required server variables:

- `DATABASE_URL` — PostgreSQL connection string
- `APP_ORIGIN` — browser origin used for cookie/CORS handling and post-login redirects
- `PORT` — API port (defaults to `4200`)

Optional but recommended server variables:

- `AUTH_TOKEN` — trusted bearer token used by the CLI and local/dev bootstrap flows
- `VIEWER_ASSERTION_SECRET` — HMAC secret used to verify signed viewer assertions for trusted impersonation
- `AUTH_PROVIDERS` — the account systems to offer, comma-separated: `google` (the default), `dingtalk`, `feishu`
- `DINGTALK_TRUST_DIRECTORY_EMAIL` — whether the DingTalk directory `email` may sign a person in for the first time, see [docs/permissions.md](docs/permissions.md#1-who-can-sign-in)
- `FEISHU_APP_ID`, `FEISHU_APP_SECRET`, `FEISHU_REDIRECT_URI`, `FEISHU_DOMAIN`, `FEISHU_SCOPES`, `FEISHU_TRUST_CONTACT_EMAIL` — Feishu (Lark) sign-in, see [docs/permissions.md](docs/permissions.md#1-who-can-sign-in)
- `GOOGLE_OAUTH_CLIENT_ID` — Google OAuth client id for browser sign-in
- `GOOGLE_OAUTH_CLIENT_SECRET` — Google OAuth client secret
- `GOOGLE_OAUTH_REDIRECT_URI` — Google callback URL handled by the API server
- `ADMIN_EMAIL_ALLOWLIST` — comma-separated allowlist of emails that should become `ADMIN`
- `ONBOARDING_SETUP_SECRET` — secret the first-run setup code is derived from; defaults to `VIEWER_ASSERTION_SECRET`
- `ONBOARDING_SETUP_CODE` — the setup code itself, if you would rather set it than derive it
- `SESSION_TTL_SECONDS` — browser session lifetime in seconds
- `SEED_DEFAULT_ADMIN` — dev/test-only switch to seed `admin@involute.local`; keep this `false` outside local acceptance flows
- `PRISMA_BASELINE_EXISTING_SCHEMA` — one-time upgrade switch for pre-migration databases that already have the schema but no `_prisma_migrations` history
- `INVOLUTE_WEB_DIST` — serve the built web app from the API process (used by the AIO image; single container, single port)
- `NOTIFICATION_EMAIL_ENABLED` — enable per-user email digests for kernel notifications (`decision.requested`, review outcomes, webhook disabled); requires `NOTIFICATION_EMAIL_SMTP_HOST` and `NOTIFICATION_EMAIL_FROM`, optional `NOTIFICATION_EMAIL_SMTP_PORT`/`_USER`/`_PASSWORD`

Compatibility note:

- `GOOGLE_OAUTH_ADMIN_EMAILS` is still accepted as a legacy alias, but new deployments should use `ADMIN_EMAIL_ALLOWLIST`

Optional web runtime variables:

- `VITE_INVOLUTE_GRAPHQL_URL` — override the web app GraphQL endpoint (default: `http://localhost:4200/graphql`)
- `VITE_INVOLUTE_AUTH_TOKEN` — trusted local/dev bearer token for bypassing browser login
- `VITE_INVOLUTE_VIEWER_ASSERTION` — signed viewer assertion to act as a specific user without exposing the server secret

## Local stack quick start

Use this path when you want to run the API, web app, and Postgres locally.

```bash
pnpm install
cp .env.example .env
pnpm compose:up
```

Smoke check:

```bash
curl http://localhost:4200/health
curl http://localhost:4201
```

Then open `http://localhost:4201` in your browser.

If Google OAuth is configured, the web nav will expose `Sign in with Google` and use session cookies. If it is not configured, the browser can still talk to the API with `VITE_INVOLUTE_AUTH_TOKEN` for trusted local development.

Compose defaults:

- API: `http://localhost:4200`
- Web: `http://localhost:4201`
- Postgres: `127.0.0.1:5434`
- CLI export mount: tracked `.tmp/` on the host is available as `/exports` in the `cli` container
- Compose uses the `web-dev` Docker target for the live Vite UI; the published `involute-web` image uses the production `web` target
- `server-init` now applies Prisma migrations with `prisma migrate deploy` before seeding

Stop the stack with:

```bash
pnpm compose:down
```

If you want to run the published Docker Hub images instead of building from source, use:

```bash
INVOLUTE_IMAGE_NAMESPACE=fakechris INVOLUTE_IMAGE_TAG=latest pnpm compose:pull
INVOLUTE_IMAGE_NAMESPACE=fakechris INVOLUTE_IMAGE_TAG=latest pnpm compose:pull:up
```

## VPS deployment (fresh install)

This is the recommended first production path: one VPS, Docker Compose, Postgres, the Node API, and the static web container from published Docker Hub images. Terminate HTTPS with either the host reverse proxy or the optional compose Caddy profile, but keep one env file: `.env.production`.

Status:

- the deployment files and automation are in place
- production should run through `.env.production` and `docker-compose.prod.images.yml`
- deployments should use Ansible Vault for secrets, not hand-edited env files
- every deploy runs smoke checks for `/health`, `/auth/session`, and `/auth/google/start`

Files involved:

- [`docker-compose.prod.images.yml`](./docker-compose.prod.images.yml)
- [`Caddyfile`](./Caddyfile)
- [`.env.production.example`](./.env.production.example)
- [`scripts/prod-smoke.sh`](./scripts/prod-smoke.sh)
- [`scripts/postgres-backup.sh`](./scripts/postgres-backup.sh)

Assumptions:

- a fresh host with Docker and Docker Compose installed
- a DNS record for `APP_DOMAIN` already points at the VPS
- a fresh Postgres volume; no legacy schema upgrade path is needed

1. Copy the repo to the VPS and create the production env file:

```bash
cp .env.production.example .env.production
```

2. Fill at least these values in `.env.production`:

```env
APP_DOMAIN=involute.example.com
APP_ORIGIN=https://involute.example.com
POSTGRES_PASSWORD=...
DATABASE_URL=postgresql://involute:<same-url-safe-password>@db:5432/involute?schema=public
AUTH_TOKEN=...
VIEWER_ASSERTION_SECRET=...
REQUIRE_GOOGLE_OAUTH=true
ADMIN_EMAIL_ALLOWLIST=you@example.com
GOOGLE_OAUTH_CLIENT_ID=...
GOOGLE_OAUTH_CLIENT_SECRET=...
GOOGLE_OAUTH_REDIRECT_URI=https://involute.example.com/auth/google/callback
```

3. Bring the stack up:

```bash
pnpm compose:prod:up
```

4. Smoke check it:

```bash
docker compose --env-file .env.production -f docker-compose.prod.images.yml ps
pnpm smoke:prod https://involute.example.com
```

5. If you need to re-assert the first admin explicitly:

```bash
docker compose --env-file .env.production -f docker-compose.prod.images.yml run --rm \
  --entrypoint /bin/sh server -lc \
  'pnpm --filter @lumenopen/involute-server run admin:bootstrap you@example.com'
```

Operational notes:

- production compose passes `DATABASE_URL` directly to the API and migration containers; do not rely on ad-hoc URL concatenation
- use a URL-safe Postgres password so `DATABASE_URL` and `POSTGRES_PASSWORD` stay identical
- by default, `docker-compose.prod.images.yml` exposes API/web on `SERVER_BIND_ADDRESS:4200` and `WEB_BIND_ADDRESS:4201` for a host reverse proxy
- to let compose Caddy own `80/443`, run with the `caddy` profile and ensure host nginx/apache is not bound to those ports
- `server-init` runs `prisma migrate deploy` before the API starts
- `SEED_DATABASE` defaults to `false` in production; turn it on only for a fresh demo seed
- the web container is the static production build, not the Vite dev server

Backups and restore:

```bash
sh scripts/postgres-backup.sh
RESTORE_TARGET=throwaway sh scripts/postgres-restore.sh .backups/involute-<timestamp>.sql.gz
```

This writes a gzipped SQL dump to `.backups/`. See [docs/ops.md](docs/ops.md) for production restore and the smoke checklist.

## Automated deployment with Ansible

Manual SSH deployment is no longer the intended path. The repo now includes an Ansible workflow under [`ops/ansible`](./ops/ansible).

Available playbooks:

- [`ops/ansible/playbooks/bootstrap-host.yml`](./ops/ansible/playbooks/bootstrap-host.yml) — install Docker/Compose and prepare the host
- [`ops/ansible/playbooks/deploy.yml`](./ops/ansible/playbooks/deploy.yml) — sync the repo, render env, run compose, and verify health

Tailscale-specific deployment reuses [`docker-compose.yml`](./docker-compose.yml) and drives bind addresses through the rendered env file. Only `4200` and `4201` bind to the Tailscale IP; Postgres stays on `127.0.0.1`.

Typical flow:

1. Copy the example inventory:

```bash
cp ops/ansible/inventory/hosts.yml.example ops/ansible/inventory/hosts.yml
```

2. Fill the target host, bind address, and secrets.

3. Prepare the host:

```bash
pnpm deploy:bootstrap
```

4. Deploy the Tailscale stack:

```bash
pnpm deploy:tailscale
```

For the current Tailscale-only test phase, use:

- `involute_stack_profile: tailscale`
- `involute_bind_address: <tailscale-ip>`
- `involute_app_origin: http://<tailscale-ip>:4201`

When the public domain and OAuth are ready, switch the inventory to `production` and use [`docker-compose.prod.images.yml`](./docker-compose.prod.images.yml).

For local Ansible deploys, keep secrets in an encrypted vault file:

```bash
cp ops/ansible/group_vars/all/vault.yml.example ops/ansible/group_vars/all/vault.yml
ansible-vault encrypt ops/ansible/group_vars/all/vault.yml
ANSIBLE_VAULT_PASSWORD_FILE=ops/ansible/vault-password.txt pnpm deploy:prod
```

`ops/ansible/group_vars/all/vault.yml` and `ops/ansible/vault-password.txt` are ignored by git.

GitHub Actions can run the same deployment path from [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml). Configure these repository secrets before enabling it:

- `DEPLOY_HOST`
- `DEPLOY_KNOWN_HOSTS`
- `DEPLOY_USER`
- `DEPLOY_SSH_PRIVATE_KEY`
- `INVOLUTE_APP_ORIGIN`
- `INVOLUTE_AUTH_TOKEN`
- `INVOLUTE_VIEWER_ASSERTION_SECRET`
- `INVOLUTE_BIND_ADDRESS` for `tailscale`
- `INVOLUTE_APP_DOMAIN` and `INVOLUTE_POSTGRES_PASSWORD` for `production`
- `INVOLUTE_GOOGLE_OAUTH_CLIENT_ID`, `INVOLUTE_GOOGLE_OAUTH_CLIENT_SECRET`, `INVOLUTE_GOOGLE_OAUTH_REDIRECT_URI` when `REQUIRE_GOOGLE_OAUTH=true`
- optional: `INVOLUTE_ADMIN_EMAIL_ALLOWLIST`, `INVOLUTE_IMAGE_TAG`

Recommended repository variables:

- `INVOLUTE_DEPLOY_ON_MAIN=false` to keep deploy manual by default
- `INVOLUTE_DEPLOY_PROFILE=tailscale` for the current private test phase

## Manual single-team import

Set your source-system API token in the shell:

```bash
export SOURCE_API_TOKEN='src_api_xxx'
```

If you installed the published CLI:

```bash
involute import team --token "$SOURCE_API_TOKEN" --team SON --keep-export --output ./son-export
```

If you are using the local compose stack, you can also run the import inside the compose CLI container:

```bash
docker compose run --rm cli import team --token "$SOURCE_API_TOKEN" --team SON --keep-export --output /exports/son-export
```

What this does:

- exports one team snapshot into `.tmp/son-export`
- imports the exported data into Involute
- runs `import verify`
- writes `.tmp/son-export/involute-import-summary.json`

After it completes, open `http://localhost:4201` and visually check the imported team in the board.

Recommended acceptance checks:

- the target team appears in the board
- issue count looks complete for that team
- a few issues have the expected state, labels, assignee, and comments
- the latest imported issues are visible in the board, not hidden behind the first page

## Local development without Docker

Start the API:

```bash
DATABASE_URL="postgresql://involute:involute@127.0.0.1:5434/involute?schema=public" AUTH_TOKEN="changeme-set-your-token" VIEWER_ASSERTION_SECRET="compose-viewer-secret" APP_ORIGIN="http://127.0.0.1:4201" GOOGLE_OAUTH_REDIRECT_URI="http://127.0.0.1:4200/auth/google/callback" pnpm --filter @lumenopen/involute-server exec tsx src/index.ts
```

Start the web app:

```bash
VITE_INVOLUTE_AUTH_TOKEN="changeme-set-your-token" VITE_INVOLUTE_GRAPHQL_URL="http://127.0.0.1:4200/graphql" pnpm --filter @lumenopen/involute-web exec vite --host 127.0.0.1 --port 4201
```

Run the CLI against that local API:

```bash
pnpm --filter @lumenopen/involute exec node dist/index.js import team --token "$SOURCE_API_TOKEN" --team SON --keep-export --output .tmp/son-export
```

If you need the CLI or web UI to act as a specific user, mint a short-lived viewer assertion with a trusted secret and persist it:

```bash
export INVOLUTE_VIEWER_ASSERTION_SECRET=compose-viewer-secret
pnpm --filter @lumenopen/involute exec node dist/index.js auth viewer-assertion create user@example.com --ttl 3600
pnpm --filter @lumenopen/involute exec node dist/index.js config set viewer-assertion SIGNED_ASSERTION_HERE
```

The web UI can use the same signed assertion via `VITE_INVOLUTE_VIEWER_ASSERTION` or localStorage key `involute.viewerAssertion`.

## First administrator

A fresh workspace has nobody in it. The setup guide at `/onboarding` walks the
first person through it: prove you own the deployment with the setup code from
the server log, choose the account system (Google, DingTalk or Feishu), sign in — and
that account is the administrator. The workspace then signs in with that
account system only, and everybody else is invite-only as before.

The setup code comes from `ONBOARDING_SETUP_SECRET` (or `VIEWER_ASSERTION_SECRET`),
so it survives restarts; `ONBOARDING_SETUP_CODE` sets it outright. Without
either secret the deployment runs open — the first sign-in becomes the
administrator — and the server warns about it in its log. `ADMIN_EMAIL_ALLOWLIST`
still works and still wins: it names the administrators before they ever sign in.

## Auth and permissions

- Browser auth supports Google OAuth plus session cookies; sign-in is invite-only plus approved domains, with workspace roles Admin / Member / Guest ([docs/permissions.md](docs/permissions.md)).
- `AUTH_TOKEN` and viewer assertions remain available for trusted CLI/dev flows.
- System admins can be bootstrapped through `ADMIN_EMAIL_ALLOWLIST` or `pnpm --filter @lumenopen/involute-server admin:bootstrap user@example.com`.
- Teams now have `PUBLIC` / `PRIVATE` visibility.
- Team edits are gated by membership role: Editor (`EDITOR`) or Owner.
- Team access is managed in the team's Members and Settings pages (`/teams/<KEY>/members` and `/teams/<KEY>/settings`) or through GraphQL mutations: `teamUpdateAccess`, `teamMembershipUpsert`, and `teamMembershipRemove`.

## Database migrations

Use Prisma migrations as the default schema workflow:

```bash
pnpm --filter @lumenopen/involute-server prisma:migrate:dev -- --name your_change
pnpm --filter @lumenopen/involute-server prisma:migrate:deploy
```

Escape hatches / admin commands:

```bash
pnpm --filter @lumenopen/involute-server admin:bootstrap you@example.com
pnpm --filter @lumenopen/involute-server prisma:migrate:baseline
pnpm --filter @lumenopen/involute-server prisma:migrate:reset
pnpm --filter @lumenopen/involute-server prisma:db:push
```

Guidance:

- prefer `prisma:migrate:dev` while changing the schema locally
- use `prisma:migrate:deploy` in compose, CI, and production
- keep `prisma:db:push` as an explicit development-only escape hatch, not the default deployment path
- if you are upgrading an older database that predates `prisma/migrations`, run `prisma:migrate:baseline` once before the first `prisma:migrate:deploy`, or set `PRISMA_BASELINE_EXISTING_SCHEMA=true` for a one-time compose bootstrap

## Quality gates

Unit and integration checks:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Browser E2E:

```bash
pnpm e2e
```

The Playwright suite walks the board lifecycle, the Getting started journey and the MCP / UI conformance checks; [docs/acceptance-scenarios.md](docs/acceptance-scenarios.md) maps each recurring acceptance check to the test that holds it.

## API reference

The current HTTP and GraphQL surface is documented in [docs/api.md](docs/api.md).

## npm release flow

Tag-driven npm publishing is wired through [`.github/workflows/npm-publish.yml`](.github/workflows/npm-publish.yml).

Release notes live in [docs/releases/](docs/releases/); the latest is [npm-v0.3.0](docs/releases/npm-v0.3.0.md).

A release is two tags on the same `main` commit, plus its notes file:

```bash
git tag npm-v0.3.0 && git tag docker-v0.3.0
git push origin npm-v0.3.0 docker-v0.3.0
gh release create npm-v0.3.0 --notes-file docs/releases/npm-v0.3.0.md
```

`npm-v*` publishes the npm packages below; `docker-v*` adds a version tag to the Docker images. Production is not deployed from a tag — it moves by `sha-<12>` image ([docs/ops.md](docs/ops.md)).

Release tags use this format:

```bash
git tag npm-v<version>
git push origin npm-v<version>
```

That workflow publishes the current package set in version lockstep:

- `@lumenopen/involute-shared`
- `@lumenopen/involute-server`
- `@lumenopen/involute`

The checked-in package manifests intentionally stay at `0.0.0`; the workflow derives the published version from the release tag and rewrites workspace dependencies in its isolated publish checkout.

Repository setup required before enabling it:

- add `NPM_TOKEN` as a GitHub Actions secret
- ensure the npm account behind that token can publish the current `@turnkeyai/*` scope
- after first publish, grant package access to the npm developers team in your org settings

Team access page for the current npm org setup:

- <https://www.npmjs.com/settings/turnkeyai/teams/team/developers/access>

## Docker images

This repo ships one multi-target `Dockerfile` with `server`, `web-dev`, `web`, and `cli` targets.

Published images:

```bash
docker pull fakechris/involute-server:latest
docker pull fakechris/involute-web:latest
docker pull fakechris/involute-cli:latest
```

Run the compose stack from published images:

```bash
INVOLUTE_IMAGE_NAMESPACE=fakechris INVOLUTE_IMAGE_TAG=latest \
  docker compose -f docker-compose.images.yml up -d db server web
```

Production compose can use the same published images:

```bash
INVOLUTE_IMAGE_NAMESPACE=fakechris INVOLUTE_IMAGE_TAG=latest \
  docker compose --env-file .env.production \
  -f docker-compose.prod.images.yml up -d
```

Image tags:

- `latest` — latest successful push from `main`
- `sha-<short-sha>` — immutable commit image
- `<version>` — pushed from `docker-v<version>` tags or `workflow_dispatch` input

The Docker Hub publish workflow expects these secrets:

- `DOCKERHUB_USERNAME`
- `DOCKERHUB_TOKEN`
- `DOCKERHUB_NAMESPACE` — optional; defaults to `DOCKERHUB_USERNAME`

When they are set, `.github/workflows/docker-publish.yml` pushes:

- `${DOCKERHUB_NAMESPACE}/involute-server`
- `${DOCKERHUB_NAMESPACE}/involute-web`
- `${DOCKERHUB_NAMESPACE}/involute-cli`

The published `involute-web` image is a static production build. It bakes `VITE_INVOLUTE_GRAPHQL_URL` at build time, but it does not bake an auth token into the image. For local development and acceptance, the compose stack remains the reference runtime path and should stay green before publishing.

## Common CLI commands

```bash
pnpm --filter @lumenopen/involute exec node dist/index.js teams list
pnpm --filter @lumenopen/involute exec node dist/index.js issues list --team SON
pnpm --filter @lumenopen/involute exec node dist/index.js issues create --team SON --parent SON-1 --title "My issue"
pnpm --filter @lumenopen/involute exec node dist/index.js comments add SON-1 --body "Hello from Involute"
pnpm --filter @lumenopen/involute exec node dist/index.js export --token "$SOURCE_API_TOKEN" --team SON --output .tmp/son-export
pnpm --filter @lumenopen/involute exec node dist/index.js import --file .tmp/son-export
pnpm --filter @lumenopen/involute exec node dist/index.js import verify --file .tmp/son-export
pnpm --filter @lumenopen/involute exec node dist/index.js import team --token "$SOURCE_API_TOKEN" --team SON
```

## Current focus

- Keep production trustworthy: verified daily backups, an off-box copy, a restore drill each release
- Keep people's decisions in one place (Needs you) and every rule that asks a person on a screen
- Grow agent autonomy only through the audited policy levels, never around them
- Keep words on screen and UI primitives consistent ([docs/design-system.md](docs/design-system.md))

Railway remains a possible later hosting path, but it is not the current blocking milestone. See [docs/current-status.md](docs/current-status.md), [docs/vision.md](docs/vision.md), and [docs/milestones.md](docs/milestones.md) for the current direction.

## License

[Apache-2.0](./LICENSE)

## Publishing npm packages (automated)

`@lumenopen/involute-shared`, `@lumenopen/involute-server`, and `@lumenopen/involute` are published sequentially via `.github/workflows/npm-publish.yml` using **npm OIDC Trusted Publishing** with Sigstore provenance (no `NPM_TOKEN` or manual `package.json` version edits required):

```bash
gh workflow run npm-publish.yml --repo fakechris/Involute --ref main -f version=X.Y.Z
```

Creating a GitHub Release or pushing an `npm-vX.Y.Z` tag triggers the same workflow.
