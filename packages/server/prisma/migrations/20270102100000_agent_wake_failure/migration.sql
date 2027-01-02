-- A runner registration whose wake runs keep failing (INV-4028).
CREATE TABLE "AgentWakeFailure" (
    "id" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "teamId" UUID,
    "registration" TEXT NOT NULL,
    "repository" TEXT NOT NULL,
    "failures" INTEGER NOT NULL,
    "reason" TEXT,
    "since" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentWakeFailure_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentWakeFailure_actorId_registration_key" ON "AgentWakeFailure"("actorId", "registration");
CREATE INDEX "AgentWakeFailure_reportedAt_idx" ON "AgentWakeFailure"("reportedAt");

ALTER TABLE "AgentWakeFailure" ADD CONSTRAINT "AgentWakeFailure_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
