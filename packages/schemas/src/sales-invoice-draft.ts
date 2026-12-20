import { z } from "zod";
import { crossBorderTreatment } from "./sales-cross-border-evidence.ts";
import { salesInvoiceAdvanceApplication } from "./sales-order-advance.ts";
import {
  salesCurrencies,
  salesLineQuantity,
  salesLineTax,
  salesQuantitySnapshot,
  salesQuantityValue,
} from "./sales-line.ts";

import { salesImmediateSaleReference } from "./sales-immediate-sale.ts";
import { salesServiceProofReference } from "./sales-service-proof.ts";
import { workMilestoneBillingAcceptance } from "./work-milestone-billing.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_647);
const amount = z.string().regex(/^[0-9]{1,90}(?:\.[0-9]{1,6})?$/u);

export const salesInvoiceDraftSelection = z.strictObject({
  lineId: uuid,
  deliveryId: uuid.optional(),
  quantity: salesLineQuantity,
});

const deliveryIds = z
  .array(uuid)
  .min(2)
  .max(25)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: "Duplicate invoice source deliveries",
  });

export const salesInvoiceDraftProposal = z.strictObject({
  currency: salesCurrencies,
  deliveryIds: deliveryIds.optional(),
  lines: z
    .array(salesInvoiceDraftSelection)
    .min(1)
    .max(100)
    .refine(
      (lines) =>
        new Set(
          lines.map(
            ({ deliveryId, lineId }) => `${deliveryId ?? ""}:${lineId}`,
          ),
        ).size === lines.length,
      {
        message: "Duplicate invoice source positions",
      },
    ),
});

export const salesInvoiceDraftCreateInput = z.union([
  salesInvoiceDraftProposal.extend({
    requestId: uuid,
    deliveryId: uuid,
  }),
  salesInvoiceDraftProposal.omit({ deliveryIds: true }).extend({
    requestId: uuid,
    serviceProofId: uuid,
  }),
]);

export const salesInvoiceDraftPatchInput = salesInvoiceDraftProposal.extend({
  expectedVersion: version,
});

export const salesInvoiceDraftDiscardInput = z.strictObject({
  expectedVersion: version,
});

export const salesInvoiceDraftSource = z.strictObject({
  lineId: uuid,
  deliveryId: uuid.optional(),
  deliveryReference: z.string().optional(),
  serviceProofId: uuid.optional(),
  serviceProofReference: z.string().optional(),
  performedOn: z.iso.date().optional(),
  orderId: uuid,
  orderReference: z.string(),
  orderRevision: version.nullable(),
  description: z.string(),
  articleName: z.string().optional(),
  unitCode: z.string().nullable(),
  unitSnapshot: salesQuantitySnapshot.optional(),
  unitNet: amount,
  taxBasisPoints: salesLineTax,
});

export const salesInvoiceDraftDeliverySource = z.strictObject({
  deliveryId: uuid,
  deliveryReference: z.string(),
  deliveredOn: z.iso.date(),
});

export const salesInvoiceDraftDeliverySources = z
  .array(salesInvoiceDraftDeliverySource)
  .min(2)
  .max(25);

const contextHeader = {
  deliveryId: uuid.optional(),
  deliveryReference: z.string().optional(),
  serviceProof: salesServiceProofReference.optional(),
  immediateSale: salesImmediateSaleReference.optional(),
  currency: salesCurrencies,
  customerName: z.string().nullable(),
  crossBorderTreatment: crossBorderTreatment.optional(),
  deliverySources: salesInvoiceDraftDeliverySources.optional(),
};

export const salesInvoiceDraftContextView = z.strictObject({
  ...contextHeader,
  sourceStatus: z.enum(["ready", "historical_source_uncertain"]),
  lines: z
    .array(
      salesInvoiceDraftSource.extend({
        delivered: salesQuantityValue,
        invoiced: salesQuantityValue.nullable(),
        available: salesQuantityValue,
      }),
    )
    .max(2_500),
});

export const salesInvoiceDraftGroupInput = z.strictObject({ deliveryIds });
export const salesInvoiceDraftGroupQuery = z.strictObject({
  deliveryIds: z.string().min(73).max(924),
});

export const salesInvoiceDraftGroupReason = z.enum([
  "customer",
  "recipient",
  "address",
  "issuer",
  "currency",
  "taxProfile",
  "accountingProfile",
  "paymentConditions",
  "deliveryTerms",
  "language",
]);

export const salesInvoiceDraftGroupView = z.strictObject({
  groups: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[0-9a-f]{64}$/u),
        deliveryIds: z.array(uuid).min(1).max(25),
        reasons: z.array(salesInvoiceDraftGroupReason),
        context: salesInvoiceDraftContextView,
      }),
    )
    .max(25),
  unavailable: z
    .array(
      z.strictObject({
        deliveryId: uuid,
        reason: z.enum([
          "unavailable",
          "historical_source_uncertain",
          "fully_invoiced",
        ]),
      }),
    )
    .max(25),
});

export const salesInvoiceDraftLine = salesInvoiceDraftSource.extend({
  quantity: salesLineQuantity,
  amount,
  tax: amount,
});

export const salesInvoiceDraftTotals = z.strictObject({
  net: amount,
  tax: amount,
  gross: amount,
});

export const salesInvoiceDraftSnapshot = z.strictObject({
  ...contextHeader,
  milestoneBilling: workMilestoneBillingAcceptance.optional(),
  lines: z.array(salesInvoiceDraftLine).min(1).max(100),
  totals: salesInvoiceDraftTotals,
});

export const salesInvoiceDraftPreviewView = z.strictObject({
  advanceApplication: salesInvoiceAdvanceApplication.optional(),
  context: salesInvoiceDraftContextView,
  lines: z
    .array(salesInvoiceDraftLine.extend({ remaining: salesQuantityValue }))
    .min(1)
    .max(100),
  totals: salesInvoiceDraftTotals,
});

export const salesInvoiceDraftView = salesInvoiceDraftSnapshot
  .omit({ milestoneBilling: true })
  .extend({
    advanceApplication: salesInvoiceAdvanceApplication.optional(),
    id: uuid,
    version,
    status: z.enum(["draft", "discarded", "issued"]),
    issuedInvoiceId: uuid.nullable().optional(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  });

export type SalesInvoiceDraftSelection = z.output<
  typeof salesInvoiceDraftSelection
>;
export type SalesInvoiceDraftProposal = z.output<
  typeof salesInvoiceDraftProposal
>;
export type SalesInvoiceDraftSnapshot = z.output<
  typeof salesInvoiceDraftSnapshot
>;
export type SalesInvoiceDraftContext = z.output<
  typeof salesInvoiceDraftContextView
>;
export type SalesInvoiceDraftPreview = z.output<
  typeof salesInvoiceDraftPreviewView
>;
export type SalesInvoiceDraft = z.output<typeof salesInvoiceDraftView>;
export type SalesInvoiceDraftLine = z.output<typeof salesInvoiceDraftLine>;
export type SalesInvoiceDraftGroups = z.output<
  typeof salesInvoiceDraftGroupView
>;
