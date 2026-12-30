import { z } from "zod";

export const actualShippingCurrencyCodes: readonly string[] = Intl.supportedValuesOf("currency");
const currencies = new Set(actualShippingCurrencyCodes);

export const actualShippingCurrency = z
  .string()
  .regex(/^[A-Z]{3}$/u)
  .refine((value) => currencies.has(value), "SHIPPING_CURRENCY_UNSUPPORTED");

export const actualShippingCostInput = z.strictObject({
  minorAmount: z.int().min(0).max(2_147_483_647),
  currency: actualShippingCurrency,
});

export const actualShippingCostView = actualShippingCostInput.extend({
  minorUnitExponent: z.int().min(0).max(4),
});

/** The configured Node runtime supplies ISO currency minor-unit metadata. */
export function actualShippingCostExponent(currency: string): number | null {
  if (!currencies.has(currency)) return null;
  return (
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? null
  );
}

export function projectActualShippingCost(
  minorAmount: number | null,
  currency: string | null,
) {
  if (minorAmount === null || currency === null) return null;
  const parsed = actualShippingCostInput.safeParse({ minorAmount, currency });
  const minorUnitExponent = actualShippingCostExponent(currency);
  return parsed.success && minorUnitExponent !== null
    ? { ...parsed.data, minorUnitExponent }
    : null;
}
