import { z } from "zod";

const version = z.int().positive().max(2_147_483_647);
const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3,4}$/);
const policyNet = z
  .string()
  .trim()
  .regex(/^\d{1,12}(?:\.\d{1,6})?$/);

export const supplierFreight = z.strictObject({
  currency,
  net: policyNet,
  freeFromNet: policyNet.nullable(),
});

export const supplierFreightView = z.strictObject({
  version,
  freight: supplierFreight.nullable(),
});

export const supplierFreightUpdate = supplierFreightView;

export const purchaseFreightSnapshot = supplierFreight.extend({
  supplierVersion: version,
  waived: z.boolean(),
  appliedFreightNet: policyNet.nullable(),
});

export type SupplierFreight = z.output<typeof supplierFreight>;
export type SupplierFreightView = z.output<typeof supplierFreightView>;
export type SupplierFreightUpdate = z.output<typeof supplierFreightUpdate>;
