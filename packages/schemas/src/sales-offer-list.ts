import { z } from "zod";
import { salesDeliveryDetails } from "./sales-delivery-details.ts";
import { salesLineTotalsView } from "./sales-line.ts";

export const salesOfferStatuses = [
  "draft",
  "released",
  "accepted",
  "rejected",
  "expired",
  "superseded",
] as const;

export const salesOfferSorts = [
  "reference",
  "customerName",
  "revision",
  "status",
  "validThrough",
  "updatedAt",
] as const;

export const salesOfferListQuery = z.strictObject({
  q: z
    .string()
    .trim()
    .max(160)
    .regex(/^[^\x00]*$/u)
    .optional(),
  status: z.enum(salesOfferStatuses).optional(),
  sort: z.enum(salesOfferSorts).default("updatedAt"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(10_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const count = z.int().nonnegative();
export const salesOfferListItem = z.object({
  id: z.uuid(),
  reference: z.string(),
  customerName: z.string().nullable(),
  revision: z.int().positive(),
  status: z.enum(salesOfferStatuses),
  validThrough: z.iso.date().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const salesOfferListView = z.object({
  items: z.array(salesOfferListItem),
  total: count,
  page: z.int().positive(),
  pageSize: z.int().positive().max(100),
  counts: z.object({
    all: count,
    draft: count,
    released: count,
    accepted: count,
    rejected: count,
    expired: count,
    superseded: count,
  }),
});

export const salesOfferDetailMeta = salesOfferListItem.extend({
  externalKey: z.string(),
  companyId: z.uuid(),
  releasedAt: z.iso.datetime().nullable(),
  acceptedAt: z.iso.datetime().nullable(),
  rejectedAt: z.iso.datetime().nullable(),
  orderId: z.uuid().nullable(),
  deliveryDetails: salesDeliveryDetails.nullable(),
  revisions: z.array(
    salesOfferListItem.pick({
      id: true,
      revision: true,
      status: true,
      createdAt: true,
    }),
  ),
  amounts: salesLineTotalsView,
});

export type SalesOfferList = z.output<typeof salesOfferListView>;
export type SalesOfferListItem = z.output<typeof salesOfferListItem>;
export type SalesOfferDetailMeta = z.output<typeof salesOfferDetailMeta>;
export type SalesOfferStatus = (typeof salesOfferStatuses)[number];
export type SalesOfferSort = (typeof salesOfferSorts)[number];
