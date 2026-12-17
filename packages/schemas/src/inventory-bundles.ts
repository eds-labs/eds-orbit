import { z } from "zod";

const uuid = z.uuid();
const whole = z.number().int().min(0).max(2_147_483_647);
const quantity = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,9})?$/);
const unitCode = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const location = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((value) => !value.includes("\0"));
const day = z.iso.date();
const note = z
  .string()
  .trim()
  .max(800)
  .refine((value) => !value.includes("\0"))
  .nullable();
const revision = whole.positive();
const componentInput = z.strictObject({
  id: uuid.optional(),
  articleId: uuid,
  quantity,
  unitCode,
  note,
});
export const bomDraft = z.strictObject({
  version: revision.optional(),
  description: note,
  validUntil: day.nullable(),
  components: z.array(componentInput).min(1).max(100),
});
export const bomActivation = z.strictObject({ version: revision });
export const bomQuery = z.strictObject({ location: location.optional() });

const componentIdentity = z.strictObject({
  articleId: uuid,
  sku: z.string(),
  name: z.string(),
  baseUnitCode: unitCode,
  quantityPerSet: whole.positive(),
});
export const setComposition = z.strictObject({
  articleId: uuid,
  versionId: uuid,
  version: revision,
  components: z.array(componentIdentity).min(1).max(100),
});
export type SetComposition = z.infer<typeof setComposition>;

export const setSnapshot = setComposition.extend({
  location,
  components: z
    .array(componentIdentity.extend({ itemId: uuid }))
    .min(1)
    .max(100),
});
export type SetSnapshot = z.infer<typeof setSnapshot>;
export const offerSetSnapshot = z.union([setSnapshot, setComposition]);

export const bomView = z.strictObject({
  definitionId: uuid.nullable(),
  locations: z.array(location),
  location: location.nullable(),
  activeVersionId: uuid.nullable(),
  draftVersionId: uuid.nullable(),
  versions: z.array(
    z.strictObject({
      id: uuid,
      version: revision,
      revision,
      status: z.enum(["draft", "active", "historical"]),
      description: note,
      validFrom: day.nullable(),
      validUntil: day.nullable(),
      components: z.array(
        componentIdentity.extend({
          id: uuid,
          quantity,
          unitCode,
          note,
        }),
      ),
    }),
  ),
  availability: z
    .strictObject({
      quantity: whole,
      limitingArticleIds: z.array(uuid),
      components: z.array(
        z.strictObject({
          articleId: uuid,
          itemId: uuid.nullable(),
          onHand: whole,
          reserved: whole,
          available: whole,
          possibleSets: whole,
        }),
      ),
    })
    .nullable(),
  cost: z.strictObject({
    status: z.literal("incomplete"),
    missingArticleIds: z.array(uuid),
    total: z.null(),
    currency: z.null(),
  }),
});
export type BomView = z.infer<typeof bomView>;

export const bomUsageView = z.strictObject({
  items: z.array(
    z.strictObject({
      articleId: uuid,
      sku: z.string(),
      name: z.string(),
      lifecycle: z.enum([
        "draft",
        "active",
        "discontinued",
        "inactive",
        "archived",
      ]),
      version: revision,
      quantity,
      unitCode,
    }),
  ),
});
export const bundleStatus = z.enum(["active", "draft", "missing", "expired"]);
export const bundleSummary = z.strictObject({
  status: bundleStatus,
  componentCount: whole,
  available: whole.nullable(),
  missingComponents: whole.nullable(),
  cost: z.null(),
});
