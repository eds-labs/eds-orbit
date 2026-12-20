import type { Locale } from "@/lib/i18n";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type { SourcePackagingUnit } from "../../../../packages/schemas/src/purchasing";

export function packagingConversion(
  { unitCode, baseUnitCode, numerator, denominator }: SourcePackagingUnit,
  locale: Locale = "en",
) {
  const baseQuantity =
    denominator === "1" ? numerator : `${numerator}/${denominator}`;
  return `1 ${formatPriceUnit(unitCode, locale)} = ${baseQuantity} ${formatPriceUnit(baseUnitCode, locale)}`;
}
