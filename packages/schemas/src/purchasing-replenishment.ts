import { z } from "zod";

const id = z.uuid().toLowerCase();
const priceOn = z.iso.date();
const selectedSource = {
  sourceId: id,
  priceId: id,
  sourceVersion: z.int().positive(),
};
export const planningProcurementOptions = z.object({
  priceOn,
  options: z.array(z.object({
    ...selectedSource,
    supplierId: id,
    supplierName: z.string(),
    unitCode: z.string(),
    quantity: z.string(),
    currency: z.string(),
    unitNet: z.string(),
  })),
});
export const planningProcurementInput = z.strictObject({
  requestId: id,
  priceOn,
  ...selectedSource,
});
export const planningProcurementResult = z.object({ draftId: id });
export type PlanningProcurementInput = z.output<typeof planningProcurementInput>;
