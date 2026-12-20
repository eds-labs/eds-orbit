import type { Locale } from "@/lib/i18n";

const germanUnitLabels: Record<string, string> = {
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

export function formatPriceUnit(
  code: string,
  locale: Locale,
  unit?: { label: string; builtin?: boolean },
) {
  const label = unit?.label ?? code;
  return locale === "de" &&
    (unit?.builtin ?? true) &&
    Object.hasOwn(germanUnitLabels, code)
    ? germanUnitLabels[code]!
    : label;
}
