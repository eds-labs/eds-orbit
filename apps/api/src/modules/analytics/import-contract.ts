import { z } from "zod";
import {
  importSpecSchema,
  historicalReports,
} from "../../../../../packages/analytics-store/src/import-contract.ts";
export const analyticsImportInput = z
  .strictObject({
    connectionId: z.uuid().transform((v) => v.toLowerCase()),
    matomoSiteId: z.string().regex(/^[1-9]\d{0,9}$/),
    timezone: importSpecSchema.shape.timezone,
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    reports: z
      .array(z.enum(historicalReports))
      .min(1)
      .max(5)
      .default([...historicalReports]),
    goalMappings: importSpecSchema.shape.goalMappings
      .unwrap()
      .max(50)
      .default([]),
  })
  .superRefine((v, c) => {
    const days = (Date.parse(v.endDate) - Date.parse(v.startDate)) / 86400000;
    if (days < 0 || days >= 366)
      c.addIssue({ code: "custom", message: "IMPORT_RANGE_MAX_366_DAYS" });
    if (
      new Set(v.reports).size !== v.reports.length ||
      new Set(v.goalMappings.map((g) => g.externalGoalId)).size !==
        v.goalMappings.length
    )
      c.addIssue({ code: "custom", message: "DUPLICATE_IMPORT_MAPPING" });
  });
export const analyticsImportCreate = analyticsImportInput.safeExtend({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});
export type AnalyticsImportInput = z.output<typeof analyticsImportInput>;
export const analyticsImportRetry = z.strictObject({
  version: z.int().positive(),
});
export const analyticsHistoryQuery = z
  .strictObject({
    importId: z.uuid(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    report: z.enum(historicalReports).optional(),
    reportMethod: z
      .string()
      .regex(/^[A-Za-z0-9_.:-]{1,128}$/)
      .optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
  })
  .refine(
    (v) =>
      Date.parse(v.endDate) >= Date.parse(v.startDate) &&
      Date.parse(v.endDate) - Date.parse(v.startDate) < 366 * 86400000,
    "IMPORT_RANGE_MAX_366_DAYS",
  );
