import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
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
    dispatchCountry !== "DE" ||
    countryCode === "DE" ||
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

export async function readIntraCommunityVat(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
) {
  const identifiers = await tx.crmPartnerTaxIdentifiers.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      partnerId,
    },
    select: { vatCountryCode: true, vatNumber: true, version: true },
  });
  const country = identifiers?.vatCountryCode;
  const number = identifiers?.vatNumber;
  if (
    !identifiers ||
    !country ||
    country === "DE" ||
    !euVatCountries.has(country) ||
    !number
  )
    return null;
  const normalized = number.replaceAll(" ", "");
  if (
    !normalized.startsWith(country === "GR" ? "EL" : country) ||
    !/^[A-Z]{2}[A-Z0-9]{2,14}$/u.test(normalized)
  )
    return null;
  return { number: normalized, version: identifiers.version };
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
    !(await readIntraCommunityVat(tx, scope, input.partnerId))
  )
    return { status: "missing" };
  // An offer or order can only quote a provisional exemption. The evidence
  // is attached to actual deliveries and checked again at invoice issuance.
  return { status: "pending" };
}
