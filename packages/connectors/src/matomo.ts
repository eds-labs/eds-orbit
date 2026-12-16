import { z } from "zod";
import { ConnectorError, jsonTransport, type HttpOptions } from "./http.ts";
export const matomoGoogleSearchReport =
  "SearchEngineKeywordsPerformance.getKeywordsGoogleWeb";
export const matomoOrganicReports = [
  "VisitsSummary.get",
  "Actions.get",
  "Actions.getEntryPageUrls",
  "Goals.get",
  "Referrers.getSearchEngines",
] as const;
export const matomoImportMethods = [
  "VisitsSummary.get",
  "Actions.getPageUrls",
  "Actions.getEntryPageUrls",
  "Actions.get",
  "Referrers.getCampaigns",
  "Referrers.getSearchEngines",
  "Goals.get",
  matomoGoogleSearchReport,
] as const;
export const matomoMethods = [
  ...matomoImportMethods,
  "Goals.getGoals",
] as const;
export type MatomoReportInput = {
  siteId: number;
  method: (typeof matomoMethods)[number];
  period: "day" | "week" | "month" | "year" | "range";
  date: string;
  siteTimezone: string;
  goalId?: number;
  segment?: "organic_search";
};
function matomoReportError(result: { message?: unknown }) {
  const message =
    typeof result.message === "string" ? result.message.slice(0, 512) : "";
  if (
    /(?:token_auth|authentication token).{0,45}(?:invalid|not valid|expired|incorrect)|invalid.{0,24}(?:token_auth|authentication token)|authentication failed/i.test(
      message,
    )
  )
    return new ConnectorError("MATOMO_AUTHENTICATION_FAILED", "rejected");
  if (
    /you (?:can(?:not|'t)|do not have permission to) access|requires ['"](?:view|admin|superuser)['"] access|insufficient permissions/i.test(
      message,
    )
  )
    return new ConnectorError("MATOMO_PERMISSION_DENIED", "rejected");
  return new ConnectorError("REPORT_UNAVAILABLE", "rejected");
}

/** Complete means the unpaginated daily summary response was observed, never a visitor census. */
function completeDailySummary(input: MatomoReportInput, result: unknown) {
  if (
    input.method !== "VisitsSummary.get" ||
    input.period !== "day" ||
    input.segment ||
    !result ||
    typeof result !== "object" ||
    Array.isArray(result)
  )
    return false;
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: input.siteTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  if (`${part("year")}-${part("month")}-${part("day")}` <= input.date)
    return false;
  const row = result as Record<string, unknown>;
  const validCount = (value: unknown) => {
    if (
      typeof value !== "number" &&
      !(typeof value === "string" && /^\d+$/.test(value))
    )
      return false;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 0;
  };
  if (!validCount(row.nb_visits) || !validCount(row.nb_actions)) return false;
  const counts = [
    "nb_uniq_visitors",
    "nb_users",
    "max_actions",
    "bounce_count",
    "sum_visit_length",
    "nb_visits_converted",
    "nb_pageviews",
  ];
  return (
    counts.every((key) => row[key] === undefined || validCount(row[key])) &&
    Object.values(row).every(
      (value) => value === null || typeof value !== "object",
    )
  );
}

export function createMatomoClient(
  options: HttpOptions & { allowedSiteIds: number[] },
) {
  const call = jsonTransport(options);
  return {
    capabilities: { reports: matomoMethods, writes: false, wordpress: false },
    async report(input: MatomoReportInput) {
      if (
        !Number.isSafeInteger(input.siteId) ||
        input.siteId <= 0 ||
        !options.allowedSiteIds.includes(input.siteId)
      )
        throw new ConnectorError("SITE_NOT_ALLOWED");
      if (
        !matomoMethods.includes(input.method) ||
        !["day", "week", "month", "year", "range"].includes(input.period)
      )
        throw new ConnectorError("REPORT_NOT_ALLOWED");
      const dates = input.date.split(",");
      if (
        dates.length !== (input.period === "range" ? 2 : 1) ||
        dates.some(
          (x) =>
            !/^\d{4}-\d{2}-\d{2}$/.test(x) ||
            Number.isNaN(Date.parse(x)) ||
            new Date(x).toISOString().slice(0, 10) !== x,
        ) ||
        (dates[1] && dates[1] < dates[0]!)
      )
        throw new ConnectorError("INVALID_DATE_RANGE");
      try {
        new Intl.DateTimeFormat("en", { timeZone: input.siteTimezone });
      } catch {
        throw new ConnectorError("INVALID_TIMEZONE");
      }
      if (
        input.goalId !== undefined &&
        (!Number.isSafeInteger(input.goalId) ||
          input.goalId <= 0 ||
          input.method !== "Goals.get")
      )
        throw new ConnectorError("INVALID_GOAL");
      const body = new URLSearchParams({
        module: "API",
        method: input.method,
        idSite: String(input.siteId),
        period: input.period,
        date: input.date,
        format: "JSON",
        token_auth: options.token,
        filter_limit: "1000",
        format_metrics: "0",
      });
      if (input.goalId !== undefined) body.set("idGoal", String(input.goalId));
      if (input.segment !== undefined) {
        if (
          input.segment !== "organic_search" ||
          !matomoOrganicReports.some((method) => method === input.method)
        )
          throw new ConnectorError("SEGMENT_NOT_ALLOWED");
        body.set("segment", "referrerType==search");
      }
      if (
        ["Actions.getPageUrls", "Actions.getEntryPageUrls"].includes(
          input.method,
        )
      )
        body.set("flat", "1");
      if (input.method === matomoGoogleSearchReport)
        body.set("showColumns", "nb_clicks,nb_impressions");
      const result = await call("index.php", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      if (
        result &&
        typeof result === "object" &&
        "result" in result &&
        result.result === "error"
      )
        throw matomoReportError(result as { message?: unknown });
      if (
        !Array.isArray(result) &&
        !z.record(z.string(), z.unknown()).safeParse(result).success
      )
        throw new ConnectorError("INVALID_PROVIDER_RESPONSE", "rejected");
      return {
        source: "matomo" as const,
        siteId: input.siteId,
        method: input.method,
        period: input.period,
        date: input.date,
        siteTimezone: input.siteTimezone,
        ...(input.segment ? { segment: input.segment } : {}),
        fetchedAt: new Date().toISOString(),
        data: result,
        complete: completeDailySummary(input, result),
        limit: 1000,
        goalsConfigured:
          input.method === "Goals.getGoals" && Array.isArray(result)
            ? result.length > 0
            : null,
      };
    },
  };
}
