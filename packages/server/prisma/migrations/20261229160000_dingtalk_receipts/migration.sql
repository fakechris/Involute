CREATE TABLE "DingTalkReceipt" (
  "id" UUID PRIMARY KEY,
  "installationId" UUID NOT NULL,
  "eventId" TEXT NOT NULL,
  "phase" TEXT NOT NULL DEFAULT 'queued',
  "attempt" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "payloadEncrypted" TEXT,
  "workIds" TEXT[] DEFAULT ARRAY[]::TEXT[]
);
CREATE UNIQUE INDEX "DingTalkReceipt_installationId_eventId_key" ON "DingTalkReceipt"("installationId", "eventId");
CREATE INDEX "DingTalkReceipt_availableAt_idx" ON "DingTalkReceipt"("availableAt");
CREATE INDEX "DingTalkReceipt_phase_receivedAt_idx" ON "DingTalkReceipt"("phase", "receivedAt");
CREATE INDEX "WorkAudit_sourceMessageId_idx" ON "WorkAudit"("sourceMessageId");
