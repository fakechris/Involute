CREATE TABLE "PersonalFollow" (
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "issueId" UUID NOT NULL REFERENCES "Issue"("id") ON DELETE CASCADE,
  "revisitAt" TIMESTAMP(3),
  PRIMARY KEY ("userId", "issueId")
);
CREATE INDEX "PersonalFollow_userId_revisitAt_idx" ON "PersonalFollow"("userId","revisitAt");
CREATE INDEX "PersonalFollow_issueId_idx" ON "PersonalFollow"("issueId");
