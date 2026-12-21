import { z } from "zod";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";
export const salesLineTax = z.int().min(0).max(10_000);

const taxCountryCode = z
  .string()
  .regex(/^[A-Z]{2}$/u)
  .refine(isErpCountryCode);
export const salesTaxTreatment = z.enum([
  "taxable",
  "intra_community",
  "export",
]);
export const salesTaxContext = z.strictObject({
  countryCode: taxCountryCode,
  on: z.iso.date(),
  treatment: salesTaxTreatment.optional(),
  dispatchCountry: taxCountryCode.optional(),
  automatic: z.literal(true).optional(),
});
export const salesLineTaxEvidence = z.strictObject({
  countryCode: taxCountryCode,
  on: z.iso.date(),
  treatment: salesTaxTreatment,
  basisPoints: salesLineTax,
  status: z.enum(["resolved", "missing", "pending"]),
  classId: z.uuid().optional(),
  rateId: z.uuid().optional(),
});

export const salesTaxPreviewInput = z.strictObject({
  taxContext: salesTaxContext.optional(),
  shippingMethodId: z.uuid().optional(),
  reference: z.union([
    z.strictObject({ customerId: z.uuid() }),
    z.strictObject({ companyId: z.uuid() }),
  ]),
  businessType: z.enum(["B2B", "B2C"]).optional(),
  destination: z
    .strictObject({
      country: taxCountryCode,
      kind: z.enum(["delivery", "pickup", "service"]).optional(),
    })
    .optional(),
  lines: z
    .array(
      z.strictObject({
        id: z.uuid(),
        articleId: z.uuid().optional(),
        itemId: z.uuid().optional(),
        taxBasisPoints: salesLineTax,
      }),
    )
    .max(100),
});
export const salesTaxPreviewView = z.strictObject({
  taxContext: salesTaxContext.optional(),
  lines: z
    .array(
      z.strictObject({
        id: z.uuid(),
        taxBasisPoints: salesLineTax,
        taxEvidence: salesLineTaxEvidence.optional(),
      }),
    )
    .max(100),
});

export type SalesTaxContext = z.output<typeof salesTaxContext>;
export type SalesLineTaxEvidence = z.output<typeof salesLineTaxEvidence>;
