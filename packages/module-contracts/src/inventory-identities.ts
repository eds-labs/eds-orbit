export const identifierKinds = [
  "gtin",
  "ean",
  "upc",
  "internal_barcode",
  "alternate_sku",
  "external_code",
] as const;
export type IdentifierKind = (typeof identifierKinds)[number];

export const articleUnitRoles = ["sale", "purchase", "packaging"] as const;
export type ArticleUnitRole = (typeof articleUnitRoles)[number];

export const unitDimensions = [
  "count",
  "length",
  "mass",
  "volume",
  "time",
  "package",
] as const;
export type UnitDimension = (typeof unitDimensions)[number];

/** Stable physical presets that are also known to the Inventory trade-unit catalog. */
export const inventoryPhysicalUnitPresets = [
  { code: "m", label: "Metre", dimension: "length", denominator: "1" },
  { code: "cm", label: "Centimetre", dimension: "length", denominator: "100" },
  { code: "kg", label: "Kilogram", dimension: "mass", denominator: "1" },
  { code: "g", label: "Gram", dimension: "mass", denominator: "1000" },
  { code: "l", label: "Litre", dimension: "volume", denominator: "1" },
  { code: "ml", label: "Millilitre", dimension: "volume", denominator: "1000" },
  { code: "h", label: "Hour", dimension: "time", denominator: "1" },
] as const;

export function trimInventoryCode(value: string) {
  return value.replace(/^[\x09-\x0d\x20]+|[\x09-\x0d\x20]+$/g, "");
}

/** Manufacturer part numbers are business text outside the scanner namespace. */
export function isInventoryManufacturerPartNumber(value: string) {
  const part = value.trim();
  return (
    part.length >= 1 &&
    part.length <= 160 &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(part)
  );
}

export function normalizeInventorySku(value: string) {
  return trimInventoryCode(value).replace(/[A-Z]/g, (letter) =>
    letter.toLowerCase(),
  );
}

export function isInventoryCode(value: string) {
  return (
    value.length > 0 &&
    Array.from(value).length <= 160 &&
    !/[\x00-\x1f\x7f]/.test(value)
  );
}

const gtinDigits = /^(?:[0-9]{8}|[0-9]{12,14})$/;

export function inventoryLookupKey(value: string) {
  const code = normalizeInventorySku(value);
  return gtinDigits.test(code)
    ? "gtin:" + code.padStart(14, "0")
    : "code:" + code;
}

export function isValidGtin(value: string) {
  if (!gtinDigits.test(value)) return false;
  let weighted = 0;
  for (let position = value.length - 1; position >= 0; position--) {
    const distance = value.length - 1 - position;
    weighted += Number(value[position]) * (distance % 2 === 0 ? 1 : 3);
  }
  return weighted % 10 === 0;
}

export function gtinKind(kind: IdentifierKind) {
  return kind === "gtin" || kind === "ean" || kind === "upc";
}

/** Non-GS1 kinds retain their own text format. EAN supports EAN-8/13, UPC supports UPC-A. */
export function isGtinForKind(kind: IdentifierKind, value: string) {
  if (!gtinKind(kind)) return true;
  if (kind === "ean" && value.length !== 8 && value.length !== 13) return false;
  if (kind === "upc" && value.length !== 12) return false;
  return isValidGtin(value);
}
