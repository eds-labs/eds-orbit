import { z } from "zod";
import {
  salesCurrencies,
  salesLineQuantity,
  salesLineTax,
  salesQuantitySnapshot,
  salesQuantityValue,
} from "./sales-line.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_647);
const amount = z.string().regex(/^[0-9]{1,90}(?:\.[0-9]{1,6})?$/u);

export const salesInvoiceDraftSelection = z.strictObject({
  lineId: uuid,
  quantity: salesLineQuantity,
});

export const salesInvoiceDraftProposal = z.strictObject({
  currency: salesCurrencies,
  lines: z
    .array(salesInvoiceDraftSelection)
    .min(1)
    .max(100)
    .refine(
      (lines) =>
        new Set(lines.map(({ lineId }) => lineId)).size === lines.length,
      {
        message: "Duplicate invoice source positions",
      },
    ),
});

export const salesInvoiceDraftCreateInput = salesInvoiceDraftProposal.extend({
  requestId: uuid,
  deliveryId: uuid,
});

export const salesInvoiceDraftPatchInput = salesInvoiceDraftProposal.extend({
  expectedVersion: version,
});

export const salesInvoiceDraftDiscardInput = z.strictObject({
  expectedVersion: version,
});

export const salesInvoiceDraftSource = z.strictObject({
  lineId: uuid,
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

const contextHeader = {
  deliveryId: uuid,
  deliveryReference: z.string(),
  currency: salesCurrencies,
  customerName: z.string().nullable(),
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
    .max(100),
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
  lines: z.array(salesInvoiceDraftLine).min(1).max(100),
  totals: salesInvoiceDraftTotals,
});

export const salesInvoiceDraftPreviewView = z.strictObject({
  context: salesInvoiceDraftContextView,
  lines: z
    .array(salesInvoiceDraftLine.extend({ remaining: salesQuantityValue }))
    .min(1)
    .max(100),
  totals: salesInvoiceDraftTotals,
});

export const salesInvoiceDraftView = salesInvoiceDraftSnapshot.extend({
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
