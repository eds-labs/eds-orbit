import { z } from "zod";
import {
  salesLineQuantity,
  salesLineUnit,
  salesQuantityValue,
} from "./sales-line.ts";

const uuid = z.uuid().toLowerCase();
const day = z.iso.date().refine((value) => !value.startsWith("0000-"));

export const salesServiceProofInput = z.strictObject({
  requestId: uuid,
  lineId: uuid,
  performedOn: day,
  quantity: salesLineQuantity,
});

export const salesServiceProofReference = z.strictObject({
  id: uuid,
  reference: z.string(),
  orderId: uuid,
  orderReference: z.string(),
  performedOn: day,
});

export const salesServiceProofView = salesServiceProofReference.extend({
  orderLineId: uuid,
  orderRevision: z.int().positive(),
  quantity: salesLineQuantity,
  unitCode: salesLineUnit,
  invoiced: salesQuantityValue,
  availableToInvoice: salesQuantityValue,
});

export const salesServiceProofsView = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        lineId: uuid,
        description: z.string(),
        unitCode: salesLineUnit,
        ordered: salesLineQuantity,
        performed: salesQuantityValue,
        availableToPerform: salesQuantityValue,
        invoiced: salesQuantityValue,
        canceled: salesQuantityValue,
      }),
    )
    .max(100),
  proofs: z.array(salesServiceProofView),
  canRecord: z.boolean(),
});

export type SalesServiceProofInput = z.output<typeof salesServiceProofInput>;
export type SalesServiceProofReference = z.output<
  typeof salesServiceProofReference
>;
export type SalesServiceProof = z.output<typeof salesServiceProofView>;
export type SalesServiceProofs = z.output<typeof salesServiceProofsView>;
