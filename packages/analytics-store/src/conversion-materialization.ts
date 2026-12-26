import type { PoolClient } from "pg";

/** Only active-at-observation revision windows can create a fact. Pending context can be retried without replaying ingestion. */
export async function materializeConversion(c: PoolClient, eventId: string) {
  const result = await c.query<{ complete: boolean; unmapped: boolean }>(
    `WITH candidate AS MATERIALIZED (
      SELECT * FROM analytics.events WHERE event_id=$1
    ), verified_context AS MATERIALIZED (
      SELECT b.event_id,
             CASE WHEN a.payload @> '{"attributionVersion":1}'::jsonb THEN a.event_id END attribution_browser_event_id,
             (a.payload->>'sessionId')::uuid session_id,
             (a.payload->>'visitorId')::uuid visitor_id,
             b.payload->>'name' outcome_kind,
             (b.payload->>'conversionCurrencyExponent')::smallint currency_exponent,
             a.event_id IS NULL AND b.received_at>=now()-interval '1 hour' AND EXISTS (
               SELECT 1 FROM analytics.inbox pending
               WHERE (pending.workspace_id,pending.project_id,pending.site_id)=(b.workspace_id,b.project_id,b.site_id)
                 AND pending.event_id=(b.payload#>>'{browserContext,eventId}')::uuid
                 AND pending.state='pending'
                 AND (pending.payload->>'occurredAt')::timestamptz BETWEEN
                   (b.payload#>>'{browserContext,boundAt}')::timestamptz-interval '30 minutes'
                   AND (b.payload#>>'{browserContext,boundAt}')::timestamptz
                 AND pending.received_at<=(b.payload#>>'{browserContext,boundAt}')::timestamptz
                 AND pending.received_at>=now()-make_interval(days=>s.retention_days)
                 AND pending.payload @> '{"observationVersion":2,"conversionEligible":true,"source":"browser"}'::jsonb
                 AND starts_with(pending.payload->>'url',(b.payload#>>'{browserContext,origin}')||'/')
             ) attribution_pending
      FROM candidate b
      JOIN analytics.sites s USING(workspace_id,project_id,site_id)
      LEFT JOIN analytics.events a
        ON (a.workspace_id,a.project_id,a.site_id)=(b.workspace_id,b.project_id,b.site_id)
        AND a.event_id=(b.payload#>>'{browserContext,eventId}')::uuid
        AND a.payload @> '{"observationVersion":2,"conversionEligible":true,"source":"browser"}'::jsonb
        AND a.payload ? 'sessionId' AND a.payload ? 'visitorId'
        AND starts_with(a.payload->>'url',(b.payload#>>'{browserContext,origin}')||'/')
        AND a.occurred_at>=(b.payload#>>'{browserContext,boundAt}')::timestamptz-interval '30 minutes'
        AND a.occurred_at<=(b.payload#>>'{browserContext,boundAt}')::timestamptz
        AND a.received_at<=(b.payload#>>'{browserContext,boundAt}')::timestamptz
        AND a.received_at>=now()-make_interval(days=>s.retention_days)
        AND (b.payload#>>'{browserContext,boundAt}')::timestamptz<=b.occurred_at
        AND (b.payload#>>'{browserContext,boundAt}')::timestamptz>=b.occurred_at-interval '24 hours'
      WHERE b.payload @> '{"businessVersion":2,"source":"server"}'::jsonb
    ), inserted AS (
      INSERT INTO analytics.conversion_facts(workspace_id,project_id,site_id,event_id,goal_id,goal_revision,occurred_at,received_at,session_id,visitor_id,value_minor,currency,source,currency_mismatch,definition_snapshot,business_version,outcome_kind,currency_exponent,attribution_browser_event_id)
      SELECT e.workspace_id,e.project_id,e.site_id,e.event_id,g.goal_id,g.revision,e.occurred_at,e.received_at,
        coalesce(v.session_id,(e.payload->>'sessionId')::uuid),coalesce(v.visitor_id,(e.payload->>'visitorId')::uuid),
        CASE WHEN e.payload->>'source'='server' THEN (e.payload#>>'{conversion,amountMinor}')::bigint END,
        CASE WHEN e.payload->>'source'='server' THEN e.payload#>>'{conversion,currency}' END,
        coalesce(e.payload->>'source','browser'),coalesce(g.definition->>'currency'<>e.payload#>>'{conversion,currency}',false),g.definition,
        CASE WHEN v.event_id IS NOT NULL THEN 2 END,v.outcome_kind,v.currency_exponent,v.attribution_browser_event_id
      FROM candidate e
      JOIN analytics.goal_windows w
        ON (e.workspace_id,e.project_id,e.site_id)=(w.workspace_id,w.project_id,w.site_id)
        AND e.occurred_at>=w.starts_at AND (e.occurred_at<w.ends_at OR w.ends_at IS NULL) AND e.received_at>=w.starts_at
      JOIN analytics.goal_definitions g
        ON (g.workspace_id,g.project_id,g.site_id,g.goal_id,g.revision)=(w.workspace_id,w.project_id,w.site_id,w.goal_id,w.revision)
      LEFT JOIN verified_context v USING(event_id)
      WHERE NOT coalesce(v.attribution_pending,false)
        AND CASE WHEN v.event_id IS NOT NULL
          THEN g.definition->>'kind'='business' AND g.definition->>'classification'='macro' AND v.outcome_kind=g.definition->>'match'
          ELSE (g.definition->>'kind'='url' AND e.payload->>'type'='pageview' AND e.payload->>'url'=g.definition->>'match')
            OR (g.definition->>'kind'='event' AND e.payload->>'type' IN('event','outbound') AND e.payload->>'name'=g.definition->>'match')
        END
        AND (NOT (g.definition->>'requireServer')::boolean OR e.payload->>'source'='server')
        AND (g.definition->>'category' NOT IN('purchase','subscription') OR(e.payload->>'source'='server' AND e.payload#>>'{conversion,key}' IS NOT NULL))
      ON CONFLICT DO NOTHING RETURNING event_id
    )
    SELECT NOT EXISTS (SELECT 1 FROM verified_context WHERE attribution_pending) complete,
      EXISTS (SELECT 1 FROM verified_context WHERE NOT attribution_pending)
      AND NOT EXISTS (SELECT 1 FROM inserted)
      AND NOT EXISTS (SELECT 1 FROM analytics.conversion_facts WHERE event_id=$1 AND business_version=2) unmapped`,
    [eventId],
  );
  return result.rows[0];
}
