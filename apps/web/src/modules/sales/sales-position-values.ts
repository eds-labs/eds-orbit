import { parseAmount } from "../../../../../packages/money/src/index";

import {
  compareSalesQuantities,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities";
export type { SalesQuantity };

export const MAX_SALES_POSITION_QUANTITY = 1_000_000;

export type SalesPositionTermsValue = {
  quantity: string;
  unitNet: string;
  taxRate: string;
  unit?: string;
  discount?: string;
};

export function parsePositionQuantity(
  value: string,
): SalesQuantity | undefined {
  const clean = value.trim().replace(",", ".");
  if (!/^\d+(?:\.\d{1,6})?$/u.test(clean)) return;
  const [whole, fraction = ""] = clean.split(".");
  const integer = Number(whole);
  const decimal = fraction.replace(/0+$/u, "");
  if (
    integer > MAX_SALES_POSITION_QUANTITY ||
    (integer === MAX_SALES_POSITION_QUANTITY && decimal) ||
    (!integer && !decimal)
  )
    return;
  return decimal ? `${integer}.${decimal}` : integer;
}

export function displaySalesQuantity(value: SalesQuantity, locale: string) {
  const text = String(value);
  return locale === "de" ? text.replace(".", ",") : text;
}

export function hasSalesQuantity(value: SalesQuantity | undefined) {
  return value !== undefined && compareSalesQuantities(value, 0) > 0;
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

export type SalesPositionPriceStatus = "missing" | "manual" | "recorded";

export function positionPriceStatus(
  amount: string,
  priceSource: "manual" | undefined,
  linkedArticle: boolean,
  decimals: number,
): SalesPositionPriceStatus | undefined {
  // Without an AP03 price resolver a linked item has no automatic price.
  if (!validPositionPrice(amount, decimals))
    return linkedArticle ? "missing" : undefined;
  return priceSource ?? "recorded";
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
    quantity === undefined ||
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
