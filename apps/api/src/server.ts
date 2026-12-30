import { desktopPacktischRequest, packtischRouteUnavailable, registerPacktischRoutes } from "./modules/packtisch/routes.ts";
import {
  isPacktischClientRequest,
  packtischMachineAuth,
  registerPacktischOAuth,
} from "./platform/packtisch/oauth.ts";
import {
  packtischFactorPath,
  packtischFactorResponse,
  registerPacktischMfaStatus,
} from "./platform/packtisch/mfa.ts";
import { erpDataTransferRoutes } from "./modules/erp-data-transfer/routes.ts";
import { recordModuleApiRoute } from "./platform/modules/contributions.ts";
import { registerTeamReads } from "./platform/analytics/team-report.ts";
import {
  prepareContentNovelty,
  commitTopic,
} from "./modules/marketing/agents/novelty.ts";
import { registerTaskRoutes } from "./platform/tasks/routes.ts";
import {
  apiV1Enabled,
  createApiKey,
  grantableApiScopes,
  listApiKeys,
  assertBoundApiPrincipal,
  resolveApiKey,
  revokeApiKey,
} from "./platform/api-keys/keys.ts";
import {
  createWebhookEndpoint,
  listWebhookDeliveries,
  listWebhookEndpoints,
  pingWebhookEndpoint,
  replayWebhookDelivery,
  rotateWebhookSecret,
  updateWebhookEndpoint,
  webhookEventCatalog,
  webhooksEnabled,
} from "./platform/outbound-webhooks/webhooks.ts";
import { mcp2Enabled } from "./platform/tasks/operation-tools.ts";
import {
  authorize,
  can,
  PROJECT_OWN,
  PROJECT_WRITE,
  platformActionPermissions,
} from "./platform/tenancy/permissions.ts";
import { knowledgeCollectionPermissions } from "./modules/knowledge/permissions.ts";
import { marketingCollectionPermissions } from "./modules/marketing/permissions.ts";
import { moduleRegistry, registerModules } from "./modules/registry.ts";
import {
  effectiveRole,
  hiddenKinds,
  highestRole,
  memberModuleRoles,
  moduleRolesEnabled,
  moduleScope,
  setMemberModuleRoles,
} from "./platform/tenancy/module-roles.ts";
import { businessProjectsWhere } from "./platform/tenancy/member-scope.ts";
import {
  registeredAction,
  registeredActionOwner,
  registeredActionPermission,
  registeredRegistry,
  registeredRoutesByOwner,
  moduleAvailable,
  moduleUnavailableCode,
  moduleProjectDisabledCode,
  moduleEntitlementRequiredCode,
} from "./platform/modules/contributions.ts";
import {
  assertModuleEnabled,
  assertModuleEnabledFor,
} from "./platform/modules/enforcement.ts";
import {
  listModuleStates,
  moduleSwitchingEnabled,
  recordDefaultModules,
  setModuleEnabled,
} from "./platform/modules/activation.ts";
import { randomUUID } from "node:crypto";
import {
  agentRunsQuery,
  aiCostQuery,
  aiCostSummary,
  listAgentRuns,
  listRunSpans,
} from "./modules/ai-usage.ts";
import { pauseProject } from "./platform/governance/pause.ts";
import { exportProjectForRecovery } from "./platform/governance/export.ts";
import { closeRealtime, realtimeEnabled } from "./platform/realtime/fanout.ts";
import { serveEventStream } from "./platform/realtime/sse.ts";
import { agentSchedulerHealth } from "./platform/jobs/runtime-health.ts";
import {
  runtimeHealth,
  closeRuntime,
  postizQueueState,
} from "./modules/runtime.ts";
import {
  createConversation,
  listConversations,
  archiveConversation,
  getConversation,
  sendMessage,
  getRun,
  cancelRun,
  runSnapshot,
  runStream,
  TERMINAL_RUN_STATUSES,
} from "./modules/chat.ts";
import {
  actionDecision,
  decideActionRequest,
  listActionRequests,
  openDecidableRequests,
} from "./modules/action-requests.ts";
import { agentsEnabled } from "./modules/agents/assignments.ts";
import { assertMissionAssets } from "./modules/asset-tools.ts";
import { projectReadiness } from "./platform/governance/readiness.ts";
import { projectAiConfigurationView } from "./modules/openai-configuration.ts";
import { readSpendPolicy } from "./platform/ai/spend-policy.ts";
import {
  grantAgentMandate,
  readAgentMandates,
  revokeAgentMandate,
} from "./platform/governance/agent-mandates.ts";
import { platformSpendLimits } from "./platform/ai/spend-mandate.ts";
import {
  listReservations,
  reservationBreakdown,
  reservationsQuery,
} from "./platform/ai/reservation-diagnosis.ts";
import { providerBudgetStatus } from "./platform/ai/provider-budget.ts";
import {
  beginConnect,
  finishConnect,
  connectionStatus,
  testDriveConnection,
  disconnect,
  configureRoot,
  rootCandidates,
  browseDrive,
  listDriveFolders,
  driveContent,
  driveThumbnail,
} from "./platform/connections/google-drive.ts";
import Fastify from "fastify";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import { z } from "zod";
import {
  deleteProject,
  projectLifecycle,
  setProjectArchived,
} from "./platform/governance/project-lifecycle.ts";
import { authDb, scoped, jsonSafe } from "../../../packages/db/src/index.ts";
import { loadConfig } from "../../../packages/config/src/index.ts";
import {
  authRequestBody,
  authRequestHeaders,
  isOriginExemptOAuth,
  oauthAuthPaths,
  pathOf,
  registerOAuthDiscovery,
  sendWebResponse,
} from "./platform/mcp-auth/http.ts";
import { registerMcpConnectRoutes } from "./platform/mcp-auth/routes.ts";
import { registerManagementRoutes } from "./platform/management/routes.ts";
import * as schemas from "../../../packages/schemas/src/index.ts";
import { KnowledgeError } from "../../../packages/knowledge/src/index.ts";
import { setFact } from "./platform/knowledge/engine.ts";
import { makeAuth, renewedSessionCookies, scopeFor, userFor } from "./auth.ts";
import { clientIp, pinClientIpHeader } from "./client-ip.ts";
import {
  data,
  create,
  entity,
  list,
  publicEntity,
  DomainError,
  constantEqual,
  audit,
} from "./shared.ts";
import { activePolicy } from "./modules/policy.ts";
import { savePolicy } from "./modules/marketing/policy/policy-admin.ts";
import {
  assertCampaignContext,
  assertContentCampaignContext,
} from "./modules/marketing-profile.ts";
import { type FetchLike } from "../../../packages/connectors/src/index.ts";
import {
  connectTelegram,
  disconnectTelegram,
  handleTelegramWebhook,
  telegramEnabled,
  telegramStatus,
} from "./platform/connections/telegram.ts";
const factSchema = z
  .object({
    id: schemas.id.optional(),
    key: z.string().min(1).max(160),
    value: z.string().min(1).max(1000),
    valueType: z.enum(["text", "decimal", "date", "status", "url"]),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    unit: z.string().max(50).optional(),
    language: schemas.languageCode,
    market: z.string().max(100).optional(),
    sourceId: schemas.id,
    validFrom: z.iso.datetime(),
    validUntil: z.iso.datetime().optional(),
    status: z.enum(["candidate", "verified"]),
    publicUse: z.boolean(),
    modelUse: z.boolean(),
    supersedesId: schemas.id.optional(),
    resolveConflictIds: z.array(schemas.id).max(50).optional(),
  })
  .strict();
import { installOpenApiSchemas, contractSchemas, preserveOptionalRequestBodies } from "./openapi.ts";
import {
  publicIngressEnabled,
  registerWebhookRoutes,
  WEBHOOK_PATH,
  WEBHOOK_URL,
  CALLBACK_PREFIX,
  CALLBACK_URL,
} from "./platform/http/webhooks.ts";
import {
  createPublicKey,
  listPublicKeys,
  PUBLIC_URL,
  publicApiModules,
  registerPublicApi,
  revokePublicKey,
} from "./platform/http/public-api.ts";
import { connectionVerified } from "./platform/connections/connections.ts";
import {
  FILE_ROUTE_PREFIX,
  registerFileRoutes,
} from "./platform/files/routes.ts";
import { filesConfig } from "./platform/files/files.ts";
import {
  NOTIFICATION_ROUTES,
  registerNotificationRoutes,
} from "./platform/notifications/routes.ts";
import { notificationsEnabled } from "./platform/notifications/members.ts";
import { registerHomeLayoutRoutes } from "./platform/home/routes.ts";
import { registerErpFavoriteRoutes } from "./platform/erp/favorites.ts";
import { registerAttentionRoutes } from "./platform/attention/routes.ts";
import {
  isAdministrationRoute,
  registerAdministrationRoutes,
} from "./platform/administration/routes.ts";
import {
  accountEnabled,
  administrationEnabled,
} from "./platform/administration/authz.ts";
import { systemAudit } from "./platform/administration/audit.ts";
import {
  isConnectionRoute,
  registerConnectionRoutes,
} from "./platform/administration/connection-routes.ts";
import { connectionsEnabled } from "./platform/connections/central.ts";
import {
  isShareRoute,
  registerShareRoutes,
} from "./platform/knowledge/share-routes.ts";
import { sharesEnabled } from "./platform/knowledge/shares.ts";
import {
  isAccountRoute,
  registerAccountRoutes,
} from "./platform/account/routes.ts";
import { passwordResetAvailable } from "./platform/account/service.ts";
import { EMAIL_ROUTE, registerEmailRoutes } from "./platform/email/routes.ts";
import { emailEnabled } from "./platform/email/connection.ts";
import { googleDriveReturnLink } from "./platform/management/links.ts";
const object = z.record(z.string(), z.unknown());
/**
 * A validation error's own code when a rule named one (custom issues carry
 * constant codes such as ROUTED_MODEL_NOT_VERIFIED, never input values);
 * VALIDATION_FAILED otherwise.
 */
function zodCode(error: z.ZodError) {
  const custom = error.issues.find(
    (issue) =>
      issue.code === "custom" && /^[A-Z][A-Z0-9_]{2,80}$/.test(issue.message),
  );
  return custom?.message ?? "VALIDATION_FAILED";
}
/**
 * The `detail` a DomainError carries for the client (R56): the ids and codes
 * of what it refused (an asset, a draft, a paid image), never content or
 * secrets. Only a plain object counts; any other error has none.
 */
function errorDetail(error: unknown): Record<string, unknown> | undefined {
  if (!(error instanceof DomainError)) return undefined;
  const { detail } = error as { detail?: unknown };
  return detail && typeof detail === "object" && !Array.isArray(detail)
    ? (detail as Record<string, unknown>)
    : undefined;
}
// The owner's Telegram bot routes, by registered pattern (on with telegramEnabled()).
const TELEGRAM_ROUTES = new Set([
  "/api/telegram/:projectId/:connectionId",
  "/api/projects/:projectId/telegram",
  "/api/projects/:projectId/telegram/connect",
  "/api/projects/:projectId/telegram/disconnect",
]);
// Orbit Agents routes (assignments, assignment posts), by registered pattern.
// The social module's upload session URL (modules/social/media/upload-sessions.ts):
// a signed one-time token, no cookie, so no browser Origin is required.
const SOCIAL_UPLOAD_URL = /^\/api\/public\/social\/media-uploads\/[A-Za-z0-9_.-]{1,200}$/;
const AGENT_ROUTES = new Set([
  "/api/projects/:projectId/assignments",
  "/api/projects/:projectId/assignments/:id/status",
  "/api/projects/:projectId/assignment-posts",
  "/api/projects/:projectId/agent-activity",
  "/api/projects/:projectId/publications/:id/veto",
  "/api/projects/:projectId/assignment-drafts",
  "/api/projects/:projectId/assignment-drafts/:id/release",
  "/api/projects/:projectId/assignment-drafts/:id/:decision",
]);
// The plain webhook path only: exactly two lowercase UUIDs, nothing encoded.
const UUID_SEGMENT =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const TELEGRAM_WEBHOOK_PATH = new RegExp(
  `^/api/telegram/${UUID_SEGMENT}/${UUID_SEGMENT}$`,
);
/** The permission an action needs; an unknown action needs the writer level. */
function actionPermission(action: string) {
  return (
    platformActionPermissions[action] ??
    registeredActionPermission(action) ??
    PROJECT_WRITE
  );
}
/** The module (or "platform") that owns a collection's entity kind. */
const collectionOwner = (collection: string) =>
  registeredRegistry().kindOwner.get(collection);
/** The permission a generic collection write needs. */
function collectionWritePermission(collection: string) {
  const owned: Record<string, ReturnType<typeof actionPermission>> = {
    ...knowledgeCollectionPermissions,
    ...marketingCollectionPermissions,
  };
  return owned[collection] ?? PROJECT_WRITE;
}
export async function buildServer(
  diagnostic?: (error: unknown) => void,
  options?: {
    logStream?: NodeJS.WritableStream;
    telegramFetch?: FetchLike;
    /** Test seam: the CIMD metadata transport (see makeAuth). */
    cimdFetch?: typeof fetch;
  },
) {
  // A broken module manifest stops the API before it serves anything.
  registerModules();
  const config = loadConfig(),
    auth = makeAuth({ cimdFetch: options?.cimdFetch });
  const app = Fastify({
    bodyLimit: 1500000,
    // req.ip stays the TCP peer; the forwarded client address is resolved by
    // clientIp(), which trusts it only from the internal web hop.
    trustProxy: false,
    // Never trust or echo client-supplied request ids.
    genReqId: () => randomUUID(),
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      ...(options?.logStream ? { stream: options.logStream } : {}),
      redact: {
        paths: [
          "req.headers.authorization",
          'req.headers["x-orbit-pack-credential"]',
          "req.headers.cookie",
          'res.headers["set-cookie"]',
        ],
        censor: "[redacted]",
      },
      // Path only (no query string), no headers, no bodies.
      serializers: {
        req: (req: { id: string; method: string; url?: string }) => ({
          id: req.id,
          method: req.method,
          path: String(req.url).split("?")[0],
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    },
  });
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
  });
  // Before any hook or handler reads the header (Better Auth included).
  app.addHook("onRequest", async (req) => pinClientIpHeader(req));
  await app.register(rateLimit, {
    max: (req) => (["GET", "HEAD"].includes(req.method) ? 600 : 100),
    timeWindow: "1 minute",
    keyGenerator: (req) =>
      clientIp(req) +
      (["GET", "HEAD"].includes(req.method) ? ":read" : ":write"),
  });
  await app.register(swagger, {
    transformObject: preserveOptionalRequestBodies,
    openapi: {
      info: { title: "EDS Orbit API", version: "1.0.0" },
      servers: [{ url: config.APP_ORIGIN }],
      components: { securitySchemes: {
        packtischBearer: { type: "http", scheme: "bearer", description: "Orbit Packtisch access token" },
        packtischDevice: { type: "apiKey", in: "header", name: "x-orbit-pack-device" },
        packtischCredential: { type: "apiKey", in: "header", name: "x-orbit-pack-credential" },
      } },
    },
  });
  installOpenApiSchemas(app);
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (
      _req: import("fastify").FastifyRequest,
      body: string,
      done: (error: Error | null, body?: unknown) => void,
    ) => done(null, body),
  );
  app.addHook("onRequest", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (packtischRouteUnavailable(config, req.routeOptions.url ?? ""))
      throw new DomainError("NOT_FOUND", 404);
    // Orbit Agents routes do not exist while Orbit Agents is off: the same
    // 404 before Origin checking, body parsing and authentication. The
    // matched route pattern is checked, not the raw URL, so percent-encoded
    // paths cannot slip past (R62); each handler checks again.
    if (AGENT_ROUTES.has(req.routeOptions.url ?? "") && !agentsEnabled())
      throw new DomainError("NOT_FOUND", 404);
    // The bot's routes follow its own switch (ADR 0015), checked as early.
    if (TELEGRAM_ROUTES.has(req.routeOptions.url ?? "") && !telegramEnabled())
      throw new DomainError("NOT_FOUND", 404);
    // Platform files (WP4.6) do not exist while off or not configured.
    if (
      (req.routeOptions.url ?? "").startsWith(FILE_ROUTE_PREFIX) &&
      !filesConfig()
    )
      throw new DomainError("NOT_FOUND", 404);
    // The mailbox view (WP4.7) does not exist while e-mail is off.
    if (req.routeOptions.url === EMAIL_ROUTE && !emailEnabled())
      throw new DomainError("NOT_FOUND", 404);
    // Member notifications (WP4.7) do not exist while their flag is off.
    if (
      NOTIFICATION_ROUTES.has(req.routeOptions.url ?? "") &&
      !notificationsEnabled()
    )
      throw new DomainError("NOT_FOUND", 404);
    // System administration and account self-service (ADR 0013) do not
    // exist while their flags are off; the route pattern again.
    if (
      isAdministrationRoute(req.routeOptions.url ?? "") &&
      !administrationEnabled()
    )
      throw new DomainError("NOT_FOUND", 404);
    if (isAccountRoute(req.routeOptions.url ?? "") && !accountEnabled())
      throw new DomainError("NOT_FOUND", 404);
    // Central connections (ADR 0014) exist only while their flag is on.
    if (isConnectionRoute(req.routeOptions.url ?? "") && !connectionsEnabled())
      throw new DomainError("NOT_FOUND", 404);
    if (isShareRoute(req.routeOptions.url ?? "") && !sharesEnabled())
      throw new DomainError("NOT_FOUND", 404);
    // The versioned machine API and key management (ADR 0029, CH1.1) do not
    // exist while ORBIT_API_V1 is off; the route pattern again.
    if (
      ((req.routeOptions.url ?? "").startsWith("/api/v1/") ||
        (req.routeOptions.url ?? "").startsWith("/api/projects/:projectId/api-keys")) &&
      !apiV1Enabled()
    )
      throw new DomainError("NOT_FOUND", 404);
    // Outbound webhooks (CH1.3) do not exist while ORBIT_WEBHOOKS is off.
    if ((req.routeOptions.url ?? "").startsWith("/api/projects/:projectId/webhooks") && !webhooksEnabled())
      throw new DomainError("NOT_FOUND", 404);
    // v1 answers name their request, so integrators can report one (CH1.2).
    if (req.url.startsWith("/api/v1/")) reply.header("X-Request-Id", req.id);
    // Public ingress (WP4.2) does not exist while its flag is off. The
    // route pattern, not the raw URL: /api/%70ublic/... matches it too.
    if (
      (req.routeOptions.url === WEBHOOK_PATH ||
        (req.routeOptions.url ?? "").startsWith("/api/public/") ||
        (req.routeOptions.url ?? "").startsWith(CALLBACK_PREFIX)) &&
      !publicIngressEnabled()
    )
      throw new DomainError("NOT_FOUND", 404);
    // Signed provider webhooks carry their own authentication instead of a browser origin;
    // OAuth clients (token, revoke, introspect) authenticate in the request itself.
    if (
      !isOriginExemptOAuth(config, req.method, req.url) &&
      !packtischMachineAuth(config, req.method, pathOf(req.url)) &&
      !desktopPacktischRequest(req) &&
      !/^\/api\/slack\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/interactions$/.test(
        req.url,
      ) &&
      !(req.method === "POST" && TELEGRAM_WEBHOOK_PATH.test(req.url)) &&
      !(req.method === "POST" && WEBHOOK_URL.test(req.url)) &&
      // Module provider callbacks are signed by the provider (ADR 0020).
      !(req.method === "POST" && CALLBACK_URL.test(req.url)) &&
      // Workflow outcomes are signed with the connection's secret (WP3.7).
      !(
        req.method === "POST" &&
        /^\/api\/automation\/callbacks\/[a-f0-9-]{36}\/[a-f0-9-]{36}$/.test(req.url)
      ) &&
      // The versioned API authenticates a project API key in the request
      // and never reads a session cookie, so a cross-site request carries
      // no ambient authority (ADR 0029, CH1.1).
      !(req.url.startsWith("/api/v1/") && /^Bearer ok_/.test(String(req.headers.authorization ?? ""))) &&
      // The public API checks the Origin itself, against its key (WP4.2b).
      !(req.method === "POST" && PUBLIC_URL.test(req.url)) &&
      // Social upload sessions: the signed one-time URL is the credential,
      // sent by an MCP client without a browser origin or cookie.
      !(req.method === "PUT" && SOCIAL_UPLOAD_URL.test(req.url)) &&
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.headers.origin !== config.APP_ORIGIN
    )
      throw new DomainError("ORIGIN_REQUIRED", 403);
  });
  app.addHook("onSend", async (req, reply, payload) => {
    const renewed = renewedSessionCookies(req);
    if (renewed.length) {
      const existing = reply.getHeader("set-cookie");
      reply.header("set-cookie", [
        ...(Array.isArray(existing)
          ? existing
          : existing
            ? [String(existing)]
            : []),
        ...renewed,
      ]);
    }
    return payload;
  });
  app.setErrorHandler((error, req, reply) => {
    diagnostic?.(error);
    const status =
      error instanceof DomainError
        ? error.status
        : error instanceof KnowledgeError
          ? 409
          : error instanceof z.ZodError
            ? 400
            : ((error as any).statusCode ?? 500);
    const code =
      error instanceof DomainError
        ? error.code
        : error instanceof KnowledgeError
          ? error.code
          : error instanceof z.ZodError
            ? zodCode(error)
            : status === 429
              ? "RATE_LIMITED"
              : "REQUEST_FAILED";
    // Code/status only: error messages and stacks may carry secrets or user data.
    // errorName is added only for errors outside the known classes.
    const known =
      error instanceof DomainError ||
      error instanceof KnowledgeError ||
      error instanceof z.ZodError;
    req.log[status >= 500 ? "error" : "warn"](
      { code, status, ...(known ? {} : { errorName: (error as Error)?.name }) },
      "request failed",
    );
    const message = code.replaceAll("_", " ").slice(0, 200);
    const detail = errorDetail(error);
    // The routes' error schema declares code and message only and would
    // drop the detail, so a detail is sent as the JSON text it is.
    if (detail)
      return reply
        .code(status)
        .type("application/json; charset=utf-8")
        .send(JSON.stringify({ error: { code, message, detail } }));
    reply.code(status).send({ error: { code, message } });
  });
  // Orbit Telegram bot webhook (Orbit Agents): public, authenticated only by
  // the per-connection secret header and the bound chat (spec §10).
  app.post(
    "/api/telegram/:projectId/:connectionId",
    { bodyLimit: 262144 },
    async (req, reply) => {
      if (!telegramEnabled()) throw new DomainError("NOT_FOUND", 404);
      const { projectId, connectionId } = req.params as {
        projectId: string;
        connectionId: string;
      };
      const result = await handleTelegramWebhook(
        {
          projectId,
          connectionId,
          secret: req.headers["x-telegram-bot-api-secret-token"],
          body: req.body,
        },
        {
          fetch: options?.telegramFetch,
          log: (code) => req.log.warn({ code }, "telegram reply failed"),
        },
      );
      if (result.status === 401)
        return reply.code(401).send({
          error: { code: "UNAUTHORIZED", message: "UNAUTHORIZED" },
        });
      return reply.code(200).send({ ok: true });
    },
  );
  // Signed provider webhooks of the modules (WP4.2a).
  await registerWebhookRoutes(app, { fetch: options?.telegramFetch });
  // The modules' public APIs (WP4.2b).
  await registerPublicApi(app);
  // Platform files (WP4.6).
  await registerFileRoutes(app, auth);
  // A member's own notifications and the project's mailbox (WP4.7).
  registerNotificationRoutes(app, auth);
  registerTeamReads(app, auth);
  registerEmailRoutes(app, auth);
  // What needs the member's attention in the project (UI restructure §4.1).
  registerAttentionRoutes(app, auth);
  registerHomeLayoutRoutes(app, auth, config);
  registerErpFavoriteRoutes(app, auth, config);
  registerTaskRoutes(app, auth);
  // System administration, organization settings, invitations and the
  // user's own account (ADR 0013).
  registerAdministrationRoutes(app, auth, { runtimeHealth });
  registerAccountRoutes(app, auth);
  registerManagementRoutes(app, auth);
  registerConnectionRoutes(app, auth);
  registerShareRoutes(app, auth);
  // Probes log at warn level only so they do not flood info logs.
  app.get("/health", { logLevel: "warn" }, async () => ({
    status: "ok",
    service: "orbit-api",
  }));
  // Public readiness for external uptime monitors: states only, no details.
  app.get("/api/health/ready", { logLevel: "warn" }, async (_req, reply) => {
    const database = await authDb.$queryRaw`SELECT 1`
      .then(() => "ok" as const)
      .catch(() => "unavailable" as const);
    const { worker } = await runtimeHealth();
    const ready = database === "ok" && worker === "ready";
    reply.status(ready ? 200 : 503);
    return { status: ready ? "ok" : "degraded", database, worker };
  });
  // Independent from the scheduling worker; exposes installation state only.
  app.get("/api/health/agent-scheduler", { logLevel: "warn" }, async (_req, reply) => {
    const status = await agentSchedulerHealth();
    reply.status(status === "degraded" || status === "unknown" ? 503 : 200);
    return { status };
  });
  // Public Postiz delivery state for external monitors: 503 only when the worker saw overdue queued posts.
  app.get("/api/health/postiz", { logLevel: "warn" }, async (_req, reply) => {
    const status = await postizQueueState();
    reply.status(status === "stalled" ? 503 : 200);
    return { status };
  });
  app.get("/api/setup", async () => ({
    configured: (await authDb.workspace.count()) > 0,
    // Whether the sign-in page offers "forgot password" (ADR 0013).
    passwordReset: accountEnabled() && passwordResetAvailable(),
  }));
  app.post("/api/setup", async (req, reply) => {
    const input = z
      .object({
        name: z.string().min(1).max(100),
        email: z.email(),
        password: z.string().min(12).max(128),
        workspaceName: z.string().min(1).max(100),
        setupToken: z.string().max(200),
      })
      .strict()
      .parse(req.body);
    if (!constantEqual(input.setupToken, config.ORBIT_SETUP_TOKEN))
      throw new DomainError("INVALID_SETUP_TOKEN", 403);
    await authDb.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(91377218)`;
        if (await tx.workspace.count())
          throw new DomainError("ALREADY_CONFIGURED", 409);
        const result = await auth.api.signUpEmail({
          body: {
            name: input.name,
            email: input.email,
            password: input.password,
          },
        });
        await tx.workspace.create({
          data: {
            name: input.workspaceName,
            members: { create: { userId: result.user.id, role: "owner" } },
          },
        });
        // A fresh installation's first user is its first system
        // administrator (ADR 0013); existing ones use the CLI.
        await tx.user.update({
          where: { id: result.user.id },
          data: { role: "admin" },
        });
        await systemAudit(
          {
            actorId: "system:setup",
            action: "system_admin.bootstrap",
            targetType: "user",
            targetId: result.user.id,
          },
          tx,
        );
      },
      { timeout: 30000 },
    );
    return reply.code(201).send({ configured: true });
  });
  app.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    config: {
      rateLimit: {
        max: 20,
        timeWindow: "1 minute",
        keyGenerator: (req: import("fastify").FastifyRequest) =>
          clientIp(req) + ":" + req.method + ":" + pathOf(req.url),
      },
    },
    handler: async (req, reply) => {
      const endpoint = pathOf(req.url);
      if (packtischFactorPath(config, endpoint))
        return sendWebResponse(reply, await packtischFactorResponse(
          auth, req, endpoint, config, authRequestHeaders(config, req),
        ));
      if (endpoint.startsWith("/api/auth/oauth2/") && isPacktischClientRequest(req))
        throw new DomainError("AUTH_ENDPOINT_DISABLED", 403);
      const permitted = [
        "/api/auth/sign-in/email",
        "/api/auth/sign-out",
        "/api/auth/get-session",
        ...oauthAuthPaths(config),
      ];
      if (!permitted.includes(endpoint))
        throw new DomainError("AUTH_ENDPOINT_DISABLED", 403);
      const body = authRequestBody(config, req);
      return sendWebResponse(
        reply,
        await auth.handler(
          new Request(new URL(req.url, config.APP_ORIGIN), {
            method: req.method,
            headers: authRequestHeaders(config, req),
            ...(body === undefined ? {} : { body }),
          }),
        ),
      );
    },
  });
  registerPacktischMfaStatus(app, auth, config);
  await registerPacktischOAuth(app, auth, config);
  registerPacktischRoutes(app, auth, config);
  registerOAuthDiscovery(app, auth, config);
  registerMcpConnectRoutes(app, auth, config);
  app.get("/api/me", async (req) => {
    const user = await userFor(auth, req);
    const memberships = await authDb.workspaceMember.findMany({
      where: { userId: user.id },
      include: { workspace: true },
    });
    const projects = await authDb.project.findMany({
      where: {
        ...businessProjectsWhere(user.id),
      },
      include: { members: { where: { userId: user.id } } },
    });
    const account = await authDb.user.findUnique({
      where: { id: user.id },
      select: { role: true, locale: true },
    });
    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        image: user.image ?? null,
        locale: account?.locale ?? null,
      },
      systemAdmin: administrationEnabled() && account?.role === "admin",
      administration: administrationEnabled(),
      account: accountEnabled(),
      connections: connectionsEnabled(),
      knowledgeShares: sharesEnabled(),
      // A constant kept for one release (ruling R54-5): the previous web
      // bundle in open tabs reads this field after its next /api/me and
      // would otherwise treat the center as off and show "not found" for an
      // open /manage page. Nothing else reads it; remove it in the next
      // delivery.
      settingsCenter: "on",
      workspaces: memberships.map((x) => ({
        ...x.workspace,
        role: x.role,
        canManage: administrationEnabled() && x.role === "owner",
      })),
      projects: projects.map((p) => ({
        ...p,
        role: memberships.find(
          (x) => x.workspaceId === p.workspaceId && x.role === "owner",
        )
          ? "owner"
          : p.members[0]?.role,
      })),
    };
  });
  app.get("/api/projects", async (req) => {
    const user = await userFor(auth, req);
    return {
      items: await authDb.project.findMany({
        where: businessProjectsWhere(user.id),
      }),
    };
  });
  // Open decisions across the member's projects (Approval UX v2): counts
  // only, each read in its own project transaction with the member's scope
  // there, so no project's rules leak into another. Deciding stays on the
  // project route; this adds no second decision path.
  app.get("/api/action-requests/summary", async (req) => {
    const user = await userFor(auth, req);
    const projects = await authDb.project.findMany({
      where: {
        ...businessProjectsWhere(user.id),
      },
      select: { id: true, name: true, workspaceId: true },
      orderBy: { createdAt: "asc" },
      take: 100,
    });
    const items = [];
    for (const project of projects) {
      const scope = await scopeFor(auth, req, project.id).catch(() => null);
      if (!scope || !can({ role: highestRole(scope) }, PROJECT_WRITE)) continue;
      const rows = await scoped(scope.workspaceId, project.id, (tx) =>
        openDecidableRequests(tx, scope),
      );
      if (!rows.length) continue;
      const expiries = rows
        .map((row) => Date.parse(data(row).expiresAt))
        .filter((at) => !Number.isNaN(at));
      items.push({
        projectId: project.id,
        projectName: project.name,
        workspaceId: project.workspaceId,
        count: rows.length,
        firstExpiresAt: expiries.length
          ? new Date(Math.min(...expiries)).toISOString()
          : null,
      });
    }
    return { items };
  });
  app.post("/api/projects", async (req, reply) => {
    const user = await userFor(auth, req);
    const input = z
      .object({
        name: z.string().min(1).max(100),
        timezone: z.string().default("UTC"),
        language: schemas.languageCode.default("en"),
        workspaceId: schemas.id.optional(),
      })
      .strict()
      .parse(req.body);
    try {
      new Intl.DateTimeFormat("en", { timeZone: input.timezone });
    } catch {
      throw new DomainError("INVALID_TIMEZONE");
    }
    const member = await authDb.workspaceMember.findFirst({
      where: {
        userId: user.id,
        role: "owner",
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
      },
    });
    if (!member) throw new DomainError("OWNER_REQUIRED", 403);
    const project = await authDb.project.create({
      data: {
        name: input.name,
        timezone: input.timezone,
        language: input.language,
        contentLanguages: [input.language],
        workspaceId: member.workspaceId,
        members: {
          create: {
            userId: user.id,
            role: "owner",
          },
        },
      },
    });
    // The registry defaults, recorded as the migration did for existing
    // projects. Without these rows the same defaults apply.
    await scoped(project.workspaceId, project.id, (tx) =>
      recordDefaultModules(
        tx,
        {
          workspaceId: project.workspaceId,
          projectId: project.id,
          userId: user.id,
          role: "owner",
        },
        moduleRegistry(),
      ),
    );
    return reply
      .code(201)
      .send({
        ...project,
        ...(config.ORBIT_KNOWLEDGE_WORKSPACE === "true"
          ? { setupPath: `/p/${project.id}/knowledge/import` }
          : {}),
      });
  });
  app.get("/api/projects/:projectId/lifecycle", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return projectLifecycle(await scopeFor(auth, req, projectId, PROJECT_OWN));
  });
  app.post("/api/projects/:projectId/lifecycle", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN, { allowArchived: true });
    const input = z.discriminatedUnion("action", [
      z.object({ action: z.literal("archive") }).strict(),
      z.object({ action: z.literal("restore") }).strict(),
      z.object({ action: z.literal("delete"), confirmation: z.string().min(1).max(100) }).strict(),
    ]).parse(req.body);
    return input.action === "delete"
      ? deleteProject(scope, input.confirmation)
      : setProjectArchived(scope, input.action === "archive");
  });
  // Module activation per project (WP1.4): readable by every member,
  // switchable by owners while ORBIT_MODULES is on. Not yet enforced.
  app.get("/api/projects/:projectId/modules", async (req) => {
    const { projectId } = req.params as any;
    const scope = await scopeFor(auth, req, projectId);
    const states = await scoped(scope.workspaceId, projectId, (tx) =>
      listModuleStates(tx, scope, moduleRegistry()),
    );
    return {
      features: {
        knowledgeWorkspace: config.ORBIT_KNOWLEDGE_WORKSPACE === "true",
        homeWidgets: config.ORBIT_HOME_WIDGETS === "true",
        agents: agentsEnabled(),
        customerContext: config.ORBIT_CUSTOMER_CONTEXT === "true",
        creativeStudio: config.ORBIT_CREATIVE_STUDIO === "true",
        studioArticle: config.ORBIT_STUDIO_ARTICLE === "true",
        studioArticleFull: config.ORBIT_STUDIO_ARTICLE_FULL === "true",
        studioTables: config.ORBIT_STUDIO_TABLES === "true",
        studioDashboards: config.ORBIT_STUDIO_DASHBOARDS === "true",
        studioProfiles: config.ORBIT_STUDIO_PROFILES === "true",
        studioQuickEdit: config.ORBIT_STUDIO_QUICK_EDIT === "true",
        studioArticleAdvanced: config.ORBIT_STUDIO_ARTICLE === "true" && config.ORBIT_STUDIO_ADVANCED === "true",
        studioPartner: config.ORBIT_STUDIO_PARTNER === "true",
        studioPartnerFull: config.ORBIT_STUDIO_PARTNER_FULL === "true",
        studioCustomers: config.ORBIT_STUDIO_CUSTOMERS === "true",
        studioSalesWorkspaces: config.ORBIT_STUDIO_SALES_WORKSPACES === "true",
        shipmentWorkflow: config.ORBIT_LOGISTICS_SHIPMENT_WORKFLOW === "true",
        salesOrderReview: config.ORBIT_SALES_ORDER_REVIEW === "true",
        erpWorkflows: config.ORBIT_ERP_WORKFLOWS === "true",
        erpDocumentOutput: config.ORBIT_ERP_WORKFLOWS === "true" && config.ORBIT_ERP_DOCUMENT_OUTPUT === "true",
        erpWorkflowDesigner: config.ORBIT_ERP_WORKFLOWS === "true" && config.ORBIT_ERP_WORKFLOW_DESIGNER === "true",
        dispatchWorkspace: config.ORBIT_SALES_DISPATCH_WORKSPACE === "true",
        salesFreightChanges: config.ORBIT_SALES_FREIGHT_CHANGES_PAUSED !== "true",
        commerceChannelContent: config.ORBIT_COMMERCE_CHANNEL_CONTENT === "true",
        commerceChannelPricing: config.ORBIT_COMMERCE_CHANNEL_PRICING === "true",
        commerceChannelStock: config.ORBIT_COMMERCE_CHANNEL_STOCK === "true",
        commerceOrderImport: config.ORBIT_COMMERCE_ORDER_IMPORT === "true" && config.ORBIT_SALES_ORDER_REVIEW === "true",
        commerceOrderLifecycle: config.ORBIT_COMMERCE_ORDER_IMPORT === "true" && config.ORBIT_COMMERCE_ORDER_LIFECYCLE === "true" && config.ORBIT_SALES_ORDER_REVIEW === "true",
        studioReturns: config.ORBIT_STUDIO_RETURNS === "true",
        studioSuppliers: config.ORBIT_STUDIO_SUPPLIERS === "true",
        // External work orders (MCP 2.0): the project's activity log.
        workOrders: mcp2Enabled(),
      },
      switchable: moduleSwitchingEnabled(),
      // The requesting member's role per module (WP4.5): "none" hides it.
      modules: states.map((state) => ({
        ...state,
        access: effectiveRole(scope, state.id),
      })),
    };
  });
  app.put("/api/projects/:projectId/modules/:moduleId", async (req) => {
    const { projectId, moduleId } = req.params as any;
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    if (!moduleSwitchingEnabled()) throw new DomainError("NOT_FOUND", 404);
    const input = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    return {
      switchable: true,
      modules: await scoped(scope.workspaceId, projectId, (tx) =>
        setModuleEnabled(
          tx,
          scope,
          moduleRegistry(),
          String(moduleId),
          input.enabled,
        ),
      ),
    };
  });
  app.get("/api/projects/:projectId/dashboard", async (req) => {
    const { projectId } = req.params as any;
    const scope = await scopeFor(auth, req, projectId);
    // A module the member has no access to adds nothing here (WP4.5).
    const hidden = hiddenKinds(scope);
    const visible = (kind: string) => !hidden.includes(kind);
    return scoped(scope.workspaceId, projectId, async (tx) => {
      const project = await tx.project.findUnique({ where: { id: projectId } });
      const counts: Record<string, number> = {};
      for (const kind of schemas.collections.filter(visible))
        counts[kind] = await tx.entity.count({ where: { projectId, kind } });
      // This UTC month only, in one grouped query (plan 2026-11-10 WP2 C):
      // what the monthly limit counts, split into settled, live in flight,
      // stale and unclear; never every reservation row of every month.
      const month = await reservationBreakdown(tx, scope);
      const policy = visible("policies")
        ? (await list(tx, scope, "policies")).find((x) => data(x).active)
        : undefined;
      if (visible("facts"))
        counts.verifiedFacts = (await list(tx, scope, "facts")).filter(
          (f) => data(f).status === "verified",
        ).length;
      counts.connectedConnectors = (await list(tx, scope, "connectors")).filter(
        (c) => connectionVerified(data(c).status),
      ).length;
      const capabilityReadiness = await projectReadiness(tx, scope);
      const platformLimits = await platformSpendLimits(tx, scope).catch(
        () => null,
      );
      return {
        project,
        counts,
        exceptions: await list(tx, scope, "exceptions"),
        publications: visible("publications")
          ? await list(tx, scope, "publications")
          : [],
        jobs: await list(tx, scope, "jobs"),
        budget: {
          // Open this month: in flight + stale + unclear.
          reservedMicros: month.reservedMicros,
          spentMicros: month.settledMicros,
          // The split is for owners and editors only, the level of
          // /ai-cost (ruling R26 hides AI spend from viewers).
          ...(can(scope, PROJECT_WRITE)
            ? {
                periodStart: month.periodStart,
                inFlightMicros: month.inFlightMicros,
                staleMicros: month.staleMicros,
                unknownMicros: month.unknownMicros,
              }
            : {}),
          // The platform's spending authority wins (ADR 0015).
          dailyLimitMicros:
            platformLimits?.dailyBudgetMicros ??
            data(policy).dailyBudgetMicros ??
            null,
          monthlyLimitMicros:
            platformLimits?.monthlyBudgetMicros ??
            data(policy).monthlyBudgetMicros ??
            null,
        },
        readiness: capabilityReadiness,
      };
    });
  });
  app.get("/api/projects/:projectId/operations", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId);
    // Members get the worker fields only: the Redis state is for administrators.
    const { worker, lastHeartbeat, queues, observedAt } = await runtimeHealth();
    return scoped(scope.workspaceId, projectId, async (tx) => ({
      runtime: { worker, lastHeartbeat, queues, observedAt },
      jobs: await list(tx, scope, "jobs"),
      pendingOutbox: await tx.outbox.count({
        where: { projectId, dispatchedAt: null },
      }),
      connectorStates: (await list(tx, scope, "connectors")).map(publicEntity),
      exceptions: await list(tx, scope, "exceptions"),
    }));
  });
  app.get("/api/projects/:projectId/agent-runs", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
    return listAgentRuns(scope, agentRunsQuery.parse(req.query));
  });
  app.get("/api/projects/:projectId/agent-runs/:runId/spans", async (req) => {
    const { projectId, runId } = req.params as {
      projectId: string;
      runId: string;
    };
    const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
    return { items: await listRunSpans(scope, z.uuid().parse(runId)) };
  });
  app.get("/api/projects/:projectId/ai-cost", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
    return aiCostSummary(scope, aiCostQuery.parse(req.query));
  });
  // The cost diagnosis (plan 2026-11-10 WP2 C): every reservation of every
  // month with its derived status and next step. Same level as /ai-cost;
  // read only, no prompt, key or provider response id.
  app.get("/api/projects/:projectId/ai-reservations", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
    return listReservations(scope, reservationsQuery.parse(req.query ?? {}));
  });
  // The provider credit budgets of the project: period, spend and level
  // (plan D-A6, D-A8). Same level as /ai-cost; no key, no prompt content.
  app.get("/api/projects/:projectId/ai-budget", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
    // Every provider's budget (phase 3.4); OpenAI's is new and optional.
    const view = (status: Awaited<ReturnType<typeof providerBudgetStatus>>) => ({
      configured: status.configured,
      budget: status.budget,
      level: status.level,
      spend: status.spend
        ? {
            spentMicros: String(status.spend.spentMicros),
            settledMicros: String(status.spend.settledMicros),
            pendingMicros: String(status.spend.pendingMicros),
            unknownMicros: String(status.spend.unknownMicros),
            count: status.spend.count,
            periodStart: status.spend.periodStart.toISOString(),
            periodEnd: status.spend.periodEnd.toISOString(),
          }
        : null,
      // Orbit calculates its spend itself; the credit balance is the
      // owner's manually verified value and is not read from the provider.
      creditSync: "manual",
    });
    return scoped(scope.workspaceId, projectId, async (tx) => ({
      providers: {
        anthropic: view(await providerBudgetStatus(tx, scope, "anthropic")),
        openai: view(await providerBudgetStatus(tx, scope, "openai")),
      },
    }));
  });
  // The AI spending authority (ADR 0015): platform-owned, visible without Marketing.
  app.get("/api/projects/:projectId/ai-spend-policy", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    return scoped(scope.workspaceId, projectId, (tx) =>
      readSpendPolicy(tx, scope),
    );
  });
  // Agent mandates (ADR 0019): owners only, through the web session; no MCP
  // or assistant tool can grant, widen or revoke one.
  app.get("/api/projects/:projectId/agent-mandates", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    return scoped(scope.workspaceId, projectId, (tx) =>
      readAgentMandates(tx, scope),
    );
  });
  app.post("/api/projects/:projectId/agent-mandates", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    const row = await scoped(scope.workspaceId, projectId, (tx) =>
      grantAgentMandate(tx, scope, req.body),
    );
    return { id: row.id, version: row.version, ...(data(row) as object) };
  });
  app.post(
    "/api/projects/:projectId/agent-mandates/:id/revoke",
    async (req) => {
      const { projectId, id } = req.params as { projectId: string; id: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const row = await scoped(scope.workspaceId, projectId, (tx) =>
        revokeAgentMandate(tx, scope, z.uuid().parse(id), req.body),
      );
      return { id: row.id, version: row.version, ...(data(row) as object) };
    },
  );
  app.get("/api/projects/:projectId/openai-configuration", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    // Key presence as calls would use it now, granted connections included.
    return scoped(scope.workspaceId, projectId, (tx) =>
      projectAiConfigurationView(tx, scope),
    );
  });
  app.get("/api/projects/:projectId/export", { config: { orbitPlatformRecovery: "project.public-export" } }, async (req) => {
    const { projectId } = req.params as any,
      scope = await scopeFor(auth, req, projectId);
    return scoped(scope.workspaceId, projectId, (tx) =>
      exportProjectForRecovery(tx, scope),
    );
  });

  // Module routes at their existing paths (WP2.1f).
  // A disabled module's project routes answer 404 after membership is checked
  // (WP2.4). Public webhooks keep their own checks.
  erpDataTransferRoutes({ app, auth, config });

  for (const [owner, routes] of registeredRoutesByOwner())
    await app.register(async (child) => {
      child.addHook("onRoute", route => recordModuleApiRoute(owner, route.method, route.url));
      child.addHook("preHandler", async (req) => {
        // scopeFor gives the module's routes the member's role in the module (WP4.5).
        (req as { orbitModule?: string }).orbitModule = owner;
        // Recovery is explicitly declared by trusted route registration, never
        // inferred from GET or accepted from a request parameter. Its handler
        // must use withModuleRecovery and the owning object's permission.
        const recovery = (req.routeOptions.config as { orbitModuleRecovery?: string }).orbitModuleRecovery;
        const recoveryRoute = (req.method === "GET" && ["document.read", "data.export"].includes(recovery ?? "")) || (req.method === "POST" && ["data.export", "external.reconcile"].includes(recovery ?? ""));
        if (recoveryRoute && req.routeOptions.url?.startsWith("/api/projects/:projectId/")) {
          await scopeFor(auth, req, (req.params as { projectId: string }).projectId);
          return;
        }
        // A module switched off for the installation (ORBIT_MARKETING,
        // ORBIT_SUPPORT, …) has no ordinary business routes (ADR 0015).
        if (!moduleAvailable(owner))
          throw new DomainError(moduleUnavailableCode(owner), 404);
        // Product licensing remains authoritative while the legacy activation flag is off.
        if (!req.routeOptions.url?.startsWith("/api/projects/:projectId/"))
          return;
        const { projectId } = req.params as { projectId: string };
        const currentScope = await scopeFor(auth, req, projectId);
        try {
          await assertModuleEnabledFor(
            currentScope,
            owner,
            req.method === "GET" && req.routeOptions.config.orbitReadOnlyModuleCheck === true,
          );
        } catch (error) {
          // Preserve declared legacy HTTP error contracts without weakening the
          // authoritative decision or remapping membership/installation errors.
          if (error instanceof DomainError && error.code === "MODULE_DISABLED") {
            const code = moduleProjectDisabledCode(owner);
            if (code !== error.code) throw new DomainError(code, error.status);
          }
          if (error instanceof DomainError && error.code === "MODULE_ENTITLEMENT_REQUIRED")
            throw new DomainError(moduleEntitlementRequiredCode(owner), error.status);
          throw error;
        }
      });
      routes({ app: child, auth, config });
    });

  app.post("/api/workspaces/:workspaceId/pause", async (req) => {
    const user = await userFor(auth, req),
      workspaceId = schemas.id.parse((req.params as any).workspaceId);
    const membership = await authDb.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
    });
    if (membership?.role !== "owner") throw new DomainError("FORBIDDEN", 403);
    const { paused } = z
      .object({ paused: z.boolean() })
      .strict()
      .parse(req.body);
    // All current projects are fenced atomically before reconciling individual pending intents.
    await authDb.project.updateMany({
      where: { workspaceId },
      data: { paused, generation: { increment: 1 } },
    });
    const projects = await authDb.project.findMany({ where: { workspaceId } });
    for (const project of projects)
      await scoped(workspaceId, project.id, (tx) =>
        pauseProject(
          tx,
          {
            workspaceId,
            projectId: project.id,
            userId: user.id,
            role: "owner",
          },
          paused,
        ),
      );
    return { paused, projectIds: projects.map((p) => p.id) };
  });
  app.get("/api/projects/:projectId/members", async (req) => {
    const { projectId } = req.params as any;
    await scopeFor(auth, req, projectId, PROJECT_OWN);
    return {
      items: await authDb.projectMember.findMany({
        where: { projectId },
        include: { user: { select: { id: true, name: true, email: true } } },
      }),
    };
  });
  // Public API keys (WP4.2b): owners only, while ORBIT_PUBLIC_INGRESS is on.
  app.get("/api/projects/:projectId/public-keys", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return {
      items: await listPublicKeys(
        await scopeFor(auth, req, projectId, PROJECT_OWN),
      ),
      // The modules a new key can be issued for.
      modules: publicApiModules(),
    };
  });
  app.post("/api/projects/:projectId/public-keys", async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    return reply.code(201).send(await createPublicKey(scope, req.body));
  });
  app.post(
    "/api/projects/:projectId/public-keys/:keyId/revoke",
    async (req) => {
      const { projectId, keyId } = req.params as {
        projectId: string;
        keyId: string;
      };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      return revokePublicKey(scope, z.uuid().parse(keyId));
    },
  );
  // Project API keys (ADR 0029, CH1.1): owners only, while ORBIT_API_V1 is on.
  app.get("/api/projects/:projectId/api-keys", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return {
      items: await listApiKeys(await scopeFor(auth, req, projectId, PROJECT_OWN)),
      // The scopes a new key can carry.
      scopes: grantableApiScopes(),
    };
  });
  app.post("/api/projects/:projectId/api-keys", async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    return reply.code(201).send(await createApiKey(scope, req.body));
  });
  app.post("/api/projects/:projectId/api-keys/:keyId/revoke", async (req) => {
    const { projectId, keyId } = req.params as { projectId: string; keyId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    return revokeApiKey(scope, z.uuid().parse(keyId));
  });
  // Outbound webhook endpoints (ADR 0029, CH1.3): owners only, while ORBIT_WEBHOOKS is on.
  const inOwnerProject = async <T>(
    req: import("fastify").FastifyRequest,
    work: (tx: import("../../../packages/db/src/index.ts").DbTx, scope: import("../../../packages/schemas/src/index.ts").Scope) => Promise<T>,
  ) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    return scoped(scope.workspaceId, scope.projectId, (tx) => work(tx, scope));
  };
  const idParam = (req: import("fastify").FastifyRequest, name: string) =>
    z.uuid().parse((req.params as Record<string, string>)[name]);
  app.get("/api/projects/:projectId/webhooks", (req) =>
    inOwnerProject(req, async (tx, scope) => ({
      items: await listWebhookEndpoints(tx, scope),
      events: webhookEventCatalog(),
    })),
  );
  app.post("/api/projects/:projectId/webhooks", async (req, reply) =>
    reply.code(201).send(await inOwnerProject(req, (tx, scope) => createWebhookEndpoint(tx, scope, req.body))),
  );
  app.patch("/api/projects/:projectId/webhooks/:endpointId", (req) =>
    inOwnerProject(req, (tx, scope) => updateWebhookEndpoint(tx, scope, idParam(req, "endpointId"), req.body)),
  );
  app.post("/api/projects/:projectId/webhooks/:endpointId/rotate-secret", (req) =>
    inOwnerProject(req, (tx, scope) => rotateWebhookSecret(tx, scope, idParam(req, "endpointId"))),
  );
  app.post("/api/projects/:projectId/webhooks/:endpointId/ping", async (req, reply) =>
    reply.code(202).send(await inOwnerProject(req, (tx, scope) => pingWebhookEndpoint(tx, scope, idParam(req, "endpointId")))),
  );
  app.get("/api/projects/:projectId/webhooks/:endpointId/deliveries", (req) =>
    inOwnerProject(req, async (tx, scope) => ({
      items: await listWebhookDeliveries(tx, scope, idParam(req, "endpointId"), req.query),
    })),
  );
  app.post("/api/projects/:projectId/webhooks/deliveries/:deliveryId/replay", async (req, reply) =>
    reply.code(202).send(await inOwnerProject(req, (tx, scope) => replayWebhookDelivery(tx, scope, idParam(req, "deliveryId")))),
  );
  // The calling key itself: lets an integration check its key and scopes.
  app.get("/api/v1/key", async (req) => {
    const principal = await resolveApiKey(req.headers.authorization);
    if (principal.commerceInstallationId)
      await scoped(principal.workspaceId, principal.projectId, (tx) => assertBoundApiPrincipal(tx, principal));
    return {
      prefix: principal.prefix,
      projectId: principal.projectId,
      scopes: principal.scopes,
      resourceFilter: principal.resourceFilter,
    };
  });
  // A member's module roles (WP4.5): owners only, while ORBIT_MODULE_ROLES is on.
  app.get(
    "/api/projects/:projectId/members/:userId/module-roles",
    async (req) => {
      const { projectId, userId } = req.params as {
        projectId: string;
        userId: string;
      };
      await scopeFor(auth, req, projectId, PROJECT_OWN);
      if (!moduleRolesEnabled()) throw new DomainError("NOT_FOUND", 404);
      return { userId, roles: await memberModuleRoles(projectId, userId) };
    },
  );
  app.put(
    "/api/projects/:projectId/members/:userId/module-roles",
    async (req) => {
      const { projectId, userId } = req.params as {
        projectId: string;
        userId: string;
      };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      return setMemberModuleRoles(scope, userId, req.body);
    },
  );
  // Owner-only Telegram bot setup (Orbit Agents). The token goes in once and never comes back.
  app.get("/api/projects/:projectId/telegram", async (req) => {
    if (!telegramEnabled()) throw new DomainError("NOT_FOUND", 404);
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    return scoped(scope.workspaceId, projectId, (tx) =>
      telegramStatus(tx, scope),
    );
  });
  app.post("/api/projects/:projectId/telegram/connect", async (req) => {
    if (!telegramEnabled()) throw new DomainError("NOT_FOUND", 404);
    const { projectId } = req.params as { projectId: string };
    return connectTelegram(
      await scopeFor(auth, req, projectId, PROJECT_OWN),
      req.body,
      { fetch: options?.telegramFetch },
    );
  });
  app.post("/api/projects/:projectId/telegram/disconnect", async (req) => {
    if (!telegramEnabled()) throw new DomainError("NOT_FOUND", 404);
    const { projectId } = req.params as { projectId: string };
    return disconnectTelegram(
      await scopeFor(auth, req, projectId, PROJECT_OWN),
      { fetch: options?.telegramFetch },
    );
  });
  app.get("/api/projects/:projectId/google-drive", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return connectionStatus(await scopeFor(auth, req, projectId));
  });
  app.post("/api/projects/:projectId/google-drive/connect", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return beginConnect(await scopeFor(auth, req, projectId, PROJECT_OWN));
  });
  app.get("/api/google-drive/callback", async (req, reply) => {
    const { code, state } = z
      .object({ code: z.string().min(1), state: z.string().min(40) })
      .parse(req.query);
    const projectId = z.uuid().parse(state.split(".")[0]);
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    const ready = await finishConnect(scope, state, code);
    // Back into the project the flow was begun for: the id comes from the
    // validated state, not from the last project the browser remembers.
    return reply.redirect(
      `${config.APP_ORIGIN}${googleDriveReturnLink(scope.projectId, ready)}`,
    );
  });
  app.get(
    "/api/projects/:projectId/google-drive/root-candidates",
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      const { pageToken } = z
        .object({ pageToken: z.string().max(500).optional() })
        .parse(req.query);
      return rootCandidates(
        await scopeFor(auth, req, projectId, PROJECT_OWN),
        pageToken,
      );
    },
  );
  app.get("/api/projects/:projectId/google-drive/health", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return testDriveConnection(await scopeFor(auth, req, projectId));
  });
  app.post("/api/projects/:projectId/google-drive/disconnect", async (req) => {
    const { projectId } = req.params as { projectId: string };
    await disconnect(await scopeFor(auth, req, projectId, PROJECT_OWN));
    return { connected: false };
  });
  app.put("/api/projects/:projectId/google-drive/root", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    await configureRoot(scope, req.body);
    return connectionStatus(scope);
  });
  app.get("/api/projects/:projectId/google-drive/files", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return browseDrive(await scopeFor(auth, req, projectId), req.query);
  });
  app.get(
    "/api/projects/:projectId/google-drive/files/:fileId/thumbnail",
    async (req, reply) => {
      const { projectId, fileId } = req.params as {
        projectId: string;
        fileId: string;
      };
      const thumb = await driveThumbnail(
        await scopeFor(auth, req, projectId),
        fileId,
      );
      return reply
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "private, max-age=300")
        .type(thumb.mime)
        .send(thumb.bytes);
    },
  );
  app.get("/api/projects/:projectId/google-drive/folders", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return listDriveFolders(await scopeFor(auth, req, projectId), req.query);
  });
  app.get(
    "/api/projects/:projectId/google-drive/files/:fileId/content",
    async (req, reply) => {
      const { projectId, fileId } = req.params as {
        projectId: string;
        fileId: string;
      };
      const content = await driveContent(
        await scopeFor(auth, req, projectId),
        fileId,
      );
      return reply
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .header("X-Content-Type-Options", "nosniff")
        .type(content.mime)
        .send(content.bytes);
    },
  );
  app.get("/api/projects/:projectId/chat/conversations", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId);
    const cursor = z
      .uuid()
      .optional()
      .parse((req.query as any)?.cursor);
    return listConversations(
      scope,
      cursor,
      (req.query as any)?.archived === "true",
    );
  });
  app.post(
    "/api/projects/:projectId/chat/conversations/:id/archive",
    async (req) => {
      const { projectId, id } = req.params as { projectId: string; id: string };
      const scope = await scopeFor(auth, req, projectId);
      return archiveConversation(scope, z.uuid().parse(id), req.body);
    },
  );
  app.post(
    "/api/projects/:projectId/chat/conversations",
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId);
      return reply.code(201).send(await createConversation(scope));
    },
  );
  app.get("/api/projects/:projectId/chat/conversations/:id", async (req) => {
    const { projectId, id } = req.params as { projectId: string; id: string };
    const scope = await scopeFor(auth, req, projectId);
    return getConversation(scope, z.uuid().parse(id));
  });
  app.post(
    "/api/projects/:projectId/chat/conversations/:id/messages",
    async (req, reply) => {
      const { projectId, id } = req.params as { projectId: string; id: string };
      const scope = await scopeFor(auth, req, projectId);
      return reply
        .code(202)
        .send(await sendMessage(scope, z.uuid().parse(id), req.body));
    },
  );
  app.get("/api/projects/:projectId/chat/runs/:id", async (req) => {
    const { projectId, id } = req.params as { projectId: string; id: string };
    const scope = await scopeFor(auth, req, projectId);
    return getRun(scope, z.uuid().parse(id));
  });
  app.get(
    "/api/projects/:projectId/chat/runs/:id/events",
    async (req, reply) => {
      const { projectId, id } = req.params as { projectId: string; id: string };
      const scope = await scopeFor(auth, req, projectId);
      const runId = z.uuid().parse(id);
      await getRun(scope, runId);
      // WP4.3 Part B: wait on the real-time fan-out instead of polling.
      if (realtimeEnabled())
        return serveEventStream(req, reply, {
          projectId,
          stream: runStream(runId),
          async replay(after) {
            const run = await getRun(scope, runId);
            return {
              // The snapshot is the whole run, so only the latest counts.
              events:
                after === null || run.sequence > after
                  ? [
                      {
                        id: run.sequence,
                        event: "snapshot",
                        data: runSnapshot(run),
                      },
                    ]
                  : [],
              done: TERMINAL_RUN_STATUSES.includes(run.status),
            };
          },
        });
      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      let last = Number(req.headers["last-event-id"] ?? -1);
      let busy = false;
      const started = Date.now();
      const timer = setInterval(async () => {
        if (busy || reply.raw.destroyed) return;
        busy = true;
        try {
          const run = await getRun(scope, runId);
          if (run.sequence !== last) {
            last = run.sequence;
            reply.raw.write(
              `id: ${run.sequence}\nevent: snapshot\ndata: ${JSON.stringify(runSnapshot(run))}\n\n`,
            );
          } else reply.raw.write(": keepalive\n\n");
          if (
            TERMINAL_RUN_STATUSES.includes(run.status) ||
            Date.now() - started > 39000
          ) {
            clearInterval(timer);
            reply.raw.end();
          }
        } catch {
          clearInterval(timer);
          reply.raw.end();
        } finally {
          busy = false;
        }
      }, 700);
      reply.raw.on("close", () => clearInterval(timer));
    },
  );
  app.post("/api/projects/:projectId/chat/runs/:id/cancel", async (req) => {
    const { projectId, id } = req.params as { projectId: string; id: string };
    const scope = await scopeFor(auth, req, projectId);
    return cancelRun(scope, z.uuid().parse(id));
  });
  // The member's open decisions: owners' requests (image requests from
  // editors' packages and others) and requests editors decide (ADR 0016).
  const actionRequestQuery = z.object({ request: z.uuid().toLowerCase().optional() });
  const { $schema: _actionRequestQuerySchema, ...actionRequestQuerystring } =
    z.toJSONSchema(actionRequestQuery, { target: "draft-7", io: "input" });
  app.get("/api/projects/:projectId/action-requests", {
    schema: { querystring: actionRequestQuerystring },
    validatorCompiler: () => (value) => ({ value }),
  }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId);
    // Writers only, in at least one module; each type's rule filters the list.
    authorize({ role: highestRole(scope) }, PROJECT_WRITE);
    const { request } = actionRequestQuery.parse(req.query);
    return {
      items: await scoped(scope.workspaceId, projectId, (tx) =>
        listActionRequests(tx, scope, request),
      ),
    };
  });
  // Decision on one exact action request; role and checks come from its
  // action type and the member's role in the type's module (WP4.5).
  const { $schema: _actionDecisionSchema, ...actionDecisionBody } = z.toJSONSchema(
    actionDecision, { target: "draft-7", io: "input" },
  );
  app.post(
    "/api/projects/:projectId/action-requests/:id/decide",
    {
      schema: { body: actionDecisionBody },
      validatorCompiler: () => (value) => ({ value }),
    },
    async (req) => {
      const { projectId, id } = req.params as { projectId: string; id: string };
      const scope = await scopeFor(auth, req, projectId);
      // Writers only, in at least one module; the type's module decides next.
      authorize({ role: highestRole(scope) }, PROJECT_WRITE);
      const decided = await scoped(scope.workspaceId, projectId, (tx) =>
        decideActionRequest(tx, scope, z.uuid().parse(id), req.body),
      );
      return {
        id: decided.id,
        version: decided.version,
        status: data(decided).status,
      };
    },
  );
  app.get("/api/projects/:projectId/:collection", async (req) => {
    const { projectId, collection } = req.params as any;
    // A module may expose its own kinds for reading (EntityKindDef.collection).
    if (!registeredRegistry().collectionKinds.includes(collection))
      schemas.collection.parse(collection);
    const scope = moduleScope(
      await scopeFor(auth, req, projectId),
      collectionOwner(collection),
    );
    return scoped(scope.workspaceId, projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, collectionOwner(collection));
      return {
        items: (await list(tx, scope, collection))
          // Composed assignment banners are bound to their post (R78): no library entry.
          .filter((row) => collection !== "assets" || !data(row).boundTo)
          .slice(0, 500)
          .map(publicEntity),
      };
    });
  });
  app.post("/api/projects/:projectId/:collection", async (req, reply) => {
    const { projectId, collection } = req.params as any;
    const scope = moduleScope(
      await scopeFor(auth, req, projectId),
      collectionOwner(collection),
    );
    authorize(scope, collectionWritePermission(collection));
    const result = await scoped(scope.workspaceId, projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, collectionOwner(collection));
      if (collection === "facts")
        return setFact(tx, scope, factSchema.parse(req.body));
      let parsed: Record<string, any>;
      if (collection === "sources") parsed = schemas.source.parse(req.body);
      else if (collection === "missions") {
        parsed = { ...schemas.mission.parse(req.body), status: "ready" };
        await assertCampaignContext(tx, scope, parsed);
        const active = await activePolicy(tx, scope);
        if (active) {
          const mandate = data(active);
          if (
            parsed.channels.some(
              (channel: string) => !mandate.channels?.includes(channel),
            ) ||
            !mandate.contentTypes?.includes(parsed.contentType)
          )
            throw new DomainError("SCOPE_NOT_ALLOWED", 409);
          if (
            !mandate.allowedOrigins?.includes(new URL(parsed.targetUrl).origin)
          )
            throw new DomainError("LINK_NOT_ALLOWED", 409);
        }
        await assertMissionAssets(tx, scope, parsed.assetIds);
      } else if (collection === "content") {
        parsed = {
          ...schemas.content.parse(req.body),
          status: "draft",
          origin: "human_authored",
          synthetic: false,
        };
        await entity(tx, scope, "evidence", parsed.evidenceId);
        await assertContentCampaignContext(tx, scope, parsed);
      } else if (collection === "policies")
        // The same save path as the MCP policy update.
        return savePolicy(tx, scope, req.body);
      else if (collection === "metrics") {
        parsed = schemas.metric.parse(req.body);
        const old = (await list(tx, scope, "metrics")).find(
          (x) =>
            data(x).source === parsed.source &&
            data(x).externalId === parsed.externalId,
        );
        if (old) return old;
      } else if (collection === "preferences")
        parsed = schemas.preference.parse(req.body);
      else if (collection === "experiments")
        parsed = { ...schemas.experiment.parse(req.body), status: "planned" };
      else throw new DomainError("COLLECTION_NOT_WRITABLE", 403);
      const hold =
        collection === "content"
          ? await prepareContentNovelty(tx, scope, parsed)
          : null;
      const row = await create(tx, scope, collection, parsed);
      if (hold) await commitTopic(tx, scope, hold, row.id);
      await audit(tx, scope, collection + ".create", row.id);
      return row;
    });
    return reply.code(201).send(jsonSafe(result));
  });
  app.post("/api/projects/:projectId/actions/:action", async (req) => {
    const { projectId, action } = req.params as any;
    // Every action declares its permission in the owning module's catalogue;
    // an unknown name needs the writer level, as before (WP1.5).
    // The member's role in the action's module decides (WP4.5).
    const owner = registeredActionOwner(action);
    const scope = moduleScope(await scopeFor(auth, req, projectId), owner);
    authorize(scope, actionPermission(action));
    const input = object.parse(req.body);
    // Handlers come from the platform and the modules (WP2.1f).
    const handler = registeredAction(action);
    if (!handler) throw new DomainError("ACTION_NOT_SUPPORTED", 400);
    const ctx = { scope, input, config, auth };
    // A disabled module's actions answer 404 MODULE_DISABLED (WP2.4).
    if (handler.transaction === "own") {
      await assertModuleEnabledFor(scope, owner);
      return handler.run(ctx);
    }
    return scoped(scope.workspaceId, projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, owner);
      return handler.run(tx, ctx);
    });
  });
  app.get("/api/openapi.json", async (req) => {
    await userFor(auth, req);
    return { ...app.swagger(), components: { schemas: contractSchemas } };
  });
  app.addHook("onClose", async () => {
    closeRuntime();
    await closeRealtime();
  });
  await app.ready();
  return app;
}
