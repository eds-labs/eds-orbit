/** Whole quantities keep their existing JSON number shape. Fractions use exact decimal text. */
export type SalesQuantity = number | string;
type QuantityValue = SalesQuantity | { toString(): string };

export type SalesUnitFactor = {
  unitCode: string;
  baseUnitCode: string;
  numerator: string;
  denominator: string;
};

export type SalesQuantitySnapshot = SalesUnitFactor & {
  baseQuantity: number | null;
};

const scale = 1_000_000n;
const decimal = /^(-?)([0-9]+)(?:\.([0-9]{1,6}))?$/;
const maxStock = 2_147_483_647n;
const minStock = -2_147_483_648n;

function scaled(value: QuantityValue): bigint {
  const match = decimal.exec(String(value));
  if (!match) throw new RangeError("Invalid Sales quantity");
  const [, sign, whole, fraction = ""] = match;
  const quantity = BigInt(whole!) * scale + BigInt(fraction.padEnd(6, "0"));
  return sign ? -quantity : quantity;
}

function quantityText(value: bigint): string {
  const absolute = value < 0n ? -value : value;
  const whole = (absolute / scale).toString();
  const fraction = (absolute % scale)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/, "");
  return `${value < 0n ? "-" : ""}${whole}${fraction ? "." + fraction : ""}`;
}

function wire(value: bigint): SalesQuantity {
  const whole = value / scale;
  if (
    value % scale === 0n &&
    whole >= -BigInt(Number.MAX_SAFE_INTEGER) &&
    whole <= BigInt(Number.MAX_SAFE_INTEGER)
  )
    return Number(whole);
  return quantityText(value);
}

export function salesQuantityDecimal(value: QuantityValue): string {
  return quantityText(scaled(value));
}

export function normalizeSalesQuantity(value: QuantityValue): SalesQuantity {
  return wire(scaled(value));
}

export function addSalesQuantities(
  left: QuantityValue,
  right: QuantityValue,
): SalesQuantity {
  return wire(scaled(left) + scaled(right));
}

export function subtractSalesQuantities(
  left: QuantityValue,
  right: QuantityValue,
): SalesQuantity {
  return wire(scaled(left) - scaled(right));
}

export function compareSalesQuantities(
  left: QuantityValue,
  right: QuantityValue,
): -1 | 0 | 1 {
  const difference = scaled(left) - scaled(right);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

/** Physical quantities stay within a signed PostgreSQL Int and never round. */
export function salesQuantityToBaseUnits(
  value: QuantityValue,
  numerator: string,
  denominator: string,
): number | null {
  const dividend = scaled(value) * BigInt(numerator);
  const divisor = scale * BigInt(denominator);
  if (divisor <= 0n || dividend % divisor !== 0n) return null;
  const result = dividend / divisor;
  return result < minStock || result > maxStock ? null : Number(result);
}

export function wholeSalesQuantity(value: QuantityValue): number | null {
  return salesQuantityToBaseUnits(value, "1", "1");
}
