# docker-v0.3.4

Release date: 2026-11-30

A container-image release on top of 0.3.3. No database migration. The CLI is
unchanged, so there is no npm release. Production is deployed by immutable
`sha-<12>` image from `main` (see [docs/ops.md](../ops.md)); this tag names the
same commit.

## Fixes

- **Candidate cards list their files** (INV-2482, #385). A research
  candidate's acceptance asks the reviewer to open its report in Files, but
  the card showed no files and the page its identifier opens has no Files
  section. Each card now lists its attached files (opening in a new tab, with
  their size) and links to the issue page for the preview.
- **One attachments read per request, not per card** (INV-2482, #386). The
  Candidates and Needs you lists read each card's files in a single query.
