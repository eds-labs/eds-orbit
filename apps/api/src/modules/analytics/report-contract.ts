import { z } from "zod";
import { analyticsMetricDefinitions } from "../../../../../packages/analytics-store/src/reporting.ts";
export const analyticsMetricDefinition = z.enum(analyticsMetricDefinitions);
export const analyticsRealtimeQuery = z.strictObject({
  metricDefinition: analyticsMetricDefinition.optional(),
});
export const analyticsDimensions = [
  "date",
  "page",
  "entry",
  "exit",
  "source",
  "searchEngine",
  "referrer",
  "social",
  "campaign",
  "device",
  "browser",
  "os",
  "event",
  "country",
  "region",
] as const;
const label = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[^\p{C}]+$/u);
const cleanPage = z
  .string()
  .url()
  .max(2048)
  .refine((value) => {
    try {
      const u = new URL(value);
      return (
        ["http:", "https:"].includes(u.protocol) &&
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash
      );
    } catch {
      return false;
    }
  }, "SANITIZED_HTTP_URL_REQUIRED");
const integer = (min: number, max: number, fallback: number) =>
  z.preprocess(
    (value) =>
      value === undefined
        ? fallback
        : typeof value === "string" && /^\d+$/.test(value)
          ? Number(value)
          : value,
    z.int().min(min).max(max),
  );
export const analyticsReportQuery = z
  .strictObject({
    startDate: z.iso.date().optional(),
    endDate: z.iso.date().optional(),
    compare: z.enum(["none", "previous", "year"]).default("none"),
    dimension: z.enum(analyticsDimensions).default("date"),
    limit: integer(1, 200, 100),
    offset: integer(0, 10000, 0),
    filterPage: cleanPage.optional(),
    filterSource: label.optional(),
    filterReferrer: label.optional(),
    filterCampaign: label.optional(),
    filterDevice: z.enum(["desktop", "mobile", "tablet", "unknown"]).optional(),
    filterBrowser: z
      .enum(["firefox", "edge", "chrome", "safari", "other"])
      .optional(),
    filterOs: z
      .enum(["windows", "macos", "linux", "android", "ios", "other"])
      .optional(),
    filterEvent: label.optional(),
    filterCountry: label.optional(),
    filterRegion: label.optional(),
    filterSearchEngine: label.optional(),
    filterSocial: label.optional(),
  })
  .superRefine((query, ctx) => {
    if (Boolean(query.startDate) !== Boolean(query.endDate))
      ctx.addIssue({ code: "custom", message: "ANALYTICS_DATE_PAIR_REQUIRED" });
    if (query.startDate && query.endDate) {
      const days =
        (Date.parse(query.endDate) - Date.parse(query.startDate)) / 86400000;
      if (days < 0 || days >= 366)
        ctx.addIssue({
          code: "custom",
          message: "ANALYTICS_DATE_RANGE_INVALID",
        });
    }
  });
export const nativeAnalyticsReportQuery = analyticsReportQuery.safeExtend(
  analyticsRealtimeQuery.shape,
);
export type AnalyticsReportQuery = z.output<typeof analyticsReportQuery>;
export function siteToday(timezone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const p = (kind: string) => parts.find((part) => part.type === kind)!.value;
  return `${p("year")}-${p("month")}-${p("day")}`;
}
export function reportPeriod(
  query: Pick<AnalyticsReportQuery, "startDate" | "endDate">,
  timezone: string,
  now = new Date(),
) {
  const today = siteToday(timezone, now);
  const endDate = query.endDate ?? today;
  const startDate =
    query.startDate ??
    new Date(Date.parse(endDate) - 27 * 86400000).toISOString().slice(0, 10);
  return { startDate, endDate };
}
