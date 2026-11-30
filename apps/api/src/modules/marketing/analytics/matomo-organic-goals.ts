import { Prisma, type DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import type { MatomoScheduleSettings } from "./matomo-schedule.ts";
import { matomoDayOffset, matomoWindowDates } from "./matomo-sync-data.ts";

type DailyCount = { date: string; goalId: number | null; count: number | null };
type Goal = { id: number; name: string };

export function summarizeOrganicGoals(
  goals: Goal[],
  dates: string[],
  rows: DailyCount[],
) {
  // A rate needs one visit total and one confirmed goal measurement for each site day.
  const counts = new Map<string, number | null>();
  for (const row of rows) {
    const key = row.date + ":" + (row.goalId ?? "visits");
    counts.set(key, counts.has(key) ? null : row.count);
  }
  return goals.map((goal) => {
    let visits = 0,
      convertedVisits = 0,
      coveredDays = 0;
    for (const date of dates) {
      const denominator = counts.get(date + ":visits");
      const numerator = counts.get(date + ":" + goal.id);
      if (
        denominator == null ||
        numerator == null ||
        numerator < 0 ||
        numerator > denominator
      )
        continue;
      visits += denominator;
      convertedVisits += numerator;
      coveredDays++;
    }
    return {
      ...goal,
      coveredDays,
      visits: coveredDays ? visits : null,
      convertedVisits: coveredDays ? convertedVisits : null,
      rate:
        coveredDays === dates.length && visits > 0
          ? convertedVisits / visits
          : null,
    };
  });
}

export async function readOrganicGoalRates(
  tx: DbTx,
  scope: Scope,
  settings: MatomoScheduleSettings,
  days: number,
  today: string,
) {
  const tracking = settings.organicGoalTracking;
  if (!settings.organicSearch || !tracking) return null;
  const firstDay = matomoDayOffset(today, 1 - days);
  const window = {
    startDate: firstDay < tracking.since ? tracking.since : firstDay,
    endDate: today,
  };
  const dates = matomoWindowDates(window);
  const ids = tracking.goals.map((goal) => goal.id);
  const rows = await tx.$queryRaw<DailyCount[]>(Prisma.sql`
    SELECT data->>'date' AS date, (data->>'goalId')::int AS "goalId",
      CASE WHEN data->>'reportMethod' = 'VisitsSummary.get' THEN (data->>'sessions')::bigint::float8
           WHEN data->'goalsConfigured' = 'true'::jsonb THEN (data->>'convertedSessions')::bigint::float8 END AS count
    FROM "Entity"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND kind = 'metrics' AND data->>'source' = 'matomo' AND data->'synthetic' = 'false'::jsonb
      AND data->>'connectorId' = ${settings.connectorId} AND data->'siteId' = to_jsonb(${settings.siteId}::bigint)
      AND data->>'timezone' = ${settings.siteTimezone} AND data->>'currency' = ${settings.currency}
      AND data->>'segment' = 'organic_search' AND data->>'date' BETWEEN ${window.startDate} AND ${window.endDate}
      AND (data->>'reportMethod' = 'VisitsSummary.get' OR
        (data->>'reportMethod' = 'Goals.get' AND (data->>'goalId')::int IN (${Prisma.join(ids)})))
  `);
  return {
    ...window,
    expectedDays: dates.length,
    goals: summarizeOrganicGoals(tracking.goals, dates, rows),
  };
}
