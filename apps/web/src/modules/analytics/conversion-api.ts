import type { AnalyticsSite } from "./api";
export const goalCategories = [
  "custom",
  "registration",
  "download",
  "store_click",
  "purchase",
  "subscription",
] as const;
export type GoalCategory = (typeof goalCategories)[number];
export type GoalDefinition = {
  id: string;
  revision: number;
  name: string;
  kind: "url" | "event";
  match: string;
  category: GoalCategory;
  enabled: boolean;
  requireServer: boolean;
  currency?: string;
};
export type FunnelDefinition = {
  id: string;
  revision: number;
  name: string;
  enabled: boolean;
  steps: { goalId: string; goalRevision: number }[];
  windowSeconds: number;
};
export type ConversionConfiguration = {
  site: AnalyticsSite;
  goals: GoalDefinition[];
  funnels: FunnelDefinition[];
  canManage: boolean;
};
/** Revisions identify immutable matching semantics; unchanged definitions keep theirs. */
export function reviseDefinitions<T extends { id: string; revision: number }>(
  draft: T[],
  saved: T[],
): T[] {
  return draft.map((item) => {
    const previous = saved.find((value) => value.id === item.id);
    if (!previous) return { ...item, revision: 1 };
    const { revision: _next, ...next } = item;
    const { revision: _previous, ...before } = previous;
    return {
      ...item,
      revision:
        previous.revision +
        (JSON.stringify(next) === JSON.stringify(before) ? 0 : 1),
    };
  });
}
export function configurationPayload(
  draft: Pick<ConversionConfiguration, "goals" | "funnels">,
  saved: ConversionConfiguration,
) {
  const goals = reviseDefinitions(draft.goals, saved.goals);
  const funnels = reviseDefinitions(
    draft.funnels.map((funnel) => ({
      ...funnel,
      steps: funnel.steps.map((step) => ({
        ...step,
        goalRevision:
          goals.find((goal) => goal.id === step.goalId)?.revision ??
          step.goalRevision,
      })),
    })),
    saved.funnels,
  );
  return { version: saved.site.version, goals, funnels };
}
export type ConversionTotals = {
  conversions: number | null;
  convertedSessions: number;
  conversionRate: number | null;
  revenueByCurrency: {
    currency: string;
    amountMinor: number;
    minorUnitExponent: number;
  }[];
  unvaluedConversions: number;
  currencyMismatchConversions: number;
};
export type ConversionReport = import("./report-api").AnalyticsReport & {
  totals: ConversionTotals;
  goals: (ConversionTotals & {
    goalId: string;
    goalRevision: number;
    name: string;
    category: GoalCategory;
  })[];
};
export type FunnelReport = Pick<
  import("./report-api").AnalyticsReport,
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
export function currencyValue(
  value: ConversionTotals["revenueByCurrency"][number],
  locale: string,
) {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: value.currency,
    minimumFractionDigits: value.minorUnitExponent,
    maximumFractionDigits: value.minorUnitExponent,
  }).format(value.amountMinor / 10 ** value.minorUnitExponent);
}
