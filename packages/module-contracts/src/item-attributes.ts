import { z } from "zod";
import { inventoryPhysicalUnitPresets } from "./inventory-identities.ts";

export const attributeKinds = [
  "text",
  "multiline",
  "integer",
  "decimal",
  "boolean",
  "single",
  "multi",
  "measurement",
] as const;
export type AttributeKind = (typeof attributeKinds)[number];

export const attributeLocale = z
  .string()
  .regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/);
const validLocaleKeys = (value: Record<string, unknown>) => {
  const keys = Object.keys(value);
  return (
    keys.length <= 16 &&
    keys.every((key) => attributeLocale.safeParse(key).success)
  );
};
export const attributeNameTranslations = z
  .object({})
  .catchall(
    z.strictObject({
      name: z.string().trim().min(1).max(160).optional(),
      description: z.string().max(4000).optional(),
    }),
  )
  .refine(validLocaleKeys);
export type AttributeTranslations = z.output<typeof attributeNameTranslations>;

const decimalPattern = /^-?(?:0|[1-9]\d{0,25})(?:\.\d{1,12})?$/;
export const attributeNumber = z.string().regex(decimalPattern);
const textField = z
  .string()
  .max(16_000)
  .refine((value) => !value.includes("\0"));
const optionIds = z
  .array(z.uuid().toLowerCase())
  .max(100)
  .refine((ids) => ids.length === new Set(ids).size);
export const attributeValueSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.enum(["text", "multiline"]),
    text: textField,
    translations: z
      .object({})
      .catchall(textField)
      .refine(validLocaleKeys)
      .optional(),
  }),
  z.strictObject({
    kind: z.enum(["integer", "decimal"]),
    number: attributeNumber,
  }),
  z.strictObject({ kind: z.literal("boolean"), boolean: z.boolean() }),
  z.strictObject({ kind: z.enum(["single", "multi"]), optionIds }),
  z.strictObject({
    kind: z.literal("measurement"),
    number: attributeNumber,
    unitCode: z.string().regex(/^[a-z][a-z0-9-]{0,20}$/),
  }),
]);
export type AttributeValue = z.output<typeof attributeValueSchema>;

export const attributeChangeSchema = z.strictObject({
  definitionId: z.uuid().toLowerCase(),
  value: attributeValueSchema.nullable(),
});
export type AttributeChange = z.output<typeof attributeChangeSchema>;

const filterId = z.uuid().toLowerCase();
export const maxArticleAttributeFilters = 16;
export const maxArticleAttributeFilterQueryLength = 8000;

export const attributeFilterSchema = z.discriminatedUnion("op", [
  z.strictObject({
    definitionId: filterId,
    op: z.enum(["present", "missing"]),
  }),
  z.strictObject({
    definitionId: filterId,
    op: z.literal("equals"),
    value: attributeValueSchema,
  }),
  z.strictObject({
    definitionId: filterId,
    op: z.literal("options"),
    optionIds: optionIds.refine((ids) => ids.length > 0),
  }),
  z
    .strictObject({
      definitionId: filterId,
      op: z.literal("range"),
      min: attributeNumber.optional(),
      max: attributeNumber.optional(),
    })
    .refine(({ min, max }) => min !== undefined || max !== undefined),
]);
export type AttributeFilter = z.output<typeof attributeFilterSchema>;

/** Factors use the same exact rational representation as Inventory trade units. */
export type TechnicalUnit = {
  code: string;
  symbol: string;
  dimension: string;
  factorNumerator: string;
  factorDenominator: string;
};
function unit(
  code: string,
  symbol: string,
  dimension: string,
  factorNumerator = "1",
  factorDenominator = "1",
): TechnicalUnit {
  return { code, symbol, dimension, factorNumerator, factorDenominator };
}
export const technicalUnits: readonly TechnicalUnit[] = [
  ...inventoryPhysicalUnitPresets.map(({ code, dimension, denominator }) =>
    unit(code, code, dimension, "1", denominator),
  ),
  unit("mm", "mm", "length", "1", "1000"),
  unit("min", "min", "time", "1", "60"),
  unit("s", "s", "time", "1", "3600"),
  unit("w", "W", "power"),
  unit("kw", "kW", "power", "1000"),
  unit("v", "V", "voltage"),
  unit("a", "A", "current"),
  unit("hz", "Hz", "frequency"),
  unit("khz", "kHz", "frequency", "1000"),
  unit("pa", "Pa", "pressure"),
  unit("bar", "bar", "pressure", "100000"),
  unit("celsius", "°C", "temperature"),
  unit("wh", "Wh", "energy"),
  unit("kwh", "kWh", "energy", "1000"),
];
export const technicalUnit = (code: string) =>
  technicalUnits.find((entry) => entry.code === code);

function decimalParts(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return {
    integer: BigInt(whole + fraction),
    scale: fraction.length,
  };
}

function decimalString(integer: bigint, scale: number) {
  const digits = (integer < 0n ? -integer : integer)
    .toString()
    .padStart(scale + 1, "0");
  if (scale === 0) return integer.toString();
  const fraction = digits.slice(-scale).replace(/0+$/, "");
  return (
    (integer < 0n ? "-" : "") +
    digits.slice(0, -scale) +
    (fraction ? "." + fraction : "")
  );
}

export function compareAttributeNumbers(left: string, right: string) {
  const a = decimalParts(left);
  const b = decimalParts(right);
  const delta =
    a.integer * 10n ** BigInt(b.scale) - b.integer * 10n ** BigInt(a.scale);
  return delta === 0n ? 0 : delta < 0n ? -1 : 1;
}

export type AttributeValidationRules = {
  kind: AttributeKind;
  unitCode?: string | null;
  translatable?: boolean;
  minNumeric?: string | null;
  maxNumeric?: string | null;
  precision?: number | null;
  maxLength?: number | null;
  minOptions?: number | null;
  maxOptions?: number | null;
  options?: readonly { id: string; active: boolean }[];
};
export type AttributeValueIssue =
  | "type"
  | "format"
  | "length"
  | "translation"
  | "range"
  | "precision"
  | "options"
  | "inactive-option"
  | "unit"
  | "inexact-unit";
type ValueResult =
  | { value: AttributeValue; issue: null }
  | { value: null; issue: AttributeValueIssue };
const invalid = (issue: AttributeValueIssue): ValueResult => ({
  value: null,
  issue,
});

export function validateAttributeValue(
  raw: unknown,
  rules: AttributeValidationRules,
  retainedOptionIds: readonly string[] = [],
): ValueResult {
  const input = attributeValueSchema.safeParse(raw);
  if (!input.success) return invalid("format");
  const value = input.data;
  if (rules.kind !== value.kind) return invalid("type");
  if ("text" in value) {
    const texts = [value.text, ...Object.values(value.translations ?? {})];
    if (!rules.translatable && Object.keys(value.translations ?? {}).length)
      return invalid("translation");
    if (
      texts.some(
        (text) => Array.from(text).length > (rules.maxLength ?? 16_000),
      )
    )
      return invalid("length");
    if (value.kind === "text" && texts.some((text) => /[\r\n]/.test(text)))
      return invalid("format");
    return { value, issue: null };
  }
  if ("optionIds" in value) {
    if (
      value.kind === "single"
        ? value.optionIds.length !== 1
        : value.optionIds.length < (rules.minOptions ?? 0) ||
          value.optionIds.length > (rules.maxOptions ?? 100)
    )
      return invalid("options");
    for (const id of value.optionIds) {
      const option = rules.options?.find((row) => row.id === id);
      if (!option) return invalid("options");
      if (!option.active && !retainedOptionIds.includes(id))
        return invalid("inactive-option");
    }
    return {
      value: { ...value, optionIds: [...value.optionIds].sort() },
      issue: null,
    };
  }
  if ("boolean" in value) return { value, issue: null };

  const number = decimalParts(value.number);
  let normalized = decimalString(number.integer, number.scale);
  if (value.kind === "measurement") {
    const from = technicalUnit(value.unitCode);
    const to = rules.unitCode && technicalUnit(rules.unitCode);
    if (!from || !to || from.dimension !== to.dimension) return invalid("unit");
    const scale = 12;
    const numerator =
      number.integer *
      BigInt(from.factorNumerator) *
      BigInt(to.factorDenominator) *
      10n ** BigInt(scale - number.scale);
    const denominator =
      BigInt(from.factorDenominator) * BigInt(to.factorNumerator);
    if (numerator % denominator !== 0n) return invalid("inexact-unit");
    normalized = decimalString(numerator / denominator, scale);
    value.unitCode = to.code;
  }
  if (!decimalPattern.test(normalized)) return invalid("range");
  const digits = normalized.split(".")[1]?.length ?? 0;
  if (digits > (value.kind === "integer" ? 0 : (rules.precision ?? 12)))
    return invalid("precision");
  if (
    (rules.minNumeric != null &&
      compareAttributeNumbers(normalized, rules.minNumeric) < 0) ||
    (rules.maxNumeric != null &&
      compareAttributeNumbers(normalized, rules.maxNumeric) > 0)
  )
    return invalid("range");
  return { value: { ...value, number: normalized }, issue: null };
}

export function hasAttributeValue(value: AttributeValue | null) {
  if (value === null) return false;
  if ("text" in value)
    return (
      value.text.trim().length > 0 ||
      Object.values(value.translations ?? {}).some(
        (text) => text.trim().length > 0,
      )
    );
  if ("optionIds" in value) return value.optionIds.length > 0;
  return true;
}

/** Requested locale, language subtag, configured default, then the original label/value. */
export function localizedAttributeText(
  original: string,
  translations: Readonly<Record<string, string | undefined>>,
  locale: string,
  fallbackLocale?: string,
) {
  for (const request of [locale, fallbackLocale]) {
    const key = request?.toLowerCase();
    if (!key) continue;
    const translated = translations[key] ?? translations[key.split("-")[0]!];
    if (translated !== undefined) return translated;
  }
  return original;
}
