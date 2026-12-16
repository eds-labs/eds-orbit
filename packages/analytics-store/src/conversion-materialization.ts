import type { PoolClient } from "pg";
/** Only active-at-observation revision windows can create a fact; changing a goal never reclassifies older events. */
export async function materializeConversion(c: PoolClient, eventId: string) {
  await c.query(
    `INSERT INTO analytics.conversion_facts(workspace_id,project_id,site_id,event_id,goal_id,goal_revision,occurred_at,received_at,session_id,visitor_id,value_minor,currency,source,currency_mismatch,definition_snapshot)
 SELECT e.workspace_id,e.project_id,e.site_id,e.event_id,g.goal_id,g.revision,e.occurred_at,e.received_at,(e.payload->>'sessionId')::uuid,(e.payload->>'visitorId')::uuid,
 CASE WHEN e.payload->>'source'='server' THEN (e.payload#>>'{conversion,amountMinor}')::bigint ELSE NULL END,
 CASE WHEN e.payload->>'source'='server' THEN e.payload#>>'{conversion,currency}' ELSE NULL END,
 coalesce(e.payload->>'source','browser'),coalesce(g.definition->>'currency'<>e.payload#>>'{conversion,currency}',false),g.definition
 FROM analytics.events e JOIN analytics.goal_windows w ON e.workspace_id=w.workspace_id AND e.project_id=w.project_id AND e.site_id=w.site_id AND e.occurred_at>=w.starts_at AND(e.occurred_at<w.ends_at OR w.ends_at IS NULL) AND e.received_at>=w.starts_at
 JOIN analytics.goal_definitions g ON(g.workspace_id,g.project_id,g.site_id,g.goal_id,g.revision)=(w.workspace_id,w.project_id,w.site_id,w.goal_id,w.revision)
 WHERE e.event_id=$1 AND ((g.definition->>'kind'='url' AND e.payload->>'type'='pageview' AND e.payload->>'url'=g.definition->>'match') OR(g.definition->>'kind'='event' AND e.payload->>'type' IN('event','outbound') AND e.payload->>'name'=g.definition->>'match'))
 AND (NOT (g.definition->>'requireServer')::boolean OR e.payload->>'source'='server')
 AND (g.definition->>'category' NOT IN('purchase','subscription') OR(e.payload->>'source'='server' AND e.payload#>>'{conversion,key}' IS NOT NULL))
 ON CONFLICT DO NOTHING`,
    [eventId],
  );
}
