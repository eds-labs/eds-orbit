import { post } from "@/lib/api";
import { taxClassesPath } from "./article-master-api";

export type CountryTaxRate = {
  id: string;
  countryCode: string;
  basisPoints: number;
  effectiveFrom: string;
  sourceUrl: string | null;
  validUntilExclusive: string | null;
  statutoryEffectiveFrom: string | null;
  sourceCheckedOn: string | null;
  sourceRecognized: boolean | null;
  recordedAt: string;
};

export type TaxRateCandidate = {
  basisPoints: number;
  category: "standard" | "reduced" | "special";
  description: { de: string; en: string };
  sourceUrl: string;
  checkedOn: string;
  effectiveFrom: string;
  statutoryEffectiveFrom: string | null;
  validUntilExclusive: string | null;
};

export type CountryTaxRates = {
  items: CountryTaxRate[];
  references: { countryCode: string; candidates: TaxRateCandidate[] }[];
};

export const countryTaxRatesPath = (base: string, id: string) =>
  `${taxClassesPath(base)}/${encodeURIComponent(id)}/rates`;

export function createCountryTaxRate(
  base: string,
  id: string,
  input: {
    version: number;
    countryCode: string;
    basisPoints: number;
    effectiveFrom: string;
    sourceUrl?: string;
  },
) {
  return post<{ version: number; item: CountryTaxRate }>(
    countryTaxRatesPath(base, id),
    input,
  );
}
