import type { ExactConversionValue } from "../../../../../packages/module-contracts/src/analytics-conversions";
export type { ConversionV2Breakdown } from "../../../../../packages/module-contracts/src/analytics-conversions";
export { conversionV2 as conversionDefinitionV2 } from "../../../../../packages/module-contracts/src/analytics-conversions";

/** Keep whole monetary units as BigInt until localized presentation. */
export function exactCurrencyValue(
  value: ExactConversionValue,
  locale: string,
) {
  const minor = BigInt(value.amountMinor);
  const place = 10n ** BigInt(value.minorUnitExponent);
  const fractional = (minor % place)
    .toString()
    .padStart(value.minorUnitExponent, "0");
  const digits = new Intl.NumberFormat(locale, { useGrouping: false });
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: value.currency,
    minimumFractionDigits: value.minorUnitExponent,
    maximumFractionDigits: value.minorUnitExponent,
  });
  return formatter
    .formatToParts(minor / place)
    .map((part) =>
      part.type === "fraction"
        ? [...fractional].map((digit) => digits.format(Number(digit))).join("")
        : part.value,
    )
    .join("");
}
