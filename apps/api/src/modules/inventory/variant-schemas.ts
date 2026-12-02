import { z } from "zod";
import { inventoryCode, unitCode } from "./identity-schemas.ts";

export const maxVariantAxes = 5;
export const maxVariantBatch = 100;
export const variantId = z.uuid().transform((id) => id.toLowerCase());

const locale = z.string().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/);
export const variantQuery = z.strictObject({ locale: locale.optional() });

const safeName = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .refine((value) => !value.includes("\0"));
const version = z.int().positive().max(2_147_483_647);
const axisIds = z.array(variantId).min(1).max(maxVariantAxes);
export const createVariantGroupInput = z.strictObject({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/)
    .transform((value) => value.toUpperCase()),
  name: safeName(160),
  baseUnitCode: unitCode,
  axisIds,
});
export const patchVariantGroupInput = z
  .strictObject({
    version,
    name: safeName(160).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => value.name !== undefined || value.active !== undefined);
export const previewVariantsInput = z.strictObject({
  selections: z
    .array(
      z.strictObject({
        definitionId: variantId,
        optionIds: z.array(variantId).min(1).max(maxVariantBatch),
      }),
    )
    .min(1)
    .max(maxVariantAxes),
});
export const applyVariantsInput = z.strictObject({
  version,
  activate: z.boolean().optional(),
  variants: z
    .array(
      z.strictObject({
        optionIds: axisIds,
        sku: inventoryCode,
        name: safeName(500).optional(),
        ean: z
          .string()
          .trim()
          .max(160)
          .nullable()
          .transform((value) => value || null)
          .optional(),
      }),
    )
    .min(1)
    .max(maxVariantBatch),
});

const groupSummary = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  baseUnitCode: z.string(),
  version: z.int().positive(),
  active: z.boolean(),
  axisCount: z.int().nonnegative(),
  variantCount: z.int().nonnegative(),
});
const optionView = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  active: z.boolean(),
});
const axisView = optionView.extend({ options: z.array(optionView) });
const childView = z.strictObject({
  articleId: z.uuid(),
  sku: z.string(),
  ean: z.string().nullable(),
  name: z.string(),
  optionIds: z.array(z.uuid()),
  label: z.string(),
  inheritance: z.strictObject({
    attributeQuality: z.enum(["complete","incomplete","conflict"]),
    individualAttributes: z.int().nonnegative(),
    individualText: z.boolean(),
    individualMaster: z.boolean(),
    individualMedia: z.int().nonnegative(),
    excludedMedia: z.int().nonnegative(),
  }).optional(),
});
export const variantGroupList = z.strictObject({
  groups: z.array(groupSummary),
});
export const variantAxesView = z.strictObject({ axes: z.array(axisView) });
export const variantGroupView = z.strictObject({
  group: groupSummary,
  axes: z.array(axisView),
  variants: z.array(childView),
});
export const variantPreviewView = z.strictObject({
  version,
  defaults: z.strictObject({
    hasMaster: z.boolean(),
    categoryCount: z.int().nonnegative(),
    tagCount: z.int().nonnegative(),
    attributeCount: z.int().nonnegative(),
    textLocaleCount: z.int().nonnegative(),
    documentCount: z.int().nonnegative(),
    missingRequiredDefinitionIds: z.array(z.uuid()),
  }),
  candidates: z.array(
    z.strictObject({
      key: z.string(),
      optionIds: z.array(z.uuid()),
      label: z.string(),
      existingArticleId: z.uuid().nullable(),
      inheritedImageCount: z.int().nonnegative(),
      inheritedImages: z.array(z.strictObject({
        assignmentId: z.uuid(), versionId: z.uuid(), title: z.string(),
        source: z.enum(["option","group"]), effectiveMain: z.boolean(),
      })),
    }),
  ),
});
export const appliedVariantsView = z.strictObject({
  variants: z.array(
    z.strictObject({
      articleId: z.uuid(),
      sku: z.string(),
      optionIds: z.array(z.uuid()),
      created: z.boolean(),
    }),
  ),
});
export const articleVariantView = z.strictObject({
  variant: z.strictObject({ group: groupSummary, child: childView }).nullable(),
});
