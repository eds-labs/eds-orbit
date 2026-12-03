import { formatMicros } from "../../../../../packages/money/src/index.ts";
import type { SupplierFreight } from "../../../../../packages/schemas/src/purchasing-freight.ts";

export const supplierFreightSelect = {
  freightCurrency: true,
  freightNetMicros: true,
  freeFreightMinimumNetMicros: true,
} as const;

export function projectSupplierFreight({
  freightCurrency,
  freightNetMicros,
  freeFreightMinimumNetMicros,
}: {
  freightCurrency: string | null;
  freightNetMicros: bigint | null;
  freeFreightMinimumNetMicros: bigint | null;
}): SupplierFreight | null {
  if (freightCurrency === null || freightNetMicros === null) return null;
  return {
    currency: freightCurrency,
    net: formatMicros(freightNetMicros, 6),
    freeFromNet:
      freeFreightMinimumNetMicros === null
        ? null
        : formatMicros(freeFreightMinimumNetMicros, 6),
  };
}
