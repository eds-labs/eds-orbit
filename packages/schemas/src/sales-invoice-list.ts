import { z } from "zod";

export const salesInvoiceSourceStates = [
  "verified",
  "legacy_unverified",
  "unavailable",
] as const;
export const salesInvoiceSourceState = z.enum(salesInvoiceSourceStates);
export const salesInvoiceDocumentStatuses = ["issued", "draft"] as const;
export const salesInvoiceDocumentStatus = z.enum(salesInvoiceDocumentStatuses);
export const salesInvoiceListSorts = [
  "reference",
  "issuedOn",
  "customerName",
] as const;

export const salesInvoiceListQuery = z.strictObject({
  q: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^\x00-\x1f\x7f]*$/u)
    .optional(),
  sourceStatus: salesInvoiceSourceState.optional(),
  documentStatus: salesInvoiceDocumentStatus.optional(),
  orderId: z.uuid().toLowerCase().optional(),
  deliveryId: z.uuid().toLowerCase().optional(),
  sort: z.enum(salesInvoiceListSorts).default("issuedOn"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const recordReference = z.string();
export const salesInvoiceListItem = z.strictObject({
  id: z.uuid(),
  reference: recordReference,
  issuedOn: z.iso.date().nullable(),
  customerName: z.string().nullable(),
  currency: z.string().nullable(),
  total: z.string().nullable(),
  sourceStatus: salesInvoiceSourceState,
  documentStatus: salesInvoiceDocumentStatus,
  orderReferences: z.array(recordReference),
  deliveryReferences: z.array(recordReference),
  serviceProofReferences: z.array(recordReference).optional(),
});

export const salesInvoiceListView = z.strictObject({
  items: z.array(salesInvoiceListItem),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});
export type SalesInvoiceListQuery = z.output<typeof salesInvoiceListQuery>;
export type SalesInvoiceList = z.output<typeof salesInvoiceListView>;
export type SalesInvoiceListItem = z.output<typeof salesInvoiceListItem>;
