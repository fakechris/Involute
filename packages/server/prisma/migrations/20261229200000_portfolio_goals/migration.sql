CREATE TABLE "PortfolioGoal" (
  "id" UUID PRIMARY KEY, "title" TEXT NOT NULL, "ownerId" UUID NOT NULL,
  "projectIds" UUID[] NOT NULL, "revision" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PortfolioGoal_updatedAt_idx" ON "PortfolioGoal"("updatedAt");
CREATE TABLE "GoalUpdate" (
  "id" UUID PRIMARY KEY, "goalId" UUID NOT NULL REFERENCES "PortfolioGoal"("id") ON DELETE CASCADE,
  "projectId" UUID NOT NULL, "revision" INTEGER NOT NULL, "authorId" UUID NOT NULL,
  "health" TEXT NOT NULL, "note" TEXT NOT NULL, "startsOn" TEXT, "endsOn" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "GoalUpdate_goalId_revision_key" ON "GoalUpdate"("goalId", "revision");
CREATE INDEX "GoalUpdate_goalId_projectId_revision_idx" ON "GoalUpdate"("goalId", "projectId", "revision");
