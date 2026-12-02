import { z } from "zod";
import {
  articleUnitRoles,
  identifierKinds,
  isInventoryCode,
  trimInventoryCode,
  unitDimensions,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";

export const inventoryCode = z
  .string()
  .max(512)
  .transform(trimInventoryCode)
  .refine(isInventoryCode);
export const unitCode = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const factorPart = z.string().regex(/^[1-9][0-9]{0,17}$/);
const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !value.includes("\0"));
const dimension = z.enum(unitDimensions);
const roles = z
  .array(z.enum(articleUnitRoles))
  .min(1)
  .max(3)
  .refine((values) => new Set(values).size === values.length);

export const identifierInput = z.strictObject({
  id: z
    .uuid()
    .transform((value) => value.toLowerCase())
    .optional(),
  kind: z.enum(identifierKinds),
  value: inventoryCode,
  unitCode: unitCode.nullable().optional(),
});
export const articleUnitInput = z.strictObject({
  unitCode,
  roles,
  numerator: factorPart.optional(),
  denominator: factorPart.optional(),
});
export const identifierView = z.strictObject({
  id: z.uuid(),
  kind: z.enum(identifierKinds),
  value: z.string(),
  unitCode: unitCode.nullable(),
});
export const articleUnitView = z.strictObject({
  unitCode,
  roles,
  numerator: factorPart,
  denominator: factorPart,
});
export const unitDefinition = z.strictObject({
  label,
  dimension,
  factorNumerator: factorPart.nullable().optional(),
  factorDenominator: factorPart.nullable().optional(),
});
export const createUnitInput = unitDefinition.extend({ code: unitCode });
export const patchUnitInput = unitDefinition
  .partial()
  .refine((value) => Object.keys(value).length > 0);
export const unitView = z.strictObject({
  code: unitCode,
  label,
  dimension,
  factorNumerator: factorPart.nullable(),
  factorDenominator: factorPart.nullable(),
  builtin: z.boolean(),
});
export const unitListView = z.strictObject({ items: z.array(unitView) });
export const unitDeleteView = z.strictObject({ deleted: z.literal(true) });
export const lookupQuery = z.strictObject({ code: inventoryCode });
export const conversionQuery = z.strictObject({
  from: unitCode,
  to: unitCode,
  quantity: z.string().regex(/^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,18})?$/),
});
export const conversionView = z.strictObject({
  numerator: z.string().regex(/^[0-9]+$/),
  denominator: z.string().regex(/^[1-9][0-9]*$/),
});
