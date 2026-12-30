import { z } from "zod";
import { tariffConditions, shippingZoneView } from "./logistics-tariffs.ts";

const id = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_646);
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/u);
const name = z.string().trim().min(1).max(120);
const currency = z.string().regex(/^[A-Z]{3}$/u);
const amount = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/u);
const dateTime = z.iso.datetime({ offset: true });
export const shippingProfilePurpose = z.enum(["customer", "internal"]);
export const shippingPriceBasis = z.enum(["net", "gross"]);

export const profileRuleConditions = tariffConditions.extend({
  customerId: id.optional(),
  packageCount: z
    .strictObject({
      min: z.int().positive().optional(),
      max: z.int().positive().optional(),
    })
    .refine(
      ({ min, max }) =>
        (min !== undefined || max !== undefined) &&
        (min === undefined || max === undefined || min <= max),
    )
    .optional(),
});

const fixed = { amount, currency };
export const profileRuleEffect = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("exclude") }),
  z.strictObject({ kind: z.literal("base"), ...fixed }),
  z.strictObject({ kind: z.literal("free"), currency }),
  z.strictObject({ kind: z.literal("per_article"), ...fixed }),
  z.strictObject({
    kind: z.literal("per_unit"),
    unitCode: z.string().trim().min(1).max(64),
    ...fixed,
  }),
  z.strictObject({ kind: z.literal("per_package"), ...fixed }),
  z.strictObject({ kind: z.literal("free_threshold"), currency }),
  z.strictObject({
    kind: z.literal("surcharge"),
    group: code.optional(),
    ...fixed,
  }),
  z.strictObject({
    kind: z.literal("discount"),
    group: code.optional(),
    ...fixed,
  }),
  z.strictObject({
    kind: z.literal("discount_percent"),
    group: code.optional(),
    basisPoints: z.int().positive().max(10_000),
    currency,
  }),
]);

export const shippingProfileRule = z
  .strictObject({
    code,
    name,
    zoneId: id.nullable(),
    priority: z.int().min(-10_000).max(10_000),
    enabled: z.boolean(),
    conditions: profileRuleConditions,
    effect: profileRuleEffect,
  })
  .refine(
    ({ conditions, effect }) =>
      effect.kind !== "free_threshold" ||
      conditions.orderValue?.min !== undefined,
  );

export const shippingProfileDraft = z
  .strictObject({
    name,
    basis: shippingPriceBasis,
    rules: z.array(shippingProfileRule).max(100),
  })
  .refine(
    ({ rules }) => new Set(rules.map(({ code }) => code)).size === rules.length,
  );

export const shippingProfileCreate = z.strictObject({
  code,
  purpose: shippingProfilePurpose,
  draft: shippingProfileDraft,
});
export const shippingProfileEdit = z.strictObject({
  version,
  draft: shippingProfileDraft,
});
export const shippingProfilePublish = z.strictObject({
  version,
  validFrom: dateTime.optional(),
  validUntil: dateTime.nullable(),
  enabled: z.boolean(),
});
export const shippingProfileAssignment = z.strictObject({
  methodId: id,
  channelId: id.nullable(),
  purpose: shippingProfilePurpose,
  profileId: id.nullable(),
});

export const shippingProfileView = shippingProfileCreate.extend({
  id,
  version,
});
export const shippingProfileRevision = z.strictObject({
  id,
  profileId: id,
  version,
  name,
  validFrom: dateTime,
  validUntil: dateTime.nullable(),
  basis: shippingPriceBasis,
  enabled: z.boolean(),
  evaluatorVersion: z.literal(1),
  zones: z.array(shippingZoneView),
});
export const publishedShippingRule = z.strictObject({
  id,
  ruleId: id,
  version,
  profileRevisionId: id,
  name,
  zoneId: id.nullable(),
  priority: z.int(),
  enabled: z.boolean(),
  conditions: profileRuleConditions,
  effect: profileRuleEffect,
});

export type ProfileRule = z.infer<typeof shippingProfileRule>;
export type ShippingProfilePurpose = z.infer<typeof shippingProfilePurpose>;
export type ShippingProfileAssignment = z.infer<
  typeof shippingProfileAssignment
>;
