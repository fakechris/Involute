import { consumeDingTalkReceipt } from './dingtalk/receipts.js';
import { consumeFeishuMessage } from './feishu/service.js';
import { startReceiptWorker } from './im-agent/receipt-queue.js';
import { createLocalEmbedder, readEmbeddingSettings } from './embeddings/embedder.js';
import { SemanticIndex, startSemanticIndexer } from './embeddings/semantic-index.js';
import { startEvidenceVerifier } from './evidence-verification.js';
import { expireOverdueAgentRequests } from './agent-request-expiry.js';
import { sweepBugSlas } from './bug-sla.js';
import { runFieldIndexJobs } from './field-definitions.js';
import { sweepFollowUpDeadlines } from './follow-up-deadline.js';
import { sendAttentionDigests } from './attention-digest.js';
import { sweepOverdueReviews } from './review-wait.js';
import { sweepExpiredClaims } from './claim-expiry.js';
import { settleOvertakenNotifications } from './notification-service.js';
import { sweepStaleRuns } from './run-staleness.js';
import { fireDueSchedules } from './work-schedule.js';
import { sweepExpiredTombstones } from './work-tombstone.js';
import { startBugAutoAccept } from './bug-auto-accept.js';
import type { InboundGitHubDelivery, Prisma, PrismaClient } from '@prisma/client';

import { PrismaClient as PrismaClientConstructor } from '@prisma/client';
import { createServer, type IncomingMessage, type Server as HttpServer } from 'node:http';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, createReadStream, statSync } from 'node:fs';

import { GraphQLError } from 'graphql';
import { createYoga } from 'graphql-yoga';

import { createAuthenticationPlugin, createGraphQLContext } from './auth.js';
import { getAllowedBrowserOrigins, handleAuthRoutes, type AuthProviderRuntime } from './auth-routes.js';
import type { DingTalkConfiguration } from './auth-providers/dingtalk.js';
import type { FeishuConfiguration } from './auth-providers/feishu.js';
import { resolveAllAuthProviders, resolveAuthProviders } from './auth-providers/registry.js';
import { ProviderCredentialCache } from './auth-provider-credentials.js';
import { ensureDeploymentSecrets, sealingEnvironment } from './deployment-secrets.js';
import { FALLBACK_ORIGIN, originFromRequest, readWorkspaceOrigin, writeWorkspaceOrigin } from './workspace-origin.js';
import { handleDocsRoutes } from './docs-routes.js';
import { getExposedError } from './errors.js';
import { LOCALE_HEADER_NAME, resolveServerLocale, runWithServerLocale } from './i18n/index.js';
import type { GoogleOAuthConfiguration } from './google-oauth.js';
import { collectOutboundWebhookTargets, flushEventOutbox } from './event-outbox.js';
import {
  createNotificationEmailSender,
  isNotificationEmailReady,
  processNotificationEmails,
  sweepStaleNotifications,
} from './notification-email.js';
import { handleBundleExportRequest } from './bundle-export.js';
import { handleBundleImportRequest, handleBundleRollbackRequest } from './bundle-import.js';
import { handleMcpRequest } from './mcp.js';
import {
  getRateLimitOptions,
  identityKeyFromHeaders,
  OPERATION_NAME_HEADER,
  operationNameFromHeader,
  requestIdentityKey,
  RateLimitControl,
  RateLimitLogger,
  type RateLimitOptions,
} from './rate-limit.js';
import { loadRateLimitOverride } from './rate-limit-settings.js';
import { createGraphQLSchema } from './schema.js';
import { getServerEnvironment, loadServerEnvironment, type ServerEnvironment } from './environment.js';
import { resolveOnboardingSetup, type OnboardingSetup } from './onboarding.js';
import { activeAdminCount } from './workspace-access.js';
import { getUploadsDirectory } from './uploads.js';
import { handleWebStatic } from './web-static.js';
import { handleGitHubWebhook, processStoredGitHubEvent } from './github-webhook-handler.js';
import { handleGitLabWebhook, processStoredGitLabEvent } from './gitlab-webhook-handler.js';
import { startGitHubInboundWorker } from './github-inbound.js';
import {
  DefaultGitLabApiClient,
  reconcileAllGitLabRepos,
  startGitLabSyncScheduler,
} from './gitlab-sync.js';
import { hasActiveGitLabConnections, onGitLabConfigured as onGitLabConfiguredEvent } from './gitlab-connections.js';
import {
  DefaultGitHubApiClient,
  reconcileAllConfiguredRepos,
  startGitHubSyncScheduler,
} from './github-sync.js';
import { markConnectionBroken } from './github-connections.js';
import { githubWebhookSecret, instanceAppTokenSource, loadInstanceApp, onGitHubConfigured as onGitHubAppConfigured } from './github-app.js';
import { handleGitHubAppRoute } from './github-app-routes.js';
import { startMentionWorker } from './slack/mention-queue.js';
import { getSlackEnvConfig } from './slack/service.js';
import { handleSlackApiRoute, handleSlackAuthRoute } from './slack/routes.js';
import { handleFeishuApiRoute } from './feishu/routes.js';
import { handleDingTalkBridgeApiRoute } from './dingtalk/bridge-routes.js';
import { resolveGitHubToken } from './github-credentials.js';

loadServerEnvironment();

export type { ServerEnvironment };

// 50MB upload cap (decoded) + base64/JSON overhead headroom.
export const MAX_REQUEST_BODY_BYTES = 100 * 1024 * 1024;

export interface StartServerOptions {
  appOrigin?: string;
  /** Serve the built web app from the API process (single-container deploys). */
  webDistDir?: string | null;
  /** Per-identity token-bucket limits on /graphql, /mcp*, and /auth/*. */
  rateLimit?: RateLimitOptions | null;
  /**
   * Apply the limits an administrator saved in Settings at startup (INV-2406).
   * Defaults to true unless `rateLimit` is passed, so a test's limits are not
   * replaced by a row another test left behind.
   */
  loadSavedRateLimits?: boolean;
  allowAdminFallback?: boolean;
  authToken?: string;
  googleOAuth?: Partial<GoogleOAuthConfiguration>;
  /** The DingTalk line's credentials (INV-1288). */
  dingTalk?: Partial<DingTalkConfiguration>;
  /** The Feishu line's credentials. */
  feishu?: Partial<FeishuConfiguration>;
  /** Which sign-in lines this deployment offers (INV-1288). */
  authProviderIds?: string[];
  /** The first-run guide (INV-3348): setup code, mode and cookie key. */
  onboarding?: OnboardingSetup;
  port?: number;
  prisma?: PrismaClient;
  sessionTtlSeconds?: number;
  uploadsDir?: string;
  viewerAssertionSecret?: string | null;
  webhookSecret?: string | null;
  webhookUrls?: string | null;
  /** HMAC secret for verifying incoming GitHub webhook signatures */
  githubWebhookSecret?: string | null;
  /** Whether the GitHub reconciliation sync engine is enabled (default: true if GITHUB_TOKEN set) */
  githubSyncEnabled?: boolean;
  /** Interval in ms for periodic reconciliation sync (default: 10 minutes) */
  githubSyncIntervalMs?: number;
  /** Disable only the consumer; signed inbound receipts are still durably accepted. */
  githubInboundEnabled?: boolean;
  /** Whether the GitLab reconciliation sync engine is enabled (INV-3494). */
  gitlabSyncEnabled?: boolean;
  /** Interval in ms for periodic GitLab reconciliation sync (default: 10 minutes). */
  gitlabSyncIntervalMs?: number;
  /**
   * Semantic search (INV-927). Omitted: built from INVOLUTE_EMBEDDINGS (off
   * unless `local`); null: off. Tests pass an index over a fake embedder.
   */
  semanticIndex?: SemanticIndex | null;
}

export interface StartedServer {
  httpServer: HttpServer;
  port: number;
  prisma: PrismaClient;
  stop: () => Promise<void>;
  url: string;
}

export { getServerEnvironment };

/** Longer than any proxy's idle upstream timeout; see startServer (INV-2210). */
export const HTTP_KEEP_ALIVE_TIMEOUT_MS = 125_000;

export async function startServer(options: StartServerOptions = {}): Promise<StartedServer> {
  const environment = getServerEnvironment();
  const prisma = options.prisma ?? new PrismaClientConstructor();
  const ownsPrismaClient = !options.prisma;

  if (ownsPrismaClient) {
    await prisma.$connect();
  }

  // The secrets this deployment signs with (INV-3372). The environment wins;
  // a deployment that carries none generates them here and keeps them, so a
  // restart does not change what it signs with.
  const deploymentSecrets = await ensureDeploymentSecrets(prisma, process.env);
  const sealEnv = sealingEnvironment(deploymentSecrets.secretKey, process.env);
  const authToken = options.authToken ?? deploymentSecrets.authToken;
  const viewerAssertionSecret = options.viewerAssertionSecret ?? deploymentSecrets.viewerAssertionSecret;

  /**
   * The address this deployment answers on (INV-3372).
   *
   * `APP_ORIGIN` wins when it is set. A deployment that carries none learns
   * the address from the browser that opened the first-run guide and
   * remembers it, so a fresh cluster needs nothing written down before it
   * runs.
   */
  const configuredOrigin = options.appOrigin ?? environment.appOrigin;
  let workspaceOrigin: string | null = await readWorkspaceOrigin(prisma);
  const rememberOrigin = async (origin: string | null): Promise<void> => {
    if (configuredOrigin || !origin) {
      return;
    }
    workspaceOrigin = origin;
    try {
      await writeWorkspaceOrigin(prisma, origin);
    } catch (error: unknown) {
      console.error('Could not remember the address of this workspace.');
      console.error(error);
    }
  };
  const resolveAppOrigin = (request: IncomingMessage): string =>
    configuredOrigin || workspaceOrigin || originFromRequest(request) || FALLBACK_ORIGIN;

  // Semantic search (INV-927): the model loads on first use and a background
  // indexer embeds new and changed items.
  let semanticIndex: SemanticIndex | null = options.semanticIndex ?? null;
  let semanticIndexer: { stop: () => void } | null = null;
  if (options.semanticIndex === undefined) {
    const settings = readEmbeddingSettings();
    if (settings.enabled) {
      semanticIndex = new SemanticIndex(prisma, createLocalEmbedder(settings));
      semanticIndexer = startSemanticIndexer(semanticIndex);
    }
  }

  // Rate limits (INV-2406): the environment's, replaced by what an
  // administrator saved in Settings; usage is counted even when limiting is off.
  const rateLimitOptions =
    'rateLimit' in options ? options.rateLimit : getRateLimitOptions();
  const rateLimitControl = new RateLimitControl(rateLimitOptions ?? { ...getRateLimitOptions({}), enabled: false });
  if (options.loadSavedRateLimits ?? !('rateLimit' in options)) {
    try {
      rateLimitControl.applyOverride(await loadRateLimitOverride(prisma));
    } catch (error: unknown) {
      console.warn('[rate-limit] could not read the saved limits; using the environment\'s.', error);
    }
  }
  const rateLimitLogger = new RateLimitLogger();

  const yoga = createYoga({
    cors: {
      credentials: true,
      // The address the browser uses: the environment's, or the one the
      // workspace remembered (INV-3372).
      origin: getAllowedBrowserOrigins(options.appOrigin ?? configuredOrigin ?? environment.appOrigin),
    },
    context: async ({ request }) => {
      const context = await createGraphQLContext({
        allowAdminFallback: options.allowAdminFallback ?? environment.allowAdminFallback,
        request,
        prisma,
        authToken,
        semanticIndex,
        viewerAssertionSecret,
        // INV-3478: the browser sends the language it shows; MCP and the CLI send none and read English.
        locale: resolveServerLocale(request.headers.get(LOCALE_HEADER_NAME)),
      });
      // Name the identity for the diagnosis page (INV-2406): its counts are keyed on a hash.
      if (context.viewer) {
        const key = identityKeyFromHeaders(request.headers.get('authorization'), request.headers.get('cookie'));
        rateLimitControl.usage.nameIdentity(key, context.viewer.email ? `${context.viewer.name} <${context.viewer.email}>` : context.viewer.name);
      }
      return { ...context, rateLimit: rateLimitControl };
    },
    graphqlEndpoint: '/graphql',
    logging: false,
    maskedErrors: {
      maskError: (error, message) => {
        const exposedError = getExposedError(error);

        if (exposedError) {
          return exposedError;
        }

        return new GraphQLError(message);
      },
    },
    plugins: [createAuthenticationPlugin({
      allowAdminFallback: options.allowAdminFallback ?? environment.allowAdminFallback,
      authToken,
      prisma,
      viewerAssertionSecret,
    })],
    schema: createGraphQLSchema(prisma),
  });

  const googleOAuth = {
    appOrigin: options.googleOAuth?.appOrigin ?? options.appOrigin ?? environment.appOrigin,
    clientId: options.googleOAuth?.clientId ?? environment.googleOAuthClientId,
    clientSecret: options.googleOAuth?.clientSecret ?? environment.googleOAuthClientSecret,
    redirectUri: options.googleOAuth?.redirectUri ?? environment.googleOAuthRedirectUri,
    scopes: options.googleOAuth?.scopes ?? ['openid', 'email', 'profile'],
  } satisfies GoogleOAuthConfiguration;

  // Which sign-in lines this deployment offers (INV-1288). The public
  // deployment keeps Google; a private one names DingTalk instead.
  const enabledProviderIds = options.authProviderIds ?? environment.authProviderIds;

  /**
   * The sign-in lines, with the credentials the operator typed into the
   * first-run guide (INV-3372).
   *
   * The environment wins: a deployment that carries `DINGTALK_APP_KEY` keeps
   * using exactly that. What the guide typed is the fallback, read from the
   * database and cached for a moment, because it can change while the server
   * runs.
   */
  const providerCredentials = new ProviderCredentialCache(prisma, sealEnv);
  const resolveProviders = async (): Promise<AuthProviderRuntime> => {
    const credentials = await providerCredentials.read();
    const dingTalk = {
      appKey: environment.dingTalkAppKey ?? credentials.get('dingtalk')?.clientId ?? null,
      appSecret: environment.dingTalkAppSecret ?? credentials.get('dingtalk')?.clientSecret ?? null,
      redirectUri: environment.dingTalkRedirectUri ?? credentials.get('dingtalk')?.redirectUri ?? null,
      scopes: environment.dingTalkScopes,
      trustDirectoryEmail: environment.dingTalkTrustDirectoryEmail,
      ...options.dingTalk,
    };
    const feishu = {
      appId: environment.feishuAppId ?? credentials.get('feishu')?.clientId ?? null,
      appSecret: environment.feishuAppSecret ?? credentials.get('feishu')?.clientSecret ?? null,
      domain: environment.feishuDomain,
      redirectUri: environment.feishuRedirectUri ?? credentials.get('feishu')?.redirectUri ?? null,
      scopes: environment.feishuScopes,
      trustContactEmail: environment.feishuTrustContactEmail,
      ...options.feishu,
    };
    const providerOptions = {
      appOrigin: configuredOrigin || workspaceOrigin || FALLBACK_ORIGIN,
      dingTalk,
      enabledProviderIds,
      feishu,
      googleOAuth: {
        appOrigin: configuredOrigin || workspaceOrigin || FALLBACK_ORIGIN,
        clientId: options.googleOAuth?.clientId ?? environment.googleOAuthClientId ?? credentials.get('google')?.clientId ?? null,
        clientSecret: options.googleOAuth?.clientSecret ?? environment.googleOAuthClientSecret ?? credentials.get('google')?.clientSecret ?? null,
        redirectUri: options.googleOAuth?.redirectUri ?? environment.googleOAuthRedirectUri ?? credentials.get('google')?.redirectUri ?? null,
        scopes: options.googleOAuth?.scopes ?? ['openid', 'email', 'profile'],
      } satisfies GoogleOAuthConfiguration,
    };

    return {
      authProviders: resolveAuthProviders(providerOptions),
      // Every supported line, so the first-run guide can show what is missing.
      allAuthProviders: resolveAllAuthProviders(providerOptions),
    };
  };

  // The setup code of the first-run guide. A deployment that carries a signing
  // secret uses it; one that carries none uses the secret it generated for
  // itself, so the guide always has a code to ask for.
  const onboarding = options.onboarding ?? resolveOnboardingSetup({
    ...process.env,
    ONBOARDING_SETUP_SECRET: deploymentSecrets.onboardingSetupSecret,
    VIEWER_ASSERTION_SECRET: deploymentSecrets.viewerAssertionSecret,
  });

  const uploadsDir = options.uploadsDir ?? getUploadsDirectory();

  // Set once the GitHub workers can start (below); the App callback calls it (INV-1677).
  let onGitHubConfigured: () => void = () => undefined;
  const httpServer = createServer(async (request, response) => {
    if (request.method === 'GET' && getPathname(request.url) === '/health') {
      response.statusCode = 200;
      response.setHeader('content-type', 'text/plain; charset=utf-8');
      response.end('OK');
      return;
    }

    // Readiness: unlike /health (process liveness, always 200), /ready pings
    // the database so orchestrators and prod-smoke can distinguish "up" from
    // "up and able to serve work".
    if (request.method === 'GET' && getPathname(request.url) === '/ready') {
      try {
        await prisma.$queryRaw`SELECT 1`;
        response.statusCode = 200;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify({ database: 'ok', status: 'ready' }));
      } catch (error: unknown) {
        console.error('Readiness check failed.');
        console.error(error);
        response.statusCode = 503;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify({ database: 'unavailable', status: 'not-ready' }));
      }
      return;
    }

    // Per-identity rate limit on state-changing/API surfaces. GETs (docs,
    // health, uploads) stay unlimited; the bucket keys on bearer/session
    // identity, falling back to the remote address for anonymous probes.
    if (request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH') {
      const limitedPath = getPathname(request.url);
      if (
        limitedPath === '/graphql' ||
        limitedPath.startsWith('/mcp') ||
        limitedPath.startsWith('/auth/')
      ) {
        const identityKey = requestIdentityKey(request);
        const operation =
          limitedPath === '/graphql'
            ? (operationNameFromHeader(request.headers[OPERATION_NAME_HEADER]) ?? '(unnamed GraphQL)')
            : limitedPath.startsWith('/mcp') ? 'MCP' : limitedPath;
        if (!rateLimitControl.enabled) rateLimitControl.usage.record(identityKey, operation, true);
        const decision = rateLimitControl.enabled ? rateLimitControl.take(identityKey, operation) : null;
        if (decision && !decision.allowed) {
          rateLimitLogger.exceeded(identityKey, limitedPath, decision.retryAfterSeconds);
          response.statusCode = 429;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.setHeader('retry-after', String(decision.retryAfterSeconds));
          response.end(JSON.stringify({ error: 'Rate limit exceeded. Retry later.' }));
          return;
        }
      }
    }

    // HTTP-level body cap before Yoga/MCP parse anything: uploads top out at
    // 50MB decoded (~67MB base64 + JSON envelope), so 100MB leaves headroom
    // while bounding unauthenticated allocation. Chunked bodies without a
    // declared length bypass this check and rely on the resolver-level cap.
    if (request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH') {
      const declaredLength = Number(request.headers['content-length']);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BODY_BYTES) {
        response.statusCode = 413;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify({ error: 'Request body too large.' }));
        return;
      }
    }

    const pathname = getPathname(request.url);

    // GitHub webhook endpoint — must be before docs/MCP routes to avoid
    // body consumption conflicts. Only active when a secret is configured.
    // The secret is GITHUB_WEBHOOK_SECRET or the instance App's (INV-1677), read per delivery.
    if (pathname.startsWith('/api/webhooks/github')) {
      void (async () => {
        const ghWebhookSecret = options.githubWebhookSecret ?? (await githubWebhookSecret(prisma));
        if (!ghWebhookSecret) {
          response.statusCode = 404;
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify({ error: 'GitHub is not connected on this server (Settings → GitHub).' }));
          return;
        }
        await handleGitHubWebhook({ prisma, webhookSecret: ghWebhookSecret }, request, response);
      })()
        .catch((error: unknown) => {
          console.error('[github-webhook] Unhandled error in webhook handler:', error);
          if (!response.headersSent) {
            response.statusCode = 200;
            response.setHeader('content-type', 'application/json');
            response.end(JSON.stringify({ ok: true }));
          }
        });
      return;
    }

    // GitLab webhook endpoint (INV-3494): active per-team connections or GITLAB_WEBHOOK_SECRET.
    if (pathname.startsWith('/api/webhooks/gitlab')) {
      void (async () => {
        const configured = Boolean(process.env.GITLAB_WEBHOOK_SECRET?.trim()) ||
          (await hasActiveGitLabConnections(prisma).catch(() => false));
        if (!configured) {
          response.statusCode = 404;
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify({ error: 'GitLab is not connected on this server (Settings → GitLab).' }));
          return;
        }
        await handleGitLabWebhook({ prisma }, request, response);
      })().catch((error: unknown) => {
        console.error('[gitlab-webhook] Unhandled error in webhook handler:', error);
        if (!response.headersSent) {
          response.statusCode = 200;
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify({ ok: true }));
        }
      });
      return;
    }

    if (
      request.method === 'GET' &&
      (pathname === '/llms.txt' || pathname === '/llms-full.txt' || pathname.startsWith('/docs/'))
    ) {
      handleDocsRoutes({ request, response }).catch((error: unknown) => {
        console.error('Failed to handle docs route request.');
        console.error(error);
        if (!response.headersSent) {
          response.statusCode = 500;
          response.setHeader('content-type', 'text/plain; charset=utf-8');
        }
        response.end('Internal server error');
      });
      return;
    }

    const mcpAuth = {
      allowAdminFallback: options.allowAdminFallback ?? environment.allowAdminFallback,
      authToken,
      prisma,
      semanticIndex,
      viewerAssertionSecret,
    };

    if (request.method === 'GET' && pathname.startsWith('/auth/slack/')) {
      handleSlackAuthRoute(
        {
          prisma,
          appOrigin: options.appOrigin ?? environment.appOrigin,
          allowAdminFallback: mcpAuth.allowAdminFallback ?? false,
          authToken: mcpAuth.authToken,
          viewerAssertionSecret: mcpAuth.viewerAssertionSecret ?? null,
        },
        request,
        response,
      )
        .then((handled) => {
          if (!handled && !response.headersSent) {
            response.statusCode = 404;
            response.end();
          }
        })
        .catch((error: unknown) => {
          console.error('[slack] OAuth callback failed:', error);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.end('Internal server error');
          }
        });
      return;
    }

    if (request.method === 'POST' && pathname.startsWith('/api/integrations/feishu/')) {
      handleFeishuApiRoute(
        {
          prisma,
          appOrigin: options.appOrigin ?? environment.appOrigin,
        },
        request,
        response,
        pathname,
      )
        .then((handled) => {
          if (!handled && !response.headersSent) {
            response.statusCode = 404;
            response.end();
          }
        })
        .catch((error: unknown) => {
          console.error('[feishu] API request failed:', error);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader('content-type', 'application/json; charset=utf-8');
            response.end(JSON.stringify({ error: 'Internal server error' }));
          }
        });
      return;
    }

    if (request.method === 'POST' && pathname.startsWith('/api/integrations/dingtalk/')) {
      handleDingTalkBridgeApiRoute(
        {
          prisma,
          appOrigin: options.appOrigin ?? environment.appOrigin,
        },
        request,
        response,
        pathname,
      )
        .then((handled) => {
          if (!handled && !response.headersSent) {
            response.statusCode = 404;
            response.end();
          }
        })
        .catch((error: unknown) => {
          console.error('[dingtalk-bridge] API request failed:', error);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader('content-type', 'application/json; charset=utf-8');
            response.end(JSON.stringify({ error: 'Internal server error' }));
          }
        });
      return;
    }

    if (request.method === 'POST' && pathname.startsWith('/api/slack/')) {
      handleSlackApiRoute(
        {
          prisma,
          appOrigin: options.appOrigin ?? environment.appOrigin,
          allowAdminFallback: mcpAuth.allowAdminFallback ?? false,
          authToken: mcpAuth.authToken,
          viewerAssertionSecret: mcpAuth.viewerAssertionSecret ?? null,
        },
        request,
        response,
      )
        .then((handled) => {
          if (!handled && !response.headersSent) {
            response.statusCode = 404;
            response.end();
          }
        })
        .catch((error: unknown) => {
          console.error('[slack] API request failed:', error);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader('content-type', 'application/json; charset=utf-8');
            response.end(JSON.stringify({ error: 'Internal server error' }));
          }
        });
      return;
    }

    if (request.method === 'GET' && pathname.startsWith('/auth/github-app/')) {
      handleGitHubAppRoute(
        {
          prisma,
          appOrigin: options.appOrigin ?? environment.appOrigin,
          allowAdminFallback: mcpAuth.allowAdminFallback ?? false,
          authToken: mcpAuth.authToken,
          viewerAssertionSecret: mcpAuth.viewerAssertionSecret ?? null,
          onAppCreated: () => onGitHubConfigured(),
          onConnected: () => onGitHubConfigured(),
        },
        request,
        response,
      )
        .then((handled) => {
          if (!handled && !response.headersSent) {
            response.statusCode = 404;
            response.end();
          }
        })
        .catch((error: unknown) => {
          console.error('[github-app] Callback failed:', error);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.end('Internal server error');
          }
        });
      return;
    }

    if (request.method === 'POST' && pathname === '/api/bundle/import') {
      handleBundleImportRequest({
        auth: mcpAuth,
        request,
        response,
      }).catch((error: unknown) => {
        console.error('Failed to handle bundle import request.', error);
        if (!response.headersSent) {
          response.statusCode = 500;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ error: 'Internal server error' }));
        }
      });
      return;
    }

    if (request.method === 'POST' && pathname === '/api/bundle/rollback') {
      handleBundleRollbackRequest({
        auth: mcpAuth,
        request,
        response,
      }).catch((error: unknown) => {
        console.error('Failed to handle bundle rollback request.', error);
        if (!response.headersSent) {
          response.statusCode = 500;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ error: 'Internal server error' }));
        }
      });
      return;
    }

    if (request.method === 'GET' && pathname === '/api/bundle/export') {
      handleBundleExportRequest({
        auth: mcpAuth,
        request,
        response,
        uploadsDir,
      }).catch((error: unknown) => {
        console.error('Failed to handle bundle export request.', error);
        if (!response.headersSent) {
          response.statusCode = 500;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ error: 'Internal server error' }));
        }
      });
      return;
    }

    if (request.method === 'GET' && pathname.startsWith('/uploads/')) {
      const filename = pathname.slice('/uploads/'.length);
      handleUploadDownload({
        auth: mcpAuth,
        filename,
        request,
        response,
        uploadsDir,
      }).catch((error: unknown) => {
        console.error('Failed to handle upload download request.');
        console.error(error);
        if (!response.headersSent) {
          response.statusCode = 500;
          response.setHeader('content-type', 'application/json; charset=utf-8');
        }
        response.end(JSON.stringify({ error: 'Internal server error' }));
      });
      return;
    }

    handleMcpRequest({
      ...mcpAuth,
      request,
      response,
    }).then((handledMcp) => {
      if (handledMcp) {
        return;
      }

      return handleAuthRoutes({
        ...mcpAuth,
        adminEmails: environment.adminEmailAllowlist,
        appOrigin: resolveAppOrigin(request),
        onProviderCredentialsChanged: () => providerCredentials.invalidate(),
        rememberOrigin,
        onboarding,
        resolveProviders,
        sealEnv,
        request,
        response,
        sessionTtlSeconds: options.sessionTtlSeconds ?? environment.sessionTtlSeconds,
      }).then((handled) => {
        if (handled) {
          return;
        }

        const webDistDir = options.webDistDir ?? process.env.INVOLUTE_WEB_DIST;
        if (
          webDistDir &&
          request.method === 'GET' &&
          pathname !== '/graphql'
        ) {
          handleWebStatic(webDistDir, pathname, response);
          return;
        }

        // INV-3478: the language travels with the request, so the error-masking
        // hook (which runs outside the GraphQL context) can render a refusal in it.
        const requestedLocale = request.headers[LOCALE_HEADER_NAME];
        runWithServerLocale(resolveServerLocale(Array.isArray(requestedLocale) ? requestedLocale[0] : requestedLocale), () => {
          void yoga(request, response);
        });
      });
    }).catch((error: unknown) => {
      const exposedError = getExposedError(error);

      console.error('Failed to handle auth route request.');
      console.error(error);

      response.statusCode = 500;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({
        error: exposedError?.message ?? 'Internal server error',
      }));
    });

  });

  // Keep an idle connection open longer than the reverse proxy in front of us
  // keeps it (Caddy holds idle upstream connections for about two minutes,
  // Cloudflare for up to 90 s). With Node's 5 s default the proxy reuses a
  // connection we have just closed, gets EOF and answers 502 (INV-2210).
  httpServer.keepAliveTimeout = HTTP_KEEP_ALIVE_TIMEOUT_MS;
  httpServer.headersTimeout = HTTP_KEEP_ALIVE_TIMEOUT_MS + 1_000;

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      httpServer.off('listening', onListening);
      reject(error);
    };

    const onListening = () => {
      httpServer.off('error', onError);
      resolve();
    };

    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    httpServer.listen(options.port ?? environment.port);
  });

  // The first-run guide (INV-3348): while this workspace has no administrator,
  // the server says how to become one. The setup code is printed here and
  // nowhere else — the operator reads it in the log, types it on the
  // onboarding page, and the person who signs in next is the administrator.
  try {
    const adminCount = await activeAdminCount(prisma);
    if (adminCount === 0) {
      if (onboarding.mode === 'open') {
        console.warn(
          '[onboarding] This workspace has no administrator and no setup code is configured: the first person who signs in becomes the administrator. Set a signing secret to require a setup code.',
        );
      } else {
        console.log(
          `[onboarding] This workspace has no administrator. Setup code: ${onboarding.code}. Open ${configuredOrigin || workspaceOrigin ? `${configuredOrigin || workspaceOrigin}/onboarding` : 'the guide at the address of this deployment'} in the browser and sign in to become the first administrator.`,
        );
      }
    }
  } catch (error: unknown) {
    console.error('Could not read the onboarding state.');
    console.error(error);
  }

  // The API token (INV-3372). A deployment that had none in its environment
  // got one here; a secret nobody can read is a secret nobody can use.
  if (!process.env.AUTH_TOKEN?.trim()) {
    console.log(`[deployment] API token: ${deploymentSecrets.authToken}`);
  }

  // Sign-in lines that are offered but have no credentials yet: the first-run
  // guide collects them, so this is a state, not a failure.
  try {
    const { authProviders } = await resolveProviders();
    const missing = authProviders.filter((provider) => !provider.isConfigured()).map((provider) => provider.label);
    if (missing.length > 0) {
      console.warn(
        `[auth] No credentials yet for: ${missing.join(', ')}. The first-run guide asks for them.`,
      );
    }
  } catch (error: unknown) {
    console.error('Could not read the sign-in lines.');
    console.error(error);
  }

  // Subscriptions are resolved on every tick so CRUD changes apply without a
  // restart; with zero subscriptions the legacy env pair is the fallback.
  const outboxTimer = setInterval(() => {
    void (async () => {
      try {
        const webhookTargets = await collectOutboundWebhookTargets(
          prisma,
          options.webhookUrls ?? environment.webhookUrls,
          options.webhookSecret ?? environment.webhookSecret,
        );
        if (webhookTargets.length > 0) {
          await flushEventOutbox(prisma, webhookTargets);
        }
      } catch (error: unknown) {
        console.error('Failed to flush event outbox.');
        console.error(error);
      }
    })();
  }, 10_000);
  outboxTimer?.unref();

  // Email digests only run when SMTP is explicitly configured; the in-app
  // notification surface works without any mail infrastructure.
  let emailTimer: NodeJS.Timeout | undefined;
  const notificationEmailRuntime = {
    appOrigin: options.appOrigin ?? environment.appOrigin,
    email: environment.notificationEmail,
  };
  if (isNotificationEmailReady(notificationEmailRuntime)) {
    const sender = createNotificationEmailSender(notificationEmailRuntime.email);
    emailTimer = setInterval(() => {
      void processNotificationEmails(prisma, notificationEmailRuntime, sender).catch(
        (error: unknown) => {
          console.error('Failed to process notification emails.');
          console.error(error);
        },
      );
    }, 30_000);
    emailTimer?.unref();
  }

  // Deadlines are the server's job, not the consumer's (INV-560): an agent
  // that never comes back must not leave a request open forever. The recorded
  // reason says only that no answer arrived in time — never why.
  const requestExpiryTimer = setInterval(() => {
    void expireOverdueAgentRequests(prisma).catch((error: unknown) => {
      console.error('Failed to expire overdue agent requests.');
      console.error(error);
    });
  }, 30_000);
  requestExpiryTimer?.unref();

  // Bug SLA reminders (INV-750): at risk (20% left) and breached, once each per bug.
  const bugSlaTimer = setInterval(() => {
    void sweepBugSlas(prisma).catch((error: unknown) => {
      console.error('Failed to sweep bug SLAs.');
      console.error(error);
    });
    // Incident follow-up deadlines (INV-1127): the same clock, at risk and overdue once each.
    void sweepFollowUpDeadlines(prisma).catch((error: unknown) => {
      console.error('Failed to sweep incident follow-up deadlines.');
      console.error(error);
    });
    // Review waits (INV-1002): overdue fixed bugs once per spell. One digest per
    // person per day of everything still waiting on them (INV-1094, replaces review.digest).
    void sweepOverdueReviews(prisma).then(() => sendAttentionDigests(prisma)).catch((error: unknown) => {
      console.error('Failed to sweep review waits.');
      console.error(error);
    });
  }, 10 * 60_000);
  bugSlaTimer?.unref();

  // Scheduled rounds (INV-1582): every minute, fire what is due and tell the agent.
  const scheduleTimer = setInterval(() => {
    void fireDueSchedules(prisma).catch((error: unknown) => {
      console.error('Failed to fire scheduled rounds.');
      console.error(error);
    });
  }, 60_000);
  scheduleTimer?.unref();

  // Quiet runs (INV-996): the owner hears once that an execution went silent.
  const staleRunTimer = setInterval(() => {
    void sweepStaleRuns(prisma).catch((error: unknown) => {
      console.error('Failed to sweep stale runs.');
      console.error(error);
    });
  }, 5 * 60_000);
  staleRunTimer?.unref();

  // Searchable fields (INV-1504): backfill or clean FieldValueIndex rows a batch at a time.
  const fieldIndexTimer = setInterval(() => {
    void runFieldIndexJobs(prisma).catch((error: unknown) => {
      console.error('Failed to run field index jobs.');
      console.error(error);
    });
  }, 30_000);
  fieldIndexTimer.unref();

  // Verified bug fixes in opted-in projects close themselves (INV-1075).
  const stopBugAutoAccept = startBugAutoAccept(prisma);

  // Deleted work past retention (INV-840) can no longer be restored; drop the snapshot.
  const tombstoneTimer = setInterval(() => {
    void sweepExpiredTombstones(prisma).catch((error: unknown) => {
      console.error('Failed to sweep expired tombstones.');
      console.error(error);
    });
  }, 60 * 60_000);
  tombstoneTimer?.unref();

  // Expired claims (INV-991): released by the server, runs failed, people told.
  const claimExpiryTimer = setInterval(() => {
    void sweepExpiredClaims(prisma).catch((error: unknown) => {
      console.error('Failed to sweep expired claims.');
      console.error(error);
    });
  }, 5 * 60_000);
  claimExpiryTimer.unref();

  // News overtaken by the work (INV-2341): "committed" and "lease expired"
  // on work since claimed, run, reviewed or closed are marked read.
  const settleNotificationsTimer = setInterval(() => {
    void settleOvertakenNotifications(prisma).catch((error: unknown) => {
      console.error('Failed to settle overtaken notifications.');
      console.error(error);
    });
  }, 5 * 60_000);
  settleNotificationsTimer.unref();

  // Daily retention sweep: read notifications older than 90 days and unread
  // notifications older than 180 days are removed.
  let retentionTimer: NodeJS.Timeout | undefined;
  retentionTimer = setInterval(() => {
    void sweepStaleNotifications(prisma).catch((error: unknown) => {
      console.error('Failed to sweep stale notifications.');
      console.error(error);
    });
  }, 24 * 60 * 60_000);
  retentionTimer?.unref();

  // Phase 3: Persistent Watermark Cursor Reconciliation Sync Engine
  let stopGitHubSync: (() => void) | undefined;
  const envGitHubSync = options.githubSyncEnabled ?? (Boolean(process.env.GITHUB_TOKEN) || process.env.GITHUB_SYNC_ENABLED === 'true');
  const startSync = () => {
    if (stopGitHubSync) return;
    // Each repository is read with its team's credential — App installation,
    // pasted token — then GITHUB_TOKEN (INV-1677).
    const usedConnection = new Map<string, string | null>();
    const client = new DefaultGitHubApiClient(
      async (repository) => {
        const resolved = await resolveGitHubToken(prisma, repository, { app: await instanceAppTokenSource(prisma) });
        usedConnection.set(repository, resolved?.connectionId ?? null);
        return resolved?.token;
      },
      {
        // A team credential GitHub no longer accepts goes to that team's Needs you (INV-1677).
        onRefused: async (repository) => {
          const connectionId = usedConnection.get(repository);
          if (connectionId) await markConnectionBroken(prisma, connectionId, 'GitHub refused the credential (HTTP 401).');
        },
      },
    );
    stopGitHubSync = startGitHubSyncScheduler(prisma, {
      intervalMs: options.githubSyncIntervalMs,
      githubClient: client,
    });

    // Cold-start self-check / initial reconciliation run (async, non-blocking)
    void reconcileAllConfiguredRepos(prisma, client)
      .then((results) => {
        for (const res of results) {
          console.log(
            `[github-sync] Cold-start reconciliation completed for ${res.repository}: watermark=${res.watermarkAfter.toISOString()}, processed=${res.processedCount}, errors=${res.errorCount}`,
          );
        }
      })
      .catch((error: unknown) => {
        console.error('[github-sync] Cold-start reconciliation failed:', error);
      });
  };

  const processInboundEvent: (tx: Prisma.TransactionClient, receipt: InboundGitHubDelivery) => Promise<import('./ops-alerts.js').DeferredOpsAlert[]> =
    (tx, receipt) => receipt.provider === 'gitlab' ? processStoredGitLabEvent(tx, receipt) : processStoredGitHubEvent(tx, receipt);
  const configuredRetentionDays = Number(process.env.GITHUB_INBOUND_RETENTION_DAYS ?? 30);
  const retentionDays = Number.isInteger(configuredRetentionDays) && configuredRetentionDays > 0 ? configuredRetentionDays : 30;
  let stopGitHubInbound: (() => Promise<void>) | null = null;
  const startInbound = () => {
    if (stopGitHubInbound) return;
    if (retentionDays !== configuredRetentionDays) console.error('[github-inbound] Invalid retention setting; using 30 days.');
    stopGitHubInbound = startGitHubInboundWorker(prisma, processInboundEvent, retentionDays);
  };

  const envInbound = options.githubInboundEnabled ?? Boolean(
    options.githubWebhookSecret ?? (process.env.GITHUB_WEBHOOK_SECRET?.trim() || process.env.GITLAB_WEBHOOK_SECRET?.trim()),
  );
  if (envGitHubSync) startSync();
  if (envInbound) startInbound();
  // A GitHub App created in Settings → GitHub turns both on, now and after restarts (INV-1677).
  // Tests that pass the options explicitly keep their choice.
  onGitHubConfigured = () => {
    if (options.githubSyncEnabled === undefined) startSync();
    if (options.githubInboundEnabled === undefined) startInbound();
  };
  const unsubscribeGitHub = onGitHubAppConfigured(() => onGitHubConfigured());
  void Promise.all([loadInstanceApp(prisma), prisma.gitHubConnection.count({ where: { status: 'ACTIVE' } })])
    .then(([app, connections]) => {
      if (app || connections > 0) onGitHubConfigured();
    })
    .catch(() => undefined);

  // GitLab workers (INV-3494): a team connection in Settings → GitLab turns both on.
  let stopGitLabSync: (() => void) | undefined;
  const startGitLabSync = () => {
    if (stopGitLabSync) return;
    const client = new DefaultGitLabApiClient(prisma);
    stopGitLabSync = startGitLabSyncScheduler(prisma, {
      intervalMs: options.gitlabSyncIntervalMs,
      gitlabClient: client,
    });
    void reconcileAllGitLabRepos(prisma, client)
      .then((results) => {
        for (const res of results) {
          console.log(`[gitlab-sync] Cold-start reconciliation completed for ${res.repository}: watermark=${res.watermarkAfter.toISOString()}, processed=${res.processedCount}, errors=${res.errorCount}`);
        }
      })
      .catch((error: unknown) => {
        console.error('[gitlab-sync] Cold-start reconciliation failed:', error);
      });
  };
  let onGitLabConfigured: () => void = () => undefined;
  onGitLabConfigured = () => {
    if (options.gitlabSyncEnabled === undefined) startGitLabSync();
    if (options.githubInboundEnabled === undefined) startInbound();
  };
  const unsubscribeGitLab = onGitLabConfiguredEvent(() => onGitLabConfigured());
  const envGitLabSync = options.gitlabSyncEnabled ?? Boolean(process.env.GITLAB_TOKEN?.trim());
  if (envGitLabSync) startGitLabSync();
  void hasActiveGitLabConnections(prisma)
    .then((active) => { if (active) onGitLabConfigured(); })
    .catch(() => undefined);

  const stopDingTalk = startReceiptWorker('dingtalk', () =>
    consumeDingTalkReceipt(prisma, { appOrigin: options.appOrigin ?? environment.appOrigin }),
  );
  const stopFeishu = startReceiptWorker('feishu', () =>
    consumeFeishuMessage(prisma, { appOrigin: options.appOrigin ?? environment.appOrigin }),
  );
  const slack = getSlackEnvConfig();
  const stopMentions = slack.signingSecret
    ? startMentionWorker(prisma, { ...slack, appOrigin: options.appOrigin ?? environment.appOrigin ?? slack.appOrigin })
    : null;
  const stopEvidenceVerifier = process.env.EVIDENCE_VERIFIER_ENABLED === 'true' ? startEvidenceVerifier(prisma) : null;

  const address = httpServer.address();

  if (!address || typeof address === 'string') {
    throw new Error('Failed to determine the listening server address.');
  }

  return {
    httpServer,
    port: address.port,
    prisma,
    stop: async () => {
      semanticIndexer?.stop();
      if (options.semanticIndex === undefined) {
        await semanticIndex?.embedder.dispose?.();
      }
      unsubscribeGitHub();
      unsubscribeGitLab();
      if (stopGitHubSync) {
        stopGitHubSync();
      }
      if (stopGitLabSync) {
        stopGitLabSync();
      }
      if (outboxTimer) {
        clearInterval(outboxTimer);
      }
      if (emailTimer) {
        clearInterval(emailTimer);
      }
      if (retentionTimer) {
        clearInterval(retentionTimer);
      }
      if (requestExpiryTimer) {
        clearInterval(requestExpiryTimer);
        clearInterval(bugSlaTimer);
      }
      clearInterval(claimExpiryTimer);
      clearInterval(settleNotificationsTimer);
      clearInterval(fieldIndexTimer);
      clearInterval(staleRunTimer);
      clearInterval(scheduleTimer);
      stopBugAutoAccept();

      await new Promise<void>((resolve, reject) => {
        httpServer.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });

      await stopDingTalk();
      await stopFeishu();
      await stopMentions?.();
      if (stopGitHubInbound) await stopGitHubInbound();
      if (stopEvidenceVerifier) await stopEvidenceVerifier();

      if (ownsPrismaClient) {
        await prisma.$disconnect();
      }
    },
    url: `http://127.0.0.1:${address.port}`,
  };
}

async function handleUploadDownload(options: {
  auth: {
    allowAdminFallback: boolean;
    authToken: string;
    prisma: PrismaClient;
    viewerAssertionSecret: string | null;
  };
  filename: string;
  request: import('node:http').IncomingMessage;
  response: import('node:http').ServerResponse;
  uploadsDir: string;
}): Promise<void> {
  const { filename, request, response, uploadsDir } = options;
  if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
    response.statusCode = 400;
    response.end('Bad request');
    return;
  }

  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(key, value);
    else if (Array.isArray(value)) headers.set(key, value.join(', '));
  }
  const context = await createGraphQLContext({
    ...options.auth,
    request: new Request(`http://${request.headers.host ?? '127.0.0.1'}${request.url ?? '/'}`, {
      headers,
      method: 'GET',
    }),
  });
  if (context.authMode === 'none') {
    response.statusCode = 401;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ error: 'Authentication required.' }));
    return;
  }

  // Uploads are unguessable (random UUID filenames) but must still be
  // authorization-checked: files without a database row are never served,
  // trusted token bearers (CLI/server-to-server, full API access already) may
  // fetch any recorded upload, while session/agent viewers must be the
  // uploader, an admin, or a reader of the linked issue/comment team.
  const attachments = await options.auth.prisma.attachment.findMany({
    where: { url: `/uploads/${filename}` },
    include: {
      comment: { select: { issueId: true } },
      issue: { select: { teamId: true } },
    },
  });
  if (attachments.length === 0) {
    response.statusCode = 404;
    response.end('Not found');
    return;
  }
  const viewer = context.viewer;
  const isOwner = Boolean(viewer && attachments.some((row) => row.uploaderId === viewer.id));
  const isAdmin = viewer?.globalRole === 'ADMIN';
  if (context.authMode !== 'token' && !isOwner && !isAdmin) {
    const linkedIssueIds = [...new Set(
      attachments
        .map((row) => row.issueId ?? row.comment?.issueId ?? null)
        .filter((id): id is string => Boolean(id)),
    )];
    if (linkedIssueIds.length === 0) {
      response.statusCode = 403;
      response.end('Forbidden');
      return;
    }
    const existingIssues = await options.auth.prisma.issue.findMany({
      where: { id: { in: linkedIssueIds } },
      select: { id: true },
    });
    if (existingIssues.length === 0) {
      response.statusCode = 404;
      response.end('Not found');
      return;
    }
    const { assertCanReadIssue } = await import('./access-control.js');
    let allowed = false;
    for (const issue of existingIssues) {
      try {
        await assertCanReadIssue(options.auth.prisma, context, issue.id);
        allowed = true;
        break;
      } catch {
        // Try remaining linked issues sharing this deduplicated backing file.
      }
    }
    if (!allowed) {
      response.statusCode = 403;
      response.end('Forbidden');
      return;
    }
  }

  const filePath = join(uploadsDir, filename);
  if (!existsSync(filePath)) {
    response.statusCode = 404;
    response.end('Not found');
    return;
  }
  const stat = statSync(filePath);
  const mimeTypes: Record<string, string> = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.webp': 'image/webp',
    // A report or a log reads in the browser instead of downloading (INV-2489).
    // As plain text under the sandbox CSP and nosniff, it never runs as a page.
    '.md': 'text/plain; charset=utf-8', '.markdown': 'text/plain; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8',
    '.json': 'text/plain; charset=utf-8',
  };
  const ext = extname(filename).toLowerCase();
  response.setHeader('cache-control', 'private, no-store');
  response.setHeader('content-security-policy', "sandbox; default-src 'none'");
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('content-type', mimeTypes[ext] ?? 'application/octet-stream');
  if (!(ext in mimeTypes)) {
    response.setHeader('content-disposition', 'attachment');
  }
  response.setHeader('content-length', stat.size);
  createReadStream(filePath).pipe(response);
}

async function main(): Promise<void> {
  const environment = getServerEnvironment();
  const startedServer = await startServer({
    appOrigin: environment.appOrigin,
    allowAdminFallback: environment.allowAdminFallback,
    ...(environment.authToken ? { authToken: environment.authToken } : {}),
    port: environment.port,
  });

  console.log(`Involute GraphQL API listening on ${startedServer.url}/graphql`);
}

function getPathname(url: string | undefined): string {
  if (!url) {
    return '/';
  }

  const questionMarkIndex = url.indexOf('?');
  return questionMarkIndex === -1 ? url : url.slice(0, questionMarkIndex);
}

function isExecutedDirectly(): boolean {
  const entryFilePath = process.argv[1];

  if (!entryFilePath) {
    return false;
  }

  return fileURLToPath(import.meta.url) === resolve(entryFilePath);
}

if (isExecutedDirectly()) {
  main().catch((error: unknown) => {
    console.error('Failed to start the Involute GraphQL API server.');
    console.error(error);
    process.exitCode = 1;
  });
}
