import { decimalToMicros, formatMicros, roundHalfEven } from "../../../../../packages/money/src/index";

const priceDecimal = /^-?\d+(?:\.\d{1,6})?$/;

// Intl formats an exact decimal string at runtime. Its TypeScript overload
// still expects a number or bigint.
function displayDecimal(value: string, locale: string, options: Intl.NumberFormatOptions) {
  return new Intl.NumberFormat(locale, options).format(value as unknown as number);
}

function priceNumber(value: string, locale: string, exact: boolean, useGrouping: boolean) {
  if (!priceDecimal.test(value)) return "";
  const decimals = exact ? 6 : 2;
  const signedMicros = value.startsWith("-") ? -decimalToMicros(value.slice(1)) : decimalToMicros(value);
  const micros = roundHalfEven(signedMicros, decimals);
  return displayDecimal(formatMicros(micros, decimals), locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: decimals,
    useGrouping,
  });
}

export function formatPrice(value: string, currency: string, locale: string, exact = false) {
  const amount = priceNumber(value, locale, exact, true);
  return amount ? `${amount} ${currency}` : "–";
}

export function priceInputText(value: string, locale: string, exact = false) {
  return priceNumber(value, locale, exact, false);
}

export function formatPriceQuantity(value: string, locale: string) {
  return /^\d+(?:\.\d{1,12})?$/.test(value)
    ? displayDecimal(value, locale, { maximumFractionDigits: 12 })
    : "–";
}

export function formatPricePercent(value: string, locale: string) {
  const amount = priceNumber(value, locale, false, true);
  return amount ? `${amount} %` : "–";
}
