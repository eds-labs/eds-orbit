import { z } from "zod";
import { currencySchema } from "./conversion-contract.ts";
const uuid = z.uuid().transform((v) => v.toLowerCase());
const safeCode = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_.:-]+$/);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (v) =>
      Number.isFinite(Date.parse(v)) &&
      new Date(v).toISOString().slice(0, 10) === v,
  );
const revision = z.number().int().min(1).max(2147483647);
export const historicalReports = [
  "daily",
  "page",
  "source",
  "campaign",
  "conversion",
] as const;
export const importSpecSchema = z
  .strictObject({
    id: uuid,
    connectionId: uuid,
    externalSiteId: safeCode,
    metricDefinition: safeCode,
    timezone: z
      .string()
      .max(100)
      .refine((v) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: v });
          return true;
        } catch {
          return false;
        }
      }),
    startDate: date,
    endDate: date,
    targetConfigVersion: revision,
    reports: z.array(z.enum(historicalReports)).min(1).max(5),
    goalMappings: z
      .array(
        z.strictObject({
          externalGoalId: safeCode,
          nativeGoalId: uuid,
          nativeGoalRevision: revision,
        }),
      )
      .max(100)
      .default([]),
  })
  .superRefine((v, c) => {
    if (
      Date.parse(v.endDate) < Date.parse(v.startDate) ||
      Date.parse(v.endDate) - Date.parse(v.startDate) > 365 * 86400000
    )
      c.addIssue({ code: "custom", message: "IMPORT_RANGE_MAX_366_DAYS" });
    if (
      new Set(v.reports).size !== v.reports.length ||
      new Set(v.goalMappings.map((g) => g.externalGoalId)).size !==
        v.goalMappings.length
    )
      c.addIssue({ code: "custom", message: "DUPLICATE_IMPORT_MAPPING" });
  });
const count = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER)
  .nullable()
  .optional();
export const importedMetricsSchema = z.strictObject({
  pageviews: count,
  sessions: count,
  visitors: count,
  events: count,
  conversions: count,
  convertedSessions: count,
  revenueMicros: z
    .number()
    .int()
    .min(-Number.MAX_SAFE_INTEGER)
    .max(Number.MAX_SAFE_INTEGER)
    .nullable()
    .optional(),
});
export const importedRowSchema = z
  .strictObject({
    report: z.enum(historicalReports),
    reportMethod: safeCode,
    date,
    rowKey: safeCode,
    label: z
      .string()
      .max(2048)
      .refine((v) => !/[\u0000-\u001f\u007f]/.test(v)),
    segment: z.enum(["all", "organic_search"]).default("all"),
    externalGoalId: safeCode.optional(),
    currency: currencySchema.optional(),
    metrics: importedMetricsSchema,
    sourceUpdatedAt: z.iso.datetime({ offset: true }).optional(),
    sourceReceivedAt: z.iso.datetime({ offset: true }),
    complete: z.boolean(),
    limitations: z.array(safeCode).max(20).default([]),
    deleted: z.boolean().default(false),
    correctionVersion: revision.optional(),
  })
  .refine(
    (v) => v.metrics.revenueMicros == null || !!v.currency,
    "REVENUE_CURRENCY_REQUIRED",
  )
  .refine((v) => {
    if (v.report !== "page") return true;
    try {
      const u = new URL(v.label, "https://import.invalid");
      return (
        !u.search &&
        !u.hash &&
        !u.username &&
        !u.password &&
        ["http:", "https:"].includes(u.protocol)
      );
    } catch {
      return false;
    }
  }, "SANITIZED_IMPORTED_PAGE_REQUIRED");
export const importCursorSchema = z.strictObject({
  date,
  report: z.enum(historicalReports),
  offset: z.number().int().min(0).max(10000000),
});
export const importBatchSchema = z.strictObject({
  importId: uuid,
  batchId: uuid,
  expectedCheckpoint: z.number().int().min(0).max(10000000),
  correctionVersion: revision,
  rows: z.array(importedRowSchema).max(500),
  cursor: importCursorSchema,
  complete: z.boolean(),
  dryRun: z.boolean().default(false),
});
export const importedHistoryInputSchema = z
  .strictObject({
    connectionId: uuid,
    externalSiteId: safeCode,
    startDate: date,
    endDate: date,
    report: z.enum(historicalReports).optional(),
    reportMethod: safeCode.optional(),
    metricDefinition: safeCode.optional(),
    timezone: z.string().max(100).optional(),
    segment: z.enum(["all", "organic_search"]).optional(),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).max(100000).default(0),
  })
  .refine(
    (v) =>
      Date.parse(v.endDate) >= Date.parse(v.startDate) &&
      Date.parse(v.endDate) - Date.parse(v.startDate) <= 365 * 86400000,
    "IMPORT_RANGE_MAX_366_DAYS",
  );
export type ImportSpec = z.infer<typeof importSpecSchema>;
export type ImportedRow = z.infer<typeof importedRowSchema>;
export type ImportBatchInput = z.input<typeof importBatchSchema>;
export type ImportCursor = z.infer<typeof importCursorSchema>;
export type ImportedHistoryInput = z.input<typeof importedHistoryInputSchema>;
export type ImportStatus = {
  id: string;
  spec: ImportSpec;
  checkpoint: number;
  cursor: ImportCursor | null;
  status: "running" | "complete";
  createdAt: string;
  updatedAt: string;
  source: "matomo-import";
};
export type ImportedHistoryRow = ImportedRow & {
  source: "matomo-import";
  connectionId: string;
  externalSiteId: string;
  metricDefinition: string;
  timezone: string;
  goalMapping: {
    externalGoalId: string;
    nativeGoalId: string;
    nativeGoalRevision: number;
  } | null;
  correctionVersion: number;
  contentHash: string;
  importId: string;
  importedAt: string;
};
export type ImportedHistoryResult = {
  sourceDataThrough?: string | null;
  source: "matomo-import";
  metricDefinition: "matomo-import-history-v1";
  rows: ImportedHistoryRow[];
  totalRows: number;
  dataThrough: string | null;
  quality: {
    status: "empty" | "partial" | "observed";
    reasons: string[];
    missingDays: string[];
  };
  period: { startDate: string; endDate: string };
};

export type ImportBatchResult = {
  applied: number;
  unchanged: number;
  stale: number;
  checkpoint: number;
  status: "running" | "complete";
  replayed: boolean;
  dryRun: boolean;
};
