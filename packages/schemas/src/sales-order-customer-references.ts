import { z } from "zod";

const salesOrderCustomerReference = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\x00-\x1f\x7f]*$/u);

export const salesOrderCustomerReferences = z.strictObject({
  yourReference: salesOrderCustomerReference.optional(),
  customerPurchaseOrderNumber: salesOrderCustomerReference.optional(),
});

export type SalesOrderCustomerReferences = z.output<typeof salesOrderCustomerReferences>;
