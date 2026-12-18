import {
  MICROS_PER_UNIT,
  decimalToMicros,
} from "../../../../../packages/money/src/index.ts";

export type Fraction = readonly [numerator: bigint, denominator: bigint];
export const MAX_PRICING_DRAFT_DERIVATION_DEPTH = 8;
const BASIS_POINTS = 10_000n;

export function compareFractions([a, b]: Fraction, [c, d]: Fraction) {
  const difference = a * d - c * b;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export function multiplyFractions(
  [a, b]: Fraction,
  [c, d]: Fraction,
): Fraction {
  return [a * c, b * d];
}

export function decimalQuantity(value: string): Fraction {
  return [decimalToMicros(value), MICROS_PER_UNIT];
}

/** Rounds a rational number of micros directly at the currency boundary. */
export function roundPrice(
  [numerator, denominator]: Fraction,
  decimals: number,
) {
  const increment = 10n ** BigInt(6 - decimals);
  const divisor = denominator * increment;
  const absolute = numerator < 0n ? -numerator : numerator;
  const units = absolute / divisor;
  const remaining = (absolute % divisor) * 2n;
  const roundedUnits =
    remaining > divisor || (remaining === divisor && units % 2n !== 0n)
      ? units + 1n
      : units;
  return roundedUnits * increment * (numerator < 0n ? -1n : 1n);
}

export function discountPercent(
  price: Fraction,
  basisPoints: number,
): Fraction {
  return multiplyFractions(price, [
    BASIS_POINTS - BigInt(basisPoints),
    BASIS_POINTS,
  ]);
}

export function addTax(
  unitNet: bigint,
  quantity: Fraction,
  decimals: number,
  basisPoints: number | null,
) {
  const lineNet = roundPrice(
    multiplyFractions([unitNet, 1n], quantity),
    decimals,
  );
  if (basisPoints === null)
    return { lineNet, lineTax: null, lineGross: null, unitGross: null };
  // Native Sales uses integer quantities. For fractional display quotes, tax is
  // calculated on the rounded display line net so the totals still agree.
  const lineTax = roundPrice(
    [lineNet * BigInt(basisPoints), BASIS_POINTS],
    decimals,
  );
  const unitTax = roundPrice(
    [unitNet * BigInt(basisPoints), BASIS_POINTS],
    decimals,
  );
  return {
    lineNet,
    lineTax,
    lineGross: lineNet + lineTax,
    unitGross: unitNet + unitTax,
  };
}
