-- CreateTable
CREATE TABLE "LlmProviderSettings" (
    "id" TEXT NOT NULL,
    "provider" TEXT,
    "model" TEXT,
    "baseUrl" TEXT,
    "wire" TEXT,
    "auth" TEXT,
    "apiKeyEncrypted" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedById" UUID,

    CONSTRAINT "LlmProviderSettings_pkey" PRIMARY KEY ("id")
);
