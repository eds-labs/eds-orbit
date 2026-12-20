import { z } from "zod";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";

const date = z.iso.date().refine((value) => value >= "0001-01-01");
const countryCode = z.string().trim().toUpperCase().refine(isErpCountryCode);
const basisPoints = z.int().min(0).max(10_000);
const sourceUrl = z.url({ protocol: /^https$/ }).max(2048);
const version = z.int().positive().max(2_147_483_647);

const rateIdentity = z.strictObject({
  countryCode,
  basisPoints,
  effectiveFrom: date,
  sourceUrl: sourceUrl.nullable(),
});

export const taxClassRate = rateIdentity.extend({
  id: z.uuid(),
  validUntilExclusive: date.nullable(),
  statutoryEffectiveFrom: date.nullable(),
  sourceCheckedOn: date.nullable(),
  sourceRecognized: z.boolean().nullable(),
  recordedAt: z.iso.datetime(),
});

export const taxClassRates = z.strictObject({
  items: z.array(taxClassRate),
  references: z.array(
    z.strictObject({
      countryCode,
      candidates: z.array(
        z.strictObject({
          basisPoints,
          category: z.enum(["standard", "reduced", "special"]),
          description: z.strictObject({ de: z.string(), en: z.string() }),
          sourceUrl,
          checkedOn: date,
          effectiveFrom: date,
          statutoryEffectiveFrom: date.nullable(),
          validUntilExclusive: date.nullable(),
        }),
      ),
    }),
  ),
});

export const createTaxClassRate = rateIdentity.extend({
  sourceUrl: sourceUrl.nullable().optional(),
  version,
});

export const createdTaxClassRate = z.strictObject({
  item: taxClassRate,
  version,
});
export type CreateTaxClassRate = z.output<typeof createTaxClassRate>;
