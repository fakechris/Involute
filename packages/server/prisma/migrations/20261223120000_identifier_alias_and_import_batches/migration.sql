-- CreateEnum
CREATE TYPE "IdentifierAliasSource" AS ENUM ('TEAM_MOVE', 'TEAM_RENAME', 'IMPORT');

-- CreateEnum
CREATE TYPE "ImportSourceType" AS ENUM ('INVOLUTE', 'LINEAR', 'REDMINE');

-- CreateEnum
CREATE TYPE "ImportBatchStatus" AS ENUM ('PREVIEW', 'RUNNING', 'APPLIED', 'ROLLED_BACK', 'FAILED');

-- CreateTable
CREATE TABLE "IssueIdentifierAlias" (
    "id" UUID NOT NULL,
    "identifier" TEXT NOT NULL,
    "issueId" UUID NOT NULL,
    "sourceType" "IdentifierAliasSource" NOT NULL,
    "sourceOrigin" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IssueIdentifierAlias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportBatch" (
    "id" UUID NOT NULL,
    "sourceType" "ImportSourceType" NOT NULL,
    "sourceOrigin" TEXT NOT NULL,
    "targetTeamId" UUID NOT NULL,
    "targetParentId" UUID,
    "status" "ImportBatchStatus" NOT NULL DEFAULT 'PREVIEW',
    "options" JSONB NOT NULL DEFAULT '{}',
    "summary" JSONB NOT NULL DEFAULT '{}',
    "actorId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "rolledBackAt" TIMESTAMP(3),

    CONSTRAINT "ImportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportMapping" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "sourceOrigin" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "oldId" TEXT NOT NULL,
    "newId" TEXT NOT NULL,
    "oldIdentifier" TEXT,
    "newIdentifier" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IssueIdentifierAlias_identifier_key" ON "IssueIdentifierAlias"("identifier");

-- CreateIndex
CREATE INDEX "IssueIdentifierAlias_issueId_idx" ON "IssueIdentifierAlias"("issueId");

-- CreateIndex
CREATE INDEX "ImportBatch_targetTeamId_createdAt_idx" ON "ImportBatch"("targetTeamId", "createdAt");

-- CreateIndex
CREATE INDEX "ImportBatch_sourceOrigin_createdAt_idx" ON "ImportBatch"("sourceOrigin", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ImportMapping_sourceOrigin_entityType_oldId_key" ON "ImportMapping"("sourceOrigin", "entityType", "oldId");

-- CreateIndex
CREATE INDEX "ImportMapping_batchId_entityType_idx" ON "ImportMapping"("batchId", "entityType");

-- CreateIndex
CREATE INDEX "ImportMapping_newId_entityType_idx" ON "ImportMapping"("newId", "entityType");

-- AddForeignKey
ALTER TABLE "IssueIdentifierAlias" ADD CONSTRAINT "IssueIdentifierAlias_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_targetTeamId_fkey" FOREIGN KEY ("targetTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportMapping" ADD CONSTRAINT "ImportMapping_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
