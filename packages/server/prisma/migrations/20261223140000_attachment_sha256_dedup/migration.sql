-- Expand-only: add SHA-256 content digest and denormalized teamId on Attachment for same-team deduplication
ALTER TABLE "Attachment" ADD COLUMN "sha256" TEXT;
ALTER TABLE "Attachment" ADD COLUMN "teamId" UUID;

-- Backfill teamId for existing issue-linked and comment-linked attachments
UPDATE "Attachment" AS a
SET "teamId" = i."teamId"
FROM "Issue" AS i
WHERE a."teamId" IS NULL AND a."issueId" = i."id";

UPDATE "Attachment" AS a
SET "teamId" = i."teamId"
FROM "Comment" AS c
JOIN "Issue" AS i ON c."issueId" = i."id"
WHERE a."teamId" IS NULL AND a."commentId" = c."id";

CREATE INDEX "Attachment_teamId_sha256_idx" ON "Attachment"("teamId", "sha256");
CREATE INDEX "Attachment_url_idx" ON "Attachment"("url");
