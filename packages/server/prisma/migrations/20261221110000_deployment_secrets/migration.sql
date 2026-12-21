-- INV-3372: a deployment that starts with an empty environment.
--
-- Two things move into the database, because the person standing in front of a
-- fresh cluster has neither of them yet:
--
--   * the secrets the deployment signs with (API token, viewer assertion
--     secret, the setup secret of the first-run guide, the sealing key) —
--     generated on first boot when the environment carries none;
--   * the credentials of the account system the workspace signs in with
--     (DingTalk AppKey/AppSecret) — typed into the first-run guide instead of
--     written into a Secret before the cluster runs.
--
-- The environment still wins: a row is the fallback, never the override.
CREATE TABLE "DeploymentSecret" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeploymentSecret_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuthProviderCredential" (
    "id" UUID NOT NULL,
    "providerId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientSecret" TEXT NOT NULL,
    "redirectUri" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthProviderCredential_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DeploymentSecret_key_key" ON "DeploymentSecret"("key");

CREATE UNIQUE INDEX "AuthProviderCredential_providerId_key" ON "AuthProviderCredential"("providerId");

-- The address the workspace answers on, when the deployment carried none: the
-- first-run guide learns it from the browser that opened it.
ALTER TABLE "WorkspaceSettings" ADD COLUMN "appOrigin" TEXT;
