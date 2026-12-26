import type { PoolClient } from "pg";
import type {
  AnalyticsReportResult,
  AnalyticsReportInput,
} from "./reporting.ts";
import type { FunnelDefinition } from "./conversion-contract.ts";
export type FunnelReportInput = Omit<
  AnalyticsReportInput,
  "metricDefinition"
> & { funnelId?: string };
export type FunnelReportResult = Pick<
  AnalyticsReportResult,
  "period" | "source" | "metricDefinition" | "dataThrough" | "quality"
> & {
  funnels: {
    id: string;
    revision: number;
    name: string;
    entrants: number;
    completed: number;
    completionRate: number | null;
    unknownIdentityConversions: number;
    steps: {
      goalId: string;
      goalRevision: number;
      name: string;
      identifiedSessions: number;
      rateFromPrevious: number | null;
    }[];
  }[];
};
export async function readFunnelResults(
  c: PoolClient,
  cte: string,
  params: unknown[],
  base: AnalyticsReportResult,
  funnelId?: string,
): Promise<FunnelReportResult> {
  const definitions = (
    await c.query(
      "SELECT DISTINCT d.funnel_id,d.revision,d.definition FROM analytics.funnel_definitions d JOIN analytics.funnel_windows w USING(workspace_id,project_id,site_id,funnel_id,revision) WHERE w.starts_at<$2 AND(w.ends_at IS NULL OR w.ends_at>$1) ORDER BY d.funnel_id,d.revision",
      [base.period.start, base.period.end],
    )
  ).rows.filter((r) => !funnelId || r.funnel_id === funnelId);
  const windows = (
    await c.query(
      "SELECT * FROM analytics.funnel_windows WHERE starts_at<$2 AND(ends_at IS NULL OR ends_at>$1)",
      [base.period.start, base.period.end],
    )
  ).rows;
  const facts = (
    await c.query(
      `${cte} SELECT cf.event_id,cf.goal_id,cf.goal_revision,cf.session_id,cf.occurred_at FROM analytics.conversion_facts cf JOIN filtered e ON cf.event_id=e.event_id ORDER BY cf.occurred_at,cf.event_id,cf.goal_id LIMIT 50001`,
      params,
    )
  ).rows;
  if (facts.length > 50000) throw new Error("ANALYTICS_FUNNEL_QUERY_TOO_LARGE");
  const goalNames = (
    await c.query(
      "SELECT goal_id,revision,definition FROM analytics.goal_definitions",
    )
  ).rows;
  const result: FunnelReportResult = {
    period: base.period,
    source: base.source,
    metricDefinition: base.metricDefinition,
    dataThrough: base.dataThrough,
    quality: { ...base.quality, reasons: [...base.quality.reasons] },
    funnels: [],
  };
  if (!definitions.length)
    result.quality.reasons.push("FUNNELS_NOT_CONFIGURED_FOR_PERIOD");
  for (const row of definitions) {
    const definition = row.definition as FunnelDefinition;
    const relevant = facts.filter((f) =>
      definition.steps.some(
        (s) => s.goalId === f.goal_id && s.goalRevision === f.goal_revision,
      ),
    );
    const unknown = relevant.filter((f) => !f.session_id).length;
    const sessions = new Map<string, typeof relevant>();
    for (const f of relevant) {
      if (!f.session_id) continue;
      const list = sessions.get(f.session_id) ?? [];
      list.push(f);
      sessions.set(f.session_id, list);
    }
    const reached = definition.steps.map(() => 0);
    let openWindow = false;
    for (const observations of sessions.values()) {
      // Latest viable start per reached step dominates older paths. Descending
      // timestamp snapshots and strict time comparison prevent reuse of simultaneous events.
      const states: ({ start: number; time: number } | undefined)[] =
        definition.steps.map(() => undefined);
      let best = 0;
      let previousTime: number | undefined;
      let beforeTimestamp = [...states];
      for (const o of observations) {
        const time = +new Date(o.occurred_at);
        if (time !== previousTime) {
          beforeTimestamp = [...states];
          previousTime = time;
        }
        for (let index = definition.steps.length - 1; index >= 0; index--) {
          const step = definition.steps[index];
          if (
            step.goalId !== o.goal_id ||
            step.goalRevision !== o.goal_revision
          )
            continue;
          if (index === 0) {
            if (
              !windows.some(
                (w) =>
                  w.funnel_id === row.funnel_id &&
                  w.revision === row.revision &&
                  time >= +new Date(w.starts_at) &&
                  (!w.ends_at || time < +new Date(w.ends_at)),
              )
            )
              continue;
            states[0] = { start: time, time };
            best = Math.max(best, 1);
            if (
              time + definition.windowSeconds * 1000 >
              Math.min(Date.now(), +new Date(base.period.end))
            )
              openWindow = true;
          } else {
            const previous = beforeTimestamp[index - 1];
            if (
              previous &&
              time > previous.time &&
              time - previous.start <= definition.windowSeconds * 1000
            ) {
              if (!states[index] || previous.start > states[index]!.start)
                states[index] = { start: previous.start, time };
              best = Math.max(best, index + 1);
            }
          }
        }
      }
      for (let index = 0; index < best; index++) reached[index]++;
    }
    const measurable =
      unknown === 0 &&
      base.metrics.sessions !== null &&
      !base.quality.reasons.includes("CONVERSIONS_PENDING");
    result.funnels.push({
      id: row.funnel_id,
      revision: row.revision,
      name: definition.name,
      entrants: reached[0],
      completed: reached.at(-1)!,
      completionRate:
        measurable && reached[0] > 0 ? reached.at(-1)! / reached[0] : null,
      unknownIdentityConversions: unknown,
      steps: definition.steps.map((step, index) => ({
        ...step,
        name:
          goalNames.find(
            (g) =>
              g.goal_id === step.goalId && g.revision === step.goalRevision,
          )?.definition.name ?? step.goalId,
        identifiedSessions: reached[index],
        rateFromPrevious:
          index > 0 && measurable && reached[index - 1] > 0
            ? reached[index] / reached[index - 1]
            : null,
      })),
    });
    if (unknown) result.quality.reasons.push("FUNNEL_IDENTIFIERS_INCOMPLETE");
    if (openWindow) result.quality.reasons.push("FUNNEL_WINDOW_INCOMPLETE");
  }
  result.quality.reasons = [...new Set(result.quality.reasons)];
  return result;
}
