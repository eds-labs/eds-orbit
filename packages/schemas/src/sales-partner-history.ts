import { z } from "zod";
import { commercePartnerOrderSourceView } from "./commerce-partner-history.ts";
import { salesInvoiceSettlement } from "./sales-settlement.ts";
import { salesOrderDraftReference } from "./sales-order-reference.ts";

export const salesPartnerDocumentKinds = [
  "offer",
  "order",
  "delivery",
  "invoice",
  "correction",
] as const;
const documentKind = z.enum(salesPartnerDocumentKinds);
const orderOrigin = z.enum([
  "orbit",
  ...commercePartnerOrderSourceView.shape.origin.options,
]);
const uuid = z.uuid().toLowerCase();
const day = z.iso.date();

const cursor = z.object({
  createdAt: z.iso.datetime(),
  id: uuid,
  kind: documentKind.optional(),
});

export const partnerHistoryQuery = z
  .object({
    kind: z.enum(["all", ...salesPartnerDocumentKinds]),
    details: z.literal("1").optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    afterCreatedAt: z.iso.datetime().optional(),
    afterId: uuid.optional(),
    afterKind: documentKind.optional(),
    q: z.string().trim().max(160).optional(),
    origin: orderOrigin.optional(),
    channelId: uuid.optional(),
    externalOrderNumber: z.string().trim().min(1).max(160).optional(),
    from: day.optional(),
    to: day.optional(),
  })
  .strict()
  .refine(
    ({ afterCreatedAt, afterId, afterKind, kind }) =>
      Boolean(afterCreatedAt) === Boolean(afterId) &&
      Boolean(afterKind) === Boolean(afterId && kind === "all"),
  )
  .refine(({ from, to }) => !from || !to || from <= to)
  .refine(
    ({ kind, origin, channelId, externalOrderNumber }) =>
      kind === "all" ||
      kind === "order" ||
      !(origin || channelId || externalOrderNumber),
  );

export const partnerHistoryView = z.object({
  items: z
    .array(
      z.object({
        id: uuid,
        reference: z.string(),
        draftReference: salesOrderDraftReference.optional(),
        createdAt: z.iso.datetime(),
        state: z.string().nullable(),
        revision: z.number().int().nullable(),
        kind: documentKind.optional(),
        documentDate: day.optional(),
        originalInvoiceId: uuid.optional(),
        settlement: salesInvoiceSettlement.optional(),
        origin: orderOrigin.optional(),
        commerce: commercePartnerOrderSourceView.optional(),
      }),
    )
    .max(100),
  next: cursor.nullable(),
});

const currency = z.string().regex(/^[A-Z]{3,5}$/u);
const micros = z.string().regex(/^-?\d+$/u);
export const salesPartnerMetricsView = z.object({
  orderVolume: z.array(z.object({ currency, grossMicros: micros })),
  finance: z
    .array(
      z.object({
        currency,
        bookedRevenueNetMicros: micros,
        openReceivableMicros: micros.optional(),
      }),
    )
    .optional(),
});

export type SalesPartnerDocumentKind =
  (typeof salesPartnerDocumentKinds)[number];
export type SalesPartnerHistoryQuery = z.output<typeof partnerHistoryQuery>;
export type SalesPartnerHistory = z.output<typeof partnerHistoryView>;
export type SalesPartnerMetrics = z.output<typeof salesPartnerMetricsView>;
