import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SavedMatomoDataset,
  SavedMatomoReports,
} from "../../../../../packages/module-contracts/src/analytics-provider-comparison.ts";
import type { SavedHistorySourcePage } from "../../platform/analytics/history-source.ts";
import { registeredAnalyticsHistorySource } from "../../platform/modules/contributions.ts";
import { DomainError } from "../../shared.ts";
import { authorizedImportBinding, listAnalyticsImports } from "./imports.ts";
import { readProviderSelection } from "./provider-selection.ts";
import { authorizedSite } from "./reports.ts";
import { analyticsReportStore } from "./store.ts";

const dayMs = 86_400_000;
const timezone = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "MATOMO_INVALID_TIMEZONE");
const uuid = z.uuid().transform((value) => value.toLowerCase());
export const savedMatomoWindow = z
  .strictObject({
    datasetKind: z.enum(["transfer", "marketing"]),
    importId: uuid.optional(),
    connectionId: uuid.optional(),
    externalSiteId: z
      .string()
      .regex(/^[1-9]\d{0,9}$/)
      .optional(),
    timezone: timezone.optional(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    segment: z.enum(["all", "organic_search"]).default("all"),
  })
  .superRefine((request, ctx) => {
    const validBinding =
      request.datasetKind === "transfer"
        ? !!request.importId &&
          !request.connectionId &&
          !request.externalSiteId &&
          !request.timezone
        : !request.importId &&
          !!request.connectionId &&
          !!request.externalSiteId &&
          !!request.timezone;
    if (!validBinding)
      ctx.addIssue({ code: "custom", message: "MATOMO_DATASET_REQUIRED" });
    const span = Date.parse(request.endDate) - Date.parse(request.startDate);
    if (span < 0 || span >= 366 * dayMs)
      ctx.addIssue({ code: "custom", message: "ANALYTICS_DATE_RANGE_INVALID" });
  });
const queryInteger = (fallback: number, min: number, max: number) =>
  z.preprocess(
    (value) =>
      value === undefined
        ? fallback
        : typeof value === "string" && /^\d+$/.test(value)
          ? Number(value)
          : value,
    z.int().min(min).max(max),
  );
export const savedMatomoReportQuery = savedMatomoWindow.safeExtend({
  reportMethod: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9._-]+$/)
    .optional(),
  limit: queryInteger(100, 1, 200),
  offset: queryInteger(0, 0, 100000),
});
type Window = z.output<typeof savedMatomoWindow>;
type Page = Pick<
  z.output<typeof savedMatomoReportQuery>,
  "reportMethod" | "limit" | "offset"
>;
type DatasetRead = {
  dataset: SavedMatomoDataset;
  websiteLinkVerified: boolean;
  read(page: Page): Promise<SavedHistorySourcePage>;
  check(): Promise<void>;
};

function source() {
  const adapter = registeredAnalyticsHistorySource("matomo");
  if (!adapter)
    throw new DomainError("ANALYTICS_IMPORT_SOURCE_UNAVAILABLE", 503);
  return adapter;
}

export function calendarDates(startDate: string, endDate: string) {
  const dates: string[] = [];
  for (let at = Date.parse(startDate); at <= Date.parse(endDate); at += dayMs)
    dates.push(new Date(at).toISOString().slice(0, 10));
  return dates;
}

export async function listSavedMatomoDatasets(scope: Scope, siteId: string) {
  const before = await authorizedSite(scope, siteId);
  const transfers = await listAnalyticsImports(scope, siteId);
  const marketing = await scoped(scope.workspaceId, scope.projectId, (tx) =>
    source().list(tx, scope),
  );
  const datasets: SavedMatomoDataset[] = [
    ...transfers.imports.map((run) => ({
      kind: "transfer" as const,
      id: run.id,
      label: run.spec.externalSiteId,
      externalSiteId: run.spec.externalSiteId,
      timezone: run.spec.timezone,
      startDate: run.spec.startDate,
      endDate: run.spec.endDate,
      metricDefinition: run.spec.metricDefinition,
    })),
    ...marketing.flatMap((item) =>
      item.timezones.map((zone) => ({
        kind: "marketing" as const,
        id: item.binding.connectionId,
        connectionId: item.binding.connectionId,
        label: item.label,
        externalSiteId: item.binding.siteId,
        timezone: zone,
        metricDefinition: "matomo-marketing-reports-v1",
      })),
    ),
  ];
  const after = await authorizedSite(scope, siteId);
  if (before.configVersion !== after.configVersion)
    throw new DomainError("ANALYTICS_CONFIGURATION_CHANGED", 409);
  return { datasets };
}

/** The page reader can be used repeatedly, with an explicit authorization check at the eventual response boundary. */
export async function openSavedMatomoDataset(
  scope: Scope,
  siteId: string,
  query: Window,
  store?: ReturnType<typeof analyticsReportStore>,
): Promise<DatasetRead> {
  const before = await authorizedSite(scope, siteId);
  const checkSite = async () => {
    const after = await authorizedSite(scope, siteId);
    if (
      before.configVersion !== after.configVersion ||
      before.trackingId !== after.trackingId
    )
      throw new DomainError("ANALYTICS_CONFIGURATION_CHANGED", 409);
  };
  if (query.datasetKind === "transfer") {
    const importId = query.importId!;
    const binding = await authorizedImportBinding(scope, siteId, importId);
    const spec = binding.spec;
    return {
      websiteLinkVerified: true,
      dataset: {
        kind: "transfer",
        id: importId,
        label: spec.externalSiteId,
        externalSiteId: spec.externalSiteId,
        timezone: spec.timezone,
        startDate: spec.startDate,
        endDate: spec.endDate,
        metricDefinition: spec.metricDefinition,
      },
      check: async () => {
        await checkSite();
        const after = await authorizedImportBinding(scope, siteId, importId);
        if (binding.fingerprint !== after.fingerprint)
          throw new DomainError("ANALYTICS_IMPORT_BINDING_CHANGED", 409);
      },
      read: async (page) => {
        const requestedDays = calendarDates(query.startDate, query.endDate);
        const startDate =
          query.startDate > spec.startDate ? query.startDate : spec.startDate;
        const endDate =
          query.endDate < spec.endDate ? query.endDate : spec.endDate;
        if (startDate > endDate) {
          return {
            rows: [],
            totalRows: 0,
            missingDays: requestedDays,
            dataThrough: null,
            lastCheckedAt: null,
          };
        }
        const reader = store ?? analyticsReportStore();
        try {
          const saved = await reader.readHistory(
            {
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              siteId,
            },
            {
              connectionId: spec.connectionId,
              externalSiteId: spec.externalSiteId,
              metricDefinition: spec.metricDefinition,
              timezone: spec.timezone,
              segment: query.segment,
              startDate,
              endDate,
              limit: page.limit,
              offset: page.offset,
              ...(page.reportMethod ? { reportMethod: page.reportMethod } : {}),
            },
          );
          const missing = new Set(saved.quality.missingDays);
          return {
            rows: saved.rows.map((row) => ({
              id: row.rowKey,
              date: row.date,
              reportMethod: row.reportMethod,
              label: row.label,
              metrics: row.metrics,
              complete: row.complete,
              limitations: row.limitations,
              sourceUpdatedAt: row.sourceUpdatedAt ?? null,
              sourceReceivedAt: row.sourceReceivedAt,
              correctionVersion: row.correctionVersion,
              deleted: row.deleted,
              ...(row.externalGoalId && { externalGoalId: row.externalGoalId }),
              ...(row.currency && { currency: row.currency }),
              ...(row.goalMapping && {
                nativeGoal: {
                  id: row.goalMapping.nativeGoalId,
                  revision: row.goalMapping.nativeGoalRevision,
                },
              }),
            })),
            totalRows: saved.totalRows,
            dataThrough: saved.sourceDataThrough ?? null,
            lastCheckedAt: null,
            storedCoverageConfirmed:
              saved.quality.status === "observed" &&
              startDate === query.startDate &&
              endDate === query.endDate,
            missingDays: requestedDays.filter(
              (day) => day < startDate || day > endDate || missing.has(day),
            ),
          };
        } finally {
          if (!store) await reader.close();
        }
      },
    };
  }
  const adapter = source();
  const readPage = adapter.savedPage;
  if (!readPage)
    throw new DomainError("MATOMO_STORED_REPORTS_UNAVAILABLE", 503);
  const binding = {
    connectionId: query.connectionId!,
    siteId: query.externalSiteId!,
  };
  const zone = query.timezone!;
  const describe = () =>
    scoped(scope.workspaceId, scope.projectId, (tx) =>
      adapter.describe(tx, scope, binding),
    );
  const description = await describe();
  const linked = async () => {
    const { selection } = await readProviderSelection(scope, siteId);
    if (
      selection?.provider === "matomo" &&
      selection.connectionId === binding.connectionId &&
      selection.siteId === binding.siteId
    )
      return true;
    const { imports } = await listAnalyticsImports(scope, siteId);
    return imports.some(
      ({ spec }) =>
        spec.connectionId === binding.connectionId &&
        spec.externalSiteId === binding.siteId,
    );
  };
  const websiteLinkVerified = await linked();
  if (!description.timezones.includes(zone))
    throw new DomainError("MATOMO_STORED_TIMEZONE_UNAVAILABLE", 404);
  return {
    websiteLinkVerified,
    dataset: {
      kind: "marketing",
      id: binding.connectionId,
      label: description.label,
      connectionId: binding.connectionId,
      externalSiteId: binding.siteId,
      timezone: zone,
      metricDefinition: "matomo-marketing-reports-v1",
    },
    check: async () => {
      await checkSite();
      const after = await describe();
      if (
        after.version !== description.version ||
        (websiteLinkVerified && !(await linked()))
      )
        throw new DomainError("ANALYTICS_IMPORT_BINDING_CHANGED", 409);
    },
    read: (page) =>
      scoped(scope.workspaceId, scope.projectId, (tx) =>
        readPage(tx, scope, binding, {
          ...page,
          startDate: query.startDate,
          endDate: query.endDate,
          timezone: zone,
          segment: query.segment,
        }),
      ),
  };
}

export async function readSavedMatomoReports(
  scope: Scope,
  siteId: string,
  input: unknown,
): Promise<SavedMatomoReports> {
  const query = savedMatomoReportQuery.parse(input);
  const { dataset, read, check } = await openSavedMatomoDataset(
    scope,
    siteId,
    query,
  );
  const page = await read(query);
  await check();
  const checkedEmptyDetail =
    !page.totalRows && !!page.lastCheckedAt && !page.missingDays.length;
  return {
    dataset,
    source: dataset.kind === "marketing" ? "matomo-marketing" : "matomo-import",
    metricDefinition: dataset.metricDefinition,
    period: {
      startDate: query.startDate,
      endDate: query.endDate,
      timezone: dataset.timezone,
    },
    segment: query.segment,
    rows: page.rows,
    limit: query.limit,
    offset: query.offset,
    totalRows: page.totalRows,
    dataThrough: page.dataThrough,
    lastCheckedAt: page.lastCheckedAt,
    quality: {
      status: page.storedCoverageConfirmed
        ? "observed"
        : page.totalRows || checkedEmptyDetail
          ? "partial"
          : "empty",
      reasons: [
        "STORED_MATOMO_FACTS_ONLY",
        ...(page.missingDays.length ? ["IMPORT_DAYS_MISSING"] : []),
        ...(checkedEmptyDetail
          ? ["STORED_DETAIL_REPORT_CHECKED_WITHOUT_ROWS"]
          : []),
        ...(!page.totalRows && !checkedEmptyDetail
          ? ["NO_IMPORTED_OBSERVATIONS"]
          : []),
      ],
      missingDays: page.missingDays,
    },
  };
}
