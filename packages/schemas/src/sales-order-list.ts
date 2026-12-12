import { z } from "zod";

export const salesOrderStatuses = ["open", "closed", "draft"] as const;
export const salesOrderWorkGroups = [
  "awaiting_delivery",
  "partially_delivered",
  "awaiting_invoice",
] as const;
export const salesOrderSorts = [
  "orderNumber",
  "customerName",
  "createdAt",
  "orderStatus",
] as const;

export const salesOrderListQuery = z.strictObject({
  q: z
    .string()
    .trim()
    .max(160)
    .regex(/^[^\x00]*$/u)
    .optional(),
  customerId: z.uuid().optional(),
  orderStatus: z.enum(salesOrderStatuses).optional(),
  workGroup: z.enum(salesOrderWorkGroups).optional(),
  sort: z.enum(salesOrderSorts).default("createdAt"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(10_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const count = z.int().nonnegative();
export const salesOrderListItem = z.object({
  serviceOnly: z.boolean().optional(),
  immediateSale: z.literal(true).optional(),
  id: z.uuid(),
  orderNumber: z.string(),
  customerName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  orderStatus: z.enum(salesOrderStatuses),
  releaseStatus: z.enum([
    "offer_accepted",
    "released",
    "unavailable",
    "not_released",
  ]),
  deliveryStatus: z.enum(["not_delivered", "partially_delivered", "delivered"]),
  invoiceStatus: z.enum(["not_issued", "partially_issued", "issued"]),
  paymentStatus: z.enum([
    "unavailable",
    "not_invoiced",
    "not_required",
    "not_posted",
    "open",
    "partially_paid",
    "settled",
  ]),
});

export const salesOrderListView = z.object({
  items: z.array(salesOrderListItem),
  total: count,
  page: z.int().positive(),
  pageSize: z.int().positive().max(100),
  counts: z.object({ all: count, open: count, closed: count, draft: count }),
  groupCounts: z.object({
    awaiting_delivery: count,
    partially_delivered: count,
    awaiting_invoice: count,
  }),
});

export type SalesOrderList = z.output<typeof salesOrderListView>;
export type SalesOrderListItem = z.output<typeof salesOrderListItem>;
export type SalesOrderSort = (typeof salesOrderSorts)[number];
export type SalesOrderStatus = (typeof salesOrderStatuses)[number];
export type SalesOrderWorkGroup = (typeof salesOrderWorkGroups)[number];
