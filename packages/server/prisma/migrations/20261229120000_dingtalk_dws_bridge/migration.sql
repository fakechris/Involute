-- DingTalk DWS Bridge integration (INV-3890).

CREATE TABLE "DingTalkInstallation" (
  "id" UUID NOT NULL,
  "corpId" TEXT NOT NULL,
  "corpName" TEXT NOT NULL,
  "botName" TEXT NOT NULL DEFAULT '旺财',
  "dwsProfile" TEXT,
  "botOpenDingTalkId" TEXT,
  "mode" TEXT NOT NULL DEFAULT 'DWS_BRIDGE',
  "bridgeSecretEncrypted" TEXT,
  "allowedChatIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "lastHeartbeatAt" TIMESTAMP(3),
  "profileExpiresAt" TIMESTAMP(3),
  "lastError" TEXT,
  "installedById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DingTalkInstallation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DingTalkInstallation_corpId_key" ON "DingTalkInstallation"("corpId");
ALTER TABLE "DingTalkInstallation" ADD CONSTRAINT "DingTalkInstallation_installedById_fkey" FOREIGN KEY ("installedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "DingTalkUserLink" (
  "id" UUID NOT NULL,
  "installationId" UUID NOT NULL,
  "corpId" TEXT NOT NULL,
  "openDingTalkId" TEXT NOT NULL,
  "dingTalkUserId" TEXT,
  "dingTalkUnionId" TEXT,
  "userId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DingTalkUserLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DingTalkUserLink_corpId_openDingTalkId_key" ON "DingTalkUserLink"("corpId", "openDingTalkId");
CREATE UNIQUE INDEX "DingTalkUserLink_installationId_userId_key" ON "DingTalkUserLink"("installationId", "userId");
CREATE INDEX "DingTalkUserLink_userId_idx" ON "DingTalkUserLink"("userId");
ALTER TABLE "DingTalkUserLink" ADD CONSTRAINT "DingTalkUserLink_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "DingTalkInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DingTalkUserLink" ADD CONSTRAINT "DingTalkUserLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DingTalkChatRoute" (
  "id" UUID NOT NULL,
  "installationId" UUID NOT NULL,
  "teamId" UUID NOT NULL,
  "projectId" UUID,
  "chatId" TEXT NOT NULL,
  "chatName" TEXT NOT NULL,
  "eventTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "filterQuery" TEXT,
  "allowPrivateSummary" BOOLEAN NOT NULL DEFAULT false,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DingTalkChatRoute_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DingTalkChatRoute_installationId_chatId_teamId_key" ON "DingTalkChatRoute"("installationId", "chatId", "teamId");
CREATE INDEX "DingTalkChatRoute_teamId_idx" ON "DingTalkChatRoute"("teamId");
ALTER TABLE "DingTalkChatRoute" ADD CONSTRAINT "DingTalkChatRoute_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "DingTalkInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DingTalkChatRoute" ADD CONSTRAINT "DingTalkChatRoute_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DingTalkThreadLink" (
  "id" UUID NOT NULL,
  "installationId" UUID NOT NULL,
  "chatId" TEXT NOT NULL,
  "rootMessageId" TEXT NOT NULL,
  "cardBizId" TEXT,
  "cardSurfaceId" TEXT,
  "issueId" UUID NOT NULL,
  "syncComments" BOOLEAN NOT NULL DEFAULT true,
  "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DingTalkThreadLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DingTalkThreadLink_installationId_chatId_rootMessageId_key" ON "DingTalkThreadLink"("installationId", "chatId", "rootMessageId");
CREATE INDEX "DingTalkThreadLink_issueId_idx" ON "DingTalkThreadLink"("issueId");
CREATE INDEX "DingTalkThreadLink_cardBizId_idx" ON "DingTalkThreadLink"("cardBizId");
ALTER TABLE "DingTalkThreadLink" ADD CONSTRAINT "DingTalkThreadLink_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "DingTalkInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DingTalkThreadLink" ADD CONSTRAINT "DingTalkThreadLink_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DingTalkInboundEvent" (
  "id" UUID NOT NULL,
  "eventId" TEXT NOT NULL,
  "corpId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DingTalkInboundEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DingTalkInboundEvent_eventId_key" ON "DingTalkInboundEvent"("eventId");
CREATE INDEX "DingTalkInboundEvent_corpId_idx" ON "DingTalkInboundEvent"("corpId");
