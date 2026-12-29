import { z } from "zod";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";

const id = z.uuid().toLowerCase();
const country = z
  .string()
  .regex(/^[A-Z]{2}$/u)
  .refine(isErpCountryCode);
const currency = z.string().regex(/^[A-Z]{3}$/u);
const amount = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/u);
const measure = z.int().positive().max(Number.MAX_SAFE_INTEGER);
const version = z.int().positive().max(2_147_483_646);
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/u);
const name = z.string().trim().min(1).max(120);

function unique<T extends z.ZodType>(schema: T, max = 100) {
  return z
    .array(schema)
    .min(1)
    .max(max)
    .refine((values) => new Set(values).size === values.length);
}

const range = z
  .strictObject({ min: measure.optional(), max: measure.optional() })
  .refine(
    ({ min, max }) =>
      (min !== undefined || max !== undefined) &&
      (min === undefined || max === undefined || min <= max),
  );

function micros(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

const valueRange = z
  .strictObject({
    basis: z.enum(["net", "gross"]),
    currency,
    min: amount.optional(),
    max: amount.optional(),
  })
  .refine(
    ({ min, max }) =>
      (min !== undefined || max !== undefined) &&
      (min === undefined || max === undefined || micros(min) <= micros(max)),
  );

const orderQuantity = z
  .strictObject({
    unitCode: z.string().trim().min(1).max(64),
    min: measure.optional(),
    max: measure.optional(),
  })
  .refine(
    ({ min, max }) =>
      (min !== undefined || max !== undefined) &&
      (min === undefined || max === undefined || min <= max),
  );

/** Normalize case and presentation separators without dropping leading zeroes. */
export function normalizeTariffPostal(
  country: string,
  value: string,
  full: boolean,
) {
  const normalized = value.trim().toUpperCase().replace(/[ -]/gu, "");
  if (!/^[A-Z0-9]{1,16}$/u.test(normalized)) return null;
  if (country === "DE" && !(full ? /^\d{5}$/u : /^\d{1,5}$/u).test(normalized))
    return null;
  return normalized;
}

export const tariffConditions = z.strictObject({
  countries: unique(country, 250).optional(),
  postal: z
    .strictObject({
      country,
      mode: z.enum(["exact", "prefix"]),
      value: z
        .string()
        .trim()
        .min(1)
        .max(16)
        .regex(/^[A-Za-z0-9][A-Za-z0-9 -]*$/u),
    })
    .refine(
      ({ country, mode, value }) =>
        normalizeTariffPostal(country, value, mode === "exact") !== null,
    )
    .optional(),
  weightGrams: range.optional(),
  lengthMm: range.optional(),
  widthMm: range.optional(),
  heightMm: range.optional(),
  volumeMm3: range.optional(),
  dimensionalDivisor: z.int().positive().max(100_000).optional(),
  orderValue: valueRange.optional(),
  customerGroupIds: unique(id).optional(),
  shippingClassIds: unique(id).optional(),
  hazardous: z.boolean().optional(),
  quantity: orderQuantity.optional(),
});

export const tariffEffect = z
  .strictObject({
    eligibility: z.enum(["allow", "exclude"]),
    price: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("base") }),
      z.strictObject({ kind: z.literal("fixed"), amount, currency }),
      z.strictObject({ kind: z.literal("free") }),
    ]),
  })
  .refine(
    ({ eligibility, price }) =>
      eligibility === "allow" || price.kind === "base",
  );

const zoneFields = {
  name,
  countries: unique(country, 250),
  active: z.boolean(),
};
export const createShippingZone = z.strictObject({ code, ...zoneFields });
export const patchShippingZone = z.strictObject({ version, ...zoneFields });
export const shippingZoneView = createShippingZone.extend({ id, version });

const ruleFields = {
  name,
  methodId: id,
  zoneId: id.nullable(),
  channelId: id.toLowerCase().nullable().optional(),
  priority: z.int().min(-10_000).max(10_000),
  validFrom: z.iso.datetime({ offset: true }),
  validUntil: z.iso.datetime({ offset: true }).nullable(),
  enabled: z.boolean(),
  conditions: tariffConditions,
  effect: tariffEffect,
};
function validInterval({
  validFrom,
  validUntil,
}: {
  validFrom: string;
  validUntil: string | null;
}) {
  return validUntil === null || Date.parse(validFrom) < Date.parse(validUntil);
}
export const createShippingRule = z
  .strictObject({ code, ...ruleFields })
  .refine(validInterval);
export const patchShippingRule = z
  .strictObject({ version, ...ruleFields })
  .refine(validInterval);
export const shippingRuleView = z.strictObject({
  code,
  id,
  revisionId: id,
  version,
  ...ruleFields,
});

export const tariffContext = z.strictObject({
  country: country.nullable(),
  postalCode: z.string().max(64).nullable(),
  weightGrams: measure.nullable(),
  lengthMm: measure.nullable(),
  widthMm: measure.nullable(),
  heightMm: measure.nullable(),
  orderValue: z
    .strictObject({
      net: amount.nullable(),
      gross: amount.nullable(),
      currency,
    })
    .nullable(),
  customerGroupIds: z.array(id).nullable(),
  shippingClassIds: z.array(id).nullable(),
  hazardous: z.boolean().nullable(),
  quantity: z
    .strictObject({ amount: measure, unitCode: z.string().min(1).max(64) })
    .nullable(),
});

export const tariffCandidate = z.strictObject({
  methodId: id,
  baseAmount: amount.nullable(),
  baseCurrency: currency.nullable(),
  safety: z.enum(["allowed", "blocked", "incomplete"]),
});

export const tariffDecision = z.strictObject({
  methodId: id,
  eligibility: z.enum(["eligible", "excluded", "conflict", "incomplete"]),
  price: z.strictObject({ amount, currency }).nullable(),
  ruleId: id.nullable(),
  ruleVersion: version.nullable(),
  ruleRevisionId: id.nullable(),
  zoneId: id.nullable(),
  zoneVersion: version.nullable(),
  reason: z.enum([
    "SAFETY_BLOCKED",
    "SAFETY_INCOMPLETE",
    "CONTEXT_INCOMPLETE",
    "PRIORITY_CONFLICT",
    "RULE_EXCLUDED",
    "RULE_APPLIED",
    "BASE_RATE",
    "RATE_UNAVAILABLE",
    "CURRENCY_MISMATCH",
  ]),
  matchedRuleIds: z.array(id),
  ruleScope: z.enum(["channel", "project", "base"]).optional(),
  chargeableWeightGrams: measure.nullable(),
});

export type TariffContext = z.infer<typeof tariffContext>;
export type TariffCandidate = z.infer<typeof tariffCandidate>;
export type TariffDecision = z.infer<typeof tariffDecision>;
export type ShippingRule = z.infer<typeof shippingRuleView>;
export type ShippingZone = z.infer<typeof shippingZoneView>;
export type ShippingRuleInput = z.infer<typeof createShippingRule>;
export type ShippingZoneInput = z.infer<typeof createShippingZone>;
