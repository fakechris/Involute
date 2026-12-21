-- INV-3348: the first-run guide. The workspace remembers the account system it
-- signs in with, and when it got its first administrator.
ALTER TABLE "WorkspaceSettings" ADD COLUMN "authProvider" TEXT;
ALTER TABLE "WorkspaceSettings" ADD COLUMN "onboardedAt" TIMESTAMP(3);
