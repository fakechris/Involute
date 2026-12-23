# Involute Migration & Online Cutover Runbook

This runbook documents the 4-stage zero-downtime procedure for migrating a project subtree or team between Involute instances (for example, moving a project from a public instance to an internal deployment) using native `InvoluteBundle v1` export/import, historical identifier aliases, and project read-only freeze guardrails.

## Prerequisites

- **Source instance**: Admin or token with read access to the source project subtree and `/uploads/*` attachments.
- **Target instance**: Admin token (`Authorization: Bearer <TOKEN>`) with permission to call `POST /api/bundle/import`, `POST /api/bundle/rollback`, and GraphQL ops mutations.
- **Target team**: Created in advance on the target instance (e.g. `YSH`), with workflow states covering `BACKLOG`, `UNSTARTED`, `STARTED`, `REVIEW`, `COMPLETED`, and `CANCELED`.
- **CLI**: `involute` CLI with `bundle export`, `bundle import`, and `bundle rollback` subcommands.

---

## Stage 1: Baseline Full Export & Dry-Run / First Import

1. Export the source project subtree (or entire team) including attachments and runs:
   ```bash
   involute bundle export \
     --root <SOURCE_PROJECT_IDENTIFIER> \
     --include-runs \
     --out ./migration-baseline.bundle.json
   ```
2. Run a dry-run import on the target instance to inspect number allocation, user mapping, and warnings before mutating anything:
   ```bash
   involute bundle import \
     --file ./migration-baseline.bundle.json \
     --target-team <TARGET_TEAM_KEY> \
     --dry-run
   ```
3. Review the dry-run summary:
   - Confirm `counts.issuesCreated`, `counts.commentsCreated`, `counts.attachmentsStored`, and `warnings`.
   - If the target team is brand new and you want to keep numeric suffixes identical, pass `--preserve-numbers`; otherwise omit it so the importer auto-renumbers and records `IssueIdentifierAlias` rows for automatic redirection of old identifiers.
   - Verify unmapped historical users will be materialized as deactivated (`deactivatedAt != null`) author records so original authorship is preserved without granting login access.
4. Execute the baseline import:
   ```bash
   involute bundle import \
     --file ./migration-baseline.bundle.json \
     --target-team <TARGET_TEAM_KEY>
   ```
   Record the returned `batchId` and the export's `exportedAt` timestamp as your initial watermark.

---

## Stage 2: Delta Catch-Up & Active Claim Drain

While engineers and agents continue working on the source instance, bring the target instance close to real time:

1. Ask active agents/engineers on the source project to finish or release open `WorkClaim` leases, and stop starting new long-running runs on the source instance.
2. Export incremental changes since the previous watermark:
   ```bash
   involute bundle export \
     --root <SOURCE_PROJECT_IDENTIFIER> \
     --since <LAST_EXPORTED_AT_ISO> \
     --include-runs \
     --out ./migration-delta-1.bundle.json
   ```
3. Apply the delta on the target instance:
   ```bash
   involute bundle import \
     --file ./migration-delta-1.bundle.json \
     --target-team <TARGET_TEAM_KEY> \
     --mode delta
   ```
4. Repeat as needed until the delta is small and no active `WorkClaim` remains on the source project.

---

## Stage 3: Brief Freeze, Final Delta & Traffic Cutover

1. **Freeze the source project**:
   - Open **Projects → `<Source Project>` → Migration cutover** in the source Web UI.
   - Enter the **Target instance URL** and **Target root identifier** (e.g. the new project key on the target instance), then click **Freeze for cutover**.
   - Once frozen, the source project rejects new `issueUpdate`, `commentCreate`, `workPropose`, `workClaim`, and GitHub webhook state transitions with a clear message pointing to the target instance. Reads, exports, and audit views remain available.
2. **Run the final delta export & import**:
   ```bash
   involute bundle export \
     --root <SOURCE_PROJECT_IDENTIFIER> \
     --since <LAST_EXPORTED_AT_ISO> \
     --include-runs \
     --out ./migration-delta-final.bundle.json

   involute bundle import \
     --file ./migration-delta-final.bundle.json \
     --target-team <TARGET_TEAM_KEY> \
     --mode delta
   ```
3. **Switch external integrations**:
   - Update GitHub repository webhooks to point to the target instance's `/api/webhooks/github`.
   - Update agent MCP endpoints and tokens (`involute` config / `.mcp.json`) to point to the target instance.
   - Run `protocol_get_guide(repository)` from an agent session to confirm auto-discovery resolves the new team key and project root.

---

## Stage 4: Observation, Verification & Archive

1. Verify on the target instance:
   - Open a few historical identifiers (e.g. `/work/<OLD_ID>` or GraphQL/MCP lookups) and confirm alias redirection resolves to the new issue.
   - Open migrated issues with attachments and confirm `/uploads/*` links render cleanly.
   - Open **Ops → Import batches** to confirm all batches show status `Applied` with expected counts.
2. Keep the source project frozen read-only during the observation window (recommended: 3–7 days) so late visitors and stale bookmarks see the target instance pointer.
3. After observation completes with no regressions, archive the source project per workspace policy.

---

## Rollback Conditions & Procedure

Roll back a batch if:
- Dry-run or post-import checks reveal wrong target team, unexpected identifier collisions, or missing attachments before users begin writing to the imported issues.

### Safe Rollback Procedure

1. **Before switching traffic (no post-import writes on target)**:
   - In the target Web UI, open **Ops → Import batches** and click **Roll back batch** on the applied batch, **or** run:
     ```bash
     involute bundle rollback --batch-id <BATCH_ID>
     ```
   - The server refuses rollback automatically if any imported issue has received post-import writes (`updatedAt > batch.completedAt`), new comments, new runs, or active claims, preventing accidental data loss.
2. **Reopen the source project if aborting cutover**:
   - Open **Projects → `<Source Project>` → Migration cutover** on the source instance and click **Unfreeze project**.
   - Restore GitHub webhook and agent MCP URLs to the source instance.

---

## Cutover Checklist

- [ ] Target team and workflow states exist
- [ ] Baseline export completed with `--include-runs`
- [ ] Dry-run reviewed and baseline import applied (`batchId` recorded)
- [ ] Active `WorkClaim` leases drained on source project
- [ ] Source project frozen via **Freeze for cutover** with target URL & root
- [ ] Final `--since` delta exported and imported with `--mode delta`
- [ ] GitHub webhooks and agent MCP endpoints switched to target instance
- [ ] Alias redirects, attachments, and `Ops → Import batches` verified on target
