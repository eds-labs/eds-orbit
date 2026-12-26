import { z } from "zod";
export const comparisonQuery = z
  .strictObject({
    importId: z.uuid().transform((v) => v.toLowerCase()),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
  })
  .refine(
    (v) =>
      Date.parse(v.endDate) >= Date.parse(v.startDate) &&
      Date.parse(v.endDate) - Date.parse(v.startDate) < 31 * 86400000,
    "COMPARISON_RANGE_MAX_31_DAYS",
  );
export const comparisonMetrics = [
  "pageviews",
  "sessions",
  "visitors",
  "conversions",
] as const;
export type ComparisonMetric = (typeof comparisonMetrics)[number];
export type ComparisonValues = Record<ComparisonMetric, number | null>;
export type ComparisonDay = {
  date: string;
  closed: boolean;
  comparable: boolean;
  reasons: string[];
  native: ComparisonValues & {
    dataThrough: string | null;
    quality: { status: string; reasons: string[] };
  };
  matomo: ComparisonValues & {
    dataThrough: string | null;
    metricDefinition: string;
  };
  goalComparisons?: {
    externalGoalId: string;
    nativeGoalId: string;
    nativeGoalRevision: number;
    nativeGoalName: string | null;
    definition: "mapped-browser-goal-observations-v1";
    native: number | null;
    matomo: number | null;
    delta: { absolute: number; relative: number | null } | null;
  }[];
  delta: Record<
    ComparisonMetric,
    { absolute: number; relative: number | null } | null
  >;
};
