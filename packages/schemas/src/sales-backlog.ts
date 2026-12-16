import { z } from "zod";
import { salesQuantityValue } from "./sales-line.ts";

export const salesBacklogGroupings = ["order", "article"] as const;
export const salesBacklogCauses = [
  "stock_shortage",
  "stock_available",
  "availability_unknown",
] as const;
export const salesBacklogSorts = [
  "priority",
  "need",
  "order",
  "article",
] as const;
const uuid = z.uuid().toLowerCase();
const approvalHash = z.hash("sha256");

export const salesBacklogQuery = z.strictObject({
  q: z.string().trim().max(160).optional(),
  groupBy: z.enum(salesBacklogGroupings).default("order"),
  cause: z.enum(salesBacklogCauses).optional(),
  sort: z.enum(salesBacklogSorts).default("priority"),
  direction: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const backlogIdentity = {
  orderId: uuid,
  orderReference: z.string(),
  lineId: uuid,
  article: z.string(),
  unit: z.string().nullable(),
  open: salesQuantityValue,
  reserved: salesQuantityValue,
};

export const salesBacklogRowView = z.strictObject({
  ...backlogIdentity,
  articleId: uuid.nullable(),
  groupKey: z.string().min(1),
  need: salesQuantityValue,
  available: salesQuantityValue.nullable(),
  promisedOn: z.iso.date().nullable(),
  orderedOn: z.iso.date(),
  cause: z.enum(salesBacklogCauses),
  owner: z.enum(["sales", "warehouse"]),
  action: z.enum(["allocate", "review"]),
});

export const salesBacklogListView = z.strictObject({
  items: z.array(salesBacklogRowView),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});

export const salesBacklogSelectionInput = z.strictObject({
  lines: z
    .array(z.strictObject({ orderId: uuid, lineId: uuid }))
    .min(1)
    .max(25)
    .refine(
      (lines) =>
        new Set(lines.map(({ lineId }) => lineId)).size === lines.length,
      "Duplicate backlog line",
    ),
});

export const salesBacklogBookInput = salesBacklogSelectionInput.extend({
  externalKey: uuid,
  approvalHash,
});

const allocationItem = z.strictObject({
  ...backlogIdentity,
  allocate: salesQuantityValue,
  target: salesQuantityValue,
});

export const salesBacklogAllocationView = z.strictObject({
  approvalHash,
  items: z.array(allocationItem).min(1).max(25),
});

export const salesBacklogAllocationReceiptView =
  salesBacklogAllocationView.extend({
    externalKey: uuid,
  });

export type SalesBacklogQuery = z.output<typeof salesBacklogQuery>;
export type SalesBacklogRow = z.output<typeof salesBacklogRowView>;
export type SalesBacklogList = z.output<typeof salesBacklogListView>;
export type SalesBacklogSelection = z.output<typeof salesBacklogSelectionInput>;
export type SalesBacklogBook = z.output<typeof salesBacklogBookInput>;
export type SalesBacklogAllocation = z.output<
  typeof salesBacklogAllocationView
>;
export type SalesBacklogAllocationReceipt = z.output<
  typeof salesBacklogAllocationReceiptView
>;
