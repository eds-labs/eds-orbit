import { z } from "zod";
import { attributeKinds, attributeNumber, technicalUnit } from "../../module-contracts/src/item-attributes.ts";
import { commerceExternalId } from "./commerce.ts";
import { articleContentFields, normalizeContentSlug, canonicalizeContentDocument } from "./inventory-content.ts";

export const contentId = z.uuid().toLowerCase();
export const channelLocale = z.string().trim().toLowerCase().regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/);
const label = z.string().trim().min(1).max(200);
const displayText = z.string().trim().min(1).max(240).regex(/^[^\p{Cc}<>]+$/u);
const identifiers = (max: number) => z.array(commerceExternalId).max(max).refine((ids) => ids.length === new Set(ids).size);
export const taxonomyCategory = z.strictObject({
  id: commerceExternalId, name: label, parentId: commerceExternalId.nullable().default(null),
});
export const taxonomyAttribute = z.strictObject({
  id: commerceExternalId, name: label, kind: z.enum(attributeKinds),
  required: z.boolean().default(false), variant: z.boolean().default(false), categoryIds: identifiers(100).default([]),
  unitCode: z.string().refine((code) => Boolean(technicalUnit(code))).optional(),
  options: z.array(z.strictObject({ id: commerceExternalId, name: label })).max(250).default([]),
}).superRefine((entry, ctx) => {
  if ((entry.kind === "measurement") !== Boolean(entry.unitCode)
      || (["single", "multi"].includes(entry.kind)) !== Boolean(entry.options.length)
      || new Set(entry.options.map(({ id }) => id)).size !== entry.options.length) {
    ctx.addIssue({ code: "custom", message: "Invalid unit or options for type" });
  }
});
export const taxonomy = z.strictObject({
  categories: z.array(taxonomyCategory).max(3000), attributes: z.array(taxonomyAttribute).max(1000),
});
export const taxonomyChunk = z.strictObject({
  categories: z.array(taxonomyCategory).max(250).default([]),
  attributes: z.array(taxonomyAttribute).max(100).default([]),
  removedCategoryIds: identifiers(250).default([]),
  removedAttributeIds: identifiers(100).default([]),
});
export const taxonomyReport = taxonomyChunk.extend({
  reportId: contentId, sourceRevision: z.string().trim().min(1).max(160), sequence: z.string().regex(/^[1-9]\d{0,17}$/),
  baseRevision: z.string().trim().min(1).max(160).nullable(), mode: z.enum(["full", "delta"]),
  part: z.int().min(1).max(32), parts: z.int().min(1).max(32),
}).refine((entry) => entry.part <= entry.parts && (entry.mode === "full"
  ? !entry.baseRevision && !entry.removedCategoryIds.length && !entry.removedAttributeIds.length
  : Boolean(entry.baseRevision)));
export const taxonomyReceipt = z.object({
  id: contentId, sourceRevision: z.string(), sequence: z.string(), status: z.enum(["pending", "confirmed", "rejected"]),
  parts: z.int(), received: z.int(), complete: z.boolean(),
});

export const contentFields = articleContentFields.pick({
  name: true, shortDescription: true, longDescription: true, seoTitle: true, seoDescription: true, slug: true, keywords: true,
}).extend({
  productTitle: displayText.nullish(), publicInformation: z.string().max(8000).nullish(),
  brand: displayText.nullish(), manufacturer: displayText.nullish(),
});
export const contentField = contentFields.keyof();
export const channelTexts = contentFields.extend({
  slug: contentFields.shape.slug.transform((value) => typeof value === "string" ? normalizeContentSlug(value) : value).optional(),
  longDescription: contentFields.shape.longDescription.transform((value) => value ? canonicalizeContentDocument(value) : value).optional(),
});
export const channelCategories = z.strictObject({
  ids: identifiers(100), primaryId: commerceExternalId.nullable(),
}).refine(({ ids, primaryId }) => !primaryId || ids.includes(primaryId));

export const externalAttributeValue = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["text", "multiline"]), text: z.string().max(16000) }),
  z.strictObject({ kind: z.enum(["integer", "decimal"]), number: attributeNumber }),
  z.strictObject({ kind: z.literal("boolean"), boolean: z.boolean() }),
  z.strictObject({ kind: z.enum(["single", "multi"]), optionIds: identifiers(100) }),
  z.strictObject({ kind: z.literal("measurement"), number: attributeNumber, unitCode: z.string().max(21) }),
]);
export const attributeOverrides = z.array(z.strictObject({
  id: commerceExternalId, value: externalAttributeValue.nullable(),
})).max(100).refine((rows) => new Set(rows.map(({ id }) => id)).size === rows.length);
export const channelGallery = z.strictObject({
  items: z.array(z.strictObject({
    releaseId: contentId, captions: z.partialRecord(channelLocale, z.strictObject({
      description: z.string().max(2000).optional(), altText: z.string().max(500).optional(),
    })).refine((texts) => Object.keys(texts).length <= 16).default({}),
  })).max(100),
  mainId: contentId.nullable(),
}).refine(({ items, mainId }) => new Set(items.map(({ releaseId }) => releaseId)).size === items.length
  && (!mainId || items.some(({ releaseId }) => releaseId === mainId)));

export const contentOverride = z.strictObject({
  texts: z.partialRecord(channelLocale, channelTexts).refine((texts) => Object.keys(texts).length <= 16).default({}),
  categories: channelCategories.optional(), attributes: attributeOverrides.optional(), gallery: channelGallery.optional(),
});
export const contentOverrideWrite = z.strictObject({ expectedRevision: z.int().nonnegative(), data: contentOverride });
export const contentPolicy = z.strictObject({
  enabled: z.boolean(), locales: z.array(channelLocale).max(16).refine((rows) => new Set(rows).size === rows.length),
  requiredFields: z.array(contentField).max(12), requireCategory: z.boolean(), requireMedia: z.boolean(),
});
export const contentPolicyWrite = contentPolicy.extend({ expectedRevision: z.int().nonnegative() });
export const categoryMapping = channelCategories;
export const attributeMapping = z.strictObject({
  targets: z.array(z.strictObject({
    id: commerceExternalId,
    expectedKind: z.enum(attributeKinds).optional(),
    expectedUnit: z.string().max(21).optional(),
    options: z.array(z.strictObject({ nativeId: contentId, externalId: commerceExternalId })).max(250),
  })).max(25),
}).refine(({ targets }) => new Set(targets.map(({ id }) => id)).size === targets.length
  && targets.every(({ options }) => new Set(options.map(({ nativeId }) => nativeId)).size === options.length));
export const mappingData = z.union([categoryMapping, attributeMapping]);
export const mappingEntry = z.object({
  kind: z.enum(["category", "attribute"]), nativeId: contentId, revision: z.int(), data: mappingData, valid: z.boolean(),
});
export const mappingWrite = z.strictObject({ nativeId: contentId, expectedRevision: z.int().nonnegative(), data: mappingData.nullable() });
export const contentMedia = z.object({
  releaseId: contentId, assignmentId: contentId, versionId: contentId, role: z.string(), main: z.boolean(),
  description: z.string().nullable(), altText: z.string().nullable(),
});
const fieldSource = z.object({
  source: z.enum(["standard", "inherited", "override", "empty", "missing"]), locale: channelLocale.nullable(),
});
export const channelReadiness = z.object({
  ready: z.boolean(), required: z.boolean(),
  issues: z.array(z.object({ section: z.enum(["text", "category", "attribute", "media", "variant", "article"]), code: z.string(), field: z.string().optional() })),
  price: z.literal("not_evaluated"), inventory: z.literal("not_evaluated"),
});
export const effectiveChannelContent = z.object({
  articleId: contentId, variantGroupId: contentId.nullable(), locale: channelLocale,
  fields: contentFields, sources: z.record(contentField, fieldSource),
  categories: channelCategories, attributes: attributeOverrides, media: z.array(contentMedia),
  taxonomyRevision: z.string().nullable(), readiness: channelReadiness,
});
export const approvedChannelContent = effectiveChannelContent.extend({
  listingId: contentId, version: z.int(), revision: z.string(),
});
export const channelContentStream = z.literal("content");
