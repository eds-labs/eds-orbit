import { z } from "zod";
import type { PoolClient } from "pg";
import {
  analyticsAttributionQueryFields,
  attributionLookbackDays,
  attributionMetricDefinition,
  type AnalyticsAttributionReport,
  type AnalyticsAttributionRow,
  type AttributionChannel,
} from "../../module-contracts/src/analytics-attribution.ts";
import type { AnalyticsScope } from "./index.ts";

const attributionInput = analyticsAttributionQueryFields
  .omit({ from: true, to: true })
  .extend({
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    timezone: z.string().max(100),
    model:
      analyticsAttributionQueryFields.shape.model.default("last_non_direct"),
    dimension:
      analyticsAttributionQueryFields.shape.dimension.default("campaign"),
    limit: analyticsAttributionQueryFields.shape.limit.default(100),
    offset: analyticsAttributionQueryFields.shape.offset.default(0),
  })
  .refine(({ startDate, endDate }) => {
    const days = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000;
    return days >= 0 && days < 366;
  }, "ATTRIBUTION_RANGE_MAX_366_DAYS");

type Scoped = <T>(
  scope: AnalyticsScope,
  operation: (client: PoolClient) => Promise<T>,
) => Promise<T>;
type CountRow = {
  key: string;
  label: string;
  campaign_id: string | null;
  channel: AttributionChannel | null;
  platform: string | null;
  activity: number;
  incomplete_identity: number;
  visitors: number;
  sessions: number;
  pageviews: number;
  events: number;
  micro: number;
  macro: number;
  eligible: number;
  converted: number;
  gross: AnalyticsAttributionRow["grossPaidByCurrency"];
};
type ReportRow = {
  rows: CountRow[];
  total_rows: number;
  water_mark: Date | null;
  pending: number;
  quarantined: number;
  derived: number;
  observed: number;
  historical: number;
  unknown_acquisition: number;
  unknown_identity: number;
  ambiguous_identity: number;
  unknown_campaign: number;
  invalid_campaign: number;
  unknown_geography: number;
  unknown_outcomes: number;
  confirmed: number;
  macro_goal_configured: boolean;
  same_period_acquisition: boolean | null;
  paid_revenue_complete: boolean | null;
  followup_outcomes: number;
  followup_unassigned: number;
  followup_queue: number;
};

// Parameters are ordered as period start/end, retention cutoff, lookback, model, dimension,
// approved campaign, selected macro goal, literal page, channel, pagination, timezone, and a closed follow-up end.
// AP04 uses retained facts only and preserves each fact's time, source and AP02 proof.
const reportSql = `WITH range_events AS MATERIALIZED (
    SELECT e.* FROM analytics.events e
    WHERE e.occurred_at >= $1 AND e.occurred_at < $2 AND e.received_at >= $3
  ), browser AS MATERIALIZED (
    SELECT e.event_id, e.occurred_at at, e.received_at,
      substring(e.payload->>'url' FROM '^https?://[^/]+') origin,
      e.payload->>'url' page, e.payload->>'visitorId' vid, e.payload->>'sessionId' sid,
      coalesce((e.payload->>'sessionSequence')::bigint,0) seq,
      e.payload->>'type' kind, e.payload @> '{"conversionEligible":true}' eligible,
      e.payload->>'campaignEvidence' campaign_evidence,
      e.payload->'attributionAcquisition' acquisition, e.payload->'campaignV2' campaign,
      CASE WHEN e.payload#>>'{geography,source}'='local_geoip' THEN e.payload->'geography' END geography
    FROM range_events e WHERE e.payload @> '{"source":"browser","attributionVersion":1}'
  ), facts AS MATERIALIZED (
    SELECT f.* FROM analytics.conversion_facts f
    WHERE f.occurred_at >= $1 AND f.received_at >= $3 AND (
      (f.business_version=2 AND f.occurred_at < coalesce($14::timestamptz,$2))
      OR (f.occurred_at < $2 AND f.source='browser' AND f.definition_snapshot->>'classification'='micro')
    )
  ), micro AS (
    SELECT DISTINCT event_id FROM facts WHERE source='browser'
  ), confirmed AS MATERIALIZED (
    SELECT f.event_id, f.occurred_at at, f.received_at,
      (e.payload#>>'{browserContext,boundAt}')::timestamptz bound_at,
      e.payload#>>'{browserContext,origin}' origin,
      f.attribution_browser_event_id proof, f.visitor_id::text vid, f.session_id::text sid,
      f.value_minor, f.currency, f.currency_exponent, f.outcome_kind,
      bool_or($8::uuid IS NULL OR f.goal_id=$8) goal_matches, bool_or(f.currency_mismatch) currency_mismatch
    FROM facts f JOIN analytics.events e USING(workspace_id,project_id,site_id,event_id,occurred_at)
    WHERE f.business_version=2 AND f.source='server'
      AND e.occurred_at >= $1 AND e.occurred_at < coalesce($14::timestamptz,$2)
    GROUP BY f.event_id,f.occurred_at,f.received_at,e.payload,f.attribution_browser_event_id,
      f.visitor_id,f.session_id,f.value_minor,f.currency,f.currency_exponent,f.outcome_kind
  ), linked AS MATERIALIZED (
    SELECT f.*, proof.payload->>'url' page, proof.event_id IS NOT NULL verified
    FROM confirmed f
    LEFT JOIN LATERAL (
      SELECT e.event_id,e.payload FROM analytics.events e
      WHERE e.event_id=f.proof
        AND e.occurred_at BETWEEN f.bound_at - interval '30 minutes' AND least(f.at,f.bound_at)
        AND e.received_at BETWEEN $3 AND f.bound_at
        AND e.payload @> '{"source":"browser","observationVersion":2,"conversionEligible":true,"attributionVersion":1}'
        AND e.payload->>'sessionId'=f.sid AND e.payload->>'visitorId'=f.vid
        AND substring(e.payload->>'url' FROM '^https?://[^/]+')=f.origin
      LIMIT 1
    ) proof ON true
  ), conflicted_sessions AS MATERIALIZED (
    SELECT substring(payload->>'url' FROM '^https?://[^/]+') origin,payload->>'sessionId' sid
    FROM analytics.events
    WHERE payload @> '{"source":"browser","observationVersion":2}' AND payload ? 'sessionId'
      AND occurred_at>=greatest($3::timestamptz-interval '168 hours',$1::timestamptz-interval '744 hours')
      AND occurred_at<coalesce($14::timestamptz,$2) AND received_at>=$3
    GROUP BY 1,2 HAVING count(DISTINCT payload->>'visitorId')<>1 OR bool_or(NOT (payload ? 'visitorId'))
  ), targets AS MATERIALIZED (
    SELECT b.event_id,b.at,b.received_at,b.at cutoff,b.seq,b.origin,b.page,
      CASE WHEN x.sid IS NULL THEN b.vid END vid,CASE WHEN x.sid IS NULL THEN b.sid END sid,
      b.kind,b.eligible AND x.sid IS NULL eligible,b.campaign_evidence,x.sid IS NOT NULL identity_conflict,
      m.event_id IS NOT NULL micro,false macro,NULL::text outcome_kind,
      NULL::bigint value_minor,NULL::text currency,NULL::smallint currency_exponent,false currency_mismatch,
      b.acquisition,b.campaign,b.geography
    FROM browser b LEFT JOIN micro m USING(event_id)
    LEFT JOIN conflicted_sessions x ON (x.origin,x.sid)=(b.origin,b.sid)
    UNION ALL
    SELECT f.event_id,f.at,f.received_at,CASE WHEN f.verified AND x.sid IS NULL THEN least(f.bound_at,f.at) END,
      9223372036854775807,f.origin,f.page,CASE WHEN f.verified AND x.sid IS NULL THEN f.vid END,
      CASE WHEN f.verified AND x.sid IS NULL THEN f.sid END,
      'confirmed',false,NULL,x.sid IS NOT NULL,false,f.goal_matches,f.outcome_kind,f.value_minor,f.currency,f.currency_exponent,f.currency_mismatch,
      NULL,NULL,NULL
    FROM linked f LEFT JOIN conflicted_sessions x ON f.verified AND (x.origin,x.sid)=(f.origin,f.sid)
  ), attributed AS MATERIALIZED (
    SELECT t.*, coalesce(a.acquisition,CASE WHEN $5<>'first_touch' OR t.vid IS NULL THEN t.acquisition END) resolved,
      coalesce(a.campaign,CASE WHEN a.acquisition IS NULL AND ($5<>'first_touch' OR t.vid IS NULL) THEN t.campaign END) resolved_campaign,
      coalesce(t.geography,g.geography) resolved_geo, a.touch_at
    FROM targets t
    LEFT JOIN LATERAL (
      SELECT e.payload->'attributionAcquisition' acquisition,e.payload->'campaignV2' campaign,e.occurred_at touch_at
      FROM analytics.events e
      WHERE e.payload ? 'attributionAcquisition'
        AND e.payload ? 'visitorId' AND e.payload->>'visitorId'=t.vid
        AND ($5<>'session_source' OR (e.payload ? 'sessionId' AND e.payload->>'sessionId'=t.sid))
        AND e.occurred_at BETWEEN greatest($1::timestamptz-interval '744 hours',t.cutoff-make_interval(hours=>24*$4)) AND t.cutoff
        AND e.received_at >= $3
        AND substring(e.payload->>'url' FROM '^https?://[^/]+')=t.origin
        AND (e.occurred_at,(e.payload->>'sessionSequence')::bigint,e.event_id)<=(t.cutoff,t.seq,t.event_id)
        AND NOT EXISTS (SELECT 1 FROM conflicted_sessions x WHERE (x.origin,x.sid)=(t.origin,e.payload->>'sessionId'))
      ORDER BY
        CASE WHEN $5='last_non_direct' THEN e.payload#>>'{attributionAcquisition,channel}'='direct' END,
        CASE WHEN $5='last_non_direct' THEN e.occurred_at END DESC,
        CASE WHEN $5='last_non_direct' THEN (e.payload->>'sessionSequence')::bigint END DESC,
        CASE WHEN $5='last_non_direct' THEN e.event_id END DESC,
        e.occurred_at,(e.payload->>'sessionSequence')::bigint,e.event_id
      LIMIT 1
    ) a ON t.vid IS NOT NULL AND t.cutoff IS NOT NULL
    LEFT JOIN LATERAL (
      SELECT e.payload->'geography' geography FROM analytics.events e
      WHERE $6 IN ('country','region') AND t.geography IS NULL
        AND e.payload ? 'sessionId' AND e.payload->>'sessionId'=t.sid AND e.payload->>'visitorId'=t.vid
        AND e.payload @> '{"source":"browser","attributionVersion":1,"geography":{"source":"local_geoip"}}'
        AND e.occurred_at BETWEEN greatest($1::timestamptz-interval '744 hours',t.cutoff-make_interval(hours=>24*$4)) AND t.cutoff
        AND e.received_at >= $3 AND substring(e.payload->>'url' FROM '^https?://[^/]+')=t.origin
        AND (e.occurred_at,(e.payload->>'sessionSequence')::bigint,e.event_id)<=(t.cutoff,t.seq,t.event_id)
      ORDER BY e.occurred_at DESC,(e.payload->>'sessionSequence')::bigint DESC,e.event_id DESC LIMIT 1
    ) g ON t.sid IS NOT NULL AND t.cutoff IS NOT NULL
  ), labelled AS (
    SELECT a.*,resolved_campaign->>'id' campaign_id,resolved->>'channel' channel,resolved->>'platform' platform,
      coalesce(CASE $6
        WHEN 'campaign' THEN resolved_campaign->>'id'
        WHEN 'source' THEN concat_ws(':',resolved->>'channel',resolved->>'platform')
        WHEN 'country' THEN resolved_geo->>'country'
        WHEN 'region' THEN resolved_geo->>'region'
      END,'') AS row_key
    FROM attributed a
    WHERE a.at < $2 AND ($7::uuid IS NULL OR resolved_campaign->>'id'=$7::text)
      AND ($9::text IS NULL OR a.page=$9)
      AND ($10::text IS NULL OR resolved->>'channel'=$10)
  ), eligible_sessions AS (
    SELECT DISTINCT row_key,origin,sid,vid FROM labelled WHERE eligible AND kind<>'confirmed' AND sid IS NOT NULL
  ), counted AS (
    SELECT l.*, b.sid IS NOT NULL in_cohort FROM labelled l
    LEFT JOIN eligible_sessions b USING(row_key,origin,sid,vid)
  ), counts AS MATERIALIZED (
    SELECT coalesce(nullif(row_key,''),'unknown') key,
      coalesce(CASE WHEN $6='campaign' THEN min(resolved_campaign->>'name') END,nullif(row_key,''),'unknown') label,
      CASE WHEN $6='campaign' OR $7 IS NOT NULL THEN min(campaign_id) END campaign_id,
      CASE WHEN count(DISTINCT channel)=1 AND bool_and(channel IS NOT NULL) THEN min(channel) END channel,
      CASE WHEN count(DISTINCT platform)=1 AND bool_and(platform IS NOT NULL) THEN min(platform) END platform,
      count(*) FILTER(WHERE kind<>'confirmed') activity,
      count(*) FILTER(WHERE kind<>'confirmed' AND (vid IS NULL OR sid IS NULL)) incomplete_identity,
      count(DISTINCT (origin,vid)) FILTER(WHERE kind<>'confirmed' AND vid IS NOT NULL) visitors,
      count(DISTINCT (origin,sid,vid)) FILTER(WHERE kind<>'confirmed' AND sid IS NOT NULL) sessions,
      count(*) FILTER(WHERE kind='pageview') pageviews,
      count(*) FILTER(WHERE kind IN ('event','outbound')) events,
      count(*) FILTER(WHERE micro) micro,
      count(*) FILTER(WHERE macro) macro,
      count(DISTINCT (origin,sid,vid)) FILTER(WHERE eligible AND kind<>'confirmed' AND sid IS NOT NULL) eligible,
      count(DISTINCT (origin,sid,vid)) FILTER(WHERE macro AND in_cohort) converted
    FROM counted GROUP BY row_key
  ), paid AS (
    SELECT coalesce(nullif(row_key,''),'unknown') key,currency,currency_exponent,sum(value_minor)::text amount
    FROM labelled WHERE outcome_kind='payment_completed' AND value_minor IS NOT NULL AND currency_exponent IS NOT NULL
    GROUP BY row_key,currency,currency_exponent
  ), page AS (
    SELECT c.*,coalesce((SELECT jsonb_agg(jsonb_build_object('currency',p.currency,'amountMinor',p.amount,'minorUnitExponent',p.currency_exponent)
        ORDER BY p.currency,p.currency_exponent) FROM paid p WHERE p.key=c.key),'[]'::jsonb) gross
    FROM counts c ORDER BY sessions DESC, activity DESC, macro DESC,key
    LIMIT $11 OFFSET $12
  ), diagnostics AS (
    SELECT count(*) FILTER(WHERE kind<>'confirmed') observed,
      count(*) FILTER(WHERE kind='confirmed') confirmed,
      count(*) FILTER(WHERE kind<>'confirmed' AND resolved IS NULL) unknown_acquisition,
      count(*) FILTER(WHERE kind<>'confirmed' AND (vid IS NULL OR sid IS NULL)) unknown_identity,
      count(*) FILTER(WHERE kind<>'confirmed' AND identity_conflict) ambiguous_identity,
      count(*) FILTER(WHERE campaign_evidence='unknown') unknown_campaign,
      count(*) FILTER(WHERE campaign_evidence='invalid') invalid_campaign,
      count(*) FILTER(WHERE kind<>'confirmed' AND (resolved_geo->>(CASE WHEN $6='region' THEN 'region' ELSE 'country' END)) IS NULL) unknown_geography,
      count(*) FILTER(WHERE kind='confirmed' AND resolved IS NULL) unknown_outcomes,
      max(received_at) water_mark
    FROM attributed WHERE at < $2
  ) SELECT d.*,
    (SELECT count(*) FROM range_events WHERE payload @> '{"source":"browser"}' AND NOT payload @> '{"attributionVersion":1}') historical,
    (SELECT count(*) FROM counts) total_rows,
    EXISTS(SELECT 1 FROM analytics.goal_definitions g JOIN analytics.goal_windows w USING(workspace_id,project_id,site_id,goal_id,revision)
      WHERE ($8::uuid IS NULL OR g.goal_id=$8) AND g.definition @> '{"classification":"macro","kind":"business"}'
        AND w.starts_at<$2 AND (w.ends_at>$1 OR w.ends_at IS NULL)) macro_goal_configured,
    (SELECT bool_and(value_minor IS NOT NULL AND currency IS NOT NULL AND currency_exponent IS NOT NULL AND NOT currency_mismatch)
      FROM labelled WHERE outcome_kind='payment_completed') paid_revenue_complete,
    (SELECT count(*) FROM attributed WHERE at >= $2 AND kind='confirmed' AND (macro OR outcome_kind='payment_completed')
      AND resolved_campaign->>'id'=$7::text AND touch_at >= $1 AND touch_at < $2) followup_outcomes,
    (SELECT count(*) FROM attributed WHERE at >= $2 AND kind='confirmed' AND (macro OR outcome_kind='payment_completed')
      AND resolved IS NULL) followup_unassigned,
    CASE WHEN $14::timestamptz IS NULL THEN 0 ELSE coalesce((SELECT sum(pending+quarantined+derived)
      FROM analytics.quality_period_queue($2,$14,$13)),0) END followup_queue,
    (SELECT bool_and(touch_at >= $1 AND touch_at < $2) FROM labelled WHERE kind='confirmed' AND (macro OR outcome_kind='payment_completed')) same_period_acquisition,
    (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY sessions DESC,activity DESC,macro DESC,key),'[]'::jsonb) FROM page p) rows,
    coalesce(q.pending,0) pending, coalesce(q.quarantined,0) quarantined, coalesce(q.derived,0) derived
  FROM diagnostics d CROSS JOIN LATERAL (
    SELECT sum(pending) pending,sum(quarantined) quarantined,sum(derived) derived
    FROM analytics.quality_period_queue(greatest($3::timestamptz,$1::timestamptz-make_interval(hours=>24*($4+1))),$2,$13)
  ) q`;

export function analyticsAttribution(scoped: Scoped) {
  return {
    async readAttribution(
      scope: AnalyticsScope,
      raw: z.input<typeof attributionInput>,
    ): Promise<AnalyticsAttributionReport> {
      const input = attributionInput.parse(raw);
      return scoped(scope, async (client) => {
        const bounds = (
          await client.query<{
            start: Date;
            end: Date;
            retention_start: Date;
            lookback: number;
            open: boolean;
            late_arrival_window_open: boolean;
            followup_end: Date;
            followup_closed: boolean;
          }>(
            `SELECT $1::date::timestamp AT TIME ZONE $3 "start",
          ($2::date+1)::timestamp AT TIME ZONE $3 "end",now()-make_interval(hours=>24*retention_days) retention_start,
          least(retention_days,$4) lookback,(($2::date+1)::timestamp AT TIME ZONE $3)>now() open,
          (($2::date+1)::timestamp AT TIME ZONE $3)+interval '168 hours'>now() late_arrival_window_open,
          (($2::date+1)::timestamp AT TIME ZONE $3)+make_interval(hours=>24*(least(retention_days,$4)+1)) followup_end,
          (($2::date+1)::timestamp AT TIME ZONE $3)+make_interval(hours=>24*(least(retention_days,$4)+8))<=now() followup_closed
          FROM analytics.sites`,
            [
              input.startDate,
              input.endDate,
              input.timezone,
              attributionLookbackDays,
            ],
          )
        ).rows[0];
        if (!bounds) throw new Error("ANALYTICS_SITE_NOT_FOUND");
        const followupEnd =
          input.campaignId &&
          input.dimension === "campaign" &&
          !input.source &&
          !input.page &&
          bounds.followup_closed
            ? bounds.followup_end
            : null;
        const result = (
          await client.query<ReportRow>(reportSql, [
            bounds.start,
            bounds.end,
            bounds.retention_start,
            bounds.lookback,
            input.model,
            input.dimension,
            input.campaignId ?? null,
            input.macroGoalId ?? null,
            input.page ?? null,
            input.source ?? null,
            input.limit,
            input.offset,
            input.timezone,
            followupEnd,
          ])
        ).rows[0];
        const pending = Number(result.pending);
        const quarantined = Number(result.quarantined);
        const derived = Number(result.derived);
        const observed = Number(result.observed);
        const historical = Number(result.historical);
        const unknownAcquisition = Number(result.unknown_acquisition);
        const unknownIdentity = Number(result.unknown_identity);
        const ambiguousIdentity = Number(result.ambiguous_identity);
        const unknownCampaign = Number(result.unknown_campaign);
        const invalidCampaign = Number(result.invalid_campaign);
        const unknownOutcomes = Number(result.unknown_outcomes);
        const unknownGeo = Number(result.unknown_geography);
        const acquisitionCohort =
          followupEnd && result.same_period_acquisition !== null
            ? result.same_period_acquisition &&
              !Number(result.followup_outcomes) &&
              !Number(result.followup_unassigned) &&
              !Number(result.followup_queue) &&
              unknownOutcomes === 0 &&
              !pending &&
              !quarantined &&
              !derived &&
              !historical &&
              bounds.start >= bounds.retention_start
            : null;
        const geographyView =
          input.dimension === "country" || input.dimension === "region";
        const reasons = [
          ...(input.macroGoalId && !result.macro_goal_configured
            ? ["MACRO_GOAL_UNAVAILABLE"]
            : []),
          ...(observed === 0 ? ["NO_ATTRIBUTION_OBSERVATIONS"] : []),
          ...(historical > 0 ? ["HISTORICAL_OBSERVATIONS_WITHOUT_AP04"] : []),
          ...(unknownAcquisition > 0 ? ["UNKNOWN_ACQUISITION"] : []),
          ...(unknownIdentity > 0 ? ["UNKNOWN_IDENTITIES"] : []),
          ...(ambiguousIdentity > 0 ? ["AMBIGUOUS_SESSION_IDENTITIES"] : []),
          ...(unknownCampaign > 0 ? ["UNRECOGNIZED_CAMPAIGN"] : []),
          ...(invalidCampaign > 0 ? ["INVALID_CAMPAIGN"] : []),
          ...(unknownOutcomes > 0 ? ["UNATTRIBUTED_CONFIRMED_OUTCOMES"] : []),
          ...(geographyView && unknownGeo > 0 ? ["UNKNOWN_GEOGRAPHY"] : []),
          ...(pending > 0 ? ["PENDING_EVENTS"] : []),
          ...(quarantined > 0 ? ["QUARANTINED_EVENTS"] : []),
          ...(derived > 0 ? ["PENDING_MATERIALIZATION"] : []),
          ...(bounds.start < bounds.retention_start ? ["RETENTION_LIMIT"] : []),
          ...(bounds.open ? ["OPEN_PERIOD"] : []),
          ...(bounds.late_arrival_window_open && !bounds.open
            ? ["LATE_ARRIVAL_WINDOW_OPEN"]
            : []),
        ];
        return {
          source: "orbit-native",
          metricDefinition: attributionMetricDefinition,
          model: input.model,
          dimension: input.dimension,
          campaignId: input.campaignId ?? null,
          macroGoalId: input.macroGoalId ?? null,
          page: input.page ?? null,
          sourceFilter: input.source ?? null,
          lookbackDays: bounds.lookback,
          period: {
            startDate: input.startDate,
            endDate: input.endDate,
            start: bounds.start.toISOString(),
            end: bounds.end.toISOString(),
            timezone: input.timezone,
          },
          dataThrough: result.water_mark?.toISOString() ?? null,
          quality: {
            status:
              !observed && !Number(result.confirmed) && !pending && !derived
                ? "empty"
                : reasons.length
                  ? "partial"
                  : "observed",
            reasons,
            observedEvents: observed,
            historicalBrowserEvents: historical,
            unknownAcquisitionEvents: unknownAcquisition,
            unknownIdentityEvents: unknownIdentity,
            ambiguousIdentityEvents: ambiguousIdentity,
            unknownCampaignEntries: unknownCampaign,
            invalidCampaignEntries: invalidCampaign,
            unknownGeographyEvents: geographyView ? unknownGeo : null,
            samePeriodConfirmedAcquisition: acquisitionCohort,
            paidRevenueComplete: result.paid_revenue_complete,
            lateArrivalWindowOpen: bounds.late_arrival_window_open,
            macroGoalConfigured: input.macroGoalId
              ? result.macro_goal_configured
              : null,
            unattributedConfirmedOutcomes: unknownOutcomes,
            pendingEvents: pending,
            quarantinedEvents: quarantined,
            pendingMaterializations: derived,
          },
          rows: result.rows.map((row) => ({
            key: row.key,
            label: row.label,
            campaignId: row.campaign_id,
            channel: row.channel,
            platform: row.platform,
            visitors: row.incomplete_identity ? null : row.visitors || null,
            sessions: row.incomplete_identity ? null : row.sessions || null,
            pageviews: row.activity ? row.pageviews : null,
            events: row.activity ? row.events : null,
            microConversions:
              row.activity && !derived && !pending && !quarantined
                ? row.micro
                : null,
            macroConversions:
              row.macro ||
              (observed &&
              result.macro_goal_configured &&
              !derived &&
              !pending &&
              !quarantined
                ? 0
                : null),
            macroEligibleSessions: row.activity ? row.eligible : null,
            macroConvertedSessions:
              row.converted ||
              (row.eligible &&
              result.macro_goal_configured &&
              !derived &&
              !pending &&
              !quarantined
                ? 0
                : null),
            macroConversionRate:
              row.eligible &&
              result.macro_goal_configured &&
              !derived &&
              !pending &&
              !quarantined
                ? row.converted / row.eligible
                : null,
            grossPaidByCurrency: row.gross,
          })),
          totalRows: Number(result.total_rows),
        };
      });
    },
  };
}
