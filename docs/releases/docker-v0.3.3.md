# docker-v0.3.3

Release date: 2026-11-30

A container-image release on top of 0.3.2. It fixes a Board request loop and
makes rate limiting visible, adjustable and diagnosable. It adds one database
migration (`20261130010000_rate_limit_settings`), which the server applies on
start. The CLI is unchanged, so there is no npm release. Production is deployed
by immutable `sha-<12>` image from `main` (see [docs/ops.md](../ops.md)); this
tag names the same commit.

## Fixes

- **Opened Board columns no longer re-ask after every answer** (INV-2405,
  #381, #382). A column opened with Load more refreshed whenever the board's
  result object changed. Its own answers are written to the same cache, and
  an SLA countdown differs in every answer, so each answer started another
  round. One session sent about 600 requests a minute, the rate limit refused
  its saves, and moving a card failed. The columns now refresh only when the
  board's items or the per-column counts change.

## Rate limits a person can see and an admin can change (INV-2406, #383)

- **A clear message.** A refused request (429) shows a notice at the top of
  every page with the seconds left. A save refused this way says so, and says
  when to try again, instead of "We could not save the issue changes".
- **Settings → Rate limits.** Admins can override the burst size and the
  refill per minute. The change applies to the next request, with no restart,
  and is read again at startup. Leave a box empty to use the environment's
  value.
- **Diagnosis on the same page.** For the last 5, 15 or 60 minutes it shows
  accepted and refused requests per minute and per browser session or token,
  named after its person or agent, with requests left and its busiest
  operations. The counts are kept in server memory; a restart clears them.
