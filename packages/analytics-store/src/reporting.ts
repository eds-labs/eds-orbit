import { z } from "zod";
import {
  readFunnelResults,
  type FunnelReportInput,
  type FunnelReportResult,
} from "./funnel-report.ts";
import {
  readConversionTotals,
  type ConversionReportInput,
  type ConversionsReport,
} from "./conversion-report.ts";
import {
  conversionSelectionSchema,
  conversionV2,
  readConversionV2,
  type ConversionV2Breakdown,
} from "./conversion-report-v2.ts";
import type { PoolClient } from "pg";
import type { AnalyticsScope } from "./index.ts";
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(v + "T00:00:00Z");
    return Number.isFinite(+d) && d.toISOString().slice(0, 10) === v;
  }, "INVALID_CALENDAR_DATE");
export const reportDimensions = [
  "date",
  "page",
  "entry",
  "exit",
  "source",
  "searchEngine",
  "referrer",
  "social",
  "campaign",
  "device",
  "browser",
  "os",
  "event",
  "country",
  "region",
] as const;
export const analyticsMetricDefinitions = [
  "orbit-native-v1",
  "orbit-native-v2",
] as const;
export type AnalyticsMetricDefinition =
  (typeof analyticsMetricDefinitions)[number];
const businessPredicate = `payload @> '{"businessVersion":2}'::jsonb`;
const browserV2Predicate = `payload @> '{"source":"browser","observationVersion":2}'::jsonb`;

export const reportInputSchema = z
  .strictObject({
    startDate: date,
    endDate: date,
    timezone: z.string().max(100).optional(),
    dimension: z.enum(reportDimensions).default("date"),
    metricDefinition: z
      .enum(analyticsMetricDefinitions)
      .default("orbit-native-v1"),
    filters: z
      .strictObject({
        page: z.string().max(2048).optional(),
        source: z.string().max(100).optional(),
        referrer: z.string().max(2048).optional(),
        campaign: z.string().max(100).optional(),
        device: z.string().max(30).optional(),
        browser: z.string().max(30).optional(),
        os: z.string().max(30).optional(),
        event: z.string().max(100).optional(),
        country: z.string().max(100).optional(),
        region: z.string().max(100).optional(),
        searchEngine: z.string().max(100).optional(),
        social: z.string().max(100).optional(),
      })
      .default({}),
    comparison: z.enum(["previous", "year"]).optional(),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).max(10000).default(0),
  })
  .superRefine((v, c) => {
    const days = (+new Date(v.endDate) - +new Date(v.startDate)) / 86400000 + 1;
    if (days < 1 || days > 366)
      c.addIssue({ code: "custom", message: "ANALYTICS_DATE_RANGE_INVALID" });
    if (v.timezone) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: v.timezone });
      } catch {
        c.addIssue({ code: "custom", message: "ANALYTICS_TIMEZONE_INVALID" });
      }
    }
  });
export type AnalyticsReportInput = z.input<typeof reportInputSchema>;
export type AnalyticsMetrics = {
  pageviews: number;
  events: number;
  sessions: number | null;
  visitors: number | null;
  identifiedSessions: number;
  identifiedVisitors: number;
  averageDurationSeconds: number | null;
  bounceRate: number | null;
  pageviewsPerSession?: number | null;
  sessionsWithPageviews?: number | null;
  eventOnlySessions?: number | null;
  averageLastPageDwellSeconds?: null;
  conversions: number | null;
  conversionRate?: number | null;
  convertedSessions?: number;
};
export type AnalyticsReportRow = {
  conversions?: number | null;
  key: string;
  label: string;
  pageviews: number;
  events: number;
  sessions: number | null;
  visitors: number | null;
};
export type AnalyticsReportResult = {
  metrics: AnalyticsMetrics;
  rows: AnalyticsReportRow[];
  totalRows: number;
  source: "orbit-native";
  metricDefinition: AnalyticsMetricDefinition;
  dataThrough: string | null;
  period: {
    start: string;
    end: string;
    timezone: string;
    startDate?: string;
    endDate?: string;
  };
  quality: {
    status: "empty" | "partial" | "observed";
    reasons: string[];
    missingDays: string[];
    coverage: {
      sessionIdentifiedEvents: number;
      visitorIdentifiedEvents: number;
      totalEvents: number;
      countryIdentifiedEvents: number;
      regionIdentifiedEvents: number;
    };
  };
  comparison?: {
    startDate: string;
    endDate: string;
    metrics: AnalyticsMetrics;
    quality: AnalyticsReportResult["quality"];
    dataThrough: string | null;
    conversionBreakdown?: ConversionV2Breakdown;
  };
};
type Scoped = <T>(
  scope: AnalyticsScope,
  work: (c: PoolClient) => Promise<T>,
) => Promise<T>;
const values = (s: AnalyticsScope) => [s.workspaceId, s.projectId, s.siteId];
const number = (v: unknown) => Number(v ?? 0);
const iso = (v: unknown) => (v ? new Date(String(v)).toISOString() : null);
function priorYear(value: string) {
  const d = new Date(value + "T00:00:00Z");
  const month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  if (d.getUTCMonth() !== month) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}
export function comparisonPeriod(
  input: Pick<AnalyticsReportInput, "startDate" | "endDate" | "comparison">,
) {
  if (input.comparison === "year")
    return {
      startDate: priorYear(input.startDate),
      endDate: priorYear(input.endDate),
    };
  const days =
    (+new Date(input.endDate) - +new Date(input.startDate)) / 86400000 + 1;
  return {
    startDate: new Date(+new Date(input.startDate) - days * 86400000)
      .toISOString()
      .slice(0, 10),
    endDate: new Date(+new Date(input.startDate) - 86400000)
      .toISOString()
      .slice(0, 10),
  };
}

// First-observed session acquisition is reused across its events; cookieless events retain event attribution.
export function reportCte(
  filters: Record<string, string | undefined>,
  params: unknown[],
  browserV2 = false,
) {
  const predicates: string[] = [];
  const fields: Record<string, string> = {
    page: "payload->>'url'",
    source: "source",
    referrer: "coalesce(acquisition->>'referrer','')",
    campaign: "coalesce(acquisition#>>'{campaign,name}','')",
    device: "coalesce(payload#>>'{device,kind}','unknown')",
    browser: "coalesce(payload#>>'{device,browser}','unknown')",
    os: "coalesce(payload#>>'{device,os}','unknown')",
    event: "coalesce(payload->>'name','')",
    country:
      "CASE WHEN payload->>'source'='server' AND payload#>>'{geography,source}'='server' THEN coalesce(payload#>>'{geography,country}','unknown') ELSE 'unknown' END",
    region:
      "CASE WHEN payload->>'source'='server' AND payload#>>'{geography,source}'='server' THEN coalesce(payload#>>'{geography,region}','unknown') ELSE 'unknown' END",
    searchEngine: "search_engine",
    social: "social_network",
  };
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined) {
      params.push(value);
      predicates.push(`${fields[key]}=$${params.length}`);
    }
  }
  const scopedEvents = browserV2
    ? ` AND ${browserV2Predicate}`
    : ` AND NOT (${businessPredicate})`;
  // Under FORCE RLS the planner may use only the site prefix of the JSON expression
  // index. Build the selected-ID set once so retained events are scanned at most once.
  const relatedEvents = browserV2
    ? `SELECT e.* FROM analytics.events e
        WHERE e.payload ? 'sessionId' AND e.${browserV2Predicate}
          AND (SELECT jsonb_object_agg(sid, true) FROM ids) ? (e.payload->>'sessionId')`
    : `SELECT e.* FROM analytics.events e JOIN ids ON e.payload->>'sessionId'=ids.sid WHERE NOT (e.${businessPredicate})`;
  const sequence = browserV2 ? " (payload->>'sessionSequence')::bigint," : "";
  const reverseSequence = browserV2
    ? " (payload->>'sessionSequence')::bigint DESC,"
    : "";
  const conflictingIdentity = browserV2
    ? ", count(DISTINCT payload->>'visitorId')<>1 OR count(*) FILTER(WHERE payload ? 'visitorId')<>count(*) identity_conflict"
    : "";
  const validatedIdentities = browserV2
    ? `, coalesce(s.identity_conflict,false) identity_conflict,
      CASE WHEN NOT s.identity_conflict THEN w.payload->>'sessionId' END report_session_id,
      CASE WHEN NOT s.identity_conflict THEN w.payload->>'visitorId' END report_visitor_id`
    : "";
  const identityJoin = browserV2
    ? " LEFT JOIN session_stats s ON w.payload->>'sessionId'=s.sid"
    : "";
  const useSessionSource = browserV2 ? " AND NOT s.identity_conflict" : "";
  return `WITH window_events AS MATERIALIZED (SELECT * FROM analytics.events WHERE occurred_at>=$1 AND occurred_at<$2 AND $3::text IS NOT NULL${scopedEvents}),
 ids AS (SELECT DISTINCT payload->>'sessionId' sid FROM window_events WHERE payload ? 'sessionId'),
 session_events AS MATERIALIZED (${relatedEvents}),
 firsts AS (SELECT DISTINCT ON (payload->>'sessionId') payload->>'sessionId' sid,payload first_payload,occurred_at first_at FROM session_events ORDER BY payload->>'sessionId',occurred_at,${sequence}event_id),
 lasts AS (SELECT DISTINCT ON (payload->>'sessionId') payload->>'sessionId' sid,payload last_payload,occurred_at last_at FROM session_events ORDER BY payload->>'sessionId',occurred_at DESC,${reverseSequence}event_id DESC),
 page_firsts AS (SELECT DISTINCT ON (payload->>'sessionId') payload->>'sessionId' sid,payload first_payload,occurred_at first_at FROM session_events WHERE payload->>'type'='pageview' ORDER BY payload->>'sessionId',occurred_at,${sequence}event_id),
 page_lasts AS (SELECT DISTINCT ON (payload->>'sessionId') payload->>'sessionId' sid,payload last_payload,occurred_at last_at FROM session_events WHERE payload->>'type'='pageview' ORDER BY payload->>'sessionId',occurred_at DESC,${reverseSequence}event_id DESC),
 session_stats AS (SELECT payload->>'sessionId' sid,min(occurred_at) first_at,max(occurred_at) last_at,count(*) event_count,count(*) FILTER(WHERE payload->>'type'='pageview') pageviews${conflictingIdentity} FROM session_events GROUP BY 1),
 attributed AS (SELECT w.*,coalesce(f.first_payload,w.payload) acquisition${validatedIdentities} FROM window_events w${identityJoin} LEFT JOIN firsts f ON w.payload->>'sessionId'=f.sid${useSessionSource}),
 classified AS (SELECT a.*,analytics.acquisition_source(acquisition) source,analytics.search_engine(acquisition) search_engine,analytics.social_network(acquisition) social_network FROM attributed a),
 filtered AS MATERIALIZED (SELECT * FROM classified ${predicates.length ? "WHERE " + predicates.join(" AND ") : ""})`;
}
function metricsFrom(
  r: Record<string, unknown>,
  browserV2: boolean,
): AnalyticsMetrics {
  const all = number(r.total),
    sessionIdentified = number(r.session_identified),
    visitorIdentified = number(r.visitor_identified);
  const sessions =
    all > 0 && sessionIdentified === all ? number(r.sessions) : null;
  return {
    pageviews: number(r.pageviews),
    events: number(r.custom_events),
    sessions,
    visitors: all > 0 && visitorIdentified === all ? number(r.visitors) : null,
    identifiedSessions: number(r.sessions),
    identifiedVisitors: number(r.visitors),
    averageDurationSeconds:
      all > 0 && sessionIdentified === all && r.duration !== null
        ? number(r.duration)
        : null,
    bounceRate:
      all > 0 && sessionIdentified === all && r.bounce !== null
        ? number(r.bounce)
        : null,
    ...(browserV2
      ? {
          pageviewsPerSession: sessions ? number(r.pageviews) / sessions : null,
          sessionsWithPageviews:
            sessions === null ? null : number(r.sessions_with_pageviews),
          eventOnlySessions:
            sessions === null ? null : number(r.event_only_sessions),
          averageLastPageDwellSeconds: null,
        }
      : {}),
    conversions: null,
  };
}
const dimensions: Record<string, string> = {
  date: "to_char(occurred_at AT TIME ZONE $3,'YYYY-MM-DD')",
  page: "payload->>'url'",
  source: "source",
  searchEngine: "search_engine",
  referrer: "coalesce(acquisition->>'referrer','direct')",
  social: "social_network",
  campaign: "coalesce(acquisition#>>'{campaign,name}','unassigned')",
  device: "coalesce(payload#>>'{device,kind}','unknown')",
  browser: "coalesce(payload#>>'{device,browser}','unknown')",
  os: "coalesce(payload#>>'{device,os}','unknown')",
  event:
    "CASE WHEN payload->>'type'='outbound' THEN 'outbound:'||coalesce(payload->>'name','unknown') ELSE coalesce(payload->>'name','unnamed') END",
  country:
    "CASE WHEN payload->>'source'='server' AND payload#>>'{geography,source}'='server' THEN coalesce(payload#>>'{geography,country}','unknown') ELSE 'unknown' END",
  region:
    "CASE WHEN payload->>'source'='server' AND payload#>>'{geography,source}'='server' THEN coalesce(payload#>>'{geography,region}','unknown') ELSE 'unknown' END",
};

export function analyticsReporting(scoped: Scoped) {
  async function query(
    c: PoolClient,
    input: z.output<typeof reportInputSchema>,
    range?: { start: Date; end: Date },
    selection: { goalId?: string; goalRevision?: number } = {},
  ): Promise<AnalyticsReportResult> {
    const site = (await c.query("SELECT * FROM analytics.sites")).rows[0];
    if (!site) throw new Error("ANALYTICS_SITE_NOT_FOUND");
    const timezone = range ? "UTC" : (input.timezone ?? site.timezone);
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      throw new Error("ANALYTICS_TIMEZONE_INVALID");
    }
    const dates =
      range ??
      (
        await c.query(
          "SELECT ($1::date::timestamp AT TIME ZONE $3) start,(($2::date+1)::timestamp AT TIME ZONE $3) AS end",
          [input.startDate, input.endDate, timezone],
        )
      ).rows[0];
    const params: unknown[] = [dates.start, dates.end, timezone];
    const browserV2 = input.metricDefinition === "orbit-native-v2";
    const cte = reportCte(input.filters, params, browserV2);
    const sessionId = browserV2 ? "report_session_id" : "payload->>'sessionId'";
    const visitorId = browserV2 ? "report_visitor_id" : "payload->>'visitorId'";
    const sessionPresent = browserV2
      ? "report_session_id IS NOT NULL"
      : "payload ? 'sessionId'";
    const visitorPresent = browserV2
      ? "report_visitor_id IS NOT NULL"
      : "payload ? 'visitorId'";
    const identityCounts = `count(*) FILTER(WHERE ${sessionPresent}) session_identified,count(*) FILTER(WHERE ${visitorPresent}) visitor_identified,count(DISTINCT ${sessionId}) sessions,count(DISTINCT ${visitorId}) visitors`;
    const sessionCohort = `s.sid IN (SELECT ${sessionId} FROM filtered)`;
    const totalsCte = browserV2
      ? `${cte}, cohort_stats AS MATERIALIZED (
           SELECT s.* FROM session_stats s WHERE (
             SELECT jsonb_object_agg(report_session_id, true)
             FROM filtered WHERE report_session_id IS NOT NULL
           ) ? s.sid
         )`
      : cte;
    const scopedStats = browserV2
      ? "FROM cohort_stats s WHERE true"
      : `FROM session_stats s WHERE ${sessionCohort}`;
    const browserTotals = browserV2
      ? `, count(*) FILTER(WHERE identity_conflict) conflicts,
           (SELECT count(*) FROM cohort_stats WHERE pageviews>0) sessions_with_pageviews,
           (SELECT count(*) FROM cohort_stats WHERE pageviews=0) event_only_sessions`
      : "";
    const totals = (
      await c.query(
        `${totalsCte} SELECT count(*) total,count(*) FILTER(WHERE payload->>'type'='pageview') pageviews,count(*) FILTER(WHERE payload->>'type' IN ('event','outbound')) custom_events,${identityCounts},max(received_at) data_through,count(*) FILTER(WHERE payload->>'source'='server' AND payload#>>'{geography,source}'='server' AND payload#>>'{geography,country}' IS NOT NULL) country_identified,count(*) FILTER(WHERE payload->>'source'='server' AND payload#>>'{geography,source}'='server' AND payload#>>'{geography,region}' IS NOT NULL) region_identified,
  (SELECT avg(extract(epoch FROM s.last_at-s.first_at)) ${scopedStats}) duration,
  (SELECT avg((s.event_count=1 AND s.pageviews=1)::integer)::double precision ${scopedStats} AND s.pageviews>0) bounce${browserTotals} FROM filtered`,
        params,
      )
    ).rows[0];
    let rows: AnalyticsReportRow[] = [];
    let totalRows = 0;
    const geo = ["country", "region"].includes(input.dimension);
    const geoKnown = number(
      input.dimension === "country"
        ? totals.country_identified
        : totals.region_identified,
    );
    if (!geo || geoKnown > 0) {
      let groups: string;
      if (["entry", "exit"].includes(input.dimension)) {
        const entry = input.dimension === "entry";
        const table = entry ? "page_firsts" : "page_lasts";
        const payload = entry ? "first_payload" : "last_payload";
        const at = entry ? "first_at" : "last_at";
        groups = `SELECT endpoints.*,coalesce(p.pageviews,0)::bigint pageviews FROM (SELECT f.${payload}->>'url' key,count(*)::bigint total,0::bigint custom_events,count(*)::bigint session_identified,count(*) FILTER(WHERE f.${payload} ? 'visitorId') visitor_identified,count(*)::bigint sessions,count(DISTINCT f.${payload}->>'visitorId') visitors FROM ${table} f WHERE f.${at}>=$1 AND f.${at}<$2 AND f.sid IN (SELECT ${sessionId} FROM filtered) GROUP BY 1) endpoints LEFT JOIN (SELECT payload->>'url' key,count(*) pageviews FROM filtered WHERE payload->>'type'='pageview' GROUP BY 1) p USING(key)`;
      } else {
        const extra =
          input.dimension === "event"
            ? "WHERE payload->>'type' IN ('event','outbound')"
            : input.dimension === "searchEngine"
              ? "WHERE search_engine<>'unknown'"
              : input.dimension === "social"
                ? "WHERE social_network<>'unknown'"
                : "";
        groups = `SELECT ${dimensions[input.dimension]} key,count(*) total,count(*) FILTER(WHERE payload->>'type'='pageview') pageviews,count(*) FILTER(WHERE payload->>'type' IN ('event','outbound')) custom_events,${identityCounts} FROM filtered ${extra} GROUP BY 1`;
      }
      const result = await c.query(
        `${cte},groups AS (${groups}) SELECT *,count(*) OVER() total_rows FROM groups ORDER BY ${input.dimension === "date" ? "key ASC" : "pageviews DESC,total DESC,key ASC"} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, input.limit, input.offset],
      );
      rows = result.rows.map((r) => ({
        key: r.key ?? "unknown",
        label: r.key ?? "unknown",
        pageviews: number(r.pageviews),
        events: number(r.custom_events),
        sessions:
          number(r.total) === number(r.session_identified)
            ? number(r.sessions)
            : null,
        visitors:
          number(r.total) === number(r.visitor_identified)
            ? number(r.visitors)
            : null,
      }));
      totalRows = result.rows[0]
        ? number(result.rows[0].total_rows)
        : number(
            (
              await c.query(
                `${cte},groups AS (${groups}) SELECT count(*) n FROM groups`,
                params,
              )
            ).rows[0].n,
          );
    }
    const quality = (await c.query("SELECT * FROM analytics.report_quality()"))
      .rows[0];
    const observed = (
      await c.query(
        `SELECT DISTINCT to_char(occurred_at AT TIME ZONE $3,'YYYY-MM-DD') AS day_label${browserV2 ? `, (${browserV2Predicate}) AS browser_v2` : ""} FROM analytics.events WHERE occurred_at>=$1 AND occurred_at<$2 AND NOT (${businessPredicate})`,
        [dates.start, dates.end, timezone],
      )
    ).rows;
    const observedDays = new Set(
      observed
        .filter((r) => !browserV2 || r.browser_v2)
        .map((r) => r.day_label),
    );
    const missingDays: string[] = [];
    if (!range)
      for (
        let d = new Date(input.startDate + "T00:00:00Z");
        d <= new Date(input.endDate + "T00:00:00Z");
        d.setUTCDate(d.getUTCDate() + 1)
      ) {
        const day = d.toISOString().slice(0, 10);
        if (!observedDays.has(day)) missingDays.push(day);
      }
    const reasons = ["OBSERVATION_COVERAGE_UNKNOWN"];
    if (browserV2 && observed.some((r) => !r.browser_v2))
      reasons.push("LEGACY_OBSERVATIONS_EXCLUDED");
    if (number(totals.conflicts)) reasons.push("SESSION_IDENTITY_CONFLICT");
    if (number(totals.total) === 0) reasons.push("NO_OBSERVATIONS");
    if (number(totals.session_identified) < number(totals.total))
      reasons.push("SESSION_IDENTIFIERS_INCOMPLETE");
    if (number(totals.visitor_identified) < number(totals.total))
      reasons.push("VISITOR_IDENTIFIERS_INCOMPLETE");
    if (number(quality.pending)) reasons.push("PENDING_EVENTS");
    if (number(quality.derivedPending)) reasons.push("AGGREGATES_PENDING");
    if (number(quality.quarantined)) reasons.push("QUARANTINED_EVENTS");
    if (+new Date(site.valid_until) < Date.now())
      reasons.push("CONFIGURATION_STALE");
    if (!site.enabled || site.suspended) reasons.push("TRACKING_DISABLED");
    if (+new Date(dates.start) < Date.now() - site.retention_days * 86400000)
      reasons.push("RETENTION_LIMIT");
    if (+new Date(dates.end) > Date.now()) reasons.push("OPEN_PERIOD");
    if (geo) {
      if (geoKnown === 0) reasons.push("GEOGRAPHY_UNAVAILABLE");
      else if (geoKnown < number(totals.total))
        reasons.push("GEOGRAPHY_PARTIAL");
    }
    const result: AnalyticsReportResult = {
      metrics: metricsFrom(totals, browserV2),
      rows,
      totalRows,
      source: "orbit-native",
      metricDefinition: input.metricDefinition,
      dataThrough: iso(totals.data_through),
      period: {
        start: new Date(dates.start).toISOString(),
        end: new Date(dates.end).toISOString(),
        timezone,
        ...(!range && { startDate: input.startDate, endDate: input.endDate }),
      },
      quality: {
        status:
          number(totals.total) === 0
            ? "empty"
            : reasons.some(
                  (r) =>
                    [
                      "PENDING_EVENTS",
                      "AGGREGATES_PENDING",
                      "QUARANTINED_EVENTS",
                      "RETENTION_LIMIT",
                      "TRACKING_DISABLED",
                      "CONFIGURATION_STALE",
                    ].includes(r) ||
                    (browserV2 &&
                      [
                        "SESSION_IDENTIFIERS_INCOMPLETE",
                        "VISITOR_IDENTIFIERS_INCOMPLETE",
                        "SESSION_IDENTITY_CONFLICT",
                      ].includes(r)),
                )
              ? "partial"
              : "observed",
        reasons,
        missingDays,
        coverage: {
          sessionIdentifiedEvents: number(totals.session_identified),
          visitorIdentifiedEvents: number(totals.visitor_identified),
          totalEvents: number(totals.total),
          countryIdentifiedEvents: number(totals.country_identified),
          regionIdentifiedEvents: number(totals.region_identified),
        },
      },
    };
    if (browserV2) return result;
    const conversions = await readConversionTotals(
      c,
      cte,
      params,
      result,
      selection,
    );
    result.metrics.conversions = conversions.totals.conversions;
    result.metrics.conversionRate = conversions.totals.conversionRate;
    result.metrics.convertedSessions = conversions.totals.convertedSessions;
    if (!conversions.available)
      result.quality.reasons.push("GOALS_NOT_CONFIGURED_FOR_PERIOD");
    if (conversions.totals.unvaluedConversions)
      result.quality.reasons.push("CONVERSION_VALUE_PARTIAL");
    if (conversions.totals.currencyMismatchConversions)
      result.quality.reasons.push("CONVERSION_CURRENCY_MISMATCH");
    if (conversions.pending) {
      result.quality.reasons.push("CONVERSIONS_PENDING");
      if (result.quality.status !== "empty") result.quality.status = "partial";
    }
    // Row conversion counts use the same event-filter cohort and dimension key.
    let dimension = dimensions[input.dimension];
    if (input.dimension === "source") dimension = "f.source";
    if (input.dimension === "entry")
      dimension =
        "(SELECT first_payload->>'url' FROM page_firsts s WHERE s.sid=payload->>'sessionId')";
    if (input.dimension === "exit")
      dimension =
        "(SELECT last_payload->>'url' FROM page_lasts s WHERE s.sid=payload->>'sessionId')";
    if (dimension && result.rows.length) {
      const grouping = dimension
        .replaceAll(/(?<![a-z_])payload/g, "f.payload")
        .replaceAll(/(?<![a-z_])acquisition/g, "f.acquisition")
        .replaceAll(/(?<![a-z_])occurred_at/g, "f.occurred_at");
      const groupParams = [...params];
      let goalFilter = "";
      if (selection.goalId) {
        groupParams.push(selection.goalId);
        goalFilter += ` AND cf.goal_id=$${groupParams.length}::uuid`;
      }
      if (selection.goalRevision !== undefined) {
        groupParams.push(selection.goalRevision);
        goalFilter += ` AND cf.goal_revision=$${groupParams.length}`;
      }
      const groups = (
        await c.query(
          `${cte} SELECT ${grouping} key,count(cf.event_id) conversions FROM filtered f JOIN analytics.conversion_facts cf ON cf.event_id=f.event_id WHERE cf.business_version IS NULL${goalFilter} GROUP BY 1`,
          groupParams,
        )
      ).rows;
      for (const row of result.rows)
        row.conversions =
          conversions.available && !conversions.pending
            ? Number(groups.find((g) => g.key === row.key)?.conversions ?? 0)
            : null;
    } else
      for (const row of result.rows)
        row.conversions =
          conversions.available && !conversions.pending ? 0 : null;
    return result;
  }
  return {
    async readFunnels(
      scope: AnalyticsScope,
      raw: FunnelReportInput,
    ): Promise<FunnelReportResult> {
      const { funnelId, ...rest } = raw;
      const id = z.uuid().optional().parse(funnelId);
      const input = reportInputSchema.parse(rest);
      if (input.metricDefinition !== "orbit-native-v1")
        throw new Error("CONVERSION_REPORT_METRIC_DEFINITION_UNSUPPORTED");
      return scoped(scope, async (c) => {
        const base = await query(c, input);
        const params: unknown[] = [
          base.period.start,
          base.period.end,
          base.period.timezone,
        ];
        const cte = reportCte(input.filters, params);
        return readFunnelResults(c, cte, params, base, id);
      });
    },
    async readConversions(
      scope: AnalyticsScope,
      raw: ConversionReportInput,
    ): Promise<ConversionsReport> {
      const {
        goalId,
        goalRevision,
        conversionDefinition,
        conversionClass,
        conversionSource,
        outcomeKind,
        ...rest
      } = raw;
      const selection = conversionSelectionSchema.parse({
        goalId,
        goalRevision,
        conversionDefinition,
        conversionClass,
        conversionSource,
        outcomeKind,
      });
      const input = reportInputSchema.parse(rest);
      if (selection.conversionDefinition === conversionV2) {
        return scoped(scope, async (c) => {
          async function run(period: typeof input): Promise<ConversionsReport> {
            const browser = {
              ...period,
              metricDefinition: "orbit-native-v2" as const,
            };
            return readConversionV2(
              c,
              await query(c, browser),
              browser,
              selection,
            );
          }
          const report = await run(input);
          if (input.comparison) {
            const period = comparisonPeriod(input);
            const previous = await run({
              ...input,
              ...period,
              comparison: undefined,
            });
            report.comparison = {
              ...period,
              metrics: previous.metrics,
              dataThrough: previous.dataThrough,
              quality: previous.quality,
              conversionBreakdown: previous.conversionBreakdown,
            };
          }
          return report;
        });
      }
      if (input.metricDefinition !== "orbit-native-v1")
        throw new Error("CONVERSION_REPORT_METRIC_DEFINITION_UNSUPPORTED");
      return scoped(scope, async (c) => {
        const base = await query(c, input, undefined, selection);
        const params: unknown[] = [
          base.period.start,
          base.period.end,
          base.period.timezone,
        ];
        const cte = reportCte(input.filters, params);
        const r = await readConversionTotals(c, cte, params, base, selection);
        base.quality.reasons = base.quality.reasons.filter(
          (x) =>
            ![
              "CONVERSION_VALUE_PARTIAL",
              "CONVERSION_CURRENCY_MISMATCH",
            ].includes(x),
        );
        if (r.totals.unvaluedConversions)
          base.quality.reasons.push("CONVERSION_VALUE_PARTIAL");
        if (r.totals.currencyMismatchConversions)
          base.quality.reasons.push("CONVERSION_CURRENCY_MISMATCH");
        base.metrics.conversions = r.totals.conversions;
        base.metrics.convertedSessions = r.totals.convertedSessions;
        base.metrics.conversionRate = r.totals.conversionRate;
        if (
          !r.available &&
          !base.quality.reasons.includes("GOALS_NOT_CONFIGURED_FOR_PERIOD")
        )
          base.quality.reasons.push("GOALS_NOT_CONFIGURED_FOR_PERIOD");
        return { ...base, totals: r.totals, goals: r.goals };
      });
    },
    async readGoals(scope: AnalyticsScope) {
      return scoped(scope, async (c) => {
        const site = (
          await c.query(
            "SELECT conversion_config,config_version,valid_until FROM analytics.sites",
          )
        ).rows[0];
        if (!site) throw new Error("ANALYTICS_SITE_NOT_FOUND");
        return {
          ...site.conversion_config,
          source: "orbit-native" as const,
          metricDefinition: "orbit-native-v1",
          dataThrough: null,
          quality: {
            status: "observed",
            reasons: [],
            configVersion: site.config_version,
            refreshDueAt: new Date(site.valid_until).toISOString(),
          },
        };
      });
    },
    async readReport(scope: AnalyticsScope, raw: AnalyticsReportInput) {
      const input = reportInputSchema.parse(raw);
      return scoped(scope, async (c) => {
        const result = await query(c, input);
        if (input.comparison) {
          const period = comparisonPeriod(input);
          const previous = await query(c, {
            ...input,
            ...period,
            comparison: undefined,
          });
          result.comparison = {
            ...period,
            metrics: previous.metrics,
            quality: previous.quality,
            dataThrough: previous.dataThrough,
          };
        }
        return result;
      });
    },
    async readRealtime(
      scope: AnalyticsScope,
      metricDefinition?: AnalyticsMetricDefinition,
    ) {
      const end = new Date();
      const start = new Date(+end - 5 * 60000);
      return scoped(scope, (c) =>
        query(
          c,
          reportInputSchema.parse({
            startDate: start.toISOString().slice(0, 10),
            endDate: end.toISOString().slice(0, 10),
            dimension: "page",
            metricDefinition,
          }),
          { start, end },
        ),
      );
    },
  };
}
