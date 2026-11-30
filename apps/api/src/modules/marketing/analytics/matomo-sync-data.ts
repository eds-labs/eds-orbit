import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import {
  matomoGoogleSearchReport,
  matomoOrganicReports,
} from "../../../../../../packages/connectors/src/matomo.ts";
import type { MatomoImportInput } from "./matomo.ts";
import type { MatomoScheduleSettings } from "./matomo-schedule.ts";

export const matomoSyncDays = z.union([
  z.literal(7),
  z.literal(28),
  z.literal(90),
  z.literal(180),
  z.literal(365),
]);
export const matomoSyncMode = z.enum(["historical", "missing", "incremental"]);
export const matomoSyncInput = z.strictObject({
  days: matomoSyncDays.default(28),
  mode: matomoSyncMode.default("missing"),
});
export const matomoCoverageInput = z.strictObject({
  days: matomoSyncDays.default(28),
});
export const matomoSyncWindow = z.strictObject({
  startDate: z.iso.date(),
  endDate: z.iso.date(),
});

export type MatomoSyncInput = z.infer<typeof matomoSyncInput>;
export type MatomoWindow = z.infer<typeof matomoSyncWindow>;

export function matomoSiteDay(at: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

export function matomoDayOffset(day: string, offset: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + offset * 86400000)
    .toISOString()
    .slice(0, 10);
}

export function matomoWindowDates(window: MatomoWindow) {
  const days: string[] = [];
  for (
    let date = window.startDate;
    date <= window.endDate;
    date = matomoDayOffset(date, 1)
  )
    days.push(date);
  return days;
}

export function matomoDateWindow(
  now: Date,
  siteTimezone: string,
  input: MatomoSyncInput,
): MatomoWindow {
  const today = matomoSiteDay(now, siteTimezone);
  return input.mode === "incremental"
    ? { startDate: matomoDayOffset(today, -7), endDate: today }
    : {
        startDate: matomoDayOffset(today, -input.days),
        endDate: matomoDayOffset(today, -1),
      };
}

export function matomoSyncSteps(
  settings: MatomoScheduleSettings,
  window: MatomoWindow,
  mode: MatomoSyncInput["mode"],
): MatomoImportInput[] {
  const { connectorId, siteId, siteTimezone, currency } = settings;
  const correctionStart =
    mode === "incremental"
      ? matomoDayOffset(window.endDate, -3)
      : window.startDate;
  return matomoWindowDates(window).flatMap((date) => {
    const methods = settings.methods
      .filter(
        (method) =>
          mode !== "incremental" ||
          (method === matomoGoogleSearchReport
            ? date !== window.endDate
            : date >= correctionStart),
      )
      .map((method) => ({ method }));
    const organic =
      settings.organicSearch && date >= correctionStart
        ? matomoOrganicReports.map((method) => ({
            method,
            segment: "organic_search" as const,
          }))
        : [];
    const tracking = settings.organicGoalTracking;
    const goals =
      organic.length && tracking && date >= tracking.since
        ? tracking.goals.map((goal) => ({
            method: "Goals.get" as const,
            segment: "organic_search" as const,
            goalId: goal.id,
          }))
        : [];
    return [...methods, ...organic, ...goals].map((report) => ({
      connectorId,
      siteId,
      siteTimezone,
      currency,
      date,
      ...report,
    }));
  });
}

export function matomoStepKey(step: {
  date: string;
  method: string;
  segment?: string | null;
  goalId?: number | null;
}) {
  return JSON.stringify([
    step.date,
    step.method,
    step.segment || "",
    step.goalId ?? null,
  ]);
}

type Observed = {
  date: string;
  method: string;
  segment: string | null;
  goalId: number | null;
  fetchedAt: string | null;
};

/** Read daily evidence from the same versioned metrics that SEO and Marketing use. */
export function observedMatomoDays(
  tx: DbTx,
  scope: Scope,
  site: MatomoScheduleSettings,
  window: MatomoWindow,
) {
  return tx.$queryRaw<Observed[]>(Prisma.sql`
    SELECT "data"->>'date' AS "date", "data"->>'reportMethod' AS "method",
      "data"->>'segment' AS "segment", ("data"->>'goalId')::int AS "goalId", max("data"->>'providerFetchedAt') AS "fetchedAt"
    FROM "Entity"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND "kind" = 'metrics' AND "data"->>'source' = 'matomo'
      AND "data"->'synthetic' = 'false'::jsonb
      AND "data"->>'connectorId' = ${site.connectorId}
      AND "data"->'siteId' = to_jsonb(${site.siteId}::bigint)
      AND "data"->>'timezone' = ${site.siteTimezone}
      AND "data"->>'currency' = ${site.currency}
      AND "data"->>'date' BETWEEN ${window.startDate} AND ${window.endDate}
      AND CASE "data"->>'reportMethod'
        WHEN 'VisitsSummary.get' THEN jsonb_typeof("data"->'sessions') = 'number'
        WHEN 'Actions.get' THEN jsonb_typeof("data"->'pageviews') = 'number'
        WHEN 'Goals.get' THEN ("data"->>'accountId' LIKE '%:goal:all%' OR
          ("data"->>'segment' = 'organic_search' AND jsonb_typeof("data"->'goalId') = 'number'
           AND "data"->'goalsConfigured' = 'true'::jsonb AND jsonb_typeof("data"->'convertedSessions') = 'number'))
        ELSE false
      END
    GROUP BY "data"->>'date', "data"->>'reportMethod', "data"->>'segment', "data"->>'goalId'
  `);
}

export async function coveredMatomoSteps(
  tx: DbTx,
  scope: Scope,
  site: MatomoScheduleSettings,
  window: MatomoWindow,
) {
  const rows = await observedMatomoDays(tx, scope, site, window);
  // Empty detail reports still have a receipt. Visit coverage always uses a
  // measured count, so an empty or omitted visit response can be repaired.
  const receipts = await tx.$queryRaw<
    Array<{ date: string; method: string; segment: string | null }>
  >(Prisma.sql`
    SELECT DISTINCT metadata->>'date' AS "date", metadata->>'method' AS "method",
      metadata->>'segment' AS "segment"
    FROM "AuditEvent"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND "action" = 'matomo.report_imported' AND "resourceId" = ${site.connectorId}
      AND metadata->'siteId' = to_jsonb(${site.siteId}::bigint)
      AND metadata->>'timezone' = ${site.siteTimezone}
      AND metadata->>'currency' = ${site.currency}
      AND metadata->>'date' BETWEEN ${window.startDate} AND ${window.endDate}
      AND metadata->>'method' NOT IN ('VisitsSummary.get', 'Actions.get', 'Goals.get')
  `);
  return new Set([...rows, ...receipts].map(matomoStepKey));
}
