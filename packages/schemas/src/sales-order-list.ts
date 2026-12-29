import { reservationSummaryView } from "./sales-reservation-lifecycle.ts";
import { z } from "zod";
import { salesCurrencies } from "./sales-line.ts";
import { salesOrderDraftReference } from "./sales-order-reference.ts";

export const salesOrderStatuses = ["open", "closed", "draft"] as const;
export const salesOrderWorkGroups = [
  "awaiting_delivery",
  "partially_delivered",
  "awaiting_invoice",
  "clarification",
  "missing_stock",
  "deliverable",
] as const;
export const salesOrderSorts = [
  "orderNumber",
  "customerName",
  "createdAt",
  "orderStatus",
  "deliveryDate",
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
  draftReference: salesOrderDraftReference.optional(),
  customerName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  orderStatus: z.enum(salesOrderStatuses),
  orderValue: z
    .object({
      amount: z.string().regex(/^[0-9]+(?:\.[0-9]{1,6})?$/),
      currency: salesCurrencies,
      basis: z.literal("net"),
    })
    .nullable(),
  deliveryDate: z.iso.date().nullable(),
  source: z.enum([
    "offer",
    "direct_sale",
    "order_draft",
    "replacement",
    "unavailable",
  ]),
  availability: z.enum([
    "reserved",
    "available",
    "missing_stock",
    "not_applicable",
    "unavailable",
  ]),
  fulfillment: z
    .object({
      completeLines: count,
      totalLines: count,
      partialLines: count,
    })
    .nullable(),
  clarification: z
    .enum([
      "missing_stock",
      "release_missing",
      "delivery_overdue",
      "review_required",
      "unavailable",
    ])
    .nullable(),
  shippingStatus: z.enum([
    "pending",
    "label_created",
    "in_transit",
    "out_for_delivery",
    "delivered",
    "mixed",
    "unavailable",
  ]),
  reservationLifecycle: reservationSummaryView.optional(),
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
    clarification: count,
    missing_stock: count.nullable(),
    deliverable: count.nullable(),
  }),
});

export type SalesOrderList = z.output<typeof salesOrderListView>;
export type SalesOrderListItem = z.output<typeof salesOrderListItem>;
export type SalesOrderSort = (typeof salesOrderSorts)[number];
export type SalesOrderStatus = (typeof salesOrderStatuses)[number];
export type SalesOrderWorkGroup = (typeof salesOrderWorkGroups)[number];
