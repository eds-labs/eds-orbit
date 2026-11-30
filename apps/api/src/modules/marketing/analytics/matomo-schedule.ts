import { z } from "zod";
import {
  authorize,
  PROJECT_OWN,
} from "../../../platform/tenancy/permissions.ts";
import { type DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import {
  audit,
  create,
  data,
  DomainError,
  entity,
  list,
  update,
} from "../../../shared.ts";
import { matomoImportMethods } from "../../../../../../packages/connectors/src/matomo.ts";
import { matomoDayOffset, matomoSiteDay } from "./matomo-sync-data.ts";
import { connectionVerified } from "../../../platform/connections/connections.ts";

/**
 * The saved Matomo connection, reporting calendar and streams.
 * Scheduled and manually requested syncs share this configuration.
 */
export const matomoScheduleInput = z
  .object({
    enabled: z.boolean(),
    organicSearch: z.boolean().optional(),
    organicGoalTracking: z
      .strictObject({
        since: z.iso.date(),
        goals: z
          .array(
            z.strictObject({
              id: z.number().int().positive(),
              name: z.string().trim().min(1).max(120),
            }),
          )
          .min(1)
          .max(50)
          .refine(
            (goals) =>
              new Set(goals.map((goal) => goal.id)).size === goals.length,
          ),
      })
      .nullable()
      .optional(),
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
export type MatomoScheduleSettings = z.infer<typeof matomoScheduleInput>;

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
  // Older clients omit goal settings. Retain them only for the same site binding.
  if (
    input.organicGoalTracking === undefined &&
    previous.success &&
    previous.data.connectorId === input.connectorId &&
    previous.data.siteId === input.siteId &&
    previous.data.organicGoalTracking
  ) {
    input.organicGoalTracking = previous.data.organicGoalTracking;
  }
  const unchanged =
    previous.success &&
    previous.data.enabled === input.enabled &&
    Boolean(previous.data.organicSearch) === Boolean(input.organicSearch) &&
    previous.data.connectorId === input.connectorId &&
    previous.data.siteId === input.siteId &&
    previous.data.siteTimezone === input.siteTimezone &&
    previous.data.currency === input.currency &&
    JSON.stringify(previous.data.organicGoalTracking ?? null) ===
      JSON.stringify(input.organicGoalTracking ?? null) &&
    previous.data.methods.length === input.methods.length &&
    input.methods.every((method) => previous.data.methods.includes(method));
  const settings = {
    ...input,
    configuredBy: scope.userId,
    configuredAt: new Date().toISOString(),
    lastRunAt: unchanged ? (data(existing).lastRunAt ?? null) : null,
    ...(unchanged && data(existing).syncInitializedFor
      ? { syncInitializedFor: data(existing).syncInitializedFor }
      : {}),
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

/** Calendar subtraction keeps the window stable over DST changes. */
export function matomoImportDays(now: Date, zone: string) {
  const today = matomoSiteDay(now, zone);
  return [matomoDayOffset(today, -1), today];
}

/** Search Console data can arrive several days after the reporting date. */
export function matomoSearchImportDays(today: string) {
  return Array.from({ length: 7 }, (_, index) =>
    matomoDayOffset(today, index - 7),
  );
}

export function matomoScheduleSettings(row: { data: unknown }) {
  const settings = data(row);
  return matomoScheduleInput.parse(
    Object.fromEntries(
      Object.keys(matomoScheduleInput.shape)
        .filter((key) => settings[key] !== undefined)
        .map((key) => [key, settings[key]]),
    ),
  );
}
