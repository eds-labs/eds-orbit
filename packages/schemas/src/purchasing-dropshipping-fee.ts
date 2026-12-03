import { z } from "zod";

export const dropshippingFee = z.strictObject({
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3,4}$/),
  net: z
    .string()
    .trim()
    .regex(/^\d{1,12}(?:\.\d{1,6})?$/),
});

export const supplierDropshippingFeeView = z.strictObject({
  version: z.int().positive().max(2_147_483_647),
  fee: dropshippingFee.nullable(),
});

export const supplierDropshippingFeeUpdate = supplierDropshippingFeeView;

export type DropshippingFee = z.output<typeof dropshippingFee>;
export type SupplierDropshippingFeeView = z.output<
  typeof supplierDropshippingFeeView
>;
export type SupplierDropshippingFeeUpdate = z.output<
  typeof supplierDropshippingFeeUpdate
>;
