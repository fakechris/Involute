# Operator runbook

This is the production operations path for the VPS. Railway is not a supported path.

Related files:

- [README.md](../README.md) — compose, Ansible, and secrets overview
- [scripts/prod-smoke.sh](../scripts/prod-smoke.sh) — live endpoint smoke
- [scripts/postgres-backup.sh](../scripts/postgres-backup.sh)
- [scripts/postgres-restore.sh](../scripts/postgres-restore.sh)

## Layout on the host

Default deploy path: `/opt/involute`.

| Piece | Where |
|---|---|
| Compose files | `/opt/involute/docker-compose.prod.images.yml` |
| Env | `/opt/involute/.env.production` |
| API | host `:4200` behind Caddy/HTTPS |
| Web | host `:4201` behind Caddy/HTTPS |
| Postgres | compose service `db`, not published publicly |

Production uses published images (`docker-compose.prod.images.yml`), not a VPS source build.
Application images must be pinned to an immutable `sha-<12-40 lowercase hex>` tag. `latest`, branch names, and version tags are not accepted by the deploy playbook. The production app origin must be HTTPS.

TLS terminates at Caddy. The web proxy talks to the API over HTTP on the host-local Compose network, including forwarded MCP bearer tokens. The deployment model therefore trusts the VPS root account and all containers attached to that network; do not co-locate untrusted containers. A multi-tenant host would require a separate encrypted or mutually authenticated upstream design.

The API keeps idle HTTP connections for 125 s (`HTTP_KEEP_ALIVE_TIMEOUT_MS`), longer than Caddy keeps idle upstream connections (2 min); with a shorter server timeout Caddy reuses a connection the API has just closed and answers `502` with `EOF` (INV-2210). The Caddy site for Involute compresses responses (`encode zstd gzip`) except `/mcp`, which streams. Caddy runs with `admin off`, so a Caddyfile change needs `caddy validate` and `systemctl restart caddy`, not `reload`.

## Status

```bash
cd /opt/involute
docker compose --env-file .env.production -f docker-compose.prod.images.yml ps
curl -fsS https://<domain>/health
curl -fsS -o /tmp/session.json -w '%{http_code}\n' https://<domain>/auth/session
```

Expected: `health` returns `OK`. `auth/session` is `200` (signed in) or `401` (anonymous) and reports `googleOAuthConfigured: true`.

## Logs

```bash
cd /opt/involute
docker compose --env-file .env.production -f docker-compose.prod.images.yml logs --tail=200 server
docker compose --env-file .env.production -f docker-compose.prod.images.yml logs --tail=200 web
docker compose --env-file .env.production -f docker-compose.prod.images.yml logs --tail=200 db
```

Follow one service:

```bash
docker compose --env-file .env.production -f docker-compose.prod.images.yml logs -f server
```

## Deploy

Images publish from `main` via `.github/workflows/docker-publish.yml`. Wait for the
**Docker Publish** run of the merge commit to finish, then deploy that tag with the
host script (INV-1008):

```bash
# from a workstation (the script runs on the host; nothing is copied there)
ssh oracle_5 'sudo bash -s' < scripts/deploy-prod.sh sha-<12 hex of the merge commit>
```

The script refuses to pull when `/` has less than `MIN_FREE_GB` (8) free, backs up
`.env.production` and the database into `.backups/`, switches `INVOLUTE_IMAGE_TAG`,
pulls, restarts, waits for `/ready` to answer `200` JSON, and then removes every
application image except the new and the previous tag. A failed pull, restart or
health check puts `INVOLUTE_IMAGE_TAG` back and restarts the previous images.
Rollback is the same command with the previous tag (printed at the end). Env knobs:
`INVOLUTE_DIR`, `MIN_FREE_GB`, `HEALTH_URL`, `HEALTH_TIMEOUT`, `KEEP_DB_BACKUPS`.

The Ansible path is the alternative:

```bash
# from a workstation with vault access
pnpm deploy:prod
```

Set `involute_image_tag: sha-<12>` in the encrypted inventory. The GitHub Actions workflow derives that tag from the selected commit unless an explicit SHA tag is supplied for rollback. The playbook takes a timestamped Postgres backup before stopping either a legacy or standardized stack, preserves `.backups` during repository synchronization, and then pulls the target images.

Or GitHub Actions `Deploy` with `profile=production`. Keep `INVOLUTE_DEPLOY_ON_MAIN=false` unless auto-deploy on main is an explicit choice.

`server-init` runs `prisma migrate deploy` before the API starts. Do not run ad-hoc SQL against production unless recovering.

## Export and import the work graph (INV-1007)

Take the data with you, or move it to another instance:

```bash
pnpm --filter @lumenopen/involute-server workgraph:export ./workgraph-2026-10-08
pnpm --filter @lumenopen/involute-server workgraph:import ./workgraph-2026-10-08   # on the target
```

One JSON file per table plus `manifest.json`: work items, relations, comments,
runs, evidence and verifications, review decisions, audits (original actor and
time kept), delivery packages, executor records, saved views. Import skips rows
that already exist, so it can be run again. Not included: agent credentials and
sessions (mint new ones), claims, notifications, the outbox, inbound GitHub
deliveries, search vectors and embeddings (rebuilt by triggers and the indexer).

## Rollback

1. Note the running image tags:

```bash
docker compose --env-file .env.production -f docker-compose.prod.images.yml images
```

2. Set `INVOLUTE_IMAGE_TAG` (or the compose image pin) to the previous working `sha-<12>` tag from Docker Hub.
3. Run `pnpm deploy:prod` again, or on the host:

```bash
cd /opt/involute
docker compose --env-file .env.production -f docker-compose.prod.images.yml pull
docker compose --env-file .env.production -f docker-compose.prod.images.yml up -d db server web
```

4. Smoke-check `/health`, `/auth/session`, MCP, and the board.

If a migration in the new build already applied and the old image cannot boot, restore the matching database backup first (see below), then roll the images back.

## Backup

On the host or from a machine that can reach compose:

```bash
ENV_FILE=/opt/involute/.env.production \
COMPOSE_FILE=/opt/involute/docker-compose.prod.images.yml \
sh scripts/postgres-backup.sh
```

Writes `.backups/involute-<timestamp>.sql.gz`. Copy that file off the VPS.

Take a backup before every production deploy (`deploy-prod.sh` does, into `.backups/involute-*.dump`, keeping 10).

### Daily backup (systemd timer)

`scripts/db-backup-daily.sh` runs daily at 19:30 UTC on the box (`involute-db-backup.timer`, `Persistent=true` so a missed run happens at boot). Each run takes a `pg_dump -Fc` into `.backups/daily/`, verifies it (`pg_restore --list` must list table data, and the dump must be at least half the size of the previous one), writes a `.sha256` beside it, and only then prunes. Retention is grandfather-father-son: the 3 newest, the oldest of this and last ISO week, the oldest of this and last month — 5–7 dumps, roughly 1, 2, 3, 7, 30 and 28–60 days old. A failed run exits non-zero and deletes nothing; a dump that shrank is kept as `.suspect-*` for inspection.

```bash
# install or update the timer: copy the script to the box, then run it by path.
# Not `bash -s install < …`: through stdin the script cannot find itself (INV-2152); it refuses that now.
scp scripts/db-backup-daily.sh oracle_5:/tmp/ && ssh oracle_5 'sudo bash /tmp/db-backup-daily.sh install'
ssh oracle_5 'sudo systemctl start involute-db-backup && sudo journalctl -u involute-db-backup -n 20'
ssh oracle_5 'cd /opt/involute/.backups/daily && sudo sha256sum -c *.sha256'
```

These are custom-format dumps: restore one with `pg_restore` (`docker exec -i <db> pg_restore -U involute -d <throwaway db> < involute-<stamp>.dump`). They stay on the box's disk and do not include the uploads volume; copy them off the VPS for disaster recovery.

## Restore

Throwaway drill (does not touch production data):

```bash
RESTORE_TARGET=throwaway sh scripts/postgres-restore.sh .backups/involute-<timestamp>.sql.gz
docker exec -it involute-restore-drill psql -U involute -d involute
docker rm -f involute-restore-drill
```

Destructive restore into the compose database stops `server` and `web`, restores with `ON_ERROR_STOP`, validates the Prisma migration table, and only then restarts the services:

```bash
# take a fresh backup first
CONFIRM_RESTORE_DATABASE=involute \
ENV_FILE=/opt/involute/.env.production \
COMPOSE_FILE=/opt/involute/docker-compose.prod.images.yml \
sh scripts/postgres-restore.sh .backups/involute-<timestamp>.sql.gz
```

Then restart API/web and smoke-check.

## AIO drill (single-container rehearsal)

Full rehearsal of the single-container path: fresh database, AIO container,
migrations, public API surface, backup, and restore-verify. Run it locally
before a real deploy, and on a new host right after the first `setup.sh`:

```bash
docker build --target aio -t involute-aio:drill .
sh scripts/aio-rehearse.sh involute-aio:drill
```

The script prints each step and keeps the verified backup at
`.backups/aio-drill-<timestamp>.sql.gz`. A green drill means: image builds,
migrations apply on an empty database, `/health` + `/ready` answer, the
machine docs and MCP surfaces respond, GraphQL accepts authenticated writes,
and a `pg_dump` round-trip preserves data. For the VPS rehearsal, run the
same two commands on the host (the image tag must exist there — build it on
the host or push/pull it), then run `pnpm smoke:prod https://<domain>` with
`INVOLUTE_SMOKE_AUTH_TOKEN` set for the OAuth-aware production smoke.

## Rate limits

`/graphql`, `/mcp*`, and `/auth/*` POSTs go through a per-identity token
bucket keyed on bearer token / session cookie (hashed), falling back to the
remote address. Defaults: burst 300, refill 120/minute. Override with
`RATE_LIMIT_ENABLED`, `RATE_LIMIT_BURST`, `RATE_LIMIT_REFILL_PER_MINUTE`;
`RATE_LIMIT_ENABLED=false` disables entirely (not recommended for
internet-facing deploys). Exceeded requests get `429` with `Retry-After`.

**Settings → Rate limits (INV-2406).** An admin can override the burst and
the refill per minute there; the values are stored in `RateLimitSettings`
(one row), apply to the next request without a restart and are read again at
startup. An empty box returns that value to the environment's. Saved values
must be 30–100000 (burst) and 10–100000 (refill). `RATE_LIMIT_ENABLED` stays
environment-only.

The same page shows the last 5 / 15 / 60 minutes of limited requests, counted
in memory by the server process (a restart clears them): accepted and refused
per minute, and per browser session or token — named after the person or
agent once one of its requests was authenticated, plus the first 8 hex of its
hash — with the requests it has left and its busiest operations. The web
client names each GraphQL request in the `x-involute-operation` header, so a
refused request is counted by operation without reading its body; MCP requests
count as `MCP`. GraphQL: `rateLimitDiagnostics(minutes)` and
`rateLimitSettingsUpdate(input: { burst, refillPerMinute })`, admins only.

**What a person sees.** A `429` shows a notice at the top of every page with
the seconds left, and a refused save says it was refused for too many
requests and when to try again, instead of the general "could not save".

## Ops alerts

Dead-lettered webhook events and auto-disabled subscriptions always land as
in-app notifications for human admins. Set `OPS_WEBHOOK_URL` (optional) to
also POST a JSON summary of each alert to your chat/paging sink; delivery is
best-effort (5s timeout, no retry) so an alert can never amplify the
incident it reports.

## Production smoke checklist

Run after every deploy. Replace the domain with the live origin.

1. `curl -fsS https://<domain>/health` → `OK`
2. `INVOLUTE_SMOKE_AUTH_TOKEN=<agent-or-service-token> pnpm smoke:prod https://<domain>`
   - `/auth/session` is 200 or 401 and `googleOAuthConfigured=true`
   - `/auth/google/start` redirects to `accounts.google.com`
3. Open `https://<domain>/` in a browser
   - board loads committed work only
   - Google sign-in sets a session cookie through the reverse proxy
4. The automated smoke performs MCP `initialize`, `tools/list`, and a read-only `work_search` call.
5. Open `/candidates`, `/graph`, and one `/work/:id`; verify errors are not rendered as empty data.

Uploads are stored in the named `uploads-prod-data` volume and downloads require authentication. Executable/unknown formats are served as sandboxed attachments instead of same-origin inline content. Include that volume in the VPS backup policy; a database backup alone does not contain uploaded files.

Do not treat comment create as an agent heartbeat. Agents use `/mcp`.

## Agent credentials

Prefer self-service issuance: team owners open Settings → Agents (or call
`agentCredentialCreate`), pick Linear-style scopes, and hand the one-time
token to the agent. Tokens work on `/mcp` only and are confined to their
scopes (`read` always granted; `propose`, `claim`, `report`, `update`,
`link` as granted). Details: [docs/api.md](api.md#agent-credentials-and-scopes-linear-style).

For operator/SSH provisioning, or teams without an owner signed in, use the
server script. The command adds the Agent as an `EDITOR` on exactly the
selected team and prints the plaintext token once:

```bash
cd /opt/involute
docker compose --env-file .env.production -f docker-compose.prod.images.yml run --rm \
  --entrypoint /bin/sh server -lc \
  'pnpm --filter @lumenopen/involute-server agent:create -- INV "Codex production" codex-production@example.invalid'
```

Store the returned `inv_agent_...` value in the Agent's secret store. List credential metadata or revoke a leaked credential by ID:

```bash
docker compose --env-file .env.production -f docker-compose.prod.images.yml run --rm \
  --entrypoint /bin/sh server -lc \
  'pnpm --filter @lumenopen/involute-server agent:list'

docker compose --env-file .env.production -f docker-compose.prod.images.yml run --rm \
  --entrypoint /bin/sh server -lc \
  'pnpm --filter @lumenopen/involute-server agent:revoke -- <credential-id>'
```

Use a short-lived credential for production smoke when practical. Revocation takes effect on the next MCP request.

## Webhooks

Prefer database subscriptions over env vars: team owners manage them via
GraphQL (`webhookCreate/Update/Delete/RotateSecret`, see
[docs/api.md](api.md#webhook-subscriptions-linear-style-per-endpoint-secrets))
with a per-endpoint secret shown once, optional team scope, and event-type
filter. Subscriptions that exhaust retries across 10 consecutive flushes are
auto-disabled; re-enable after fixing the receiver.

The legacy shared pair below remains as a fallback while zero **enabled**
subscriptions exist (disabled ones do not block fallback — clear the env
values when you cut over to subscriptions). When any enabled subscription exists, the env pair is ignored.

Set `INVOLUTE_WEBHOOK_URL` and `INVOLUTE_WEBHOOK_SECRET` together. Multiple comma-separated URLs share the signing secret. Delivery state is tracked per target: a successful endpoint is not replayed merely because another endpoint needs a retry; each request has a 10-second timeout, and a target is dead-lettered after eight failed attempts.

## First admin

A fresh production workspace has nobody in it. The server prints the setup
code in its log while that is true:

```
[onboarding] This workspace has no administrator. Setup code: 4F2A-9C31-77B0-0E5D.
Open https://involute.example.com/onboarding and sign in to become the first administrator.
```

The code is derived from `ONBOARDING_SETUP_SECRET` (or
`VIEWER_ASSERTION_SECRET`), so it is the same on every restart. Set
`ONBOARDING_SETUP_CODE` to choose it yourself. A deployment that carries
neither secret makes one for itself on first boot and keeps it in the
database, so the guide always has a code to ask for; `ONBOARDING_SETUP_MODE=open`
says out loud that the deployment wants none, and the server warns about it in
the log.

The operator opens `/onboarding`, types the code, chooses the account system
(Google, DingTalk or Feishu) and signs in; that account is the administrator.

The account system's own application details (a DingTalk AppKey and AppSecret, or a Feishu App ID and App Secret)
are typed into the same guide — the operator creates the application while
setting the instance up, so it cannot be in the environment beforehand. The
guide shows the address to register in the console; the details are stored in
the deployment's database with the secret half sealed. The environment still
wins: a deployment that carries `DINGTALK_APP_KEY` and `DINGTALK_APP_SECRET`
uses exactly those (`FEISHU_APP_ID` and `FEISHU_APP_SECRET` for Feishu).

The choice is stored in the database (`WorkspaceSettings.authProvider`), not in
the environment. A server older than the account system does not know it, so
rolling back past the release that added Feishu leaves nobody able to start a
new session. Before such a rollback, configure another account system whose
addresses match your people, then move the workspace to it and check that an
administrator can sign in:

```sql
UPDATE "WorkspaceSettings" SET "authProvider" = 'google' WHERE id = 'workspace';
```

To name administrators without the guide, use `ADMIN_EMAIL_ALLOWLIST`, or
re-assert one explicitly:

```bash
docker compose --env-file .env.production -f docker-compose.prod.images.yml run --rm \
  --entrypoint /bin/sh server -lc \
  'pnpm --filter @lumenopen/involute-server run admin:bootstrap you@example.com'
```
