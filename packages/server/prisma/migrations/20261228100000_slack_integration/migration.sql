-- Multi-workspace Slack integration (INV-3838).

CREATE TABLE "SlackInstallation" (
  "id" UUID NOT NULL,
  "slackTeamId" TEXT NOT NULL,
  "slackTeamName" TEXT NOT NULL,
  "botUserId" TEXT,
  "botTokenEncrypted" TEXT,
  "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "lastError" TEXT,
  "installedById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SlackInstallation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SlackInstallation_slackTeamId_key" ON "SlackInstallation"("slackTeamId");
ALTER TABLE "SlackInstallation" ADD CONSTRAINT "SlackInstallation_installedById_fkey" FOREIGN KEY ("installedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "SlackUserLink" (
  "id" UUID NOT NULL,
  "installationId" UUID NOT NULL,
  "slackTeamId" TEXT NOT NULL,
  "slackUserId" TEXT NOT NULL,
  "userId" UUID NOT NULL,
  "dmChannelId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SlackUserLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SlackUserLink_slackTeamId_slackUserId_key" ON "SlackUserLink"("slackTeamId", "slackUserId");
CREATE UNIQUE INDEX "SlackUserLink_installationId_userId_key" ON "SlackUserLink"("installationId", "userId");
CREATE INDEX "SlackUserLink_userId_idx" ON "SlackUserLink"("userId");
ALTER TABLE "SlackUserLink" ADD CONSTRAINT "SlackUserLink_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "SlackInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SlackUserLink" ADD CONSTRAINT "SlackUserLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SlackChannelRoute" (
  "id" UUID NOT NULL,
  "installationId" UUID NOT NULL,
  "teamId" UUID NOT NULL,
  "projectId" UUID,
  "channelId" TEXT NOT NULL,
  "channelName" TEXT NOT NULL,
  "eventTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "filterQuery" TEXT,
  "allowPrivateSummary" BOOLEAN NOT NULL DEFAULT false,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SlackChannelRoute_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SlackChannelRoute_installationId_channelId_teamId_key" ON "SlackChannelRoute"("installationId", "channelId", "teamId");
CREATE INDEX "SlackChannelRoute_teamId_idx" ON "SlackChannelRoute"("teamId");
ALTER TABLE "SlackChannelRoute" ADD CONSTRAINT "SlackChannelRoute_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "SlackInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SlackChannelRoute" ADD CONSTRAINT "SlackChannelRoute_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SlackThreadLink" (
  "id" UUID NOT NULL,
  "installationId" UUID NOT NULL,
  "channelId" TEXT NOT NULL,
  "threadTs" TEXT NOT NULL,
  "issueId" UUID NOT NULL,
  "syncComments" BOOLEAN NOT NULL DEFAULT true,
  "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SlackThreadLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SlackThreadLink_installationId_channelId_threadTs_key" ON "SlackThreadLink"("installationId", "channelId", "threadTs");
CREATE INDEX "SlackThreadLink_issueId_idx" ON "SlackThreadLink"("issueId");
ALTER TABLE "SlackThreadLink" ADD CONSTRAINT "SlackThreadLink_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "SlackInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SlackThreadLink" ADD CONSTRAINT "SlackThreadLink_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SlackInboundEvent" (
  "id" UUID NOT NULL,
  "eventId" TEXT NOT NULL,
  "slackTeamId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SlackInboundEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SlackInboundEvent_eventId_key" ON "SlackInboundEvent"("eventId");
CREATE INDEX "SlackInboundEvent_slackTeamId_idx" ON "SlackInboundEvent"("slackTeamId");
