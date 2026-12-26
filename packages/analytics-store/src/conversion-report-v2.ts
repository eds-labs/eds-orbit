import { z } from "zod";
import type { PoolClient } from "pg";
import {
  businessOutcomeKinds,
  conversionClasses,
  conversionSources,
  conversionGoalCategories,
  conversionV2,
  type ConversionClass,
  type ConversionV2Counts,
  type ConversionV2Breakdown,
  type ExactConversionValue,
} from "../../module-contracts/src/analytics-conversions.ts";
export {
  conversionClasses,
  conversionSources,
  conversionV2,
  type ConversionV2Breakdown,
  type ConversionV2GoalFields,
} from "../../module-contracts/src/analytics-conversions.ts";
import type { GoalConversionRow } from "./conversion-contract.ts";
import type { ConversionsReport } from "./conversion-report.ts";
import { reportCte, type AnalyticsReportResult } from "./reporting.ts";

export const conversionFilters = {
  conversionDefinition: z.literal(conversionV2).optional(),
  conversionClass: z.enum(conversionClasses).optional(),
  conversionSource: z.enum(conversionSources).optional(),
  outcomeKind: z.enum(businessOutcomeKinds).optional(),
};
export const conversionSelectionSchema = z
  .strictObject({
    goalId: z.uuid().optional(),
    goalRevision: z.int().positive().optional(),
    ...conversionFilters,
  })
  .refine(
    (value) =>
      value.conversionDefinition ||
      !(value.conversionClass || value.conversionSource || value.outcomeKind),
    "CONVERSION_DEFINITION_REQUIRED",
  );
export type ConversionSelection = z.input<typeof conversionSelectionSchema>;
type ReportFilters = Parameters<typeof reportCte>[0];
type CountRow = {
  group_kind: string;
  group_key: string;
  facts: string;
  matches: string;
  linked: string;
  outside: string;
  unlinked: string;
  macro_sessions: string;
  micro_sessions: string;
  mismatch: string;
  data_through: Date | null;
};
type MoneyRow = {
  group_kind: string;
  group_key: string;
  outcome_kind: "payment_completed" | "order_completed";
  currency: string;
  currency_exponent: number;
  amount: string;
};
type DefinitionsRow = {
  goal_id: string;
  revision: number;
  name: string;
  category: GoalConversionRow["category"];
  classification: ConversionClass;
  outcome_kind?: (typeof businessOutcomeKinds)[number];
};

function exactCount(value: unknown) {
  const parsed = Number(value ?? 0);
  if (!Number.isSafeInteger(parsed) || parsed < 0)
    throw new Error("ANALYTICS_AMOUNT_RANGE_EXCEEDED");
  return parsed;
}

const filterColumns: Record<string, string> = {
  page: "page_url",
  source: "acquisition_source",
  referrer: "coalesce(session_acquisition->>'referrer','')",
  campaign: "coalesce(session_acquisition#>>'{campaign,name}','')",
  device: "coalesce(payload#>>'{device,kind}','unknown')",
  browser: "coalesce(payload#>>'{device,browser}','unknown')",
  os: "coalesce(payload#>>'{device,os}','unknown')",
  event: "coalesce(payload->>'name','')",
  country: "country",
  region: "region",
  searchEngine: "analytics.search_engine(session_acquisition)",
  social: "analytics.social_network(session_acquisition)",
};
const dimensionColumns: Record<string, string> = {
  date: "to_char(occurred_at AT TIME ZONE $3,'YYYY-MM-DD')",
  page: "page_url",
  entry: "entry_url",
  exit: "exit_url",
  source: "acquisition_source",
  searchEngine: filterColumns.searchEngine,
  referrer: "coalesce(session_acquisition->>'referrer','direct')",
  social: filterColumns.social,
  campaign: "coalesce(session_acquisition#>>'{campaign,name}','unassigned')",
  country: filterColumns.country,
  region: filterColumns.region,
  browser: filterColumns.browser,
  device: filterColumns.device,
  os: filterColumns.os,
  event: "coalesce(payload->>'name','unnamed')",
};

export async function readConversionV2(
  c: PoolClient,
  base: AnalyticsReportResult,
  input: {
    filters: ReportFilters;
    dimension: string;
    limit: number;
    offset: number;
  },
  selection: ConversionSelection,
): Promise<ConversionsReport> {
  const params: unknown[] = [
    base.period.start,
    base.period.end,
    base.period.timezone,
  ];
  const cohort = reportCte(input.filters, params, true);
  const bind = (value: string | number) => `$${params.push(value)}`;
  const chosen: string[] = [];
  const catalogSelection: string[] = [];
  if (selection.goalId) {
    const p = bind(selection.goalId);
    chosen.push(`f.goal_id=${p}::uuid`);
    catalogSelection.push(`d.goal_id=${p}::uuid`);
  }
  if (selection.goalRevision !== undefined) {
    const p = bind(selection.goalRevision);
    chosen.push(`f.goal_revision=${p}::integer`);
    catalogSelection.push(`d.revision=${p}::integer`);
  }
  if (selection.conversionClass) {
    const p = bind(selection.conversionClass);
    chosen.push(
      `coalesce(f.definition_snapshot->>'classification','legacy')=${p}`,
    );
    catalogSelection.push(
      `coalesce(d.definition->>'classification','legacy')=${p}`,
    );
  }
  if (selection.outcomeKind) {
    const p = bind(selection.outcomeKind);
    chosen.push(`f.outcome_kind=${p}`);
    catalogSelection.push(
      `d.definition->>'kind'='business' AND d.definition->>'match'=${p}`,
    );
  }
  if (selection.conversionSource) {
    chosen.push(`provenance=${bind(selection.conversionSource)}`);
    switch (selection.conversionSource) {
      case "server_confirmed":
        catalogSelection.push("d.definition->>'kind'='business'");
        break;
      case "server_observed":
        catalogSelection.push("d.definition->>'kind'<>'business'");
        break;
      case "browser_observed":
        catalogSelection.push(
          "NOT coalesce((d.definition->>'requireServer')::boolean,false)",
        );
        break;
    }
  }
  const filters = Object.entries(input.filters).flatMap(([key, value]) =>
    value !== undefined ? [`${filterColumns[key]}=${bind(value)}`] : [],
  );
  // Macro proof comes from the immutable server fact. A matched AP01 browser
  // session supplies acquisition and cohort membership, never a request label.
  const sql = `${cohort},
    eligible AS MATERIALIZED (
      SELECT report_session_id sid, bool_or(payload @> '{"conversionEligible":true}') macro
      FROM filtered WHERE report_session_id IS NOT NULL GROUP BY report_session_id
    ),
    candidate_facts AS MATERIALIZED (
      SELECT f.*, e.payload,
        coalesce(f.definition_snapshot->>'classification','legacy') classification,
        CASE WHEN f.business_version=2 AND f.source='server' THEN 'server_confirmed'
          WHEN f.source='server' THEN 'server_observed' ELSE 'browser_observed' END provenance
      FROM analytics.conversion_facts f JOIN analytics.events e USING(event_id)
      WHERE f.occurred_at>=$1 AND f.occurred_at<$2
      ${chosen
        .filter((condition) => !condition.startsWith("provenance="))
        .map((condition) => ` AND ${condition}`)
        .join("")}
    ),
    fact_sessions AS (SELECT jsonb_object_agg(sid, true) keys FROM (
      SELECT DISTINCT session_id::text sid FROM candidate_facts WHERE session_id IS NOT NULL
    ) ids),
    linked_browser AS MATERIALIZED (
      SELECT e.payload, e.occurred_at, e.event_id, e.payload->>'sessionId' sid
      FROM analytics.events e CROSS JOIN fact_sessions s
      WHERE e.payload ? 'sessionId' AND e.payload @> '{"source":"browser","observationVersion":2}'
        AND s.keys ? (e.payload->>'sessionId')
    ),
    linked_identity AS (
      SELECT sid,min(payload->>'visitorId') vid FROM linked_browser GROUP BY sid
      HAVING count(DISTINCT payload->>'visitorId')=1 AND bool_and(payload ? 'visitorId')
    ),
    linked_firsts AS (
      SELECT DISTINCT ON(sid) sid,payload FROM linked_browser
      ORDER BY sid,occurred_at,(payload->>'sessionSequence')::bigint,event_id
    ),
    linked_entry AS (
      SELECT DISTINCT ON(sid) sid,payload->>'url' url FROM linked_browser WHERE payload->>'type'='pageview'
      ORDER BY sid,occurred_at,(payload->>'sessionSequence')::bigint,event_id
    ),
    linked_exit AS (
      SELECT DISTINCT ON(sid) sid,payload->>'url' url FROM linked_browser WHERE payload->>'type'='pageview'
      ORDER BY sid,occurred_at DESC,(payload->>'sessionSequence')::bigint DESC,event_id DESC
    ),
    attributed_facts AS (
      SELECT f.*, i.sid linked_sid, coalesce(a.payload, CASE WHEN f.provenance<>'server_confirmed' THEN f.payload END, '{}'::jsonb) session_acquisition,
        p.url entry_url,x.url exit_url,
        CASE WHEN f.provenance='server_confirmed' THEN p.url ELSE f.payload->>'url' END page_url,
        CASE WHEN f.source='server' AND f.payload#>>'{geography,source}'='server' THEN coalesce(f.payload#>>'{geography,country}','unknown') ELSE 'unknown' END country,
        CASE WHEN f.source='server' AND f.payload#>>'{geography,source}'='server' THEN coalesce(f.payload#>>'{geography,region}','unknown') ELSE 'unknown' END region,
        t.sid micro_cohort_sid,CASE WHEN t.macro THEN t.sid END macro_cohort_sid
      FROM candidate_facts f
      LEFT JOIN linked_identity i ON i.sid=f.session_id::text AND i.vid=f.visitor_id::text
      LEFT JOIN linked_firsts a ON a.sid=i.sid
      LEFT JOIN linked_entry p ON p.sid=i.sid
      LEFT JOIN linked_exit x ON x.sid=i.sid
      LEFT JOIN eligible t ON t.sid=i.sid
    ), classified_facts AS (
      SELECT f.*, CASE WHEN provenance='server_confirmed' AND linked_sid IS NULL
        THEN 'unassigned' ELSE analytics.acquisition_source(session_acquisition) END acquisition_source
      FROM attributed_facts f
    ), matched AS MATERIALIZED (
      SELECT f.* FROM classified_facts f WHERE true
      ${[...chosen.filter((condition) => condition.startsWith("provenance=")), ...filters].map((condition) => ` AND ${condition}`).join("")}
    ), slices AS MATERIALIZED (
      SELECT 'total' group_kind,'' group_key,m.* FROM matched m
      UNION ALL SELECT 'class',classification,m.* FROM matched m
      UNION ALL SELECT 'category',(definition_snapshot->>'category')||':'||classification,m.* FROM matched m
      UNION ALL SELECT 'source',provenance,m.* FROM matched m
      UNION ALL SELECT 'goal',goal_id::text||':'||goal_revision,m.* FROM matched m
      UNION ALL SELECT 'row',${dimensionColumns[input.dimension]},m.* FROM matched m
    ), counts AS (
      SELECT group_kind,group_key,count(DISTINCT event_id)::text facts,count(*)::text matches,
        count(DISTINCT event_id) FILTER(WHERE provenance='server_confirmed' AND linked_sid IS NOT NULL)::text linked,
        count(DISTINCT event_id) FILTER(WHERE provenance='server_confirmed' AND linked_sid IS NOT NULL AND macro_cohort_sid IS NULL)::text outside,
        count(DISTINCT event_id) FILTER(WHERE provenance='server_confirmed' AND linked_sid IS NULL)::text unlinked,
        count(DISTINCT macro_cohort_sid) FILTER(WHERE classification='macro' AND provenance='server_confirmed')::text macro_sessions,
        count(DISTINCT micro_cohort_sid) FILTER(WHERE classification='micro')::text micro_sessions,
        count(DISTINCT event_id) FILTER(WHERE currency_mismatch)::text mismatch,
        max(received_at) data_through
      FROM slices GROUP BY group_kind,group_key
    ), amounts AS (
      SELECT group_kind,group_key,outcome_kind,currency,currency_exponent,sum(value_minor)::text amount
      FROM (SELECT DISTINCT group_kind,group_key,event_id,outcome_kind,currency,currency_exponent,value_minor
        FROM slices WHERE provenance='server_confirmed' AND outcome_kind IN ('payment_completed','order_completed')
          AND currency IS NOT NULL AND currency_exponent IS NOT NULL AND value_minor IS NOT NULL) f
      WHERE group_kind IN ('total','goal') GROUP BY group_kind,group_key,outcome_kind,currency,currency_exponent
    ), definitions AS (
      SELECT DISTINCT d.goal_id,d.revision,d.definition->>'name' name,d.definition->>'category' category,
        coalesce(d.definition->>'classification','legacy') classification,
        CASE WHEN d.definition->>'kind'='business' THEN d.definition->>'match' END outcome_kind
      FROM analytics.goal_definitions d JOIN analytics.goal_windows w USING(workspace_id,project_id,site_id,goal_id,revision)
      WHERE w.starts_at<$2 AND(w.ends_at IS NULL OR w.ends_at>$1)
      ${catalogSelection.map((condition) => ` AND ${condition}`).join("")}
    ) SELECT
      (SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]') FROM counts c) counts,
      (SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY currency), '[]') FROM amounts a) amounts,
      (SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY goal_id,revision), '[]') FROM definitions d) definitions,
      (SELECT count(*)::text FROM eligible) observed_sessions,
      (SELECT count(*)::text FROM eligible WHERE macro) eligible_sessions,
      (SELECT count(DISTINCT event_id)::text FROM classified_facts WHERE provenance='server_confirmed' AND linked_sid IS NULL) unassigned_in_period,
      analytics.conversion_report_pending($1,$2)::text pending`;
  const result = (
    await c.query<{
      counts: CountRow[];
      amounts: MoneyRow[];
      definitions: DefinitionsRow[];
      observed_sessions: string;
      eligible_sessions: string;
      unassigned_in_period: string;
      pending: string;
    }>(sql, params)
  ).rows[0];
  const observed = exactCount(result.observed_sessions);
  const eligible = exactCount(result.eligible_sessions);
  const pending =
    base.quality.reasons.includes("PENDING_EVENTS") ||
    exactCount(result.pending) > 0;
  const usable = !pending && result.definitions.length > 0;
  const qualityGaps = new Set([
    "RETENTION_LIMIT",
    "SESSION_IDENTITY_CONFLICT",
    "QUARANTINED_EVENTS",
    "TRACKING_DISABLED",
    "CONFIGURATION_STALE",
  ]);
  const ratesAvailable =
    usable && !base.quality.reasons.some((reason) => qualityGaps.has(reason));
  const counts = (kind: string, key: string) =>
    result.counts.find(
      (row) => row.group_kind === kind && row.group_key === key,
    );
  const availableFor = (classification: ConversionClass) =>
    !pending &&
    result.definitions.some((row) => row.classification === classification);
  function sessionCounts(
    row: CountRow | undefined,
    classification: ConversionClass,
    classUsable = availableFor(classification),
  ): ConversionV2Counts {
    const denominator =
      classification === "macro"
        ? eligible
        : classification === "micro"
          ? observed
          : 0;
    const converted = exactCount(
      classification === "macro" ? row?.macro_sessions : row?.micro_sessions,
    );
    return {
      outcomes: classUsable ? exactCount(row?.facts) : null,
      goalMatches: classUsable ? exactCount(row?.matches) : null,
      convertedSessions:
        classUsable && classification !== "legacy" ? converted : null,
      eligibleSessions:
        classification !== "legacy" && denominator > 0 ? denominator : null,
      conversionRate:
        classUsable && ratesAvailable && denominator > 0
          ? converted / denominator
          : null,
      unattributedConfirmedOutcomes: classUsable
        ? exactCount(row?.unlinked)
        : null,
      outsideCohortConfirmedOutcomes: classUsable
        ? exactCount(row?.outside)
        : null,
    };
  }
  function values(
    group: string,
    key: string,
    kind: MoneyRow["outcome_kind"],
  ): ExactConversionValue[] {
    return pending
      ? []
      : result.amounts.flatMap((row) =>
          row.group_kind === group &&
          row.group_key === key &&
          row.outcome_kind === kind
            ? [
                {
                  currency: row.currency,
                  amountMinor: row.amount,
                  minorUnitExponent: row.currency_exponent,
                },
              ]
            : [],
        );
  }
  const overall = counts("total", "");
  const byClass = Object.fromEntries(
    conversionClasses.map((classification) => [
      classification,
      sessionCounts(counts("class", classification), classification),
    ]),
  ) as ConversionV2Breakdown["byClass"];
  const bySource = Object.fromEntries(
    conversionSources.map((source) => [
      source,
      usable ? exactCount(counts("source", source)?.facts) : null,
    ]),
  ) as ConversionV2Breakdown["bySource"];
  const breakdown: ConversionV2Breakdown = {
    byClass,
    bySource,
    byCategory: Object.fromEntries(
      conversionGoalCategories.flatMap((category) => {
        const definitions = result.definitions.filter(
          (definition) => definition.category === category,
        );
        if (!definitions.length) return [];
        return [
          [
            category,
            Object.fromEntries(
              conversionClasses.map((classification) => [
                classification,
                sessionCounts(
                  counts("category", `${category}:${classification}`),
                  classification,
                  !pending &&
                    definitions.some(
                      (definition) =>
                        definition.classification === classification,
                    ),
                ),
              ]),
            ),
          ],
        ];
      }),
    ),
    confirmedAttributionComplete:
      ratesAvailable &&
      !exactCount(result.unassigned_in_period) &&
      !exactCount(overall?.outside),
    outcomes: usable ? exactCount(overall?.facts) : null,
    goalMatches: usable ? exactCount(overall?.matches) : null,
    unattributedConfirmedOutcomes: usable
      ? exactCount(overall?.unlinked)
      : null,
    outsideCohortConfirmedOutcomes: usable
      ? exactCount(overall?.outside)
      : null,
    grossPaidByCurrency: values("total", "", "payment_completed"),
    orderValueByCurrency: values("total", "", "order_completed"),
  };
  const viewClass = selection.conversionClass ?? "macro";
  const rate = byClass[viewClass];
  if (!result.definitions.length)
    base.quality.reasons.push("GOALS_NOT_CONFIGURED_FOR_PERIOD");
  if (pending) base.quality.reasons.push("CONVERSIONS_PENDING");
  if (!eligible && viewClass === "macro")
    base.quality.reasons.push("CONVERSION_ELIGIBLE_SESSIONS_UNAVAILABLE");
  if (exactCount(overall?.unlinked))
    base.quality.reasons.push("CONFIRMED_CONVERSIONS_UNATTRIBUTED");
  if (exactCount(overall?.mismatch))
    base.quality.reasons.push("CONVERSION_CURRENCY_MISMATCH");
  if (pending || exactCount(overall?.unlinked) || exactCount(overall?.mismatch))
    base.quality.status = "partial";
  else if (base.quality.status === "empty" && exactCount(overall?.facts))
    base.quality.status = "observed";
  if (overall?.data_through) {
    const last = new Date(overall.data_through).toISOString();
    if (!base.dataThrough || last > base.dataThrough) base.dataThrough = last;
  }
  base.metrics.conversions = breakdown.outcomes;
  base.metrics.convertedSessions = rate.convertedSessions ?? undefined;
  base.metrics.conversionRate = rate.conversionRate;
  const existingRows = new Set(base.rows.map((row) => row.key));
  for (const row of base.rows)
    row.conversions = usable ? exactCount(counts("row", row.key)?.facts) : null;
  // Source/campaign slices may occur exclusively on backend facts. Preserve
  // bounds and avoid inventing traffic for them in a browser-only overview.
  if (
    input.offset === 0 &&
    base.totalRows === base.rows.length &&
    ["source", "campaign", "entry", "page", "event", "date"].includes(
      input.dimension,
    )
  ) {
    for (const row of result.counts.filter(
      (c) =>
        c.group_kind === "row" && c.group_key && !existingRows.has(c.group_key),
    )) {
      base.totalRows++;
      if (base.rows.length >= input.limit) continue;
      base.rows.push({
        key: row.group_key,
        label: row.group_key,
        pageviews: 0,
        events: 0,
        sessions: null,
        visitors: null,
        conversions: usable ? exactCount(row.facts) : null,
      });
    }
  }
  return {
    ...base,
    conversionDefinition: conversionV2,
    conversionBreakdown: breakdown,
    totals: {
      // Only the opt-in v2 DTO carries exact money strings. Keep the legacy
      // money array empty instead of round-tripping amounts through Number.
      revenueByCurrency: [],
      unvaluedConversions: 0,
      currencyMismatchConversions: exactCount(overall?.mismatch),
      conversions: breakdown.outcomes,
      convertedSessions: rate.convertedSessions ?? 0,
      conversionRate: rate.conversionRate,
    },
    goals: result.definitions.map((goal) => {
      const key = `${goal.goal_id}:${goal.revision}`;
      const row = counts("goal", key);
      const measurement = sessionCounts(row, goal.classification);
      return {
        goalId: goal.goal_id,
        goalRevision: goal.revision,
        name: goal.name,
        category: goal.category,
        classification: goal.classification,
        ...(goal.outcome_kind ? { outcomeKind: goal.outcome_kind } : {}),
        measurement,
        conversions: measurement.outcomes,
        convertedSessions: measurement.convertedSessions ?? 0,
        conversionRate: measurement.conversionRate,
        grossPaidByCurrency: values("goal", key, "payment_completed"),
        orderValueByCurrency: values("goal", key, "order_completed"),
        revenueByCurrency: [],
        unvaluedConversions: 0,
        currencyMismatchConversions: exactCount(row?.mismatch),
      };
    }),
  };
}
