-- Feishu (Lark) native bot integration (INV-3881).

CREATE TABLE "FeishuInstallation" (
  "id" UUID NOT NULL,
  "appId" TEXT NOT NULL,
  "appName" TEXT NOT NULL,
  "domain" TEXT NOT NULL DEFAULT 'feishu.cn',
  "botOpenId" TEXT,
  "appSecretEncrypted" TEXT,
  "verificationTokenEncrypted" TEXT,
  "encryptKeyEncrypted" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "lastError" TEXT,
  "installedById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeishuInstallation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FeishuInstallation_appId_key" ON "FeishuInstallation"("appId");
ALTER TABLE "FeishuInstallation" ADD CONSTRAINT "FeishuInstallation_installedById_fkey" FOREIGN KEY ("installedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "FeishuUserLink" (
  "id" UUID NOT NULL,
  "installationId" UUID NOT NULL,
  "feishuAppId" TEXT NOT NULL,
  "feishuOpenId" TEXT NOT NULL,
  "feishuUnionId" TEXT,
  "userId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeishuUserLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FeishuUserLink_feishuAppId_feishuOpenId_key" ON "FeishuUserLink"("feishuAppId", "feishuOpenId");
CREATE UNIQUE INDEX "FeishuUserLink_installationId_userId_key" ON "FeishuUserLink"("installationId", "userId");
CREATE INDEX "FeishuUserLink_userId_idx" ON "FeishuUserLink"("userId");
ALTER TABLE "FeishuUserLink" ADD CONSTRAINT "FeishuUserLink_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "FeishuInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FeishuUserLink" ADD CONSTRAINT "FeishuUserLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "FeishuChatRoute" (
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
  CONSTRAINT "FeishuChatRoute_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FeishuChatRoute_installationId_chatId_teamId_key" ON "FeishuChatRoute"("installationId", "chatId", "teamId");
CREATE INDEX "FeishuChatRoute_teamId_idx" ON "FeishuChatRoute"("teamId");
ALTER TABLE "FeishuChatRoute" ADD CONSTRAINT "FeishuChatRoute_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "FeishuInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FeishuChatRoute" ADD CONSTRAINT "FeishuChatRoute_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "FeishuThreadLink" (
  "id" UUID NOT NULL,
  "installationId" UUID NOT NULL,
  "chatId" TEXT NOT NULL,
  "rootMessageId" TEXT NOT NULL,
  "issueId" UUID NOT NULL,
  "syncComments" BOOLEAN NOT NULL DEFAULT true,
  "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeishuThreadLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FeishuThreadLink_installationId_chatId_rootMessageId_key" ON "FeishuThreadLink"("installationId", "chatId", "rootMessageId");
CREATE INDEX "FeishuThreadLink_issueId_idx" ON "FeishuThreadLink"("issueId");
ALTER TABLE "FeishuThreadLink" ADD CONSTRAINT "FeishuThreadLink_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "FeishuInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FeishuThreadLink" ADD CONSTRAINT "FeishuThreadLink_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "FeishuInboundEvent" (
  "id" UUID NOT NULL,
  "eventId" TEXT NOT NULL,
  "feishuAppId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FeishuInboundEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FeishuInboundEvent_eventId_key" ON "FeishuInboundEvent"("eventId");
CREATE INDEX "FeishuInboundEvent_feishuAppId_idx" ON "FeishuInboundEvent"("feishuAppId");
