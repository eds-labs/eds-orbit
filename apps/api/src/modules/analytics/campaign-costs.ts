import type { AnalyticsSiteAttributionReport } from "../../../../../packages/module-contracts/src/analytics-attribution.ts";
import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  currencyMinorUnitExponent,
  currencySchema,
} from "../../../../../packages/analytics-store/src/conversion-contract.ts";
import { currentAnalyticsConsumer } from "../../platform/analytics/consumer.ts";
import { PROJECT_READ } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { savedCampaigns } from "./campaign-contract.ts";
import { readAnalyticsCampaignCostBinding } from "./service.ts";

type CostBinding = NonNullable<
  z.output<typeof savedCampaigns>[number]["costBinding"]
>;
type Period = { startDate: string; endDate: string; timezone: string };
const DAY_MS = 86400_000;
const costRow = z.object({
  importProvenance: z.literal("csv_import"),
  costUnit: z.literal("major-two-decimal-to-micros-v1"),
  dateInterpretation: z.literal("source-local-calendar-day"),
  date: z.iso.date(),
  spendMinor: z.string().regex(/^\d{1,15}$/),
  costMicros: z.int().nonnegative(),
  clicks: z.int().nonnegative().nullable(),
  synthetic: z.literal(false),
  correctedBy: z.never().optional(),
  source: z.string(),
  accountId: z.string(),
  campaignId: z.string(),
  currency: currencySchema,
  timezone: z.string(),
});

/** Costs are sourced from exact daily calendar facts with explicit account lineage. */
export function verifiedCampaignCosts(
  rows: Array<{ data: unknown; updatedAt: Date }>,
  mapping: CostBinding,
  period: Period,
  now = new Date(),
) {
  if (
    !currencySchema.safeParse(mapping.currency).success ||
    currencyMinorUnitExponent(mapping.currency) !== 2 ||
    mapping.timezone !== period.timezone ||
    /^(manual|csv)$/i.test(mapping.source) ||
    /^(manual|csv)$/i.test(mapping.accountId) ||
    period.endDate >=
      now.toLocaleDateString("sv-SE", { timeZone: period.timezone })
  )
    return null;
  const days =
    1 + (Date.parse(period.endDate) - Date.parse(period.startDate)) / DAY_MS;
  if (!Number.isInteger(days) || days < 1 || days > 366 || rows.length !== days)
    return null;
  const uniqueDates = new Set<string>();
  let total = 0;
  let clicks: number | null = 0;
  let latest = 0;
  for (const row of rows) {
    const parsed = costRow.safeParse(row.data);
    if (!parsed.success) return null;
    const value = parsed.data;
    if (
      value.source !== mapping.source ||
      value.accountId !== mapping.accountId ||
      value.campaignId !== mapping.externalCampaignId ||
      value.currency !== mapping.currency ||
      value.timezone !== mapping.timezone ||
      value.date < period.startDate ||
      value.date > period.endDate ||
      uniqueDates.has(value.date) ||
      BigInt(value.spendMinor) * 10000n !== BigInt(value.costMicros)
    )
      return null;
    uniqueDates.add(value.date);
    total += value.costMicros;
    if (!Number.isSafeInteger(total)) return null;
    clicks =
      clicks !== null && value.clicks !== null ? clicks + value.clicks : null;
    if (clicks !== null && !Number.isSafeInteger(clicks)) return null;
    latest = Math.max(latest, row.updatedAt.getTime());
  }
  return {
    ...period,
    costMicros: total,
    currency: mapping.currency,
    clicks,
    source: mapping.source,
    dataThrough: new Date(latest).toISOString(),
    complete: true,
  };
}

export async function readCampaignCosts(
  scope: Scope,
  siteId: string,
  campaignId: string,
  period: Period,
) {
  try {
    const current = await currentAnalyticsConsumer(
      scope,
      "marketing",
      PROJECT_READ,
    );
    const fact = await scoped(
      scope.workspaceId,
      scope.projectId,
      async (tx) => {
        const mapping = await readAnalyticsCampaignCostBinding(
          tx,
          current,
          siteId,
          campaignId,
        );
        if (!mapping) return null;
        const rows = await tx.entity.findMany({
          where: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            kind: "metrics",
            AND: [
              { data: { path: ["importProvenance"], equals: "csv_import" } },
              { data: { path: ["source"], equals: mapping.source } },
              { data: { path: ["accountId"], equals: mapping.accountId } },
              {
                data: {
                  path: ["campaignId"],
                  equals: mapping.externalCampaignId,
                },
              },
              { data: { path: ["date"], gte: period.startDate } },
              { data: { path: ["date"], lte: period.endDate } },
            ],
          },
          select: { data: true, updatedAt: true },
          take: 367,
        });
        return verifiedCampaignCosts(rows, mapping, period);
      },
    );
    if (!fact) return null;
    await currentAnalyticsConsumer(scope, "marketing", PROJECT_READ);
    return {
      ...fact,
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      campaign: campaignId,
    };
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status))
      return null;
    throw error;
  }
}

export function attributedCampaignPerformance(
  report: AnalyticsSiteAttributionReport,
  fact: Awaited<ReturnType<typeof readCampaignCosts>>,
  now = new Date(),
) {
  const { campaignId, period, quality, macroGoalId, lookbackDays } = report;
  if (!fact || !campaignId)
    return {
      costMicros: null,
      currency: null,
      cpcMicros: null,
      cpaMicros: null,
      roas: null,
      reasons: ["COST_DATA_UNAVAILABLE"],
    };
  if (
    fact.campaign !== campaignId ||
    fact.startDate !== period.startDate ||
    fact.endDate !== period.endDate ||
    fact.timezone !== period.timezone
  ) {
    return {
      costMicros: null,
      currency: null,
      cpcMicros: null,
      cpaMicros: null,
      roas: null,
      reasons: ["COST_ATTRIBUTION_MISMATCH"],
    };
  }
  const equivalent =
    quality.status === "observed" &&
    quality.samePeriodConfirmedAcquisition === true &&
    !report.page &&
    !report.sourceFilter &&
    Date.parse(period.end) + (lookbackDays + 1) * DAY_MS <= now.getTime();
  const confirmedMacro = macroGoalId && quality.macroGoalConfigured === true;
  const row =
    report.dimension === "campaign" &&
    report.rows.length === 1 &&
    report.rows[0]?.campaignId === campaignId
      ? report.rows[0]
      : null;
  const outcomes = row?.macroConversions;
  const amounts = row?.grossPaidByCurrency;
  const amount =
    amounts?.length === 1 && amounts[0]?.currency === fact.currency
      ? amounts[0]
      : null;
  const micros = amount
    ? Number(amount.amountMinor) * 10 ** (6 - amount.minorUnitExponent)
    : null;
  return {
    costMicros: fact.costMicros,
    currency: fact.currency,
    cpcMicros: fact.clicks ? fact.costMicros / fact.clicks : null,
    cpaMicros:
      equivalent && confirmedMacro && outcomes
        ? fact.costMicros / outcomes
        : null,
    roas:
      equivalent &&
      quality.paidRevenueComplete === true &&
      micros !== null &&
      Number.isSafeInteger(micros) &&
      fact.costMicros > 0
        ? micros / fact.costMicros
        : null,
    reasons: [
      ...(!equivalent ? ["ATTRIBUTION_COST_COHORT_UNVERIFIED"] : []),
      ...(!row ? ["CAMPAIGN_DIMENSION_REQUIRED"] : []),
      ...(!confirmedMacro ? ["CPA_MACRO_GOAL_REQUIRED"] : []),
      ...(quality.paidRevenueComplete !== true ||
      micros === null ||
      !Number.isSafeInteger(micros)
        ? ["REVENUE_CURRENCY_OR_COVERAGE_MISMATCH"]
        : []),
    ],
  };
}
