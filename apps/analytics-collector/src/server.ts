import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  campaignAliasSchema,
  campaignTagsSchema,
  campaignUtmFields,
} from "../../../packages/module-contracts/src/analytics-campaigns.ts";
import type { LocalGeographyLookup } from "./geoip.ts";
import {
  analyticsGeographySchema,
  serverConversionSchema,
} from "../../../packages/analytics-store/src/index.ts";
import {
  AnalyticsEventTimeError,
  observationVersion,
  sessionSequence,
  validBrowserObservation,
  withinAnalyticsEventWindow,
} from "../../../packages/analytics-store/src/browser-observation.ts";
import {
  AnalyticsBusinessConflict,
  businessBoundInWindow,
  businessConsentPurpose,
  businessServerEventSchema,
  scopedBrowserId,
} from "../../../packages/analytics-store/src/business-observation.ts";
import type {
  AnalyticsSite,
  SanitizedEvent,
} from "../../../packages/analytics-store/src/index.ts";

export interface CollectorStore {
  lookupSite(trackingId: string): Promise<AnalyticsSite | null>;
  authenticateServer?(
    trackingId: string,
    secretHash: string,
  ): Promise<AnalyticsSite | null>;
  enqueue(
    site: AnalyticsSite,
    events: SanitizedEvent[],
  ): Promise<Partial<{ accepted: number; duplicates: number }> | void>;
  health(): Promise<boolean>;
  metrics?(): Promise<unknown>;
  recordRejectedRequest?(site: AnalyticsSite): Promise<void>;
}

// A delayed replay may arrive through a different network than the original entry.
const geoObservationMaxAgeMs = 5 * 60 * 1000;

const label = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{N} _.-]+$/u);
const inputEvent = z
  .strictObject({
    id: z.uuid(),
    type: z.enum(["pageview", "event", "outbound"]),
    timestamp: z.iso.datetime({ offset: true }),
    url: z.string().url().max(2048),
    referrer: z.string().url().max(2048).optional(),
    name: label.optional(),
    sessionId: z.uuid().optional(),
    visitorId: z.uuid().optional(),
    observationVersion,
    sessionSequence,
    conversionEligible: z.literal(true).optional(),
    attributionVersion: z.literal(1).optional(),
    attributionEntry: z.literal(true).optional(),
    campaignV2: z.union([campaignTagsSchema, campaignAliasSchema]).optional(),
    campaignMalformed: z.literal(true).optional(),
    geoConsent: z.literal(true).optional(),
    conversion: serverConversionSchema.optional(),
    geography: z
      .strictObject({
        country: analyticsGeographySchema.shape.country,
        region: z
          .string()
          .regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/)
          .optional(),
      })
      .refine(
        (value) =>
          !value.region || value.region.startsWith(`${value.country}-`),
      )
      .optional(),
    device: z
      .strictObject({
        kind: z.enum(["desktop", "mobile", "tablet", "unknown"]),
        browser: z.enum(["firefox", "edge", "chrome", "safari", "other"]),
        os: z.enum(["windows", "macos", "linux", "android", "ios", "other"]),
      })
      .optional(),
    campaign: z
      .strictObject({
        source: label.optional(),
        medium: label.optional(),
        name: label.optional(),
      })
      .optional(),
  })
  .refine(validBrowserObservation)
  .refine((event) =>
    (!event.attributionVersion || event.observationVersion === 2) &&
    (!event.attributionEntry || event.attributionVersion === 1) &&
    (!(event.campaignV2 || event.campaignMalformed || event.geoConsent) || event.attributionEntry === true) &&
    !(event.campaignV2 && event.campaignMalformed),
  );
const batchInput = z.strictObject({
  trackingId: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  consent: z.boolean(),
  events: z.array(inputEvent).min(1).max(50),
});

const businessBatchInput = z.strictObject({
  trackingId: batchInput.shape.trackingId,
  businessVersion: z.literal(2),
  consentPurpose: z.literal(businessConsentPurpose),
  consent: z.literal(true),
  events: z.array(businessServerEventSchema).min(1).max(50),
});
const serverBatchInput = z.union([businessBatchInput, batchInput]);

function sanitizedUrl(input: string): string {
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error("URL_INVALID");
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return url.href;
}

function campaignEvidence(
  { campaignV2, campaignMalformed }: z.output<typeof inputEvent>,
  catalogue: AnalyticsSite["campaignCatalog"],
  landing: string,
): Pick<SanitizedEvent, "campaignV2" | "campaignEvidence"> {
  if (campaignMalformed) return { campaignEvidence: "invalid" };
  if (!campaignV2) return {};
  const registered = catalogue?.find((row) =>
    "id" in campaignV2 ? row.id === campaignV2.id : row.legacyAliases?.includes(campaignV2.alias),
  );
  if (!registered) return { campaignEvidence: "unknown" };
  let tags: z.output<typeof campaignTagsSchema>;
  if ("alias" in campaignV2) {
    const { alias: _alias, ...supplied } = campaignV2;
    tags = { ...supplied, id: registered.id };
    if (registered.name) tags.name = registered.name;
  } else {
    tags = campaignV2;
  }
  const keys = Object.keys(campaignUtmFields) as Array<keyof typeof campaignUtmFields>;
  if (registered.landing !== landing || keys.some((key) =>
    tags[key] !== undefined && tags[key] !== registered[key],
  )) return { campaignEvidence: "invalid" };
  return {
    campaignEvidence: "matched",
    campaignV2: { ...tags, channel: registered.channel },
  };
}

function exactOrigin(input: unknown): string | null {
  if (typeof input !== "string") return null;
  try {
    const url = new URL(input);
    return ["http:", "https:"].includes(url.protocol) && url.origin === input
      ? input
      : null;
  } catch {
    return null;
  }
}

function secretMatches(value: string | undefined, expected: string): boolean {
  const a = Buffer.from(value ?? "");
  const b = Buffer.from(`Bearer ${expected}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** No Orbit Core imports or calls. Only sanitized facts cross the durable boundary. */
export async function buildCollector(options: {
  store: CollectorStore;
  now?: () => Date;
  maxRequestsPerMinute?: number;
  metricsToken?: string;
  excludedIps?: ReadonlySet<string>;
  sdk?: string;
  geoLookup?: LocalGeographyLookup;
  geoSiteIds?: ReadonlySet<string>;
}) {
  const app = Fastify({
    logger: false,
    trustProxy: false,
    bodyLimit: 65_536,
    requestTimeout: 10_000,
  });
  const now = options.now ?? (() => new Date());
  const counts = {
    acceptedBatches: 0,
    acceptedEvents: 0,
    storedEvents: 0,
    duplicateEvents: 0,
    rejected: 0,
    unavailable: 0,
  };
  // Expose public ingestion errors to browsers too, so permanent failures are
  // not retried as network errors. This header never authorizes ingestion.
  app.addHook("onRequest", async (req, reply) => {
    if (req.url.split("?", 1)[0] !== "/v1/events") return;
    const origin = exactOrigin(req.headers.origin);
    if (origin)
      reply
        .header("access-control-allow-origin", origin)
        .header("access-control-expose-headers", "retry-after")
        .header("vary", "Origin");
  });
  await app.register(rateLimit, {
    global: true,
    max: options.maxRequestsPerMinute ?? 120,
    timeWindow: "1 minute",
    cache: 10_000,
  });
  app.setErrorHandler((error, _request, reply) => {
    counts.rejected++;
    const code =
      error && typeof error === "object" && "statusCode" in error
        ? error.statusCode
        : undefined;
    const status =
      typeof code === "number" && code >= 400 && code < 500 ? code : 500;
    return reply.code(status).send({
      error:
        status === 429
          ? "RATE_LIMITED"
          : status === 413
            ? "PAYLOAD_TOO_LARGE"
            : "REQUEST_REJECTED",
    });
  });
  if (options.sdk)
    app.get(
      "/orbit-analytics.js",
      { config: { rateLimit: false } },
      async (_req, reply) =>
        reply
          .type("application/javascript; charset=utf-8")
          .header("access-control-allow-origin", "*")
          .header("cache-control", "public, max-age=300")
          .send(options.sdk),
    );
  app.get("/health/live", { config: { rateLimit: false } }, async () => ({
    status: "ok",
  }));
  app.get(
    "/health/ready",
    { config: { rateLimit: false } },
    async (_req, reply) => {
      try {
        if (await options.store.health()) return { status: "ready" };
      } catch {
        /* Safe readiness response only. */
      }
      return reply.code(503).send({ status: "unavailable" });
    },
  );
  if (options.metricsToken)
    app.get("/metrics", async (req, reply) => {
      if (!secretMatches(req.headers.authorization, options.metricsToken!))
        return reply.code(401).send({ error: "UNAUTHORIZED" });
      try {
        return {
          ...counts,
          queue: options.store.metrics ? await options.store.metrics() : null,
        };
      } catch {
        return reply.code(503).send({ error: "MONITORING_UNAVAILABLE" });
      }
    });
  // Origin authorization happens on the POST with the site's own policy. Preflight
  // permits the browser to present that request; it grants no access to facts.
  app.options("/v1/events", async (req, reply) => {
    const origin = exactOrigin(req.headers.origin);
    if (!origin || req.headers["access-control-request-method"] !== "POST")
      return reply.code(403).send({ error: "ORIGIN_REJECTED" });
    return reply
      .header("access-control-allow-origin", origin)
      .header("vary", "Origin")
      .header("access-control-allow-methods", "POST")
      .header("access-control-allow-headers", "content-type")
      .code(204)
      .send();
  });
  for (const server of [false, true])
    app.post(
      server ? "/v1/server-events" : "/v1/events",
      async (req, reply) => {
        let verifiedSite: AnalyticsSite | undefined;
        const reject = async (status: number, error: string) => {
          counts.rejected++;
          if (verifiedSite && options.store.recordRejectedRequest)
            try {
              await options.store.recordRejectedRequest(verifiedSite);
            } catch {
              // Best-effort rejection metrics must not change the original response.
            }
          return reply.code(status).send({ error });
        };
        if (
          !/^application\/json(?:\s*;|$)/i.test(
            req.headers["content-type"] ?? "",
          )
        )
          return reject(415, "JSON_REQUIRED");
        const origin = exactOrigin(req.headers.origin);
        if (!server && !origin) return reject(403, "ORIGIN_REJECTED");
        if (options.excludedIps?.has(req.ip))
          return reject(403, "TRAFFIC_EXCLUDED");
        if (
          !server &&
          /bot\b|crawler|spider|headless|slurp/i.test(
            req.headers["user-agent"] ?? "",
          )
        )
          return reject(403, "TRAFFIC_EXCLUDED");
        const parsed = (server ? serverBatchInput : batchInput).safeParse(
          req.body,
        );
        if (!parsed.success) return reject(400, "INVALID_BATCH");
        let site: AnalyticsSite | null;
        try {
          if (server) {
            const bearer = /^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(
              req.headers.authorization ?? "",
            );
            if (!bearer || !options.store.authenticateServer)
              return reject(401, "SERVER_AUTH_REQUIRED");
            site = await options.store.authenticateServer(
              parsed.data.trackingId,
              createHash("sha256").update(bearer[1]).digest("hex"),
            );
            if (!site) return reject(401, "SERVER_AUTH_REQUIRED");
          } else site = await options.store.lookupSite(parsed.data.trackingId);
        } catch {
          counts.unavailable++;
          return reply
            .header("retry-after", "5")
            .code(503)
            .send({ error: "STORE_UNAVAILABLE" });
        }
        if (
          !site ||
          !site.enabled ||
          (!server && !site.allowedOrigins.includes(origin!))
        )
          return reject(403, "SITE_UNAVAILABLE");
        if (!server && origin)
          reply
            .header("access-control-allow-origin", origin)
            .header("vary", "Origin");
        if (site.consentRequired && !parsed.data.consent)
          return reject(403, "CONSENT_REQUIRED");
        if (server) verifiedSite = site;
        const events: SanitizedEvent[] = [];
        const receivedAt = now().getTime();
        const scope = {
          workspaceId: site.workspaceId,
          projectId: site.projectId,
          siteId: site.id,
        };
        const businessBatch = "businessVersion" in parsed.data;
        try {
          if ("businessVersion" in parsed.data) {
            for (const event of parsed.data.events) {
              if (!withinAnalyticsEventWindow(event.timestamp, receivedAt))
                return reject(400, "TIMESTAMP_OUT_OF_RANGE");
              const eventOrigin = new URL(event.url).origin;
              if (!site.allowedOrigins.includes(eventOrigin))
                return reject(403, "EVENT_ORIGIN_REJECTED");
              const context = event.browserContext;
              const occurredAt = new Date(event.timestamp).toISOString();
              events.push({
                id: event.id,
                type: "event",
                name: event.name,
                occurredAt,
                url: eventOrigin + "/",
                source: "server",
                conversion: event.conversion,
                businessVersion: 2,
                ...(context &&
                context.origin === eventOrigin &&
                businessBoundInWindow(context.boundAt, occurredAt)
                  ? {
                      browserContext: {
                        eventId: scopedBrowserId(
                          scope,
                          context.origin,
                          "event",
                          context.eventId,
                        ),
                        origin: context.origin,
                        boundAt: new Date(context.boundAt).toISOString(),
                      },
                    }
                  : {}),
              });
            }
          } else {
            for (const event of parsed.data.events) {
              if (server && event.observationVersion === 2)
                return reject(400, "INVALID_BATCH");
              if (!withinAnalyticsEventWindow(event.timestamp, receivedAt))
                return reject(400, "TIMESTAMP_OUT_OF_RANGE");
              if (
                server
                  ? !site.allowedOrigins.includes(new URL(event.url).origin)
                  : new URL(event.url).origin !== origin
              )
                return reject(403, "EVENT_ORIGIN_REJECTED");
              if (event.type === "event" && !event.name)
                return reject(400, "EVENT_NAME_REQUIRED");
              if (event.conversion && !server)
                return reject(403, "SERVER_CONVERSION_REQUIRED");
              if (
                server &&
                ["purchase", "subscription"].includes(event.name ?? "") &&
                !event.conversion
              )
                return reject(400, "CONVERSION_KEY_REQUIRED");
              if (event.conversion && !parsed.data.consent)
                return reject(403, "CONVERSION_CONSENT_REQUIRED");
              if (event.geography && !server)
                return reject(403, "SERVER_GEOGRAPHY_REQUIRED");
              if (event.geography && !parsed.data.consent)
                return reject(403, "GEOGRAPHY_CONSENT_REQUIRED");
              // Identifier storage always requires explicit consent, including sites
              // that permit anonymous cookieless page/event counts.
              if ((event.sessionId || event.visitorId) && !parsed.data.consent)
                return reject(403, "IDENTIFIER_CONSENT_REQUIRED");
              if (event.attributionVersion && !parsed.data.consent)
                return reject(403, "CONSENT_REQUIRED");
              const v2 = event.observationVersion === 2;
              const url = sanitizedUrl(event.url);
              const geography =
                options.geoLookup &&
                options.geoSiteIds?.has(site.id) &&
                event.geoConsent &&
                event.attributionEntry &&
                parsed.data.consent &&
                receivedAt - Date.parse(event.timestamp) <= geoObservationMaxAgeMs
                  ? options.geoLookup(
                      req.raw.socket.remoteAddress,
                      req.headers["x-orbit-client-ip"],
                      new Date(receivedAt),
                    )
                  : undefined;
              const sessionId =
                v2 && event.sessionId && origin
                  ? scopedBrowserId(scope, origin, "session", event.sessionId)
                  : event.sessionId;
              const visitorId =
                v2 && event.visitorId && origin
                  ? scopedBrowserId(scope, origin, "visitor", event.visitorId)
                  : event.visitorId;
              events.push({
                id:
                  v2 && origin
                    ? scopedBrowserId(scope, origin, "event", event.id)
                    : event.id,
                type: event.type,
                occurredAt: new Date(event.timestamp).toISOString(),
                url,
                ...(event.referrer
                  ? { referrer: sanitizedUrl(event.referrer) }
                  : {}),
                ...(event.campaign ? { campaign: event.campaign } : {}),
                ...(event.attributionVersion ? { attributionVersion: event.attributionVersion } : {}),
                ...(event.attributionEntry ? {
                  attributionEntry: true as const,
                  ...campaignEvidence(event, site.campaignCatalog, url),
                } : {}),
                ...(event.conversion ? { conversion: event.conversion } : {}),
                ...(event.name ? { name: event.name } : {}),
                ...(sessionId ? { sessionId } : {}),
                ...(visitorId ? { visitorId } : {}),
                ...(v2 ? { observationVersion: event.observationVersion } : {}),
                ...(event.conversionEligible
                  ? { conversionEligible: true as const }
                  : {}),
                ...(event.sessionSequence !== undefined
                  ? { sessionSequence: event.sessionSequence }
                  : {}),
                ...(event.device ? { device: event.device } : {}),
                ...(event.geography
                  ? {
                      geography: {
                        ...event.geography,
                        source: "server" as const,
                      },
                    }
                  : geography ? { geography } : {}),
                source: server ? "server" : "browser",
              });
            }
          }
        } catch {
          return reject(400, "URL_INVALID");
        }
        let receipt: Awaited<ReturnType<CollectorStore["enqueue"]>>;
        try {
          receipt = await options.store.enqueue(site, events);
        } catch (error) {
          if (error instanceof AnalyticsBusinessConflict)
            return reject(409, "ANALYTICS_BUSINESS_CONFLICT");
          if (error instanceof AnalyticsEventTimeError)
            return reject(400, "TIMESTAMP_OUT_OF_RANGE");
          counts.unavailable++;
          return reply
            .header("retry-after", "5")
            .code(503)
            .send({ error: "STORE_UNAVAILABLE" });
        }
        counts.acceptedBatches++;
        counts.acceptedEvents += events.length;
        counts.storedEvents += receipt?.accepted ?? 0;
        counts.duplicateEvents += receipt?.duplicates ?? 0;
        return reply.code(202).send({
          status: "accepted",
          received: events.length,
          ...((businessBatch ||
            (!server &&
              events.every((event) => event.observationVersion === 2))) &&
          receipt?.accepted !== undefined
            ? { accepted: receipt.accepted, duplicates: receipt.duplicates }
            : {}),
        });
      },
    );
  return app;
}
