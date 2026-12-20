import { z } from "zod";
import { crossBorderInvoiceStatus } from "./sales-cross-border-evidence.ts";
import { salesInvoiceAdvanceApplication } from "./sales-order-advance.ts";
import {
  salesInvoiceDraftDeliverySources,
  salesInvoiceDraftLine,
  salesInvoiceDraftTotals,
} from "./sales-invoice-draft.ts";
import { salesCurrencies } from "./sales-line.ts";
import { salesImmediateSaleReference } from "./sales-immediate-sale.ts";
import { salesXRechnungIssueData } from "./sales-xrechnung.ts";
import { salesServiceProofReference } from "./sales-service-proof.ts";

const uuid = z.uuid().toLowerCase();
const day = z.iso.date().refine((value) => !value.startsWith("0000-"));
const version = z.int().positive().max(2_147_483_647);
const hash = z.string().regex(/^[0-9a-f]{64}$/u);

const issuer = z.strictObject({
  id: uuid,
  name: z.string().trim().min(1).max(500),
});

export const salesInvoiceIssueOptions = z.strictObject({
  issueDate: day,
  xrechnungPilot: z.literal(true).optional(),
  crossBorder: crossBorderInvoiceStatus.optional(),
  dueDate: day.nullable(),
  issuers: z.array(issuer.extend({ releasedAt: z.iso.datetime() })).max(100),
});

export const salesInvoiceIssueInput = z.strictObject({
  expectedVersion: version,
  issuerReleaseId: uuid,
  issueDate: day,
  dueDate: day.optional(),
  xrechnung: salesXRechnungIssueData.optional(),
});

export const salesInvoiceIssueBookInput = salesInvoiceIssueInput.extend({
  requestId: uuid,
  approvalHash: hash,
  confirmed: z.literal(true),
});

export const salesInvoiceIssuePreview = z.strictObject({
  advanceApplication: salesInvoiceAdvanceApplication.optional(),
  xrechnung: salesXRechnungIssueData.optional(),
  draftId: uuid,
  draftVersion: version,
  approvalHash: hash,
  issuer,
  issueDate: day,
  dueDate: day,
  currency: salesCurrencies,
  deliveryReference: z.string().optional(),
  serviceProof: salesServiceProofReference.optional(),
  immediateSale: salesImmediateSaleReference.optional(),
  deliverySources: salesInvoiceDraftDeliverySources.optional(),
  customerName: z.string().nullable(),
  totals: salesInvoiceDraftTotals,
  lines: z.array(salesInvoiceDraftLine).min(1).max(100),
});

export const salesInvoiceIssueReceipt = z.strictObject({
  id: uuid,
  draftId: uuid,
  number: z.string(),
  sha256: hash,
  issuedAt: z.iso.datetime(),
});

export type SalesInvoiceIssueOptions = z.output<
  typeof salesInvoiceIssueOptions
>;
export type SalesInvoiceIssueInput = z.output<typeof salesInvoiceIssueInput>;
export type SalesInvoiceIssueBookInput = z.output<
  typeof salesInvoiceIssueBookInput
>;
export type SalesInvoiceIssuePreview = z.output<
  typeof salesInvoiceIssuePreview
>;
export type SalesInvoiceIssueReceipt = z.output<
  typeof salesInvoiceIssueReceipt
>;
