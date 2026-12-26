import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { AnalyticsScope, SanitizedEvent } from "./index.ts";
import { materializeConversion } from "./conversion-materialization.ts";
import { reportInputSchema } from "./reporting.ts";
const ids = (s: AnalyticsScope) => [s.workspaceId, s.projectId, s.siteId];
async function lock(c: PoolClient, s: AnalyticsScope) {
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "analytics-derived:" + ids(s).join(":"),
  ]);
}
async function session(c: PoolClient, s: AnalyticsScope, id: string) {
  await c.query(
    `INSERT INTO analytics.sessions(workspace_id,project_id,site_id,session_id,visitor_id,started_at,last_seen_at,entry_url,exit_url,event_count,pageviews)
 SELECT $1,$2,$3,$4::uuid,(CASE WHEN count(DISTINCT payload->>'visitorId')=1 AND count(*) FILTER(WHERE payload ? 'visitorId')=count(*) THEN min(payload->>'visitorId') ELSE NULL END)::uuid,min(occurred_at),max(occurred_at),
 (array_agg(payload->>'url' ORDER BY occurred_at,(payload->>'sessionSequence')::bigint,event_id) FILTER(WHERE payload->>'type'='pageview'))[1],(array_agg(payload->>'url' ORDER BY occurred_at DESC,(payload->>'sessionSequence')::bigint DESC,event_id DESC) FILTER(WHERE payload->>'type'='pageview'))[1],count(*),count(*) FILTER(WHERE payload->>'type'='pageview')
 FROM analytics.events WHERE payload->>'sessionId'=$4::uuid::text HAVING count(*)>0
 ON CONFLICT(workspace_id,project_id,site_id,session_id) DO UPDATE SET visitor_id=excluded.visitor_id,started_at=excluded.started_at,last_seen_at=excluded.last_seen_at,entry_url=excluded.entry_url,exit_url=excluded.exit_url,event_count=excluded.event_count,pageviews=excluded.pageviews`,
    [...ids(s), id],
  );
}
async function visitor(c: PoolClient, s: AnalyticsScope, id: string) {
  await c.query(
    `INSERT INTO analytics.visitors(workspace_id,project_id,site_id,visitor_id,first_seen_at,last_seen_at) SELECT $1,$2,$3,$4::uuid,min(occurred_at),max(occurred_at) FROM analytics.events WHERE payload->>'visitorId'=$4::uuid::text HAVING count(*)>0 ON CONFLICT(workspace_id,project_id,site_id,visitor_id) DO UPDATE SET first_seen_at=excluded.first_seen_at,last_seen_at=excluded.last_seen_at`,
    [...ids(s), id],
  );
}
async function buckets(
  c: PoolClient,
  s: AnalyticsScope,
  start: Date,
  end: Date,
  timezone: string,
) {
  // UTC hour buckets remain unambiguous during DST folds. Day buckets use the site's timezone.
  for (const grain of ["hour", "day"]) {
    const bucketStart =
      grain === "hour"
        ? new Date(Math.floor(+start / 3600000) * 3600000)
        : start;
    const bucketEnd =
      grain === "hour" ? new Date(Math.ceil(+end / 3600000) * 3600000) : end;
    const expression =
      grain === "hour"
        ? "date_trunc('hour',occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'"
        : "date_trunc('day',occurred_at AT TIME ZONE $6) AT TIME ZONE $6";
    // Scoped deletion below uses the same canonical bucket start expression as insertion.
    await c.query(
      "DELETE FROM analytics.aggregates WHERE source='orbit-native' AND definition_version=1 AND dimension='all' AND granularity=$1 AND period_start>=$2 AND period_start<$3 AND timezone=$4",
      [grain, bucketStart, bucketEnd, grain === "hour" ? "UTC" : timezone],
    );
    await c.query(
      `INSERT INTO analytics.aggregates(workspace_id,project_id,site_id,period_start,granularity,dimension,dimension_value,source,definition_version,pageviews,events,sessions,unique_visitors,watermark,complete,timezone)
 SELECT $1,$2,$3,${expression},'${grain}','all','','orbit-native',1,count(*) FILTER(WHERE payload->>'type'='pageview'),count(*) FILTER(WHERE payload->>'type' IN ('event','outbound')),
 CASE WHEN count(*) FILTER(WHERE payload ? 'sessionId')=count(*) THEN count(DISTINCT payload->>'sessionId') ELSE NULL END,
 CASE WHEN count(*) FILTER(WHERE payload ? 'visitorId')=count(*) THEN count(DISTINCT payload->>'visitorId') ELSE NULL END,max(received_at),false,${grain === "hour" ? "'UTC'" : "$6"}
 FROM analytics.events WHERE occurred_at>=$4 AND occurred_at<$5 AND $6::text IS NOT NULL
 AND NOT (payload @> '{"businessVersion":2}'::jsonb) GROUP BY 4
 ON CONFLICT(workspace_id,project_id,site_id,period_start,granularity,dimension,dimension_value,source,definition_version,timezone) DO UPDATE SET pageviews=excluded.pageviews,events=excluded.events,sessions=excluded.sessions,unique_visitors=excluded.unique_visitors,watermark=excluded.watermark,complete=false`,
      [...ids(s), bucketStart, bucketEnd, timezone],
    );
  }
}
async function saveCampaign(
  c: PoolClient,
  s: AnalyticsScope,
  campaign: {
    source?: string | null;
    medium?: string | null;
    name?: string | null;
  },
  at: string | Date,
) {
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        campaign.source ?? null,
        campaign.medium ?? null,
        campaign.name ?? null,
      ]),
    )
    .digest("hex");
  await c.query(
    "INSERT INTO analytics.campaigns(workspace_id,project_id,site_id,campaign_id,source,medium,name,last_seen_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(workspace_id,project_id,site_id,campaign_id) DO UPDATE SET last_seen_at=greatest(campaigns.last_seen_at,excluded.last_seen_at)",
    [
      ...ids(s),
      key,
      campaign.source ?? null,
      campaign.medium ?? null,
      campaign.name ?? null,
      at,
    ],
  );
}
export async function stageDerived(
  c: PoolClient,
  s: AnalyticsScope,
  event: SanitizedEvent,
) {
  if (event.campaign)
    await saveCampaign(c, s, event.campaign, event.occurredAt);
  // Keep the UTC event instant, not a local date that a later timezone edit could invalidate.
  const tasks: [string, string][] = [["conversion", event.id]];
  if (event.businessVersion !== 2) tasks.push(["day", event.occurredAt]);
  if (event.sessionId) tasks.push(["session", event.sessionId]);
  if (event.visitorId) tasks.push(["visitor", event.visitorId]);
  for (const [kind, key] of tasks)
    await c.query(
      "INSERT INTO analytics.derived_dirty(workspace_id,project_id,site_id,event_id,kind,item_key) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
      [...ids(s), event.id, kind, key],
    );
}
export async function refreshDerived(
  c: PoolClient,
  s: AnalyticsScope,
  limit = 300,
) {
  await lock(c, s);
  const site = (await c.query("SELECT timezone FROM analytics.sites")).rows[0];
  const tasks = (
    await c.query(
      "SELECT event_id,kind,CASE WHEN kind='day' THEN to_char(item_key::timestamptz AT TIME ZONE $2,'YYYY-MM-DD') ELSE item_key END item_key FROM analytics.derived_dirty WHERE available_at<=now() ORDER BY dirty_at,event_id,kind LIMIT $1",
      [Math.min(1000, Math.max(1, limit)), site.timezone],
    )
  ).rows;
  if (!tasks.length) return { tasks: 0, unmappedBusinessConversions: 0 };
  const unique = new Map(tasks.map((t) => [t.kind + ":" + t.item_key, t]));
  const deferredConversions = new Set<string>();
  let unmappedBusinessConversions = 0;
  for (const t of unique.values()) {
    if (t.kind === "conversion") {
      const conversion = await materializeConversion(c, t.item_key);
      if (!conversion.complete) deferredConversions.add(t.item_key);
      if (conversion.unmapped) unmappedBusinessConversions++;
    } else if (t.kind === "session") await session(c, s, t.item_key);
    else if (t.kind === "visitor") await visitor(c, s, t.item_key);
    else {
      const day = (
        await c.query(
          "SELECT ($1::date::timestamp AT TIME ZONE $2) start,(($1::date+1)::timestamp AT TIME ZONE $2) AS end",
          [t.item_key, site.timezone],
        )
      ).rows[0];
      await buckets(c, s, day.start, day.end, site.timezone);
    }
  }
  if (deferredConversions.size)
    await c.query(
      "UPDATE analytics.derived_dirty SET available_at=now()+interval '10 seconds' WHERE kind='conversion' AND event_id=ANY($1::uuid[])",
      [[...deferredConversions]],
    );
  for (const kind of ["day", "session", "visitor", "conversion"])
    await c.query(
      "DELETE FROM analytics.derived_dirty WHERE kind=$1 AND event_id=ANY($2::uuid[])",
      [
        kind,
        tasks
          .filter(
            (t) =>
              t.kind === kind &&
              (kind !== "conversion" || !deferredConversions.has(t.item_key)),
          )
          .map((t) => t.event_id),
      ],
    );
  return {
    tasks: tasks.length - deferredConversions.size,
    unmappedBusinessConversions,
  };
}
export async function retryDerived(c: PoolClient) {
  const result = await c.query(
    "WITH due AS(SELECT event_id,kind FROM analytics.derived_dirty WHERE available_at<=now() ORDER BY dirty_at LIMIT 300) UPDATE analytics.derived_dirty d SET attempts=attempts+1,available_at=now()+make_interval(secs=>least(300,power(2,least(d.attempts+1,8))::integer)) FROM due WHERE d.event_id=due.event_id AND d.kind=due.kind",
  );
  return result.rowCount ?? 0;
}

export async function rebuildDerived(
  c: PoolClient,
  s: AnalyticsScope,
  startDate: string,
  endDate: string,
) {
  const input = reportInputSchema.parse({ startDate, endDate });
  await lock(c, s);
  const site = (await c.query("SELECT timezone FROM analytics.sites")).rows[0];
  if (!site) throw new Error("ANALYTICS_SITE_NOT_FOUND");
  const dates = (
    await c.query(
      "SELECT ($1::date::timestamp AT TIME ZONE $3) start,(($2::date+1)::timestamp AT TIME ZONE $3) AS end",
      [input.startDate, input.endDate, site.timezone],
    )
  ).rows[0];
  const identifiers = (
    await c.query(
      "SELECT DISTINCT payload->>'sessionId' session_id,payload->>'visitorId' visitor_id FROM analytics.events WHERE occurred_at>=$1 AND occurred_at<$2 LIMIT 10001",
      [dates.start, dates.end],
    )
  ).rows;
  if (identifiers.length > 10000)
    throw new Error("ANALYTICS_REBUILD_TOO_LARGE");
  for (const id of new Set(
    identifiers.map((r) => r.session_id).filter(Boolean),
  ))
    await session(c, s, String(id));
  for (const id of new Set(
    identifiers.map((r) => r.visitor_id).filter(Boolean),
  ))
    await visitor(c, s, String(id));
  const campaigns = (
    await c.query(
      "SELECT payload#>>'{campaign,source}' source,payload#>>'{campaign,medium}' medium,payload#>>'{campaign,name}' name,max(occurred_at) last_seen_at FROM analytics.events WHERE occurred_at>=$1 AND occurred_at<$2 AND payload ? 'campaign' GROUP BY 1,2,3 LIMIT 10001",
      [dates.start, dates.end],
    )
  ).rows;
  if (campaigns.length > 10000) throw new Error("ANALYTICS_REBUILD_TOO_LARGE");
  for (const campaign of campaigns)
    await saveCampaign(c, s, campaign, campaign.last_seen_at);
  await buckets(c, s, dates.start, dates.end, site.timezone);
  return { startDate, endDate, definitionVersion: "orbit-native-v1" };
}
