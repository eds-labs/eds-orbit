import type { PoolClient } from "pg";
import type {
  AnalyticsReportResult,
  AnalyticsReportInput,
} from "./reporting.ts";
import {
  currencyMinorUnitExponent,
  type ConversionTotals,
  type GoalConversionRow,
} from "./conversion-contract.ts";
import type {
  ConversionSelection,
  ConversionV2Breakdown,
  ConversionV2GoalFields,
  conversionV2,
} from "./conversion-report-v2.ts";
function count(v: unknown) {
  const n = Number(v ?? 0);
  if (!Number.isSafeInteger(n))
    throw new Error("ANALYTICS_AMOUNT_RANGE_EXCEEDED");
  return n;
}
export type ConversionGoalReportRow = GoalConversionRow &
  Partial<ConversionV2GoalFields> & {
    browserObservedConversions?: number | null;
    serverRequired?: boolean;
  };
export type ConversionsReport = AnalyticsReportResult & {
  totals: ConversionTotals;
  goals: ConversionGoalReportRow[];
  conversionDefinition?: typeof conversionV2;
  conversionBreakdown?: ConversionV2Breakdown;
};
export type ConversionReportInput = Omit<
  AnalyticsReportInput,
  "metricDefinition"
> &
  ConversionSelection;
export async function readConversionTotals(
  c: PoolClient,
  cte: string,
  parameters: unknown[],
  base: AnalyticsReportResult,
  selection: { goalId?: string; goalRevision?: number } = {},
): Promise<{
  totals: ConversionTotals;
  goals: ConversionGoalReportRow[];
  available: boolean;
  pending: boolean;
}> {
  const params = [...parameters];
  let where = "";
  if (selection.goalId) {
    params.push(selection.goalId);
    where += ` AND cf.goal_id=$${params.length}::uuid`;
  }
  if (selection.goalRevision !== undefined) {
    params.push(selection.goalRevision);
    where += ` AND cf.goal_revision=$${params.length}`;
  }
  const facts = `${cte}, matched AS (SELECT cf.* FROM analytics.conversion_facts cf JOIN filtered e ON cf.event_id=e.event_id WHERE cf.business_version IS NULL${where})`;
  const active = (
    await c.query(
      `SELECT count(*) n FROM analytics.goal_windows w
       JOIN analytics.goal_definitions d USING(workspace_id,project_id,site_id,goal_id,revision)
       WHERE w.starts_at<$2 AND(w.ends_at IS NULL OR w.ends_at>$1) AND d.definition->>'kind'<>'business'`,
      [base.period.start, base.period.end],
    )
  ).rows[0];
  const pending =
    base.quality.reasons.includes("PENDING_EVENTS") ||
    Number(
      (
        await c.query("SELECT analytics.conversion_report_pending($1,$2) n", [
          base.period.start,
          base.period.end,
        ])
      ).rows[0].n,
    ) > 0;
  const raw = (
    await c.query(
      `${facts} SELECT count(*) conversions,count(DISTINCT session_id) converted_sessions,count(*) FILTER(WHERE value_minor IS NULL) unvalued,count(*) FILTER(WHERE currency_mismatch) mismatch FROM matched`,
      params,
    )
  ).rows[0];
  let available = count(active.n) > 0;
  const money = (
    await c.query(
      `${facts} SELECT currency,sum(value_minor)::text amount FROM (SELECT DISTINCT event_id,value_minor,currency FROM matched WHERE value_minor IS NOT NULL) valued GROUP BY currency ORDER BY currency`,
      params,
    )
  ).rows;
  const revenueByCurrency = money.map((r) => ({
    currency: r.currency,
    amountMinor: count(r.amount),
    minorUnitExponent: currencyMinorUnitExponent(r.currency),
  }));
  const denominator = base.metrics.sessions;
  const totals: ConversionTotals = {
    conversions: available && !pending ? count(raw.conversions) : null,
    convertedSessions: count(raw.converted_sessions),
    conversionRate:
      available && !pending && denominator !== null && denominator > 0
        ? count(raw.converted_sessions) / denominator
        : null,
    revenueByCurrency: pending ? [] : revenueByCurrency,
    unvaluedConversions: count(raw.unvalued),
    currencyMismatchConversions: count(raw.mismatch),
  };
  const grouped = (
    await c.query(
      `${facts} SELECT goal_id,goal_revision,count(*) conversions,count(*) FILTER(WHERE source='browser') browser_observations,count(DISTINCT session_id) converted_sessions,count(*) FILTER(WHERE value_minor IS NULL) unvalued,count(*) FILTER(WHERE currency_mismatch) mismatch FROM matched GROUP BY goal_id,goal_revision`,
      params,
    )
  ).rows;
  const groupedMoney = (
    await c.query(
      `${facts} SELECT goal_id,goal_revision,currency,sum(value_minor)::text amount FROM matched WHERE value_minor IS NOT NULL GROUP BY goal_id,goal_revision,currency`,
      params,
    )
  ).rows;
  const definitions = (
    await c.query(
      "SELECT DISTINCT d.goal_id,d.revision,d.definition FROM analytics.goal_definitions d JOIN analytics.goal_windows w USING(workspace_id,project_id,site_id,goal_id,revision) WHERE w.starts_at<$2 AND(w.ends_at IS NULL OR w.ends_at>$1) AND d.definition->>'kind'<>'business' ORDER BY d.goal_id,d.revision",
      [base.period.start, base.period.end],
    )
  ).rows;
  const goals: ConversionGoalReportRow[] = definitions
    .filter(
      (d) =>
        (!selection.goalId || d.goal_id === selection.goalId) &&
        (selection.goalRevision === undefined ||
          d.revision === selection.goalRevision),
    )
    .map((d) => {
      const r = grouped.find(
        (x) => x.goal_id === d.goal_id && x.goal_revision === d.revision,
      );
      const convertedSessions = count(r?.converted_sessions);
      return {
        goalId: d.goal_id,
        goalRevision: d.revision,
        name: d.definition.name,
        category: d.definition.category,
        browserObservedConversions: pending
          ? null
          : count(r?.browser_observations),
        serverRequired: d.definition.requireServer,
        conversions: pending ? null : count(r?.conversions),
        convertedSessions,
        conversionRate:
          !pending && denominator !== null && denominator > 0
            ? convertedSessions / denominator
            : null,
        revenueByCurrency: (pending ? [] : groupedMoney)
          .filter(
            (m) => m.goal_id === d.goal_id && m.goal_revision === d.revision,
          )
          .map((m) => ({
            currency: m.currency,
            amountMinor: count(m.amount),
            minorUnitExponent: currencyMinorUnitExponent(m.currency),
          })),
        unvaluedConversions: count(r?.unvalued),
        currencyMismatchConversions: count(r?.mismatch),
      };
    });
  if (selection.goalId || selection.goalRevision !== undefined) {
    available = goals.length > 0;
    if (!available) {
      totals.conversions = null;
      totals.conversionRate = null;
    }
  }
  return { totals, goals, available, pending };
}
