import { parseAmount } from "../../../../../packages/money/src/index";

export const MAX_SALES_POSITION_QUANTITY = 1_000_000;

export type SalesPositionTermsValue = {
  quantity: string;
  unitNet: string;
  taxRate: string;
  unit?: string;
  discount?: string;
};

export function parsePositionQuantity(value: string) {
  const clean = value.trim();
  const quantity = /^\d+$/u.test(clean) ? Number(clean) : NaN;
  return Number.isInteger(quantity) &&
    quantity > 0 &&
    quantity <= MAX_SALES_POSITION_QUANTITY
    ? quantity
    : NaN;
}

export function parsePositionBasisPoints(value: string) {
  const clean = value.trim().replace(",", ".");
  if (!/^\d{1,3}(?:\.\d{1,2})?$/u.test(clean)) return NaN;
  const [whole, fraction = ""] = clean.split(".");
  const points = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return points <= 10_000 ? points : NaN;
}

export function validPositionPrice(
  value: string,
  decimals: number | undefined,
) {
  if (decimals === undefined) return false;
  try {
    return parseAmount(value, decimals) > 0n;
  } catch {
    return false;
  }
}

export function parsePositionTerms(
  value: SalesPositionTermsValue,
  decimals: number | undefined,
) {
  const quantity = parsePositionQuantity(value.quantity);
  const taxBasisPoints = parsePositionBasisPoints(value.taxRate);
  const discountBasisPoints = value.discount?.trim()
    ? parsePositionBasisPoints(value.discount)
    : undefined;
  const unitNet = value.unitNet.trim();
  if (
    !Number.isFinite(quantity) ||
    !Number.isFinite(taxBasisPoints) ||
    !validPositionPrice(unitNet, decimals) ||
    (discountBasisPoints !== undefined && !Number.isFinite(discountBasisPoints))
  )
    return null;
  return {
    quantity,
    unitNet,
    taxBasisPoints,
    ...(discountBasisPoints !== undefined && { discountBasisPoints }),
  };
}
