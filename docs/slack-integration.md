# Connecting Slack (INV-3837)

Involute connects to one or more **Slack workspaces** so people can turn Slack
messages into tracked work, report bugs with reproduction steps, receive
low-sensitivity channel notifications, and synchronize discussion threads
without bypassing Involute's team permissions or human review gates.

## Architecture & Security Boundaries

1. **In-process Slack adapter (`packages/server/src/slack/`)** — HTTPS routes
   (`/auth/slack/*`, `/api/slack/*`) run directly inside `involute-server`,
   matching how GitHub and GitLab webhooks are hosted. This satisfies Slack
   Marketplace's HTTPS requirement (no Socket Mode) and eliminates any need for
   a trusted-system bridge token.
2. **Strict human permission delegation (`isTrustedSystem: false`)** — Every
   inbound Slack write (creating work, reporting a bug, syncing a thread reply)
   resolves the acting person through `SlackUserLink` and builds a bounded
   `GraphQLContext` with `authMode: 'slack-delegated'`, `isTrustedSystem: false`,
   and that person's live `resolveShareScope`. Unbound or unauthorized people
   receive an ephemeral prompt to link their account or open Involute; no
   operation ever runs with `isTrustedSystem: true` or impersonates another
   user.
3. **Multi-workspace by design** — Installations are keyed by `slackTeamId`, so
   one Involute deployment can connect multiple Slack workspaces simultaneously.
   Bot tokens are sealed at rest with AES-256-GCM under `INVOLUTE_SECRET_KEY`
   (`secret-box.ts`).
4. **Independent `pi Executor Bridge` (Phase 2, INV-3840)** — Slack is a
   collaboration and observation surface, never a remote shell. Coding agents
   such as `pi` run in a separate external executor service speaking Involute's
   [External Executor Protocol v1](./external-executors.md) inside isolated
   containers with dedicated, minimal-permission GitHub App credentials.

## Server Configuration

Set the following environment variables on `involute-server`:

| Variable | Required | Purpose |
|---|---|---|
| `INVOLUTE_SECRET_KEY` | Yes | Seals stored Slack bot tokens (`xoxb-...`) in PostgreSQL via `secret-box.ts`. |
| `SLACK_CLIENT_ID` | Yes | Slack App OAuth Client ID (from Slack App → Basic Information). |
| `SLACK_CLIENT_SECRET` | Yes | Slack App OAuth Client Secret for `oauth.v2.access` exchange. |
| `SLACK_SIGNING_SECRET` | Yes | Verifies `X-Slack-Signature` (HMAC-SHA256 + 5-minute replay window) on all inbound Slack requests. |
| `SLACK_SCOPES` | No | Comma-separated bot OAuth scopes (defaults to `commands,chat:write,channels:read,channels:history,groups:read,groups:history,files:read,app_mentions:read,links:read,links:write,im:write`). |
| `SLACK_LLM_PROVIDER` | No | Optional LLM preset (aligned with LumenBox): `anthropic`, `minimax`, `minimax-global`, `deepseek`, `kimi`, `kimi-global`, `glm`, `glm-global`, `openai`, `openrouter`, `siliconflow`, `siliconflow-global`, or `custom`. Falls back to deterministic heuristics when unconfigured. |
| `SLACK_LLM_BASE_URL` | No | Optional base URL override for any preset, or endpoint URL for `custom`. |
| `SLACK_LLM_API_KEY` | No | Optional API key override (when omitted, reads the preset's standard key env such as `ANTHROPIC_API_KEY`, `MINIMAX_CODE_CN_API_KEY`, `DEEPSEEK_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, etc.). |
| `SLACK_LLM_MODEL` | No | Optional model override for the selected preset (e.g. `MiniMax-M3`, `claude-haiku-4-5`, `deepseek-chat`, `gpt-4o-mini`). |
| `SLACK_LLM_WIRE` | No | Optional wire protocol override: `anthropic` (`/v1/messages`) or `openai` (`/chat/completions`). Inferred automatically from `SLACK_LLM_PROVIDER`. |
| `SLACK_LLM_AUTH` | No | Optional auth header override: `bearer` (`Authorization: Bearer`) or `x-api-key`. Inferred automatically from `SLACK_LLM_PROVIDER`. |

Both `Caddyfile` and `packages/web/nginx.conf` should forward `/api/slack/*`
and `/auth/slack/*` to `involute-server` unchanged so signature verification
receives the raw request body.

## Slack App Manifest (HTTPS)

```yaml
display_information:
  name: Involute
  description: Work-graph tracking, bug triage, and audited agent collaboration.
features:
  bot_user:
    display_name: Involute
    always_online: true
  slash_commands:
    - command: /involute
      url: https://<APP_ORIGIN>/api/slack/commands
      description: Create work or report a bug in Involute
      usage_hint: "[bug] <title>"
  shortcuts:
    - name: Create Involute work
      type: message
      callback_id: involute_create_work
      description: Turn this message into an Involute issue or candidate
    - name: Report bug in Involute
      type: message
      callback_id: involute_report_bug
      description: Report a bug with priority and steps to reproduce
oauth_config:
  redirect_urls:
    - https://<APP_ORIGIN>/auth/slack/callback
  scopes:
    bot:
      - commands
      - chat:write
      - channels:read
      - channels:history
      - groups:read
      - groups:history
      - files:read
      - app_mentions:read
      - links:read
      - links:write
      - im:write
settings:
  event_subscriptions:
    request_url: https://<APP_ORIGIN>/api/slack/events
    bot_events:
      - app_mention
      - app_uninstalled
      - tokens_revoked
      - message.channels
      - message.groups
      - link_shared
  interactivity:
    is_enabled: true
    request_url: https://<APP_ORIGIN>/api/slack/interactions
  org_deploy_enabled: false
  socket_mode_enabled: false
```

## Two-Layer Identity Model

### 1. Workspace Installation (`SlackInstallation`)
- A workspace **Admin** clicks **Connect Slack workspace** in **Settings → Slack**.
- Involute mints a signed, short-lived OAuth state (`slackInstallStart`) and
  redirects to Slack OAuth v2.
- Slack returns to `/auth/slack/callback`; Involute exchanges the code via
  `oauth.v2.access`, seals the bot token with `INVOLUTE_SECRET_KEY`, and upserts
  the `SlackInstallation` keyed by `slackTeamId`.
- Receiving `app_uninstalled` or `tokens_revoked` marks the installation
  `DISCONNECTED` and wipes the sealed token immediately.

### 2. Personal Account Link (`SlackUserLink`)
- **Never auto-matched by email or display name.**
- Kept separate from `UserIdentity` (which owns sign-in providers) so
  disconnecting Slack never disrupts Involute sign-in.
- When an unbound member runs `/involute` or triggers a message shortcut,
  Involute replies with an ephemeral link to `/slack/link?token=<signed-token>`
  naming `(slackTeamId, slackUserId)`.
- The member signs into Involute in their browser and explicitly clicks
  **Confirm Slack link** (`slackUserLinkConfirm`). They can unlink anytime in
  **Settings → Slack** (`slackUserLinkRemove`).

## Core Workflows (Phase 1 + Phase 1.5)

### Inbound: Commands, Message Shortcuts & Rich Modals (`/api/slack/commands`, `/api/slack/interactions`)
- Every request verifies `X-Slack-Signature` and `X-Slack-Request-Timestamp`
  (rejecting timestamps older than 5 minutes).
- **Rich Modal**: Supports `rich_text_input` (automatically converted to
  GitHub-flavored Markdown) for Description and Steps to Reproduce, plus
  selectors for **Team** (with dynamic `views.update` refresh), **Project /
  Milestone (`parentId`)**, **Priority**, **Assignee**, **Labels**, and
  checkboxes to bundle Slack thread history and sync Slack files/screenshots.
- **Message Shortcuts & Automatic Attachment Sync**: Triggering **Create
  Involute work** or **Report bug in Involute** on any Slack message or thread
  fetches thread context via `conversations.replies`, downloads attached images,
  videos, and logs via `files:read`, and persists them through Involute's
  `storeUpload` pipeline (SHA-256 deduplication and team-scoped ACL).
- **Mentions can write immediately.** In a new thread, `@Involute` can create
  work and link the thread without a preview. With a model configured, it can
  also answer questions or ask for missing details. The person makes review
  decisions in Involute. If the model is disabled or rate limited, automatic
  extraction can turn even a question in an unlinked thread into work.
  Use `/involute [title]` to review the form before submitting.
- **Linked threads.** Replies and files from linked people with write access
  can sync to the work. When automatic extraction is the fallback, mentioning
  the bot in an already linked thread skips creation. Start a new thread for a
  separate request.
- **Result cards.** Check the linked identifier and status. Decline rejects a
  candidate. Cancel moves committed work to the team's Canceled state. Both
  actions require write access and stop all thread links to that work in the
  current Slack workspace. They leave the work record in Involute. If the
  team has no Canceled state, cancellation fails and the links remain.
  Older cards without a revision and cards for a previous revision cannot
  decline or cancel work. Open the current record in Involute if the card
  does not refresh.

### Outbound: Channel Routing (`SlackChannelRoute`)
- Team **Owners** or workspace **Admins** configure routes in **Settings →
  Slack** binding `(installationId, channelId)` to a `Team` (and optional
  `Project`) and selected `WORK_EVENT_TYPES`.
- **Private team safeguard**: Routing a `PRIVATE` team requires explicitly
  enabling `allowPrivateSummary`; notifications default to low-sensitivity
  summaries (identifier, title, state, actor, deep link) without private
  descriptions or attachments.
- Events are delivered asynchronously via `EventOutbox` hooks with failure
  logging so Slack latency never blocks Involute write transactions.

### Bidirectional Thread Sync (`SlackThreadLink`) & Controlled Unfurling
- A `SlackThreadLink` maps `(installationId, channelId, threadTs) ↔ issueId`.
- Replies in a linked thread from a bound member with write access append an
  Involute `Comment` (deduplicated by `SlackInboundEvent.eventId`, ignoring
  bot messages to prevent loops). Unbound users are never spoofed.
- `link_shared` unfurls Involute URLs only when the target issue's team is
  `PUBLIC` or the channel has an explicit active `SlackChannelRoute` for that
  team; private items never leak titles into unauthorized channels.

## Roadmap

- **Phase 1 (INV-3838 / INV-3839)**: Multi-workspace OAuth install, personal
  explicit linking, HMAC-verified HTTPS endpoints, command/shortcut modals,
  channel notification routing, thread sync, Settings UI, and full test/parity
  coverage.
- **Phase 2 (INV-3840)**: Standalone `pi Executor Bridge` speaking External
  Executor Protocol v1, using pinned pi RPC persistent sessions inside isolated
  containers and a dedicated minimal-permission GitHub App for Draft PRs.
- **Phase 3 (INV-3841)**: External workspace trials via unlisted distribution
  links, personal DM notifications tied to `notificationPrefs`, user-authed
  private unfurls, and Slack Marketplace review submission.
