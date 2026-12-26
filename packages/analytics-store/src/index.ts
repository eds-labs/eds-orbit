import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import {
  conversionConfigSchema,
  currencyMinorUnitExponent,
  serverConversionSchema,
  type GoalDefinition,
  type FunnelDefinition,
} from "./conversion-contract.ts";
import {
  provisionConversions,
  siteConversionConfig,
} from "./conversion-config.ts";
import {
  campaignCatalogSchema,
  campaignObservationSchema,
  type CampaignCatalogEntry,
} from "../../module-contracts/src/analytics-campaigns.ts";
import { attributionInternalHostsSchema } from "../../module-contracts/src/analytics-attribution.ts";
import {
  acquisitionSchema,
  attributionObservationVersion,
  campaignEvidenceSchema,
  enrichAttribution,
} from "./attribution-observation.ts";
import { analyticsAttribution } from "./attribution-report.ts";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";
import { analyticsImports } from "./import-history.ts";
import { analyticsReporting } from "./reporting.ts";
import {
  analyticsDataQuality,
  readQualityServiceStatus,
  recordQualityCount,
} from "./data-quality.ts";
import {
  AnalyticsEventTimeError,
  observationVersion,
  sessionSequence,
  validBrowserObservation,
  withinAnalyticsEventWindow,
} from "./browser-observation.ts";
import {
  AnalyticsBusinessConflict,
  businessBoundInWindow,
  businessVersion,
  canonicalBusinessFingerprint,
  scopedBusinessBrowserContextSchema,
  validBusinessMeasurement,
} from "./business-observation.ts";
import {
  stageDerived,
  refreshDerived,
  retryDerived,
  rebuildDerived,
} from "./aggregation.ts";

export type AnalyticsScope = {
  workspaceId: string;
  projectId: string;
  siteId: string;
};
export type AnalyticsSite = {
  id: string;
  workspaceId: string;
  projectId: string;
  trackingId: string;
  allowedOrigins: string[];
  consentRequired: boolean;
  enabled: boolean;
  retentionDays: number;
  configVersion: number;
  validUntil: Date;
  suspended?: boolean;
  campaignCatalog?: CampaignCatalogEntry[];
  attributionInternalHosts?: string[];
  goals?: GoalDefinition[];
  funnels?: FunnelDefinition[];
  name?: string;
  kind?: "website" | "app";
  timezone?: string;
};
// Persistence independently checks minimization; caller validation is not a storage boundary.
const cleanUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const u = new URL(value);
      return (
        ["http:", "https:"].includes(u.protocol) &&
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash
      );
    } catch {
      return false;
    }
  });
function isCanonicalObservationUrl(value: string) {
  try {
    return new URL(value).href === value;
  } catch {
    return false;
  }
}
const scopedBrowserId = z.uuid({ version: "v8" });
const label = z
  .string()
  .max(100)
  .regex(/^[\p{L}\p{N} _:.-]+$/u);
export const analyticsGeographySchema = z
  .strictObject({
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .refine(isErpCountryCode),
    region: z
      .string()
      .regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/)
      .optional(),
    source: z.enum(["server", "local_geoip"]),
    databaseVersion: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,40}$/)
      .optional(),
  })
  .refine(
    (v) =>
      (!v.region || v.region.startsWith(v.country + "-")) &&
      (!v.databaseVersion || v.source === "local_geoip"),
    "GEOGRAPHY_REGION_COUNTRY_MISMATCH",
  );
export const sanitizedEventSchema = z
  .strictObject({
    id: z.uuid().transform((v) => v.toLowerCase()),
    source: z.enum(["browser", "server"]).optional(),
    geography: analyticsGeographySchema.optional(),
    conversion: serverConversionSchema.optional(),
    device: z
      .strictObject({
        kind: z.enum(["desktop", "mobile", "tablet", "unknown"]),
        browser: z.enum(["firefox", "edge", "chrome", "safari", "other"]),
        os: z.enum(["windows", "macos", "linux", "android", "ios", "other"]),
      })
      .optional(),
    occurredAt: z.iso.datetime(),
    type: z.enum(["pageview", "event", "outbound"]),
    url: cleanUrl,
    referrer: cleanUrl.optional(),
    name: label.optional(),
    sessionId: z
      .uuid()
      .transform((v) => v.toLowerCase())
      .optional(),
    visitorId: z
      .uuid()
      .transform((v) => v.toLowerCase())
      .optional(),
    observationVersion,
    sessionSequence,
    attributionVersion: attributionObservationVersion,
    attributionEntry: z.literal(true).optional(),
    campaignV2: campaignObservationSchema.optional(),
    campaignEvidence: campaignEvidenceSchema.optional(),
    conversionEligible: z.literal(true).optional(),
    businessVersion,
    browserContext: scopedBusinessBrowserContextSchema.optional(),
    campaign: z
      .strictObject({
        source: label.optional(),
        medium: label.optional(),
        name: label.optional(),
      })
      .optional(),
  })
  .refine(
    (v) =>
      validBrowserObservation(v) &&
      (v.observationVersion !== 2 ||
        (v.source === "browser" &&
          scopedBrowserId.safeParse(v.id).success &&
          (!v.sessionId || scopedBrowserId.safeParse(v.sessionId).success) &&
          (!v.visitorId || scopedBrowserId.safeParse(v.visitorId).success))),
    "BROWSER_OBSERVATION_INVALID",
  )
  .refine((v) => {
    if (v.businessVersion !== 2) return !v.browserContext;
    if (
      v.source !== "server" ||
      v.type !== "event" ||
      v.sessionId ||
      v.visitorId ||
      v.observationVersion ||
      v.campaign ||
      v.referrer ||
      v.device ||
      v.geography ||
      !validBusinessMeasurement(v.name, v.conversion)
    )
      return false;
    try {
      const origin = new URL(v.url).origin;
      return (
        v.url === origin + "/" &&
        (!v.browserContext ||
          (v.browserContext.origin === origin &&
            businessBoundInWindow(v.browserContext.boundAt, v.occurredAt)))
      );
    } catch {
      return false;
    }
  }, "BUSINESS_OBSERVATION_INVALID")
  .refine(
    (v) =>
      !v.geography ||
      (v.geography.source === "server"
        ? v.source === "server"
        : v.attributionEntry === true && v.attributionVersion === 1),
    "GEOGRAPHY_REQUIRES_AUTHORIZED_OBSERVATION",
  )
  .refine((v) => {
    if (
      v.attributionVersion &&
      (v.source !== "browser" ||
        v.observationVersion !== 2 ||
        !isCanonicalObservationUrl(v.url))
    )
      return false;
    if (v.attributionEntry && v.attributionVersion !== 1) return false;
    if ((v.campaignV2 || v.campaignEvidence) && !v.attributionEntry)
      return false;
    return Boolean(v.campaignV2) === (v.campaignEvidence === "matched");
  }, "ATTRIBUTION_OBSERVATION_INVALID")
  .refine(
    (v) => !v.conversion || v.source === "server",
    "CONVERSION_VALUES_REQUIRE_AUTHENTICATED_SERVER",
  )
  .refine(
    (v) =>
      !(
        v.source === "server" &&
        ["purchase", "subscription"].includes(v.name ?? "")
      ) || Boolean(v.conversion),
    "PURCHASE_CONVERSION_KEY_REQUIRED",
  );
export type SanitizedEvent = z.infer<typeof sanitizedEventSchema>;
const storedEventSchema = sanitizedEventSchema
  .safeExtend({
    conversionCurrencyExponent: z.int().min(0).max(4).optional(),
    attributionAcquisition: acquisitionSchema.optional(),
  })
  .refine(
    (event) => !event.attributionAcquisition || event.attributionEntry,
    "ATTRIBUTION_ENTRY_REQUIRED",
  )
  .refine(
    (event) =>
      (event.businessVersion === 2 && Boolean(event.conversion?.currency)) ===
      (event.conversionCurrencyExponent !== undefined),
    "BUSINESS_CURRENCY_EXPONENT_REQUIRED",
  );
const scopeSchema = z.strictObject({
  workspaceId: z.uuid(),
  projectId: z.uuid(),
  siteId: z.uuid(),
});
const batchSchema = z.array(sanitizedEventSchema).min(1).max(100);
function siteFromRow(r: Record<string, any>): AnalyticsSite {
  return {
    id: r.site_id,
    workspaceId: r.workspace_id,
    projectId: r.project_id,
    trackingId: r.tracking_id,
    allowedOrigins: r.allowed_origins,
    consentRequired: r.consent_required,
    enabled: r.enabled,
    retentionDays: r.retention_days,
    configVersion: r.config_version,
    validUntil: new Date(r.valid_until),
    suspended: r.suspended ?? false,
    campaignCatalog: campaignCatalogSchema.parse(r.campaign_catalog ?? []),
    attributionInternalHosts: attributionInternalHostsSchema.parse(
      r.attribution_internal_hosts,
    ),
    ...siteConversionConfig(r.conversion_config),
    name: r.name ?? "Website",
    kind: r.kind ?? "website",
    timezone: r.timezone ?? "UTC",
  };
}
const siteInput = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  projectId: z.uuid(),
  trackingId: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  allowedOrigins: z
    .array(
      z
        .string()
        .url()
        .refine((v) => {
          const u = new URL(v);
          return ["http:", "https:"].includes(u.protocol) && u.origin === v;
        }),
    )
    .min(1)
    .max(50),
  consentRequired: z.boolean(),
  enabled: z.boolean(),
  retentionDays: z.number().int().min(1).max(730),
  configVersion: z.number().int().positive(),
  validUntil: z.coerce.date(),
  name: z.string().min(1).max(120).default("Website"),
  kind: z.enum(["website", "app"]).default("website"),
  timezone: z.string().max(100).default("UTC"),
  campaignCatalog: campaignCatalogSchema.default([]),
  attributionInternalHosts: attributionInternalHostsSchema,
  goals: conversionConfigSchema.shape.goals,
  funnels: conversionConfigSchema.shape.funnels,
});
class InvalidEventIdentity extends Error {}
export function createAnalyticsStore(connectionString: string) {
  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 3000,
    statement_timeout: 10000,
  });
  async function scoped<T>(
    scope: AnalyticsScope,
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    scopeSchema.parse(scope);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.workspace_id',$1,true),set_config('app.project_id',$2,true),set_config('app.site_id',$3,true)",
        [scope.workspaceId, scope.projectId, scope.siteId],
      );
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  const scopeValues = (s: AnalyticsScope) => [
    s.workspaceId,
    s.projectId,
    s.siteId,
  ];
  async function reportScoped<T>(
    scope: AnalyticsScope,
    fn: (c: PoolClient) => Promise<T>,
  ): Promise<T> {
    scopeSchema.parse(scope);
    const c = await pool.connect();
    try {
      await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await c.query(
        "SELECT set_config('app.workspace_id',$1,true),set_config('app.project_id',$2,true),set_config('app.site_id',$3,true)",
        [scope.workspaceId, scope.projectId, scope.siteId],
      );
      const r = await fn(c);
      await c.query("COMMIT");
      return r;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  async function projectScoped<T>(
    project: { workspaceId: string; projectId: string },
    fn: (c: PoolClient) => Promise<T>,
  ) {
    z.object({ workspaceId: z.uuid(), projectId: z.uuid() }).parse(project);
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query(
        "SELECT set_config('app.workspace_id',$1,true),set_config('app.project_id',$2,true),set_config('app.site_id','',true)",
        [project.workspaceId, project.projectId],
      );
      const r = await fn(c);
      await c.query("COMMIT");
      return r;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  async function retain(scope: AnalyticsScope, batchSize = 1000) {
    const limit = Math.max(1, Math.min(10000, Math.floor(batchSize)));
    return scoped(scope, async (c) => {
      const site = (await c.query("SELECT retention_days FROM analytics.sites"))
        .rows[0];
      if (!site) throw new Error("ANALYTICS_SITE_UNAVAILABLE");
      let deleted = 0;
      let full = false;
      for (const [table, column] of [
        ["events", "received_at"],
        ["inbox", "received_at"],
        ["quality_counts", "bucket"],
        ["derived_dirty", "dirty_at"],
        ["sessions", "last_seen_at"],
        ["visitors", "last_seen_at"],
        ["campaigns", "last_seen_at"],
        ["conversions", "occurred_at"],
        ["conversion_facts", "received_at"],
        ["conversion_keys", "received_at"],
        ["aggregates", "period_start"],
        ["import_checkpoints", "updated_at"],
        ["dedupe", "received_at"],
        ["historical_rows", "imported_at"],
        ["historical_row_versions", "created_at"],
        ["historical_batches", "created_at"],
        ["historical_imports", "updated_at"],
      ]) {
        const days = ["dedupe", "conversion_keys"].includes(table)
          ? Math.max(8, site.retention_days)
          : site.retention_days;
        const filter = ["dedupe", "conversion_keys"].includes(table)
          ? " AND NOT EXISTS(SELECT 1 FROM analytics.inbox i WHERE i.event_id=t.event_id)"
          : "";
        const r = await c.query(
          `WITH selected AS (SELECT tableoid,ctid FROM analytics.${table} t WHERE ${column}<now()-make_interval(days=>$1)${filter} LIMIT $2) DELETE FROM analytics.${table} t USING selected s WHERE t.tableoid=s.tableoid AND t.ctid=s.ctid`,
          [days, limit],
        );
        deleted += r.rowCount ?? 0;
        if ((r.rowCount ?? 0) >= limit) full = true;
      }
      if (!full)
        await c.query("UPDATE analytics.sites SET retention_checked_at=now()");
      return deleted;
    });
  }
  async function processBatch(scope: AnalyticsScope, limit = 100) {
    const token = randomUUID();
    const rows = await scoped(
      scope,
      async (c) =>
        (
          await c.query(
            `WITH picked AS (SELECT event_id FROM analytics.inbox WHERE state='pending' AND available_at<=now()
       AND (lease_until IS NULL OR lease_until<now()) ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT $1)
       UPDATE analytics.inbox i SET lease_until=now()+interval '60 seconds',lease_token=$2,attempts=attempts+1
       FROM picked WHERE i.event_id=picked.event_id RETURNING i.*`,
            [Math.max(1, Math.min(limit, 100)), token],
          )
        ).rows,
    );
    let processed = 0,
      failed = 0;
    for (const row of rows) {
      try {
        const event = storedEventSchema.parse(row.payload);
        if (event.id !== String(row.event_id).toLowerCase())
          throw new InvalidEventIdentity("ANALYTICS_EVENT_ID_MISMATCH");
        const committed = await scoped(scope, async (c) => {
          const owned = await c.query(
            "SELECT event_id FROM analytics.inbox WHERE event_id=$1 AND lease_token=$2 FOR UPDATE",
            [event.id, token],
          );
          if (!owned.rowCount) return false;
          const inserted = await c.query(
            `INSERT INTO analytics.events(workspace_id,project_id,site_id,event_id,occurred_at,received_at,payload)
            VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
            [
              ...scopeValues(scope),
              event.id,
              event.occurredAt,
              row.received_at,
              event,
            ],
          );
          await stageDerived(c, scope, event);
          if (inserted.rowCount)
            await recordQualityCount(c, scope, "processed");
          await c.query(
            "DELETE FROM analytics.inbox WHERE event_id=$1 AND lease_token=$2",
            [event.id, token],
          );
          return true;
        });
        if (committed) processed++;
      } catch (error) {
        failed++;
        await scoped(scope, async (c) => {
          const transition = (
            await c.query<{ state: "pending" | "quarantined" }>(
              `UPDATE analytics.inbox SET lease_until=NULL,lease_token=NULL,
            available_at=now()+make_interval(secs=>least(3600,power(2,least(attempts,11))::integer)),
            state=CASE WHEN $3 OR attempts>=10 THEN 'quarantined' ELSE 'pending' END
            WHERE event_id=$1 AND lease_token=$2 RETURNING state`,
              [
                row.event_id,
                token,
                error instanceof z.ZodError ||
                  error instanceof InvalidEventIdentity,
              ],
            )
          ).rows[0];
          if (transition)
            await recordQualityCount(
              c,
              scope,
              transition.state === "quarantined" ? "quarantined" : "retry",
            );
        });
      }
    }
    // Derived failures are retryable independently and never roll back/quarantine accepted raw events.
    let unmappedBusinessConversions = 0;
    try {
      ({ unmappedBusinessConversions } = await scoped(scope, async (c) => {
        const result = await refreshDerived(c, scope);
        await recordQualityCount(
          c,
          scope,
          "unmapped_business",
          result.unmappedBusinessConversions,
        );
        return result;
      }));
    } catch {
      await scoped(scope, async (c) => {
        const attempts = await retryDerived(c);
        await recordQualityCount(c, scope, "retry", attempts);
      });
    }
    return {
      processed,
      failed,
      ...(unmappedBusinessConversions ? { unmappedBusinessConversions } : {}),
    };
  }
  return {
    scoped,
    ...analyticsReporting(reportScoped),
    ...analyticsAttribution(reportScoped),
    ...analyticsDataQuality(reportScoped),
    ...analyticsImports(scoped, reportScoped),
    async rebuildAggregates(
      scope: AnalyticsScope,
      startDate: string,
      endDate: string,
    ) {
      return scoped(scope, (c) => rebuildDerived(c, scope, startDate, endDate));
    },
    async lookupSite(trackingId: string): Promise<AnalyticsSite | null> {
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(trackingId)) return null;
      const result = await pool.query(
        "SELECT * FROM analytics.lookup_site($1)",
        [trackingId],
      );
      return result.rows[0] ? siteFromRow(result.rows[0]) : null;
    },
    async enqueue(site: AnalyticsSite, raw: SanitizedEvent[]) {
      const events = batchSchema.parse(raw).map((event) =>
        event.businessVersion === 2 && event.conversion?.currency
          ? {
              ...event,
              conversionCurrencyExponent: currencyMinorUnitExponent(
                event.conversion.currency,
              ),
            }
          : event,
      );
      const now = Date.now();
      if (
        events.some(
          (event) => !withinAnalyticsEventWindow(event.occurredAt, now),
        )
      )
        throw new AnalyticsEventTimeError();
      const scope = {
        workspaceId: site.workspaceId,
        projectId: site.projectId,
        siteId: site.id,
      };
      return scoped(scope, async (c) => {
        const current = await c.query(
          "SELECT analytics.lock_site($1) AS allowed",
          [site.configVersion],
        );
        if (!current.rows[0]?.allowed)
          throw new Error("ANALYTICS_SITE_UNAVAILABLE");
        const attributionSite = events.some(
          (event) => event.attributionVersion === 1,
        )
          ? siteFromRow(
              (await c.query("SELECT * FROM analytics.sites")).rows[0],
            )
          : null;
        let accepted = 0;
        for (const rawEvent of events) {
          if (
            rawEvent.attributionVersion &&
            !attributionSite?.allowedOrigins.includes(
              new URL(rawEvent.url).origin,
            )
          )
            throw new Error("ANALYTICS_SITE_UNAVAILABLE");
          const event = attributionSite
            ? enrichAttribution(attributionSite, rawEvent)
            : rawEvent;
          const business = event.businessVersion === 2 && event.conversion;
          const legacyConversion = !business && event.conversion;
          if (business) {
            if (!site.allowedOrigins.includes(new URL(event.url).origin))
              throw new Error("ANALYTICS_SITE_UNAVAILABLE");
            // A stable business key is authoritative even when a publisher retries with a new transport UUID.
            const fingerprint = canonicalBusinessFingerprint({
              ...event,
              conversion: business,
            });
            const key = await c.query(
              "INSERT INTO analytics.conversion_keys(workspace_id,project_id,site_id,business_key,event_id,payload_fingerprint) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING business_key",
              [...scopeValues(scope), business.key, event.id, fingerprint],
            );
            if (!key.rowCount) {
              const existing = (
                await c.query(
                  "SELECT payload_fingerprint FROM analytics.conversion_keys WHERE business_key=$1",
                  [business.key],
                )
              ).rows[0];
              if (existing?.payload_fingerprint !== fingerprint)
                throw new AnalyticsBusinessConflict();
              continue;
            }
          } else if (legacyConversion) {
            await c.query("SAVEPOINT conversion_event");
          }
          const ledger = await c.query(
            `INSERT INTO analytics.dedupe(workspace_id,project_id,site_id,event_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING event_id`,
            [...scopeValues(scope), event.id],
          );
          if (!ledger.rowCount) {
            // A new business key must not silently borrow a transport UUID used by a different fact.
            if (business) throw new AnalyticsBusinessConflict();
            if (legacyConversion)
              await c.query("RELEASE SAVEPOINT conversion_event");
            continue;
          }
          if (legacyConversion) {
            const key = await c.query(
              "INSERT INTO analytics.conversion_keys(workspace_id,project_id,site_id,business_key,event_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING business_key",
              [...scopeValues(scope), legacyConversion.key, event.id],
            );
            if (!key.rowCount) {
              await c.query("ROLLBACK TO SAVEPOINT conversion_event");
              await c.query("RELEASE SAVEPOINT conversion_event");
              continue;
            }
          }
          await c.query(
            `INSERT INTO analytics.inbox(workspace_id,project_id,site_id,event_id,payload,quality_occurred_at) VALUES($1,$2,$3,$4,$5,$6)`,
            [...scopeValues(scope), event.id, event, event.occurredAt],
          );
          if (legacyConversion)
            await c.query("RELEASE SAVEPOINT conversion_event");
          accepted++;
        }
        const duplicates = events.length - accepted;
        await recordQualityCount(c, scope, "accepted", accepted);
        await recordQualityCount(c, scope, "duplicate", duplicates);
        return { accepted, duplicates };
      });
    },
    async recordRejectedRequest(site: AnalyticsSite) {
      const scope = {
        workspaceId: site.workspaceId,
        projectId: site.projectId,
        siteId: site.id,
      };
      await scoped(scope, async (c) => {
        const locked = await c.query(
          "SELECT analytics.lock_site($1) AS allowed",
          [site.configVersion],
        );
        if (locked.rows[0]?.allowed)
          await recordQualityCount(c, scope, "rejected");
      });
    },
    async recordWorkerHeartbeat() {
      await pool.query("SELECT analytics.record_worker_quality_heartbeat()");
    },
    async recordCollectorProbe(available: boolean) {
      await pool.query("SELECT analytics.record_collector_quality_probe($1)", [
        available,
      ]);
    },
    processBatch,
    async processPending(limit = 100, onProgress?: () => Promise<void>) {
      const rows = await pool.query(
        "SELECT * FROM analytics.pending_scopes($1)",
        [limit],
      );
      let processed = 0,
        failed = 0,
        unmappedBusinessConversions = 0;
      for (const row of rows.rows) {
        const r = await processBatch(
          {
            workspaceId: row.workspace_id,
            projectId: row.project_id,
            siteId: row.site_id,
          },
          limit,
        );
        processed += r.processed;
        failed += r.failed;
        unmappedBusinessConversions += r.unmappedBusinessConversions ?? 0;
        await onProgress?.();
      }
      return {
        processed,
        failed,
        ...(unmappedBusinessConversions ? { unmappedBusinessConversions } : {}),
      };
    },
    retain,
    async runRetention(limitSites = 20, batchSize = 1000) {
      const rows = await pool.query(
        "SELECT * FROM analytics.retention_scopes($1)",
        [Math.max(1, Math.min(100, limitSites))],
      );
      let deleted = 0;
      for (const row of rows.rows)
        deleted += await retain(
          {
            workspaceId: row.workspace_id,
            projectId: row.project_id,
            siteId: row.site_id,
          },
          batchSize,
        );
      await pool.query("SELECT analytics.retain_quality_service_checks()");
      return { sites: rows.rowCount ?? 0, deleted };
    },
    async metrics() {
      const r = (await pool.query("SELECT * FROM analytics.monitor_status()"))
        .rows[0];
      const derived = (
        await pool.query("SELECT * FROM analytics.derived_monitor()")
      ).rows[0];
      return {
        pending: Number(r.pending),
        quarantined: Number(r.quarantined),
        oldestPendingAgeSeconds: r.oldestPendingAgeSeconds as number | null,
        expiredSites: Number(r.expiredSites),
        derivedPending: Number(derived.pending),
        derivedOldestAgeSeconds: derived.oldestAgeSeconds as number | null,
        coverageTelemetryVersion: 1,
        ...(await readQualityServiceStatus(pool)),
      };
    },
    async listSites(project: { workspaceId: string; projectId: string }) {
      return projectScoped(project, async (c) =>
        (
          await c.query(
            "SELECT * FROM analytics.sites ORDER BY name,site_id LIMIT 1000",
          )
        ).rows.map(siteFromRow),
      );
    },
    async getSite(scope: AnalyticsScope) {
      return scoped(scope, async (c) => {
        const r = (await c.query("SELECT * FROM analytics.sites")).rows[0];
        return r ? siteFromRow(r) : null;
      });
    },
    async suspendProject(project: { workspaceId: string; projectId: string }) {
      return projectScoped(project, async (c) => {
        const result = await c.query(
          "UPDATE analytics.sites SET suspended=true WHERE NOT suspended",
        );
        return { suspended: result.rowCount ?? 0 };
      });
    },
    async provisionSite(
      site: AnalyticsSite,
      expectedVersion?: number,
      secretHash?: string | null,
    ) {
      if (
        secretHash !== undefined &&
        secretHash !== null &&
        !/^[0-9a-f]{64}$/.test(secretHash)
      )
        throw new Error("ANALYTICS_CREDENTIAL_HASH_INVALID");
      const v = siteInput.parse(site);
      try {
        new Intl.DateTimeFormat("en", { timeZone: v.timezone });
      } catch {
        throw new Error("ANALYTICS_TIMEZONE_INVALID");
      }
      const scope = {
        workspaceId: v.workspaceId,
        projectId: v.projectId,
        siteId: v.id,
      };
      return scoped(scope, async (c) => {
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          v.workspaceId + ":" + v.projectId + ":" + v.id,
        ]);
        const existing = (
          await c.query("SELECT * FROM analytics.sites FOR UPDATE")
        ).rows[0];
        const settings = [
          v.trackingId,
          v.allowedOrigins,
          v.consentRequired,
          v.enabled,
          v.retentionDays,
          v.name,
          v.kind,
          v.timezone,
          { goals: v.goals, funnels: v.funnels },
          v.campaignCatalog,
          v.attributionInternalHosts,
        ];
        if (existing) {
          const same =
            JSON.stringify([
              existing.tracking_id,
              existing.allowed_origins,
              existing.consent_required,
              existing.enabled,
              existing.retention_days,
              existing.name,
              existing.kind,
              existing.timezone,
              siteConversionConfig(existing.conversion_config),
              campaignCatalogSchema.parse(existing.campaign_catalog),
              existing.attribution_internal_hosts,
            ]) === JSON.stringify(settings);
          if (v.configVersion === existing.config_version && !same)
            throw new Error("ANALYTICS_CONFIG_CONFLICT");
          if (
            v.configVersion !== existing.config_version &&
            (v.configVersion < existing.config_version ||
              expectedVersion !== existing.config_version)
          )
            throw new Error("ANALYTICS_CONFIG_CONFLICT");
          if (
            v.configVersion === existing.config_version &&
            secretHash !== undefined
          ) {
            const currentHash =
              (
                await c.query(
                  "SELECT secret_hash FROM analytics.server_credentials",
                )
              ).rows[0]?.secret_hash ?? null;
            if (currentHash !== secretHash)
              throw new Error("ANALYTICS_CONFIG_CONFLICT");
          }
          if (v.trackingId !== existing.tracking_id)
            throw new Error("ANALYTICS_TRACKING_ID_IMMUTABLE");
          await c.query(
            "UPDATE analytics.sites SET suspended=false,allowed_origins=$1,consent_required=$2,enabled=$3,retention_days=$4,name=$5,kind=$6,timezone=$7,config_version=$8,valid_until=CASE WHEN config_version=$8 THEN greatest(valid_until,$9::timestamptz) ELSE $9::timestamptz END,campaign_catalog=$10,attribution_internal_hosts=$11",
            [
              v.allowedOrigins,
              v.consentRequired,
              v.enabled,
              v.retentionDays,
              v.name,
              v.kind,
              v.timezone,
              v.configVersion,
              v.validUntil,
              JSON.stringify(v.campaignCatalog),
              v.attributionInternalHosts,
            ],
          );
        } else {
          if (expectedVersion !== undefined && expectedVersion !== 0)
            throw new Error("ANALYTICS_CONFIG_CONFLICT");
          await c.query(
            "INSERT INTO analytics.sites(workspace_id,project_id,site_id,tracking_id,allowed_origins,consent_required,enabled,retention_days,config_version,valid_until,name,kind,timezone,campaign_catalog,attribution_internal_hosts) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)",
            [
              ...scopeValues(scope),
              v.trackingId,
              v.allowedOrigins,
              v.consentRequired,
              v.enabled,
              v.retentionDays,
              v.configVersion,
              v.validUntil,
              v.name,
              v.kind,
              v.timezone,
              JSON.stringify(v.campaignCatalog),
              v.attributionInternalHosts,
            ],
          );
        }
        await provisionConversions(
          c,
          scope,
          existing?.conversion_config ?? { goals: [], funnels: [] },
          { goals: v.goals, funnels: v.funnels },
        );
        if (secretHash === null)
          await c.query("DELETE FROM analytics.server_credentials");
        else if (secretHash !== undefined)
          await c.query(
            "INSERT INTO analytics.server_credentials(workspace_id,project_id,site_id,secret_hash) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,project_id,site_id) DO UPDATE SET secret_hash=excluded.secret_hash,updated_at=now()",
            [...scopeValues(scope), secretHash],
          );
        return siteFromRow(
          (await c.query("SELECT * FROM analytics.sites")).rows[0],
        );
      });
    },
    async rotateServerCredential(
      scope: AnalyticsScope,
      secretHash: string | null,
      configVersion?: number,
    ) {
      if (secretHash !== null && !/^[0-9a-f]{64}$/.test(secretHash))
        throw new Error("ANALYTICS_CREDENTIAL_HASH_INVALID");
      await scoped(scope, async (c) => {
        const s = (
          await c.query("SELECT config_version FROM analytics.sites FOR UPDATE")
        ).rows[0];
        if (
          !s ||
          (configVersion !== undefined && s.config_version !== configVersion)
        )
          throw new Error("ANALYTICS_CONFIG_CONFLICT");
        if (secretHash === null) {
          await c.query("DELETE FROM analytics.server_credentials");
          return;
        }
        await c.query(
          "INSERT INTO analytics.server_credentials(workspace_id,project_id,site_id,secret_hash) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,project_id,site_id) DO UPDATE SET secret_hash=excluded.secret_hash,updated_at=now()",
          [...scopeValues(scope), secretHash],
        );
      });
    },
    async authenticateServer(
      trackingId: string,
      secretHash: string,
    ): Promise<AnalyticsSite | null> {
      if (
        !/^[A-Za-z0-9_-]{16,128}$/.test(trackingId) ||
        !/^[0-9a-f]{64}$/.test(secretHash)
      )
        return null;
      const r = (
        await pool.query("SELECT * FROM analytics.authenticate_server($1,$2)", [
          trackingId,
          secretHash,
        ])
      ).rows[0];
      return r ? siteFromRow(r) : null;
    },
    async health() {
      try {
        const r = await pool.query(
          "SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('analytics.sites') AND attname='campaign_catalog' AND NOT attisdropped) AND to_regclass('analytics.quality_counts') IS NOT NULL AND to_regclass('analytics.historical_rows') IS NOT NULL AND to_regprocedure('analytics.lock_import_site(integer)') IS NOT NULL AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('analytics.conversion_facts') AND attname='business_version' AND NOT attisdropped) AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('analytics.conversion_keys') AND attname='payload_fingerprint' AND NOT attisdropped) AND to_regprocedure('analytics.derived_monitor()') IS NOT NULL AND to_regclass('analytics.derived_dirty') IS NOT NULL AND to_regprocedure('analytics.acquisition_source(jsonb)') IS NOT NULL AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('analytics.sites') AND attname='suspended' AND NOT attisdropped) AND to_regclass('analytics.server_credentials') IS NOT NULL AND to_regclass('analytics.inbox') IS NOT NULL AND to_regclass('analytics.events') IS NOT NULL AND has_schema_privilege(current_user,'analytics','USAGE') AND (has_function_privilege(current_user,'analytics.lookup_site(text)','EXECUTE') OR has_function_privilege(current_user,'analytics.pending_scopes(integer)','EXECUTE') OR has_table_privilege(current_user,'analytics.events','SELECT') OR has_table_privilege(current_user,'analytics.historical_imports','INSERT')) AS ready",
        );
        return r.rows[0]?.ready === true;
      } catch {
        return false;
      }
    },
    close: () => pool.end(),
  };
}

export {
  migrateAnalyticsStore,
  maintainAnalyticsPartitions,
} from "./maintenance.ts";

export {
  reportInputSchema,
  comparisonPeriod,
  analyticsMetricDefinitions,
} from "./reporting.ts";
export type {
  AnalyticsMetricDefinition,
  AnalyticsReportInput,
  AnalyticsReportResult,
  AnalyticsReportRow,
  AnalyticsMetrics,
} from "./reporting.ts";

export {
  goalDefinitionSchema,
  funnelDefinitionSchema,
  conversionConfigSchema,
  assertConversionConfigRevision,
  businessOutcomeKinds,
  currencyMinorUnitExponent,
  serverConversionSchema,
} from "./conversion-contract.ts";
export type {
  BusinessOutcomeKind,
  GoalDefinition,
  FunnelDefinition,
  ConversionConfig,
  ConversionTotals,
  GoalConversionRow,
  RevenueAmount,
  ServerConversion,
} from "./conversion-contract.ts";

export type {
  ConversionsReport,
  ConversionReportInput,
} from "./conversion-report.ts";
export type { FunnelReportInput, FunnelReportResult } from "./funnel-report.ts";

export {
  importSpecSchema,
  importBatchSchema,
  importedRowSchema,
  importedHistoryInputSchema,
} from "./import-contract.ts";
export type {
  ImportSpec,
  ImportBatchResult,
  ImportStatus,
  ImportBatchInput,
  ImportCursor,
  ImportedRow,
  ImportedHistoryInput,
  ImportedHistoryRow,
  ImportedHistoryResult,
} from "./import-contract.ts";
