-- GitLab as a first-class code host (INV-3494).
ALTER TABLE "Issue" ADD COLUMN "repositoryProvider" TEXT;
ALTER TABLE "Issue" ADD COLUMN "repositoryHost" TEXT;

CREATE TABLE "GitLabConnection" (
  "id" UUID NOT NULL,
  "teamId" UUID NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'gitlab',
  "baseUrl" TEXT NOT NULL,
  "host" TEXT NOT NULL,
  "accountLogin" TEXT NOT NULL,
  "tokenEncrypted" TEXT NOT NULL,
  "webhookSecretEncrypted" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "lastError" TEXT,
  "lastCheckedAt" TIMESTAMP(3),
  "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GitLabConnection_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GitLabConnection_teamId_baseUrl_key" ON "GitLabConnection"("teamId", "baseUrl");
CREATE INDEX "GitLabConnection_host_idx" ON "GitLabConnection"("host");
ALTER TABLE "GitLabConnection" ADD CONSTRAINT "GitLabConnection_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
