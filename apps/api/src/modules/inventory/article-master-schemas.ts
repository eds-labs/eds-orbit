import { z } from "zod";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import {
  inventoryArticleConditions,
  inventoryArticleLifecycles,
  inventoryArticleTypes,
  inventoryStockModes,
} from "./article-policy.ts";

export const articleTypeSchema = z.enum(inventoryArticleTypes);
export const lifecycleSchema = z.enum(inventoryArticleLifecycles);
export const conditionSchema = z.enum(inventoryArticleConditions);
export const stockModeSchema = z.enum(inventoryStockModes);

export const articleMasterId = z.uuid().transform((id) => id.toLowerCase());
const dates = z.iso.date().nullable();
const country = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/)
  .refine(isErpCountryCode, "Unknown ISO 3166-1 alpha-2 country code");
const customsCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9 .-]{0,39}$/);
const customsSystem = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9 .-]{0,39}$/);
const note = z
  .string()
  .max(4000)
  .refine((value) => !value.includes("\0"));
const version = z.int().positive().max(2_147_483_647);

const inputFields = {
  articleType: articleTypeSchema,
  salesEnabled: z.boolean(),
  purchasingEnabled: z.boolean(),
  stockMode: stockModeSchema,
  internalNote: note.nullable(),
  releaseDate: dates,
  discontinueDate: dates,
  successorArticleId: articleMasterId.nullable(),
  originCountry: country.nullable(),
  customsCode: customsCode.nullable(),
  customsSystem: customsSystem.nullable(),
  condition: conditionSchema,
  taxClassId: articleMasterId.nullable(),
};

export const articleMasterInput = z.strictObject(inputFields).partial();
const reference = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  active: z.boolean(),
});
const pricePreviewTaxBasisPoints = z.int().min(0).max(10000).nullable();
export const taxClassView = reference.extend({
  version,
  pricePreviewTaxBasisPoints,
  managedKind: z.enum(["standard", "reduced"]).nullable(),
});
export const taxClassesView = z.strictObject({ items: z.array(taxClassView) });
const taxName = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((value) => !value.includes("\0"));
export const createTaxClassInput = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9._-]{0,31}$/),
  name: taxName,
  pricePreviewTaxBasisPoints: pricePreviewTaxBasisPoints.optional(),
});
export const patchTaxClassInput = z
  .strictObject({
    version,
    name: taxName.optional(),
    active: z.boolean().optional(),
    pricePreviewTaxBasisPoints: pricePreviewTaxBasisPoints.optional(),
  })
  .refine((input) => input.name !== undefined || input.active !== undefined ||
    input.pricePreviewTaxBasisPoints !== undefined);

export const articleMasterSummary = z
  .strictObject({
    ...inputFields,
    successorArticleId: z.uuid().nullable(),
    taxClassId: z.uuid().nullable(),
    originCountry: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullable(),
    customsCode: z.string().nullable(),
    customsSystem: z.string().nullable(),
    lifecycle: lifecycleSchema,
    releasedAt: z.iso.datetime().nullable(),
    taxClass: reference.nullable(),
    successor: z
      .strictObject({ id: z.uuid(), sku: z.string(), name: z.string() })
      .nullable(),
    eligibility: z.strictObject({
      sale: z.string().nullable(),
      purchase: z.string().nullable(),
      stock: z.string().nullable(),
    }),
    projectDay: z.iso.date(),
  })
  .omit({ internalNote: true });
export const articleMasterView = articleMasterSummary.extend({
  internalNote: note.nullable(),
});
export const articleQualitySchema = z.enum([
  "complete",
  "incomplete",
  "conflict",
]);
const boolQuery = z.enum(["true", "false"]);
export const articleMasterQuery = {
  articleType: articleTypeSchema.optional(),
  lifecycle: lifecycleSchema.optional(),
  condition: conditionSchema.optional(),
  salesEnabled: boolQuery.optional(),
  purchasingEnabled: boolQuery.optional(),
  stockMode: stockModeSchema.optional(),
  taxClassId: articleMasterId.optional(),
  originCountry: country.optional(),
  customsCode: customsCode.optional(),
  releaseDate: z.iso.date().optional(),
  discontinueDate: z.iso.date().optional(),
  quality: articleQualitySchema.optional(),
  includeQuality: boolQuery.optional(),
};
export const articleMasterColumns = [
  "articleType",
  "lifecycle",
  "condition",
  "salesEnabled",
  "purchasingEnabled",
  "stockMode",
  "taxClassId",
  "originCountry",
  "customsCode",
  "releaseDate",
  "discontinueDate",
  "attributeQuality",
] as const;

export const lifecycleImpactQuery = z.strictObject({ target: lifecycleSchema });
export const articleLifecycleInput = lifecycleImpactQuery.extend({ version });
export const lifecycleImpactView = z.strictObject({
  current: lifecycleSchema,
  target: lifecycleSchema,
  version,
  allowed: z.boolean(),
  blockers: z.array(z.string()),
  impact: z.strictObject({
    positions: z.int().nonnegative(),
    nonzeroPositions: z.int().nonnegative(),
    reservations: z.int().nonnegative(),
    openOrders: z.int().nonnegative(),
    pendingAcceptedOffers: z.int().nonnegative(),
    pendingDeliveries: z.int().nonnegative(),
    shipments: z.int().nonnegative(),
    documentReferences: z.int().nonnegative(),
    variantMembership: z.boolean(),
  }),
});

export type ArticleMasterInput = z.output<typeof articleMasterInput>;
