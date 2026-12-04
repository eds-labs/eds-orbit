import { z } from "zod";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";

const countryCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/)
  .refine(isErpCountryCode, "PARTNER_TAX_COUNTRY_INVALID");

const identifierNumber = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[A-Z0-9][A-Z0-9 ./-]*[A-Z0-9]$/);

const storedIdentifier = z.strictObject({
  countryCode,
  number: identifierNumber,
});

const identifierInput = storedIdentifier.extend({
  number: z.string().max(64).trim().toUpperCase().pipe(identifierNumber),
});

const euVatCountries = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(
    " ",
  ),
);

/**
 * Where required, check the issuer prefix on the submitted value. These
 * checks describe format, not a tax authority's registration status.
 */
function vatFormatMatches({
  countryCode,
  number,
}: {
  countryCode: string;
  number: string;
}) {
  const compact = number.replaceAll(" ", "");
  if (countryCode === "DE") return /^DE[0-9]{9}$/.test(compact);
  if (countryCode === "GB" && compact.startsWith("XI"))
    return /^XI[0-9]{9}$/.test(compact);
  if (!euVatCountries.has(countryCode)) return /[0-9]/.test(number);

  const prefix = countryCode === "GR" ? "EL" : countryCode;
  const localPart = compact.slice(2);
  return (
    compact.startsWith(prefix) &&
    /^[A-Z0-9]{2,14}$/.test(localPart) &&
    /[0-9]/.test(localPart)
  );
}

const vatInput = identifierInput
  .refine(vatFormatMatches, {
    path: ["number"],
    message: "PARTNER_VAT_FORMAT_INVALID",
  })
  .transform((identifier) => ({
    ...identifier,
    number:
      euVatCountries.has(identifier.countryCode) ||
      (identifier.countryCode === "GB" && identifier.number.startsWith("XI"))
        ? identifier.number.replaceAll(" ", "")
        : identifier.number,
  }));

export const crmPartnerTaxIdentifiers = z.strictObject({
  version: z.number().int().nonnegative(),
  vatId: storedIdentifier.nullable(),
  nationalTaxNumber: storedIdentifier.nullable(),
});

export const crmPartnerTaxIdentifiersPatch = z
  .strictObject({
    version: crmPartnerTaxIdentifiers.shape.version,
    vatId: vatInput.nullable().optional(),
    nationalTaxNumber: identifierInput
      .refine(({ number }) => /[0-9]/.test(number), {
        path: ["number"],
        message: "PARTNER_NATIONAL_TAX_FORMAT_INVALID",
      })
      .nullable()
      .optional(),
  })
  .refine(
    ({ vatId, nationalTaxNumber }) =>
      vatId !== undefined || nationalTaxNumber !== undefined,
  );

export type CrmPartnerTaxIdentifiers = z.output<
  typeof crmPartnerTaxIdentifiers
>;
export type CrmPartnerTaxIdentifiersPatch = z.input<
  typeof crmPartnerTaxIdentifiersPatch
>;
