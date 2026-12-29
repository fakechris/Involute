ALTER TABLE "DingTalkThreadLink" ADD COLUMN "cardRevision" INTEGER;

-- Preserve existing provider IDs even when their threads are subsequently reassigned.
INSERT INTO "DingTalkInboundEvent" ("id", "eventId", "corpId", "eventType")
SELECT gen_random_uuid(), 'bound:' || t."installationId"::text || ':' || t."cardBizId", i."corpId", 'bridge.card_bound'
FROM "DingTalkThreadLink" t JOIN "DingTalkInstallation" i ON i.id = t."installationId"
WHERE t."cardBizId" IS NOT NULL
ON CONFLICT ("eventId") DO NOTHING;
