import { z } from "zod";
import {
  ERP_TAG_COLORS,
  INVENTORY_ARTICLE_TAG_DOMAIN,
  normalizeErpTagName,
} from "../../../../../packages/module-contracts/src/erp-classification.ts";
import {
  directoryPageSchema,
  directoryPreferenceSchema,
  directoryText,
} from "./directory.ts";

const uuid = z.uuid();
export const classificationInputId = uuid.transform((value) =>
  value.toLowerCase(),
);
const version = z.int().positive().max(2_147_483_647);
const direction = z.enum(["asc", "desc"]);
const status = z.enum(["all", "active", "inactive"]);
const sortOrder = z.int().min(0).max(10_000);
const description = directoryText(4000).nullable();
const groupNumberPattern = /^[A-Z0-9][A-Z0-9._-]{0,31}$/;
const groupNumber = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/)
  .transform((value) => value.toUpperCase());
const color = z.enum(ERP_TAG_COLORS);
const tagName = z
  .string()
  .max(500)
  .transform(normalizeErpTagName)
  .pipe(
    z
      .string()
      .min(1)
      .max(60)
      .regex(/^[^\x00-\x1f\x7f]+$/u),
  );

export const createItemGroupInput = z.strictObject({
  name: directoryText(160),
  groupNumber: groupNumber.optional(),
  description: description.optional(),
  active: z.boolean().optional(),
  sortOrder: sortOrder.optional(),
});

export const patchItemGroupInput = createItemGroupInput
  .partial()
  .extend({ version })
  .refine(
    ({ version: _version, ...changes }) => Object.keys(changes).length > 0,
    "At least one item group field is required",
  );

export const createArticleTagInput = z.strictObject({
  name: tagName,
  color,
  description: description.optional(),
  active: z.boolean().optional(),
});
export const patchArticleTagInput = createArticleTagInput
  .partial()
  .extend({ version })
  .refine(
    ({ version: _version, ...changes }) => Object.keys(changes).length > 0,
    "At least one article tag field is required",
  );

const natural = (max: number, fallback: number) =>
  z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number)
    .pipe(z.int().max(max))
    .default(fallback);

const queryFields = {
  status: status.default("all"),
  page: natural(1_000_000, 1),
  pageSize: natural(100, 25),
  direction: direction.default("asc"),
};
const directoryQuery = z
  .string()
  .max(500)
  .refine((value) => !value.includes("\0"));
const itemGroupSort = z.enum([
  "groupNumber",
  "name",
  "description",
  "articleCount",
  "active",
  "sortOrder",
  "updatedAt",
]);
const articleTagSort = z.enum([
  "name",
  "color",
  "description",
  "articleCount",
  "active",
  "updatedAt",
]);
export const itemGroupQuery = z.strictObject({
  ...queryFields,
  q: directoryQuery.transform((value) => value.trim()).default(""),
  sort: itemGroupSort.default("sortOrder"),
});
export const articleTagQuery = z.strictObject({
  ...queryFields,
  q: directoryQuery.transform(normalizeErpTagName).default(""),
  sort: articleTagSort.default("name"),
});

export const itemGroupReference = z.strictObject({
  id: uuid,
  groupNumber: z.string().regex(groupNumberPattern),
  name: z.string(),
  active: z.boolean(),
});
export const articleTagReference = z.strictObject({
  id: uuid,
  name: z.string(),
  color,
  active: z.boolean(),
});

const directoryFields = {
  description: z.string().nullable(),
  version,
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  articleCount: z.int().nonnegative(),
};
export const itemGroupView = itemGroupReference.extend({
  ...directoryFields,
  sortOrder,
});
export const articleTagView = articleTagReference.extend({
  ...directoryFields,
  domain: z.literal(INVENTORY_ARTICLE_TAG_DOMAIN),
});

export const itemGroupPage = directoryPageSchema(itemGroupView);
export const articleTagPage = directoryPageSchema(articleTagView);

const tagIds = z
  .array(classificationInputId)
  .max(100)
  .refine(
    (ids) => new Set(ids).size === ids.length,
    "Article tag IDs must be unique",
  );

export const articleClassificationInput = {
  itemGroupId: classificationInputId.nullable().optional(),
  tagIds: tagIds.optional(),
};
export const articleClassificationQuery = {
  itemGroupId: classificationInputId.optional(),
  tagIds: z
    .string()
    .max(3700)
    .transform((value) => value.split(","))
    .pipe(tagIds)
    .optional(),
  withoutItemGroup: z.enum(["true", "false"]).optional(),
  withoutTags: z.enum(["true", "false"]).optional(),
};
export const articleClassificationView = {
  itemGroupId: uuid.nullable(),
  itemGroup: itemGroupReference.nullable(),
  tags: z.array(articleTagReference),
};

export const itemGroupPreference = directoryPreferenceSchema(itemGroupSort);
export const articleTagPreference = directoryPreferenceSchema(articleTagSort);

export type ItemGroupCreate = z.infer<typeof createItemGroupInput>;
export type ItemGroupPatch = z.infer<typeof patchItemGroupInput>;
export type ArticleTagCreate = z.infer<typeof createArticleTagInput>;
export type ArticleTagPatch = z.infer<typeof patchArticleTagInput>;
export type ItemGroupQuery = z.infer<typeof itemGroupQuery>;
export type ArticleTagQuery = z.infer<typeof articleTagQuery>;
export type ItemGroupRow = z.infer<typeof itemGroupView>;
export type ArticleTagRow = z.infer<typeof articleTagView>;
export type ArticleTagReference = z.infer<typeof articleTagReference>;
