import type { Locale } from "@/lib/i18n";
import type { InventoryUnit } from "./api";

const builtInGermanLabels: Record<string, string> = {
  piece: "Stück",
  carton: "Karton",
  pallet: "Palette",
  m: "Meter",
  cm: "Zentimeter",
  kg: "Kilogramm",
  g: "Gramm",
  l: "Liter",
  ml: "Milliliter",
  h: "Stunde",
};

export function unitLabel(unit: InventoryUnit, locale: Locale) {
  return locale === "de" && unit.builtin
    ? (builtInGermanLabels[unit.code] ?? unit.label)
    : unit.label;
}
