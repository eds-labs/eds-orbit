import { z } from "zod";
import { saleTransportContext } from "./customer-shipping.ts";
import { salesDeliveryDestination } from "./sales-delivery-assistant.ts";
import {
  salesLineQuantity,
  salesLineTax,
  salesLineTotalsView,
  salesQuantitySnapshot,
  salesQuantityValue,
} from "./sales-line.ts";
import { salesOrderDraftInput } from "./sales-order-draft.ts";
import { salesOrderProcessProfile } from "./sales-process-profiles.ts";

const uuid = z.uuid().toLowerCase();
export const salesMcpProposalLimit = 25;

const commonApproval = {
  schemaVersion: z.literal(1),
  approvalHash: z.string().regex(/^[0-9a-f]{64}$/u),
};
export const salesMcpDraftApproval = z.strictObject({
  ...commonApproval,
  kind: z.literal("order_draft"),
  draftVersion: z.literal(1),
  processProfile: salesOrderProcessProfile.optional(),
  customerId: uuid,
  customerName: z.string(),
  address: salesOrderDraftInput.shape.address,
  currency: salesOrderDraftInput.shape.currency,
  promisedDeliveryOn: z.iso.date().nullable(),
  totals: salesLineTotalsView.shape.totals,
  lines: z
    .array(
      z.strictObject({
        lineId: uuid,
        description: z.string(),
        quantity: salesLineQuantity,
        unit: z.string(),
        unitNet: z.string(),
        effectiveUnitNet: z.string(),
        taxBasisPoints: salesLineTax,
        discountBasisPoints: z.int().min(0).max(10_000),
        itemId: uuid.nullable(),
        articleId: uuid.nullable(),
        setLocation: z.string().nullable(),
        setVersionId: uuid.nullable(),
        unitConversion: salesQuantitySnapshot.nullable(),
      }),
    )
    .min(1)
    .max(salesMcpProposalLimit),
});
export const salesMcpDeliveryApproval = z.strictObject({
  ...commonApproval,
  kind: z.literal("delivery"),
  orderId: uuid,
  orderReference: z.string(),
  orderVersion: z.int().positive(),
  orderRevision: z.int().positive(),
  deliveredOn: z.iso.date(),
  destination: salesDeliveryDestination.nullable(),
  transport: saleTransportContext.nullable(),
  lines: z
    .array(
      z.strictObject({
        lineId: uuid,
        description: z.string(),
        quantity: salesLineQuantity,
        unit: z.string().nullable(),
        additionalReservation: salesQuantityValue,
        remaining: salesQuantityValue,
        physical: z.boolean(),
      }),
    )
    .min(1)
    .max(salesMcpProposalLimit),
});
export const salesMcpApprovalSummary = z.discriminatedUnion("kind", [
  salesMcpDraftApproval,
  salesMcpDeliveryApproval,
]);

export type SalesMcpApprovalSummary = z.output<typeof salesMcpApprovalSummary>;
