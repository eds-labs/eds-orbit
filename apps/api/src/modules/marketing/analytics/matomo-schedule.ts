import { z } from "zod";
import {
  authorize,
  PROJECT_OWN,
} from "../../../platform/tenancy/permissions.ts";
import { scoped, type DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import {
  audit,
  create,
  data,
  DomainError,
  entity,
  exception,
  list,
  update,
} from "../../../shared.ts";
import {
  matomoGoogleSearchReport,
  matomoImportMethods,
  matomoOrganicReports,
} from "../../../../../../packages/connectors/src/matomo.ts";
import { importMatomoReport } from "./matomo.ts";
import { connectionVerified } from "../../../platform/connections/connections.ts";

/**
 * Saved Matomo import settings. The worker reads yesterday's and today's
 * aggregate reports twice a day. With organic reports enabled, each run also
 * fills at most two dates in a rolling 28-day window. Re-reading corrections
 * preserves the existing metric identities.
 */
export const matomoScheduleInput = z
  .object({
    enabled: z.boolean(),
    organicSearch: z.boolean().optional(),
    connectorId: z.uuid(),
    siteId: z.number().int().positive(),
    siteTimezone: z.string().min(1).max(80),
    currency: z.string().regex(/^[A-Z]{3}$/),
    methods: z
      .array(z.enum(matomoImportMethods))
      .min(1)
      .max(matomoImportMethods.length)
      .refine((methods) => new Set(methods).size === methods.length),
  })
  .strict();

export const MATOMO_INTERVAL_MS = 12 * 3600_000;
const ORGANIC_HISTORY_DAYS = 28;
const ORGANIC_HISTORY_PER_RUN = 2;
type Schedule = z.infer<typeof matomoScheduleInput>;

export async function matomoSchedule(tx: DbTx, scope: Scope) {
  return (await list(tx, scope, "matomo_schedules"))[0] ?? null;
}

export async function configureMatomoSchedule(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
) {
  authorize(scope, PROJECT_OWN, "OWNER_REQUIRED");
  const input = matomoScheduleInput.parse(raw);
  try {
    new Intl.DateTimeFormat("en", { timeZone: input.siteTimezone });
  } catch {
    throw new DomainError("INVALID_TIMEZONE", 400);
  }
  const connector = data(
    await entity(tx, scope, "connectors", input.connectorId),
  );
  if (
    connector.provider !== "matomo" ||
    !connectionVerified(connector.status) ||
    Number(connector.siteId) !== input.siteId
  )
    throw new DomainError("MATOMO_CONNECTOR_SCOPE", 403);
  const existing = await matomoSchedule(tx, scope);
  const previous = matomoScheduleInput.safeParse(
    existing
      ? {
          ...Object.fromEntries(
            Object.keys(matomoScheduleInput.shape).map((key) => [
              key,
              data(existing)[key],
            ]),
          ),
        }
      : null,
  );
  const unchanged =
    previous.success &&
    previous.data.enabled === input.enabled &&
    Boolean(previous.data.organicSearch) === Boolean(input.organicSearch) &&
    previous.data.connectorId === input.connectorId &&
    previous.data.siteId === input.siteId &&
    previous.data.siteTimezone === input.siteTimezone &&
    previous.data.currency === input.currency &&
    previous.data.methods.length === input.methods.length &&
    input.methods.every((method) => previous.data.methods.includes(method));
  const settings = {
    ...input,
    configuredBy: scope.userId,
    configuredAt: new Date().toISOString(),
    lastRunAt: unchanged ? (data(existing).lastRunAt ?? null) : null,
  };
  const row = existing
    ? await update(tx, scope, existing, settings)
    : await create(tx, scope, "matomo_schedules", settings);
  await audit(tx, scope, "matomo.schedule_configured", row.id, {
    enabled: input.enabled,
    methods: input.methods,
  });
  return row;
}

/** When the saved import next becomes due; null when disabled or never run (it then runs on the next visit). */
export async function nextMatomoRunAt(tx: DbTx, scope: Scope) {
  const row = await matomoSchedule(tx, scope);
  if (!row || data(row).enabled !== true) return null;
  const last = Date.parse(data(row).lastRunAt ?? "");
  return Number.isFinite(last) ? new Date(last + MATOMO_INTERVAL_MS) : null;
}

function siteDay(at: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/** Calendar subtraction, not 24 elapsed hours: DST can otherwise skip yesterday. */
export function matomoImportDays(now: Date, zone: string) {
  const today = siteDay(now, zone);
  return [daysBefore(today, 1), today];
}

function daysBefore(day: string, days: number) {
  return new Date(Date.parse(day + "T00:00:00Z") - days * 86400000)
    .toISOString()
    .slice(0, 10);
}

/** Search Console data can arrive several days after the reporting date. */
export function matomoSearchImportDays(today: string) {
  return Array.from({ length: 7 }, (_, index) => daysBefore(today, 7 - index));
}

async function organicHistory(
  tx: DbTx,
  scope: Scope,
  schedule: Schedule,
  now: Date,
  today: string,
) {
  const eligible = Array.from(
    { length: ORGANIC_HISTORY_DAYS - 1 },
    (_, index) => daysBefore(today, index + 2),
  );
  // Rotate the starting date so an unavailable archive cannot starve the rest.
  const offset =
    Math.floor(now.valueOf() / MATOMO_INTERVAL_MS) % eligible.length;
  const dates = [...eligible.slice(offset), ...eligible.slice(0, offset)];
  const completed = await tx.auditEvent.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      resourceId: schedule.connectorId,
      action: "matomo.report_imported",
      AND: [
        { metadata: { path: ["siteId"], equals: schedule.siteId } },
        { metadata: { path: ["segment"], equals: "organic_search" } },
        { metadata: { path: ["timezone"], equals: schedule.siteTimezone } },
        { metadata: { path: ["currency"], equals: schedule.currency } },
        { metadata: { path: ["date"], gte: eligible.at(-1)! } },
        { metadata: { path: ["date"], lte: eligible[0]! } },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 400,
    select: { metadata: true },
  });
  const observed = new Set(
    completed.map(({ metadata }) => {
      const item = metadata as { date: string; method: string };
      return `${item.date}:${item.method}`;
    }),
  );
  return dates
    .map((date) => ({
      date,
      methods: matomoOrganicReports.filter(
        (method) => !observed.has(`${date}:${method}`),
      ),
    }))
    .filter((row) => row.methods.length)
    .slice(0, ORGANIC_HISTORY_PER_RUN);
}

/** Worker entry: runs due imports for one project and records failures. */
export async function runScheduledMatomo(scope: Scope, now = new Date()) {
  const due = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const row = await matomoSchedule(tx, scope);
    if (!row || data(row).enabled !== true) return null;
    const last = Date.parse(data(row).lastRunAt ?? "");
    if (Number.isFinite(last) && now.valueOf() - last < MATOMO_INTERVAL_MS)
      return null;
    // Compare-and-swap the run so a slow import cannot start twice.
    await update(tx, scope, row, {
      ...data(row),
      lastRunAt: now.toISOString(),
    });
    const schedule = data(row) as Schedule;
    const days = matomoImportDays(now, schedule.siteTimezone);
    const history = schedule.organicSearch
      ? await organicHistory(tx, scope, schedule, now, days[1]!)
      : [];
    return { schedule, days, history };
  });
  if (!due) return { ran: false };
  const { schedule, days, history } = due;
  let failed = 0;
  const daily = schedule.methods.flatMap((method) =>
    (method === matomoGoogleSearchReport
      ? matomoSearchImportDays(days[1]!)
      : days
    ).map((date) => ({ method, date, segment: undefined })),
  );
  const organic = schedule.organicSearch
    ? [
        ...days.map((date) => ({ date, methods: matomoOrganicReports })),
        ...history,
      ].flatMap(({ date, methods }) =>
        methods.map((method) => ({
          method,
          date,
          segment: "organic_search" as const,
        })),
      )
    : [];
  for (const { method, date, segment } of [...organic, ...daily]) {
    try {
      await importMatomoReport(
        { ...scope, role: "owner" },
        {
          connectorId: schedule.connectorId,
          siteId: schedule.siteId,
          date,
          siteTimezone: schedule.siteTimezone,
          currency: schedule.currency,
          method,
          ...(segment ? { segment } : {}),
        },
      );
    } catch (error) {
      failed++;
      if (
        error instanceof DomainError &&
        [
          "MATOMO_AUTHENTICATION_FAILED",
          "MATOMO_RATE_LIMITED",
          "MATOMO_CONNECTOR_SCOPE",
          "CREDENTIAL_CONFIGURATION_REQUIRED",
          "CONNECTOR_CHANGED",
        ].includes(error.code)
      )
        break;
    }
  }
  if (failed)
    await scoped(scope.workspaceId, scope.projectId, (tx) =>
      exception(
        tx,
        scope,
        "MATOMO_SCHEDULED_IMPORT_FAILED",
        schedule.connectorId,
      ),
    );
  return { ran: true, failed };
}
