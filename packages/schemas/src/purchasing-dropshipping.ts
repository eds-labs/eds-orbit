import { z } from "zod";
import {
  erpCountryCodes,
  isErpCountryCode,
} from "../../module-contracts/src/countries.ts";

export const dropshippingCountry = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/)
  .refine(isErpCountryCode);

const countries = z
  .array(dropshippingCountry)
  .max(erpCountryCodes.length)
  .refine(
    (value) => new Set(value).size === value.length,
    "Duplicate destinations",
  );

const version = z.int().positive().max(2_147_483_647);

export const sourceDropshippingPolicy = z.strictObject({
  enabled: z.boolean(),
  countries,
});

export const sourceDropshippingView = sourceDropshippingPolicy.extend({
  effectiveCountries: countries,
  supplierVersion: version,
});

export const supplierDropshippingView = sourceDropshippingPolicy.extend({
  version,
});

export const supplierDropshippingUpdate = supplierDropshippingView.refine(
  ({ enabled, countries }) => !enabled || countries.length > 0,
  { path: ["countries"], message: "Approve at least one destination" },
);

export const dropshippingApprovalReference = z.strictObject({
  sourceVersion: version,
  supplierVersion: version,
});

export type SupplierDropshippingView = z.output<
  typeof supplierDropshippingView
>;
export type SupplierDropshippingUpdate = z.output<
  typeof supplierDropshippingUpdate
>;
