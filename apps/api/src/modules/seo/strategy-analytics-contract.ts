import { z } from "zod";
import type {
  AnalyticsPeriod,
  AnalyticsSummaryState,
  OrganicAnalyticsCoverage,
} from "../../platform/analytics/summary.ts";
import { DAY_MS } from "./intelligence-store.ts";

export const seoConversionCategories = [
  "registration",
  "download_click",
  "sale",
  "subscription",
  "business_goal",
  "free_tool",
] as const;
export type SeoConversionCategory = (typeof seoConversionCategories)[number];

export const seoOutcomeGoalInput = z.strictObject({
  externalGoalId: z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/),
  label: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\p{C}]+$/u),
  category: z.enum(seoConversionCategories),
  entryUrl: z.string().url().max(2048).nullable().optional(),
});
export type SeoOutcomeGoalInput = z.output<typeof seoOutcomeGoalInput>;
export type SeoOutcomeGoalMapping = Required<SeoOutcomeGoalInput> & {
  id: string;
  updatedAt: string;
};

const outcomeFields = {
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  page: z.string().url().max(2048).optional(),
};
export const seoOutcomeQueryObject = z.strictObject(outcomeFields);
export const seoOutcomeQuery = seoOutcomeQueryObject.refine(
  ({ startDate, endDate }) => {
    if (!startDate || !endDate) return !startDate && !endDate;
    const days = (Date.parse(endDate) - Date.parse(startDate)) / DAY_MS;
    return days >= 0 && days < 90;
  },
  "SEO_OUTCOME_DATE_RANGE_INVALID",
);
export type SeoOutcomeQuery = z.output<typeof seoOutcomeQuery>;

export type SeoOutcomeState = AnalyticsSummaryState;

export type SeoOutcomeAnalytics = {
  websiteId: string;
  searchConsole: {
    state: SeoOutcomeState;
    period: AnalyticsPeriod;
    timezone: string;
    aggregation: "property_daily";
    clicks: number | null;
    impressions: number | null;
    coverage: OrganicAnalyticsCoverage | null;
    dataThrough: string | null;
    pageCoverage: "returned_rows" | "not_imported" | "unavailable";
    pageFetchedAt: string | null;
    comparisonKey: string | null;
    warnings: string[];
  };
  analytics: {
    metricDefinition?: string | null;
    source: string | null;
    state: SeoOutcomeState;
    period: AnalyticsPeriod;
    timezone: string | null;
    aggregation: "site_daily";
    attribution: string | null;
    visits: number | null;
    pageViews: number | null;
    conversions: number | null;
    conversionRate: number | null;
    coverage: OrganicAnalyticsCoverage | null;
    pageCoverage: OrganicAnalyticsCoverage | null;
    dataThrough: string | null;
    comparisonKey: string | null;
    warnings: string[];
  };
  landingPages: Array<{
    url: string;
    googleClicks: number | null;
    googleImpressions: number | null;
    organicEntryVisits: number | null;
  }>;
  goals: Array<{
    mapping: SeoOutcomeGoalMapping;
    visits: number | null;
    convertedVisits: number | null;
    conversions: number | null;
    rate: number | null;
    coverage: OrganicAnalyticsCoverage;
    state: SeoOutcomeState;
    attribution: string | null;
    comparisonKey: string;
  }>;
  warnings: string[];
};

export type SeoOutcomeGoalCatalog = {
  source: string | null;
  state: SeoOutcomeState;
  options: Array<{ externalGoalId: string; label: string }>;
  mappings: SeoOutcomeGoalMapping[];
  warnings: string[];
};
