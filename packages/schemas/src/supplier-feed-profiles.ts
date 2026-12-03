import { z } from "zod";
import { supplierPriceImportColumns } from "./supplier-import-batches.ts";
import {
  supplierCsvByteLimit,
  supplierCsvHeader,
  supplierCsvInput,
} from "./supplier-import-preview.ts";
import { recordSupplierStockInput } from "./supplier-stock.ts";

const uuid = z.uuid().toLowerCase();
const stockColumns = supplierCsvInput.shape.columns
  .safeExtend({ quantity: supplierCsvHeader, unitCode: supplierCsvHeader })
  .refine((columns) => {
    const headers = Object.values(columns).flatMap((column) =>
      column === undefined ? [] : [column.normalize("NFC")],
    );
    return new Set(headers).size === headers.length;
  });

export const supplierFeedFixtureByteLimit =
  4 * Math.ceil(supplierCsvByteLimit / 3) + 2048;

export const supplierFeedFormat = z.enum(["csv", "xml"]);
export const supplierFeedTransport = z.strictObject({
  kind: z.enum(["api", "sftp", "edi"]),
  version: z.literal(1),
});
const documentSource = {
  delimiter: supplierCsvInput.shape.delimiter,
  format: supplierFeedFormat.optional(),
  transport: supplierFeedTransport.optional(),
};

export const supplierFeedKind = z.enum(["stock", "price"]);
export const supplierStockFeedConfig = z.strictObject({
  ...documentSource,
  columns: stockColumns,
  observedAt: recordSupplierStockInput.shape.observedAt,
});
export const supplierPriceFeedConfig = z.strictObject({
  ...documentSource,
  columns: supplierPriceImportColumns,
});

const feedConfig = z.union([supplierStockFeedConfig, supplierPriceFeedConfig]);
const version = z.int().min(1).max(2_147_483_647);
const interval = z.int().min(1).max(10_080);

export const setSupplierFeedProfileInput = z.strictObject({
  expectedVersion: z.int().min(0).max(2_147_483_647),
  enabled: z.boolean(),
  intervalMinutes: interval,
  fileId: uuid,
  config: feedConfig,
});

export const runSupplierFeedInput = z.strictObject({
  expectedVersion: version,
  requestId: uuid,
});

export const supplierFeedRun = z.strictObject({
  id: uuid,
  status: z.enum([
    "queued",
    "running",
    "retry_scheduled",
    "succeeded",
    "blocked_dependency",
    "canceled",
    "failed",
  ]),
  attempts: z.int().nonnegative(),
  queuedAt: z.iso.datetime(),
  errorCode: z.string().max(100).nullable(),
});

const profile = z.strictObject({
  id: uuid,
  kind: supplierFeedKind,
  fileId: uuid,
  fileName: z.string().nullable(),
  version,
  enabled: z.boolean(),
  intervalMinutes: interval,
  config: feedConfig,
  nextFetchAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
  lastRun: supplierFeedRun.nullable(),
});

export const supplierFeedProfile = profile;
export const supplierFeedProfiles = z.strictObject({
  available: z.boolean(),
  profiles: z.array(profile).max(2),
});

export type SupplierFeedFormat = z.output<typeof supplierFeedFormat>;
export type SupplierFeedTransport = z.output<typeof supplierFeedTransport>;
export type SupplierFeedKind = z.output<typeof supplierFeedKind>;
export type SetSupplierFeedProfile = z.output<
  typeof setSupplierFeedProfileInput
>;
export type RunSupplierFeed = z.output<typeof runSupplierFeedInput>;
export type SupplierFeedProfile = z.output<typeof supplierFeedProfile>;
export type SupplierFeedRun = z.output<typeof supplierFeedRun>;
