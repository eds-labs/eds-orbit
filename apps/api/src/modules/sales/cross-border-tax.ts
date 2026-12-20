import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import { crmPartnerTaxIdentifiersPatch } from "../../../../../packages/schemas/src/crm-partner-tax-identifiers.ts";
import { salesOrderConfirmationIssuer } from "../../../../../packages/schemas/src/sales-order-confirmation.ts";
import { DomainError } from "../../shared.ts";

const euVatCountries = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(
    " ",
  ),
);

export type CrossBorderTaxTreatment = "intra_community" | "export";
type TaxContext = {
  countryCode: string;
  on: string;
  treatment?: string;
  dispatchCountry?: string;
};
type TaxInput = {
  taxContext: TaxContext;
  partnerId: string;
  businessType?: string;
  destination?: { kind: string; country: string } | undefined;
};

export function requireCrossBorderEnabled(scope: Pick<Scope, "projectId">) {
  if (loadConfig().ORBIT_SALES_CROSS_BORDER_PROJECT_ID !== scope.projectId)
    throw new DomainError("SALES_CROSS_BORDER_NOT_ENABLED", 409);
}

export function supportedCrossBorderTreatment(
  input: Omit<TaxInput, "partnerId">,
) {
  const { taxContext, businessType, destination } = input;
  const { countryCode, treatment, dispatchCountry } = taxContext;
  if (treatment !== "intra_community" && treatment !== "export") return null;
  if (
    !isEuVatCountry(dispatchCountry) ||
    countryCode === dispatchCountry ||
    !isErpCountryCode(countryCode) ||
    (destination &&
      (destination.kind !== "delivery" ||
        destination.country !== countryCode)) ||
    (treatment === "intra_community" &&
      (businessType !== "B2B" || !euVatCountries.has(countryCode))) ||
    (treatment === "export" && euVatCountries.has(countryCode))
  )
    throw new DomainError("SALES_CROSS_BORDER_TAX_CONTEXT_INVALID", 422);
  return treatment;
}

export function isEuVatCountry(country: string | undefined): country is string {
  return typeof country === "string" && euVatCountries.has(country);
}

export function euVatRegistration(raw: string | undefined) {
  const number = raw?.trim().toUpperCase().replaceAll(" ", "");
  if (!number) return;
  const prefix = number.slice(0, 2);
  const country = prefix === "EL" ? "GR" : prefix;
  if (!isEuVatCountry(country)) return;
  const vat = crmPartnerTaxIdentifiersPatch.safeParse({
    version: 0,
    vatId: { countryCode: country, number },
  });
  if (vat.success && vat.data.vatId)
    return { country, number: vat.data.vatId.number };
}

export function crossBorderSeller(rawIssuer: unknown, dispatchCountry: string) {
  const issuer = salesOrderConfirmationIssuer.safeParse(rawIssuer);
  const vat = issuer.success ? euVatRegistration(issuer.data.vatId) : undefined;
  if (
    !issuer.success ||
    !isErpCountryCode(issuer.data.address.country) ||
    !vat ||
    vat.country !== dispatchCountry
  )
    throw new DomainError("SALES_CROSS_BORDER_ISSUER_INVALID", 422);
  return { vat, legalCountry: issuer.data.address.country };
}

/** The automated taxable lane handles ordinary domestic supplies. */
export function assertManagedTaxJurisdiction({
  origin,
  destination,
  taxCountry,
  kind,
  businessType,
}: {
  origin: string;
  destination: string;
  taxCountry: string;
  kind: string;
  businessType: string;
}) {
  if (origin === destination) {
    if (taxCountry !== origin)
      throw new DomainError("SALES_TAX_JURISDICTION_MISMATCH", 422);
    return;
  }
  if (kind === "service" && businessType === "B2B")
    throw new DomainError("SALES_TAX_REVERSE_CHARGE_UNSUPPORTED", 422);
  if (
    businessType === "B2C" &&
    isEuVatCountry(origin) &&
    isEuVatCountry(destination)
  )
    throw new DomainError("SALES_TAX_OSS_REVIEW_REQUIRED", 422);
  throw new DomainError("SALES_TAX_CROSS_BORDER_REVIEW_REQUIRED", 422);
}

export async function readIntraCommunityVat(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  dispatchCountry: string,
) {
  const identifiers = await tx.crmPartnerTaxIdentifiers.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      partnerId,
    },
    select: { vatCountryCode: true, vatNumber: true, version: true },
  });
  const vat = euVatRegistration(identifiers?.vatNumber ?? undefined);
  if (
    !identifiers ||
    !vat ||
    vat.country !== identifiers.vatCountryCode ||
    vat.country === dispatchCountry
  )
    return null;
  return { number: vat.number, version: identifiers.version };
}

export async function previewExemptSalesTax(
  tx: DbTx,
  scope: Scope,
  input: TaxInput,
): Promise<{ status: "resolved" | "pending" | "missing" }> {
  const treatment = supportedCrossBorderTreatment(input);
  if (!treatment) return { status: "missing" };
  requireCrossBorderEnabled(scope);
  if (
    treatment === "intra_community" &&
    !(await readIntraCommunityVat(
      tx,
      scope,
      input.partnerId,
      input.taxContext.dispatchCountry!,
    ))
  )
    return { status: "missing" };
  // An offer or order can only quote a provisional exemption. The evidence
  // is attached to actual deliveries and checked again at invoice issuance.
  return { status: "pending" };
}
