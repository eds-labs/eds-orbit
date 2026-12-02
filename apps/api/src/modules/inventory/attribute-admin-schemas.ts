import { z } from "zod";
import { ERP_TAG_COLORS } from "../../../../../packages/module-contracts/src/erp-classification.ts";
import {
  attributeKinds,
  attributeNameTranslations,
  attributeNumber,
  attributeValueSchema,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import {
  directoryPageSchema,
  directoryPreferenceSchema,
  directoryText,
} from "./directory.ts";

const uuid = z.uuid();
export const attributeInputId = uuid.transform((id) => id.toLowerCase());
const version = z.int().positive().max(2_147_483_647);
const sortOrder = z.int().min(0).max(10_000);
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9._-]{0,47}$/);
const kind = z.enum(attributeKinds);
const color = z.enum(ERP_TAG_COLORS);
const unitCode = z.string().regex(/^[a-z][a-z0-9-]{0,20}$/);
const status = z.enum(["all", "active", "inactive"]);
const description = directoryText(4000).nullable();
const defaultValue = attributeValueSchema.nullable();
const translations = attributeNameTranslations.refine((labels) =>
  Object.values(labels).every(
    ({ name, description }) =>
      !name?.includes("\0") && !description?.includes("\0"),
  ),
);

const baseFields = {
  code,
  name: directoryText(160),
  description: description.optional(),
  translations: translations.optional(),
  sortOrder: sortOrder.optional(),
  active: z.boolean().optional(),
};

const definitionFields = {
  groupId: attributeInputId,
  kind,
  unitCode: unitCode.nullable().optional(),
  translatable: z.boolean().optional(),
  filterable: z.boolean().optional(),
  variantAxis: z.boolean().optional(),
  minNumeric: attributeNumber.nullable().optional(),
  maxNumeric: attributeNumber.nullable().optional(),
  precision: z.int().min(0).max(12).nullable().optional(),
  maxLength: z.int().min(1).max(16_000).nullable().optional(),
  minOptions: z.int().min(0).max(100).nullable().optional(),
  maxOptions: z.int().min(0).max(100).nullable().optional(),
  defaultValue: defaultValue.optional(),
};

export const createAttributeGroupInput = z.strictObject(baseFields);
export const patchAttributeGroupInput = createAttributeGroupInput
  .omit({ code: true })
  .partial()
  .extend({ version })
  .refine((value) => Object.keys(value).length > 1);
export const createAttributeDefinitionInput = z.strictObject({
  ...baseFields,
  ...definitionFields,
});
export const patchAttributeDefinitionInput = createAttributeDefinitionInput
  .omit({ code: true })
  .partial()
  .extend({ version })
  .refine((value) => Object.keys(value).length > 1);
export const createAttributeOptionInput = z.strictObject({
  ...baseFields,
  color: color.nullable().optional(),
});
export const patchAttributeOptionInput = createAttributeOptionInput
  .omit({ code: true })
  .partial()
  .extend({ version })
  .refine((value) => Object.keys(value).length > 1);

const date = z.iso.datetime({ offset: true });
const baseView = z.strictObject({
  id: uuid,
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  translations: attributeNameTranslations,
  active: z.boolean(),
  sortOrder,
  version,
  createdAt: date,
  updatedAt: date,
});
export const attributeGroupView = baseView;
export const attributeGroupList = z.strictObject({
  items: z.array(attributeGroupView),
});
export const attributeOptionView = baseView.extend({
  definitionId: uuid,
  color: color.nullable(),
});
export const attributeDefinitionView = baseView.extend({
  groupId: uuid,
  groupName: z.string(),
  kind,
  unitCode: unitCode.nullable(),
  translatable: z.boolean(),
  filterable: z.boolean(),
  variantAxis: z.boolean(),
  minNumeric: attributeNumber.nullable(),
  maxNumeric: attributeNumber.nullable(),
  precision: z.int().nullable(),
  maxLength: z.int().nullable(),
  minOptions: z.int().nullable(),
  maxOptions: z.int().nullable(),
  defaultValue,
  options: z.array(attributeOptionView),
  categoryCount: z.int().nonnegative(),
  articleCount: z.int().nonnegative(),
});
export const attributeDefinitionPage = directoryPageSchema(
  attributeDefinitionView,
);

const search = z
  .string()
  .trim()
  .max(500)
  .refine((value) => !value.includes("\0"))
  .default("");
const natural = (max: number, fallback: number) =>
  z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number)
    .pipe(z.int().max(max))
    .default(fallback);
const definitionSort = z.enum([
  "code",
  "name",
  "group",
  "kind",
  "unitCode",
  "categoryCount",
  "articleCount",
  "filterable",
  "active",
  "sortOrder",
]);
export const attributeGroupQuery = z.strictObject({ q: search });
export const attributeDefinitionQuery = z.strictObject({
  q: search,
  status: status.default("all"),
  groupId: attributeInputId.optional(),
  kind: kind.optional(),
  filterable: z.enum(["true", "false"]).optional(),
  sort: definitionSort.default("sortOrder"),
  direction: z.enum(["asc", "desc"]).default("asc"),
  page: natural(1_000_000, 1),
  pageSize: natural(100, 25),
});
export const attributeDefinitionPreference =
  directoryPreferenceSchema(definitionSort);

export const categoryAttributeRuleView = z.strictObject({
  definitionId: uuid,
  required: z.boolean(),
  inherit: z.boolean(),
  sortOrder,
  defaultValue,
});
const categoryAttributeRuleInput = categoryAttributeRuleView.extend({
  definitionId: attributeInputId,
  defaultValue: defaultValue.optional(),
});
export const categoryAttributeRulesInput = z.strictObject({
  version,
  rules: z
    .array(categoryAttributeRuleInput)
    .max(1000)
    .refine(
      (rules) =>
        new Set(rules.map(({ definitionId }) => definitionId)).size ===
        rules.length,
      "ATTRIBUTE_RULE_DUPLICATE",
    ),
});
export const categoryAttributeRulesView = z.strictObject({
  categoryId: uuid,
  version,
  rules: z.array(categoryAttributeRuleView),
  inherited: z.array(
    categoryAttributeRuleView.extend({
      categoryId: uuid,
      categoryName: z.string(),
      distance: z.int().positive(),
    }),
  ),
  affectedArticleCount: z.int().nonnegative(),
  affectedArticles: z.array(
    z.strictObject({
      id: uuid,
      sku: z.string(),
      name: z.string(),
      conflictCount: z.int().nonnegative(),
    }),
  ),
});

export type AttributeGroupCreate = z.infer<typeof createAttributeGroupInput>;
export type AttributeGroupPatch = z.infer<typeof patchAttributeGroupInput>;
export type AttributeDefinitionCreate = z.infer<
  typeof createAttributeDefinitionInput
>;
export type AttributeDefinitionPatch = z.infer<
  typeof patchAttributeDefinitionInput
>;
export type AttributeOptionCreate = z.infer<typeof createAttributeOptionInput>;
export type AttributeOptionPatch = z.infer<typeof patchAttributeOptionInput>;
export type AttributeDefinitionQuery = z.infer<typeof attributeDefinitionQuery>;
export type AttributeDefinitionView = z.infer<typeof attributeDefinitionView>;
export type AttributeGroupView = z.infer<typeof attributeGroupView>;
export type AttributeOptionView = z.infer<typeof attributeOptionView>;
export type CategoryAttributeRuleView = z.infer<
  typeof categoryAttributeRuleView
>;
export type CategoryAttributeRulesInput = z.infer<
  typeof categoryAttributeRulesInput
>;
