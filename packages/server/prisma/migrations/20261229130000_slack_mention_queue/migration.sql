-- Existing receipts stay terminal. Only new app mentions have a scheduled attempt.
ALTER TABLE "SlackInboundEvent"
  ADD COLUMN "payloadEncrypted" TEXT,
  ADD COLUMN "phase" TEXT,
  ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "availableAt" TIMESTAMP(3);
CREATE INDEX "SlackInboundEvent_availableAt_idx" ON "SlackInboundEvent"("availableAt");
