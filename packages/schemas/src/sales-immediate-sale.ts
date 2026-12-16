import { z } from "zod";

const uuid = z.uuid().toLowerCase();
const day = z.iso.date().refine((value) => !value.startsWith("0000-"));

export const salesImmediateSaleInput = z.strictObject({
  requestId: uuid,
  expectedVersion: z.int().positive().max(2_147_483_647),
  soldOn: day,
  confirmed: z.literal(true),
});

export const salesImmediateSaleReference = z.strictObject({
  id: uuid,
  orderId: uuid,
  orderReference: z.string(),
  soldOn: day,
});

export const salesImmediateSaleView = z.strictObject({
  orderId: uuid,
  status: z.enum(["draft", "invoicing", "issued"]),
  saleId: uuid.optional(),
  soldOn: day.optional(),
  deliveryId: uuid.optional(),
  invoiceDraftId: uuid.optional(),
  issuedInvoiceId: uuid.optional(),
});

export type SalesImmediateSaleInput = z.output<typeof salesImmediateSaleInput>;
export type SalesImmediateSale = z.output<typeof salesImmediateSaleView>;
