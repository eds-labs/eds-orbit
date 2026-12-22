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

export const commerceSalesOrderImportReceipt = z.strictObject({
  source: commerceSalesOrderSource,
  payloadHash: fingerprint,
  identityHash: fingerprint,
});

export type CommerceSalesOrderImport = z.output<typeof commerceSalesOrderImportInput>;
export type CommerceSalesOrderImportReceipt = z.output<typeof commerceSalesOrderImportReceipt>;
