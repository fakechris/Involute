-- Existing receipts stay terminal. Only new message events have a scheduled attempt.
ALTER TABLE "FeishuInboundEvent"
  ADD COLUMN "payloadEncrypted" TEXT,
  ADD COLUMN "phase" TEXT,
  ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "availableAt" TIMESTAMP(3);
CREATE INDEX "FeishuInboundEvent_availableAt_idx" ON "FeishuInboundEvent"("availableAt");
