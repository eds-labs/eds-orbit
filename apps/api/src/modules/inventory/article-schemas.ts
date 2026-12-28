import { articleLocationSettingsView } from "./warehouse-schemas.ts";
import { articlePagePricing, articlePriceCells, articlePriceQuery } from "../../../../../packages/schemas/src/inventory-table-pricing.ts";
import {
  bundleStatus,
  bundleSummary,
} from "../../../../../packages/schemas/src/inventory-bundles.ts";
import { z } from "zod";
import { articleLogisticsSummary } from "../../../../../packages/schemas/src/inventory-article-logistics.ts";
import { mediaDocumentRole } from "./media-schemas.ts";
import {
  articleContentEdits,
  articleContentRow,
  articleVariantGroupContent,
  variantContentRevision,
  categoryContentEdits,
  categoryContentRow,
  contentLanguageConfig,
} from "../../../../../packages/schemas/src/inventory-content.ts";
import { languageCode } from "../../../../../packages/schemas/src/project-settings.ts";
import {
  articleMasterColumns,
  articleMasterInput,
  articleMasterQuery,
  articleMasterSummary,
  articleMasterView,
} from "./article-master-schemas.ts";
import {
  key as domainKey,
  text as domainText,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  articleUnitInput,
  articleUnitView,
  identifierInput,
  identifierView,
  inventoryCode,
  unitCode,
} from "./identity-schemas.ts";
import {
  isInventoryManufacturerPartNumber,
  trimInventoryCode,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import {
  articleClassificationInput,
  articleClassificationQuery,
  articleClassificationView,
} from "./classification-schemas.ts";

import {
  attributeFilterSchema,
  maxArticleAttributeFilterQueryLength,
  maxArticleAttributeFilters,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import {
  articleAttributeChanges,
  attributeQuality,
} from "./article-attributes.ts";

const hasNoNul = (value: string) => !value.includes("\0");
const key = domainKey.refine(hasNoNul);
const text = domainText.refine(hasNoNul);
const uuid = z.uuid();
const inputUuid = uuid.transform((value) => value.toLowerCase());
const version = z.int().positive().max(2_147_483_647);
const eanDigits = z.string().regex(/^(?:[0-9]{8}|[0-9]{12,14})$/);
const eanInput = z
  .union([z.string().trim().max(160), z.null()])
  .transform((value) => value || null);
const manufacturerPartNumber = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine(
    isInventoryManufacturerPartNumber,
    "Invalid manufacturer part number",
  );
const articleMakerInput = {
  manufacturerId: inputUuid.nullable().optional(),
  brandId: inputUuid.nullable().optional(),
  manufacturerPartNumber: manufacturerPartNumber.nullable().optional(),
};
const articleMakerReference = z.strictObject({
  id: uuid,
  name: z.string(),
  active: z.boolean(),
});
const categoryIds = z
  .array(inputUuid)
  .max(500)
  .refine(
    (values) => new Set(values).size === values.length,
    "ARTICLE_CATEGORY_INVALID",
  );

export const articleContentColumns = [
  "hasShortDescription",
  "hasLongDescription",
  "missingTranslations",
  "missingSeo",
] as const;
const contentStatus = z.enum(["true", "false"]).optional();

export const articleSort = z.enum([
  "sku",
  "name",
  "onHand",
  "reserved",
  "available",
  "ean",
  "unit",
  "primaryCategoryName",
  "manufacturerName",
  "brandName",
  "manufacturerPartNumber",
  "itemGroupNumber",
  "itemGroupName",
  "tags",
  ...articleMasterColumns,
  ...articleContentColumns,
  "mainImage",
  "bundleStatus",
  "bundleComponentCount",
  "bundleAvailable",
  "bundleMissingComponents",
  "bundleCost",
]);
const attributeFilters = z
  .string()
  .max(maxArticleAttributeFilterQueryLength)
  .transform((raw, ctx) => {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Invalid attribute filter JSON",
      });
      return z.NEVER;
    }
  })
  .pipe(
    z
      .array(attributeFilterSchema)
      .max(maxArticleAttributeFilters)
      .refine(
        (filters) =>
          new Set(filters.map(({ definitionId }) => definitionId)).size ===
          filters.length,
        "Use one filter per attribute definition",
      ),
  );
const direction = z.enum(["asc", "desc"]);
const positiveQueryInt = (max: number, fallback: number) =>
  z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number)
    .pipe(z.int().max(max))
    .default(fallback);
export const articleQuery = z
  .strictObject({
    q: z
      .string()
      .max(500)
      .transform(trimInventoryCode)
      .refine(hasNoNul)
      .default(""),
    location: key.optional(),
    warehouseId: inputUuid.optional(),
    locationId: inputUuid.optional(),
    manufacturerId: inputUuid.optional(),
    brandId: inputUuid.optional(),
    mpn: manufacturerPartNumber.optional(),
    ...articleClassificationQuery,
    ...articleMasterQuery,
    contentLocale: languageCode.optional(),
    hasShortDescription: contentStatus,
    hasLongDescription: contentStatus,
    missingTranslations: contentStatus,
    missingSeo: contentStatus,
    bundleStatus: bundleStatus.optional(),
    bundleComponent: z.literal("true").optional(),
    bundleMissingComponents: contentStatus,
    hasImages: contentStatus,
    hasMainImage: contentStatus,
    mediaDocumentType: mediaDocumentRole.optional(),
    mediaDocumentMissing: contentStatus,
    ...articlePriceQuery,
    hasExpiredDocuments: contentStatus,
    missingAlt: contentStatus,
    hasUnreleasedDocuments: contentStatus,
    attributeFilters: attributeFilters.optional(),
    category: z
      .union([z.enum(["all", "uncategorized"]), inputUuid])
      .default("all"),
    descendants: z.enum(["true", "false"]).default("true"),
    sort: articleSort.default("sku"),
    direction: direction.default("asc"),
    page: positiveQueryInt(1_000_000, 1),
    pageSize: positiveQueryInt(100, 25),
  })
  .refine(
    ({ mediaDocumentType, mediaDocumentMissing }) =>
      mediaDocumentMissing === undefined || mediaDocumentType !== undefined,
    "Select a media document type",
  )
  .refine(
    (input) => !(input.withoutItemGroup === "true" && input.itemGroupId),
    "Without item group cannot be combined with a selected item group",
  )
  .refine(
    (input) => !(input.withoutTags === "true" && input.tagIds),
    "Without tags cannot be combined with selected tags",
  );

export const createArticleInput = z
  .strictObject({
    ...articleMakerInput,
    ...articleClassificationInput,
    attributes: articleAttributeChanges.optional(),
    categoryIds: categoryIds.optional(),
    primaryCategoryId: inputUuid.nullable().optional(),
    sku: inventoryCode,
    name: text,
    unit: key.optional(),
    baseUnitCode: unitCode.optional(),
    ean: eanInput.optional(),
    location: key.optional(),
    master: articleMasterInput.optional(),
    activate: z.boolean().optional(),
    content: articleContentEdits.optional(),
  })
  .refine(
    (value) => value.unit !== undefined || value.baseUnitCode !== undefined,
    "An article base unit is required",
  );
export const createPositionInput = z.union([
  z.strictObject({ location: key }),
  z.strictObject({ locationId: inputUuid }),
  z.strictObject({ useDefault: z.literal(true) }),
]);
export const patchArticleInput = z
  .strictObject({
    version,
    variantGroupVersion: version.optional(),
    groupContentRevision: variantContentRevision.optional(),
    ...articleMakerInput,
    ...articleClassificationInput,
    attributes: articleAttributeChanges.optional(),
    name: text.optional(),
    ean: eanInput.optional(),
    categoryIds: categoryIds.optional(),
    primaryCategoryId: inputUuid.nullable().optional(),
    identifiers: z.array(identifierInput).max(100).optional(),
    units: z.array(articleUnitInput).max(100).optional(),
    content: articleContentEdits.optional(),
    master: articleMasterInput.optional(),
  })
  .refine(
    (input) =>
      input.manufacturerId !== undefined ||
      input.brandId !== undefined ||
      input.manufacturerPartNumber !== undefined ||
      input.itemGroupId !== undefined ||
      input.tagIds !== undefined ||
      input.attributes !== undefined ||
      input.name !== undefined ||
      input.ean !== undefined ||
      input.categoryIds !== undefined ||
      input.primaryCategoryId !== undefined ||
      input.identifiers !== undefined ||
      input.units !== undefined ||
      input.content?.some(({ fields }) => Object.keys(fields).length) ||
      (input.master !== undefined && Object.keys(input.master).length > 0),
    "At least one editable field is required",
  );

const categoryNumberPattern = /^[A-Z0-9][A-Z0-9._-]{0,31}$/;
const categoryNumberInput = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/)
  .transform((value) => value.toUpperCase());
const categoryFields = {
  name: text,
  parentId: inputUuid.nullable(),
  sortOrder: z.int().min(0).max(10_000),
};
export const createCategoryInput = z.strictObject({
  ...categoryFields,
  categoryNumber: categoryNumberInput.optional(),
  active: z.boolean().optional(),
  content: categoryContentEdits.optional(),
});
export const patchCategoryInput = createCategoryInput
  .partial()
  .extend({ version: version.optional() })
  .refine(
    ({ version: _version, ...changes }) => Object.keys(changes).length > 0,
    "At least one category field is required",
  )
  .refine(
    ({ version, content }) => content === undefined || version !== undefined,
    { message: "Category content edits require a version", path: ["version"] },
  );
export const duplicateCategoryInput = z.strictObject({
  ...categoryFields,
  version,
  active: z.boolean(),
  copyContent: z.boolean().optional(),
  copyMedia: z.boolean().optional(),
});

const quantities = {
  onHand: z.int().nonnegative(),
  reserved: z.int().nonnegative(),
  available: z.int().nonnegative(),
  blocked: z.int().nonnegative(),
  publishable: z.int().nonnegative(),
  inspectionOnHand: z.int().nonnegative(),
  physicalOnHand: z.int().nonnegative(),
};
const identity = {
  id: uuid,
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  ean: eanDigits.nullable(),
  version,
};
export const articleDetail = z.strictObject({
  attributeQuality,
  content: z.array(articleContentRow),
  variantGroupContent: articleVariantGroupContent.optional(),
  contentLanguages: contentLanguageConfig,
  master: articleMasterView,
  ...identity,
  ...articleClassificationView,
  manufacturerId: uuid.nullable(),
  brandId: uuid.nullable(),
  manufacturerPartNumber: z.string().nullable(),
  manufacturer: articleMakerReference.nullable(),
  brand: articleMakerReference.nullable(),
  brandManufacturerMismatch: z.boolean(),
  categoryIds: z.array(uuid),
  primaryCategoryId: uuid.nullable(),
  baseUnitCode: unitCode.nullable(),
  identifiers: z.array(identifierView),
  units: z.array(articleUnitView),
  ...articleLocationSettingsView.shape,
  trackingMode: z.enum(["none", "lot", "serial"]),
  inTransit: z.int().nonnegative(),
  projectPhysicalOnHand: z.int().nonnegative(),
  positions: z.array(
    z.strictObject({
      id: uuid,
      location: z.string(),
      locationId: uuid.nullable(),
      warehouseId: uuid.nullable(),
      ...quantities,
      expiredOnHand: z.int().nonnegative(),
      channelBound: z.int().positive().optional(),
      countConflict: z.literal(true).optional(),
      salesEligible: z.boolean(),
      reservationEligible: z.boolean(),
    }),
  ),
});
export const categoryView = z.strictObject({
  id: uuid,
  name: z.string(),
  parentId: uuid.nullable(),
  sortOrder: z.int().min(0).max(10_000),
  categoryNumber: z.string().regex(categoryNumberPattern),
  active: z.boolean(),
  effectiveActive: z.boolean(),
  version,
});
export const categoryContentView = categoryView.extend({
  content: z.array(categoryContentRow),
  contentLanguages: contentLanguageConfig,
});
export const contentSlugQuery = z.strictObject({
  entity: z.enum(["article", "category"]),
  locale: languageCode,
  value: z.string().max(500).refine(hasNoNul),
  id: inputUuid.optional(),
});
export const contentSlugView = z.strictObject({
  slug: z.string(),
  available: z.boolean(),
});
export const categoryImpactView = z.strictObject({
  descendants: z.array(z.strictObject({ id: uuid, name: z.string() })),
  articles: z
    .array(z.strictObject({ id: uuid, sku: z.string(), name: z.string() }))
    .max(100),
  articleCount: z.int().nonnegative(),
  assignmentCount: z.int().nonnegative(),
  primaryArticleCount: z.int().nonnegative(),
});
export const articleMediaSummary = z.strictObject({
  imageCount: z.int().nonnegative(),
  documentCount: z.int().nonnegative(),
  mainImage: z
    .strictObject({
      assignmentId: uuid,
      versionId: uuid,
      alt: z.string().nullable(),
      decorative: z.boolean(),
    })
    .nullable(),
  hasExpiredDocuments: z.boolean(),
  missingAlt: z.boolean(),
  hasUnreleasedDocuments: z.boolean(),
});
export const articleLookup = articleDetail.extend({
  matchedUnitCode: unitCode.nullable(),
});

const listRow = z.strictObject({
  logistics: articleLogisticsSummary.optional(),
  prices: articlePriceCells.optional(),
  bundleSummary: bundleSummary.nullable(),
  mediaSummary: articleMediaSummary,
  attributeQuality: attributeQuality.nullable(),
  master: articleMasterSummary,
  contentSummary: z.strictObject({
    hasShortDescription: z.boolean(),
    hasLongDescription: z.boolean(),
    missingTranslations: z.boolean(),
    missingSeo: z.boolean(),
  }),
  ...identity,
  ...articleClassificationView,
  ...quantities,
  primaryCategoryName: z.string().nullable(),
  manufacturerName: z.string().nullable(),
  brandName: z.string().nullable(),
  manufacturerPartNumber: z.string().nullable(),
});
const countedCategory = categoryView.extend({ count: z.int().nonnegative() });
const counts = z.strictObject({
  all: z.int().nonnegative(),
  uncategorized: z.int().nonnegative(),
});
export const articlePage = z.strictObject({
  pricing: articlePagePricing.optional(),
  items: z.array(listRow),
  total: z.int().nonnegative(),
  mpnAmbiguous: z.boolean(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
  locations: z.array(z.string()),
  categories: z.array(countedCategory),
  counts,
});

const articleColumns = z.enum([...articleSort.options,
  "blocked", "publishable", "inspectionOnHand", "physicalOnHand",
]);
export const articleColumnPreference = z.strictObject({
  id: articleColumns,
  visible: z.boolean(),
  width: z.int().min(80).max(600),
});
export const articleSortPreference = z.strictObject({
  id: articleSort,
  direction,
});
export const articleListPreference = z.strictObject({
  columns: z
    .array(articleColumnPreference)
    .max(articleColumns.options.length)
    .refine(
      (columns) =>
        columns.some(({ visible }) => visible) &&
        new Set(columns.map(({ id }) => id)).size === columns.length,
      "Column IDs must be unique and at least one column must be visible",
    ),
  sort: articleSortPreference,
});
export const articlePreferenceView = z.strictObject({
  preference: articleListPreference.nullable(),
});
export const movementResult = z.strictObject({
  movement: z
    .strictObject({
      id: uuid,
      itemId: uuid,
      externalKey: z.string(),
      kind: z.string(),
      delta: z.int(),
      inspectionDelta: z.int(),
      reason: z.string(),
    })
    .nullable(),
});

export type ArticlePage = z.infer<typeof articlePage>;
export type ArticleQuery = z.infer<typeof articleQuery>;
export type ArticleListPreference = z.infer<typeof articleListPreference>;
