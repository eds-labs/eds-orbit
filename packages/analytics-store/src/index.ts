import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { z } from "zod";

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
const label = z
  .string()
  .max(100)
  .regex(/^[\p{L}\p{N} _:.-]+$/u);
export const sanitizedEventSchema = z.strictObject({
  id: z.uuid(),
  occurredAt: z.iso.datetime(),
  type: z.enum(["pageview", "event", "outbound"]),
  url: cleanUrl,
  referrer: cleanUrl.optional(),
  name: label.optional(),
  sessionId: z.uuid().optional(),
  visitorId: z.uuid().optional(),
  campaign: z
    .strictObject({
      source: label.optional(),
      medium: label.optional(),
      name: label.optional(),
    })
    .optional(),
});
export type SanitizedEvent = z.infer<typeof sanitizedEventSchema>;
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
  };
}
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
        const event = sanitizedEventSchema.parse(row.payload);
        if (event.id !== row.event_id)
          throw new InvalidEventIdentity("ANALYTICS_EVENT_ID_MISMATCH");
        const committed = await scoped(scope, async (c) => {
          const owned = await c.query(
            "SELECT event_id FROM analytics.inbox WHERE event_id=$1 AND lease_token=$2 FOR UPDATE",
            [event.id, token],
          );
          if (!owned.rowCount) return false;
          await c.query(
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
          await c.query(
            "DELETE FROM analytics.inbox WHERE event_id=$1 AND lease_token=$2",
            [event.id, token],
          );
          return true;
        });
        if (committed) processed++;
      } catch (error) {
        failed++;
        await scoped(scope, (c) =>
          c.query(
            `UPDATE analytics.inbox SET lease_until=NULL,lease_token=NULL,
          available_at=now()+make_interval(secs=>least(3600,power(2,least(attempts,11))::integer)),
          state=CASE WHEN $3 OR attempts>=10 THEN 'quarantined' ELSE 'pending' END
          WHERE event_id=$1 AND lease_token=$2`,
            [
              row.event_id,
              token,
              error instanceof z.ZodError ||
                error instanceof InvalidEventIdentity,
            ],
          ),
        );
      }
    }
    return { processed, failed };
  }
  return {
    scoped,
    async lookupSite(trackingId: string): Promise<AnalyticsSite | null> {
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(trackingId)) return null;
      const result = await pool.query(
        "SELECT * FROM analytics.lookup_site($1)",
        [trackingId],
      );
      return result.rows[0] ? siteFromRow(result.rows[0]) : null;
    },
    async enqueue(site: AnalyticsSite, raw: SanitizedEvent[]) {
      const events = batchSchema.parse(raw);
      const now = Date.now();
      for (const event of events) {
        const at = Date.parse(event.occurredAt);
        if (at < now - 7 * 86400000 || at > now + 5 * 60000)
          throw new Error("ANALYTICS_EVENT_TIME_INVALID");
      }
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
        let accepted = 0;
        for (const event of events) {
          const ledger = await c.query(
            `INSERT INTO analytics.dedupe(workspace_id,project_id,site_id,event_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING event_id`,
            [...scopeValues(scope), event.id],
          );
          if (!ledger.rowCount) continue;
          await c.query(
            `INSERT INTO analytics.inbox(workspace_id,project_id,site_id,event_id,payload) VALUES($1,$2,$3,$4,$5)`,
            [...scopeValues(scope), event.id, event],
          );
          accepted++;
        }
        return { accepted, duplicates: events.length - accepted };
      });
    },
    processBatch,
    async processPending(limit = 100) {
      const rows = await pool.query(
        "SELECT * FROM analytics.pending_scopes($1)",
        [limit],
      );
      let processed = 0,
        failed = 0;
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
      }
      return { processed, failed };
    },
    async retain(scope: AnalyticsScope) {
      return scoped(scope, async (c) => {
        const site = (
          await c.query("SELECT retention_days FROM analytics.sites")
        ).rows[0];
        if (!site) throw new Error("ANALYTICS_SITE_UNAVAILABLE");
        // Dedupe outlives the accepted 7-day replay horizon, including short-retention sites.
        const days = Math.max(8, site.retention_days);
        await c.query(
          "DELETE FROM analytics.events WHERE received_at<now()-make_interval(days=>$1)",
          [site.retention_days],
        );
        await c.query(
          "DELETE FROM analytics.inbox WHERE received_at<now()-make_interval(days=>$1)",
          [site.retention_days],
        );
        await c.query(
          "DELETE FROM analytics.dedupe WHERE received_at<now()-make_interval(days=>$1) AND NOT EXISTS(SELECT 1 FROM analytics.inbox i WHERE i.event_id=dedupe.event_id)",
          [days],
        );
      });
    },
    async health() {
      try {
        const r = await pool.query(
          "SELECT to_regclass('analytics.inbox') IS NOT NULL AND to_regclass('analytics.events') IS NOT NULL AND has_schema_privilege(current_user,'analytics','USAGE') AND (has_function_privilege(current_user,'analytics.lookup_site(text)','EXECUTE') OR has_function_privilege(current_user,'analytics.pending_scopes(integer)','EXECUTE') OR has_table_privilege(current_user,'analytics.events','SELECT')) AS ready",
        );
        return r.rows[0]?.ready === true;
      } catch {
        return false;
      }
    },
    close: () => pool.end(),
  };
}
