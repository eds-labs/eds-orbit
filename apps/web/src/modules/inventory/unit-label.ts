import type { Locale } from "@/lib/i18n";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type { InventoryUnit } from "./api";

export function unitLabel(unit: InventoryUnit, locale: Locale) {
  return formatPriceUnit(unit.code, locale, unit);
}

export function unitLabelForCode(
  code: string,
  locale: Locale,
  catalog: readonly InventoryUnit[] = [],
) {
  return formatPriceUnit(
    code,
    locale,
    catalog.find((unit) => unit.code === code),
  );
}
