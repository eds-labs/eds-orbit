import { z } from "zod";

const uuid = z.uuid().toLowerCase();
const time = z.iso.datetime({ offset: true });
const reason = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine((value) => !value.includes("\0"));
const country = z.string().regex(/^[A-Z]{2}$/);
const revision = z.int().positive().max(2_147_483_647);

export const countryActions = z.enum([
  "accept",
  "order",
  "reserve",
  "pick",
  "dispatch",
]);
export const productActions = z.enum([
  ...countryActions.options,
  "label",
  "return_transport",
]);
export const countryRuleEdit = z
  .strictObject({
    id: uuid.optional(),
    mode: z.enum(["unrestricted", "deny", "allow"]),
    countries: z.array(country).max(256),
    actions: z.array(countryActions).min(1).max(countryActions.options.length),
    startAt: time.nullable(),
    endAt: time.nullable(),
    reason,
    source: reason.nullable(),
  })
  .superRefine((row, ctx) => {
    if (
      (row.mode === "unrestricted") !== (row.countries.length === 0) ||
      new Set(row.countries).size !== row.countries.length
    )
      ctx.addIssue({
        code: "custom",
        path: ["countries"],
        message: "Invalid or duplicate countries for the restriction mode",
      });
    if (new Set(row.actions).size !== row.actions.length)
      ctx.addIssue({
        code: "custom",
        path: ["actions"],
        message: "Duplicate actions",
      });
    if (
      row.startAt &&
      row.endAt &&
      Date.parse(row.startAt) >= Date.parse(row.endAt)
    )
      ctx.addIssue({
        code: "custom",
        path: ["endAt"],
        message: "The end of the interval must follow its start",
      });
  });
export const countryRulesEdit = z.strictObject({
  version: revision,
  rules: z.array(countryRuleEdit).max(100),
});
const activeRecall = z.strictObject({
  id: uuid,
  title: reason,
  revision,
  effectiveAt: time,
});
const countryRule = countryRuleEdit.safeExtend({ id: uuid, revision });
export const countryRestrictions = z.strictObject({
  version: revision,
  rules: z.array(countryRule),
  activeRuleIds: z.array(uuid),
  activeRecalls: z.array(activeRecall),
});
export type CountryRestrictions = z.infer<typeof countryRestrictions>;
export type CountryRulesEdit = z.infer<typeof countryRulesEdit>;

export const recallDraft = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(180)
    .refine((value) => !value.includes("\0")),
  reason,
  source: reason.nullable(),
  effectiveAt: time,
  articleIds: z
    .array(uuid)
    .min(1)
    .max(250)
    .refine((items) => new Set(items).size === items.length),
});
export const recallEdit = recallDraft.extend({ revision });
export const recallTransition = z.strictObject({ revision, reason });
export const recallAction = z.enum(["activate", "close", "lift"]);
export const recallQuery = z.strictObject({ articleId: uuid.optional() });
export const inventoryRecall = recallDraft.extend({
  id: uuid,
  revision,
  status: z.enum(["draft", "open", "closed"]),
  hold: z.boolean(),
  active: z.boolean(),
  ownerId: z.string(),
  recordedAt: time,
  recordedBy: z.string(),
  actionReason: reason.nullable(),
  history: z
    .array(
      z.strictObject({
        revision,
        status: z.enum(["draft", "open", "closed"]),
        hold: z.boolean(),
        effectiveAt: time,
        recordedAt: time,
        recordedBy: z.string(),
        actionReason: reason.nullable(),
      }),
    )
    .optional(),
});
export const recallTask = z.strictObject({ id: uuid });
export const recallList = z.strictObject({ items: z.array(inventoryRecall) });
export type Recall = z.infer<typeof inventoryRecall>;
export const recallImpactItem = z.strictObject({
  kind: z.enum([
    "offer",
    "order",
    "reservation",
    "pick",
    "delivery",
    "shipment",
    "return",
  ]),
  id: uuid,
  reference: z.string(),
  state: z.string(),
  relatedId: uuid.nullable(),
  affected: z.array(
    z.strictObject({
      articleId: uuid,
      lineId: uuid,
      position: z.int().positive().optional(),
      source: z.enum(["article", "set_component"]),
      quantity: z.string().nullable(),
    }),
  ),
});
export const recallTrace = z.strictObject({
  status: z.enum(["available", "unavailable"]),
  truncated: z.boolean(),
  unresolved: z.int().nonnegative(),
  items: z.array(recallImpactItem),
});
export type RecallTrace = z.infer<typeof recallTrace>;
export const recallImpact = z.strictObject({
  scope: z.literal("article_only"),
  providers: z.array(
    recallTrace.extend({ module: z.enum(["sales", "logistics"]) }),
  ),
});

export const productOperationInput = z.strictObject({
  action: productActions,
  items: z
    .array(
      z.strictObject({
        articleId: uuid,
        quantity: z
          .string()
          .regex(/^(?:0|[1-9]\d{0,14})(?:\.\d{1,9})?$/)
          .optional(),
        unit: z.string().trim().min(1).max(32).optional(),
        setVersionId: uuid.optional(),
      }),
    )
    .max(10_100),
  destinationCountry: country.nullable(),
  shipment: z
    .strictObject({
      mode: z.string().min(1).max(64),
      carrier: z.string().min(1).max(64),
      service: z.string().min(1).max(250),
      packaging: z.string().min(1).max(250),
      condition: z.enum(["normal", "damaged", "defective"]),
      weightGrams: z.int().positive().max(2_147_483_647).optional(),
      lengthMm: z.int().positive().max(2_147_483_647).optional(),
      widthMm: z.int().positive().max(2_147_483_647).optional(),
      heightMm: z.int().positive().max(2_147_483_647).optional(),
    })
    .nullish(),
  reference: z.strictObject({
    kind: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
    id: uuid,
  }),
});
export type ProductOperationInput = z.infer<typeof productOperationInput>;
export const productOperationIssue = z.strictObject({
  code: z.string(),
  articleId: uuid,
  sourceId: uuid.optional(),
});
export const productOperationAssessment = productOperationInput.extend({
  evaluatedAt: time,
  configured: z.boolean(),
  decision: z.enum(["allowed", "blocked", "incomplete"]),
  issues: z.array(productOperationIssue),
  revisions: z.array(
    z.strictObject({
      domain: z.enum(["country", "recall", "transport"]),
      id: uuid,
      revision: z.string(),
    }),
  ),
});
export type ProductOperationAssessment = z.infer<
  typeof productOperationAssessment
>;
