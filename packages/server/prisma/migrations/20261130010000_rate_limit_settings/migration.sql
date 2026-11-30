-- INV-2406: rate limits an administrator sets in Settings; null keeps the environment's value.
CREATE TABLE "RateLimitSettings" (
    "id" TEXT NOT NULL,
    "burst" INTEGER,
    "refillPerMinute" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedById" UUID,

    CONSTRAINT "RateLimitSettings_pkey" PRIMARY KEY ("id")
);
