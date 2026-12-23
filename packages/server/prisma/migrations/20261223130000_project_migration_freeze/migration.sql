-- Expand-only migration for INV-3493: Project read-only cutover freeze metadata on Issue (PROJECT nodes)
ALTER TABLE "Issue"
  ADD COLUMN IF NOT EXISTS "migrationFrozenAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "migratedToOrigin" TEXT,
  ADD COLUMN IF NOT EXISTS "migratedToRoot" TEXT;
