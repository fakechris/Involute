# docker-v0.3.5

Release date: 2026-11-30

A container-image release on top of 0.3.4. No database migration. The CLI is
unchanged, so there is no npm release. Production is deployed by immutable
`sha-<12>` image from `main` (see [docs/ops.md](../ops.md)); this tag names the
same commit.

## Fixes

- **Board search asks once typing pauses** (INV-2488, #388). Each key typed in
  the board's search box asked the server at once: typing 235 first fetched
  "2", which matches nearly every INV-2xxx item (a full page of 200, about
  550 KB), and the answer for 235 waited behind it; opened columns re-asked
  on every key too. The box still shows each key; the board asks 250 ms after
  typing pauses. Saved views, filters and a cleared box apply at once. On a
  copy of production data, typing 235 went from two requests (1.2 s + 0.87 s)
  to one (136 ms).
- **Candidate files read on the page** (INV-2489, #389). The files sat under
  "Show more" as a plain line, and opening a report downloaded it. They are
  now chips under the title; a text or Markdown file opens in a side panel
  with the Markdown rendered. Text uploads (`.md`, `.txt`, `.log`, `.json`)
  are served as sandboxed plain text, so "Open original file" reads in the
  browser instead of downloading.
