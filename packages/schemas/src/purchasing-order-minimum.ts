import { z } from "zod";
import { purchaseFreightSnapshot } from "./purchasing-freight.ts";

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
// Extended line amounts may exceed the range of an individually stored price.
const orderNet = z.string().regex(/^\d{1,26}(?:\.\d{1,6})?$/);

export const supplierOrderMinimum = z.strictObject({
  currency,
  minimumNet: policyNet,
  surchargeNet: policyNet.nullable(),
});

export const supplierOrderMinimumView = z.strictObject({
  version,
  minimumOrder: supplierOrderMinimum.nullable(),
});

export const supplierOrderMinimumUpdate = supplierOrderMinimumView;

const orderMinimumSnapshot = supplierOrderMinimum.extend({
  supplierVersion: version,
  appliedSurchargeNet: policyNet.nullable(),
});

export const purchaseOrderAmounts = z.strictObject({
  goodsNet: orderNet,
  minimumOrder: orderMinimumSnapshot.optional(),
  freight: purchaseFreightSnapshot.optional(),
  totalNet: orderNet,
});

export const purchaseOrderReleasePreview = z.strictObject({
  supplierVersion: version,
  currency,
  state: z.enum([
    "ready",
    "minimum_blocked",
    "currency_mismatch",
    "freight_currency_mismatch",
  ]),
  amounts: purchaseOrderAmounts,
});

export type SupplierOrderMinimum = z.output<typeof supplierOrderMinimum>;
export type SupplierOrderMinimumView = z.output<
  typeof supplierOrderMinimumView
>;
export type SupplierOrderMinimumUpdate = z.output<
  typeof supplierOrderMinimumUpdate
>;
export type PurchaseOrderAmounts = z.output<typeof purchaseOrderAmounts>;
export type PurchaseOrderReleasePreview = z.output<
  typeof purchaseOrderReleasePreview
>;
