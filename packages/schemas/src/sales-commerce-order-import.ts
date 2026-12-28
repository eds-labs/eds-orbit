import { commerceStockHandoff } from "./commerce-stock.ts";
import { z } from "zod";
import { salesOrderDraftInput } from "./sales-order-draft.ts";

const uuid = z.uuid().toLowerCase();
const externalReference = z.string().min(1).max(200).regex(/^[^\s\x00-\x1f\x7f]+$/u);
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/u);

export const commerceSalesOrderSource = z.strictObject({
  shopId: uuid,
  channelId: uuid,
  orderId: externalReference,
  revision: externalReference,
});

export const commerceSalesOrderImportInput = z.strictObject({
  source: commerceSalesOrderSource,
  destinationKind: z.enum(["delivery", "pickup"]).default("delivery"),
  draft: salesOrderDraftInput.omit({
    id: true,
    immediateSale: true,
    processProfileKind: true,
  }),
});

/** Normalized internal handoff. A connector supplies a monotonic revision
 * sequence when it can prove that a new provider revision supersedes an old one. */
export const commerceSalesOrderReviewInput = commerceSalesOrderImportInput.extend({
  draft: commerceSalesOrderImportInput.shape.draft.optional(),
  revisionSequence: z.int().nonnegative().optional(),
  handoff: commerceStockHandoff.optional(),
  releasedChannelPrices: z.array(z.strictObject({
    lineId: uuid,
    releaseId: uuid.nullable(),
    revision: fingerprint.nullable(),
    expectedUnitNet: z.string().nullable(),
    reportedUnitNet: z.string(),
    currency: z.string().regex(/^[A-Z]{3}$/u),
  })).max(100).optional(),
  totals: z.strictObject({
    currency: z.string().regex(/^[A-Z]{3}$/u),
    net: z.string().regex(/^\d{1,15}(?:\.\d{1,6})?$/u),
    tax: z.string().regex(/^\d{1,15}(?:\.\d{1,6})?$/u),
    gross: z.string().regex(/^\d{1,15}(?:\.\d{1,6})?$/u),
    shippingGross: z.string().regex(/^\d{1,15}(?:\.\d{1,6})?$/u).optional(),
  }).optional(),
  unresolvedLines: z.array(z.strictObject({
    reference: externalReference,
    code: z.enum(["ARTICLE_UNMAPPED", "UNIT_UNMAPPED", "STOCK_POSITION_UNMAPPED"]),
  })).max(100).default([]),
});

export type CommerceSalesOrderReviewInput = z.output<typeof commerceSalesOrderReviewInput>;

export const commerceSalesOrderImportReceipt = z.strictObject({
  source: commerceSalesOrderSource,
  payloadHash: fingerprint,
  identityHash: fingerprint,
});

export type CommerceSalesOrderImport = z.output<typeof commerceSalesOrderImportInput>;
export type CommerceSalesOrderImportReceipt = z.output<typeof commerceSalesOrderImportReceipt>;
