ALTER TABLE "FeishuThreadLink" ADD COLUMN "groupThread" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "FeishuReplyReceipt" (
  "id" UUID PRIMARY KEY,
  "issueId" UUID NOT NULL,
  "actorId" UUID NOT NULL,
  "threadId" UUID NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "messageId" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "FeishuReplyReceipt_issueId_actorId_updatedAt_idx" ON "FeishuReplyReceipt"("issueId", "actorId", "updatedAt");
