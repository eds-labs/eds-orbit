import type { SalesShippingAgreement } from "../../../../../packages/schemas/src/sales-shipping-agreement.ts";
import {
  salesQuantityDecimal,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type {
  SalesCurrency,
  SalesLineMoneyInput,
  SalesLineTotalsInput,
  SalesLineTotalsView,
  SalesOrderShippingCharge,
} from "../../../../../packages/schemas/src/sales-line.ts";
import { DomainError } from "../../shared.ts";
import {
  CURRENCY_DECIMALS,
  convert,
  formatMicros,
  parseAmount,
} from "../finance/contract.ts";

function basisPointRate(basisPoints: number) {
  return `${Math.trunc(basisPoints / 10_000)}.${String(basisPoints % 10_000).padStart(4, "0")}`;
}

/** The same half-even, per-line tax applied to an issued Sales line. */
export function salesLineTax(
  net: bigint,
  taxBasisPoints: number,
  currency: SalesCurrency,
) {
  return convert(
    net,
    basisPointRate(taxBasisPoints),
    CURRENCY_DECIMALS[currency],
  );
}

export function salesLineNet(
  currency: SalesCurrency,
  unitPriceMicros: bigint,
  quantity: SalesQuantity,
) {
  return convert(
    unitPriceMicros,
    salesQuantityDecimal(quantity),
    CURRENCY_DECIMALS[currency],
  );
}

/** Round the discounted price once at unit precision so a partial delivery uses the frozen price. */
export function salesLineAmounts(
  currency: SalesCurrency,
  {
    unitNet,
    quantity,
    discountBasisPoints = 0,
    taxBasisPoints,
  }: SalesLineMoneyInput,
  invalidPriceStatus: 409 | 422 = 422,
) {
  const decimals = CURRENCY_DECIMALS[currency];
  const baseUnit = parseAmount(unitNet, currency);
  if (baseUnit <= 0n)
    throw new DomainError("PRICE_INVALID", invalidPriceStatus);
  const effectiveUnit = discountBasisPoints
    ? convert(baseUnit, basisPointRate(10_000 - discountBasisPoints), decimals)
    : baseUnit;
  if (effectiveUnit <= 0n) throw new DomainError("PRICE_DISCOUNT_INVALID", 422);
  const net = salesLineNet(currency, effectiveUnit, quantity);
  const tax = salesLineTax(net, taxBasisPoints, currency);
  return {
    effectiveUnit,
    net,
    tax,
    gross: net + tax,
    discount:
      baseUnit === effectiveUnit
        ? 0n
        : salesLineNet(currency, baseUnit, quantity) - net,
  };
}

export function salesLineTotals({
  currency,
  lines,
  shippingCharge,
  shippingAgreement,
}: SalesLineTotalsInput & {
  shippingCharge?: SalesOrderShippingCharge | undefined;
  shippingAgreement?: SalesShippingAgreement | undefined;
}): SalesLineTotalsView {
  const totals = { net: 0n, tax: 0n, gross: 0n, discount: 0n };
  const display = ({ net, tax, gross, discount }: typeof totals) => ({
    net: formatMicros(net, currency),
    tax: formatMicros(tax, currency),
    gross: formatMicros(gross, currency),
    discount: formatMicros(discount, currency),
  });
  const displayLines = lines.map((input) => {
    const line = salesLineAmounts(currency, input);
    totals.net += line.net;
    totals.tax += line.tax;
    totals.gross += line.gross;
    totals.discount += line.discount;
    return {
      ...display(line),
      effectiveUnitNet: formatMicros(line.effectiveUnit, currency),
    };
  });
  const shipping = shippingAgreement ? displayShippingAgreement(currency, shippingAgreement)
    : shippingCharge && displaySalesShippingCharge(currency, shippingCharge);
  if (shipping) {
    totals.net += parseAmount(shipping.net, currency);
    totals.tax += parseAmount(shipping.tax, currency);
    totals.gross += parseAmount(shipping.gross, currency);
  }
  return { currency, lines: displayLines, totals: display(totals), ...(shipping && { shipping }) };
}

export function displaySalesShippingCharge(
  currency: SalesCurrency,
  charge: SalesOrderShippingCharge,
) {
  const net = parseAmount(charge.unitNet, currency);
  const tax = salesLineTax(net, charge.taxBasisPoints, currency);
  return {
    net: formatMicros(net, currency),
    tax: formatMicros(tax, currency),
    gross: formatMicros(net + tax, currency),
    taxBasisPoints: charge.taxBasisPoints,
  };
}

export function displayShippingAgreement(currency: SalesCurrency, agreement: SalesShippingAgreement) {
  if (agreement.tax?.status !== "resolved") return undefined;
  const { groups } = agreement.tax;
  const total = (key: "net" | "tax" | "gross") => formatMicros(
    groups.reduce((sum, group) => sum + parseAmount(group[key], currency), 0n), currency,
  );
  return {
    net: total("net"), tax: total("tax"), gross: total("gross"),
    ...(groups.length === 1 && { taxBasisPoints: groups[0]!.basisPoints }),
  };
}
