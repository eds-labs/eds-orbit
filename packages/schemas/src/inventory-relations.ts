import { z } from "zod";
import { languageCode } from "./project-settings.ts";

export const inheritedRelationKind = z.enum([
  "accessory",
  "cross_sell",
  "up_sell",
]);
export const relationKind = z.enum([
  "accessory",
  "spare_part",
  "alternative",
  "cross_sell",
  "up_sell",
  "compatible",
]);
export const relationKindView = relationKind.or(z.literal("successor"));
export const relationOrigin = z.enum([
  "own",
  "group",
  "compatibility",
  "successor",
]);
export type RelationKind = z.infer<typeof relationKind>;
export type RelationKindView = z.infer<typeof relationKindView>;
export type InheritedRelationKind = z.infer<typeof inheritedRelationKind>;
const uuid = z.uuid();
const version = z.int().positive().max(2_147_483_647);
const note = z
  .string()
  .trim()
  .max(800)
  .refine((value) => !value.includes("\0"))
  .nullable();
const pageValue = (maximum: number, fallback: number) =>
  z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number)
    .pipe(z.int().max(maximum))
    .default(fallback);
export const relationQuery = z.strictObject({
  direction: z
    .enum(["outgoing", "incoming", "compatibility"])
    .default("outgoing"),
  kind: relationKindView.optional(),
  q: z
    .string()
    .trim()
    .max(160)
    .refine((value) => !value.includes("\0"))
    .default(""),
  locale: languageCode.optional(),
  location: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .refine((value) => !value.includes("\0"))
    .optional(),
  page: pageValue(1_000_000, 1),
  pageSize: pageValue(100, 25),
});
const exclusion = z.strictObject({
  kind: inheritedRelationKind,
  targetId: uuid,
});
export const relationEdit = z.strictObject({
  version,
  groupVersion: version.nullable(),
  entries: z.array(
    z.strictObject({
      kind: relationKind,
      targetId: uuid,
      active: z.boolean(),
      note,
    }),
  ),
  replaceKinds: z.array(inheritedRelationKind).max(3),
  exclusions: z.array(exclusion),
});
export const relationTarget = z.strictObject({
  id: uuid,
  sku: z.string(),
  name: z.string(),
  lifecycle: z.enum([
    "draft",
    "active",
    "discontinued",
    "inactive",
    "archived",
  ]),
  articleType: z.enum(["stock", "service", "packaging", "bundle"]),
  unit: z.string(),
  baseUnitCode: z.string().nullable(),
  saleBlocked: z.string().nullable(),
  mainImage: z.strictObject({ assignmentId: uuid, versionId: uuid }).nullable(),
  available: z.int().nonnegative().nullable(),
});
export type RelationTarget = z.infer<typeof relationTarget>;
const ownRelation = z.strictObject({
  id: uuid,
  kind: relationKind,
  active: z.boolean(),
  note,
  target: relationTarget,
});
export const relationView = z.strictObject({
  id: uuid,
  version,
  groupId: uuid.nullable(),
  groupVersion: version.nullable(),
  own: z.array(ownRelation),
  templates: z.array(ownRelation),
  replaceKinds: z.array(inheritedRelationKind),
  exclusions: z.array(exclusion),
  suppressedSelfKinds: z.array(inheritedRelationKind),
  items: z.array(
    z.strictObject({
      id: uuid,
      kind: relationKindView,
      origin: relationOrigin,
      sourceId: uuid,
      sourceGroupId: uuid.nullable(),
      note,
      target: relationTarget,
    }),
  ),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});
export type RelationView = z.infer<typeof relationView>;
export const offerRelationSuggestionsView = z.strictObject({
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
  items: z.array(
    z.strictObject({
      articleId: uuid,
      sku: z.string(),
      name: z.string(),
      unit: z.string(),
      baseUnitCode: z.string().nullable(),
      reasons: z.array(
        z.strictObject({ kind: relationKind, origin: relationOrigin }),
      ),
      options: z.array(
        z.strictObject({
          itemId: uuid.nullable(),
          articleId: uuid,
          location: z.string().nullable(),
        }),
      ),
    }),
  ),
});
export type OfferRelationSuggestions = z.infer<
  typeof offerRelationSuggestionsView
>;
export const relationTargetPage = z.strictObject({
  items: z.array(relationTarget),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});
