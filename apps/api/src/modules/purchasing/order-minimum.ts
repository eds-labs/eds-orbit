import {
  convert,
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type {
  PurchaseOrderReleasePreview,
  SupplierOrderMinimum,
} from "../../../../../packages/schemas/src/purchasing-order-minimum.ts";
import { DomainError } from "../../shared.ts";

export const supplierOrderMinimumSelect = {
  orderMinimumCurrency: true,
  minimumOrderNetMicros: true,
  smallOrderSurchargeNetMicros: true,
  version: true,
} as const;

type SupplierMinimumColumns = {
  orderMinimumCurrency: string | null;
  minimumOrderNetMicros: bigint | null;
  smallOrderSurchargeNetMicros: bigint | null;
};

const net = (value: bigint) => formatMicros(value, 6);

export function projectSupplierOrderMinimum({
  orderMinimumCurrency,
  minimumOrderNetMicros,
  smallOrderSurchargeNetMicros,
}: SupplierMinimumColumns): SupplierOrderMinimum | null {
  if (orderMinimumCurrency === null || minimumOrderNetMicros === null)
    return null;
  return {
    currency: orderMinimumCurrency,
    minimumNet: net(minimumOrderNetMicros),
    surchargeNet:
      smallOrderSurchargeNetMicros === null
        ? null
        : net(smallOrderSurchargeNetMicros),
  };
}

export function sumPurchaseGoodsNet(
  lines: readonly { quantity: string | number; net: string }[],
): bigint {
  return lines.reduce(
    (total, line) =>
      total + convert(decimalToMicros(line.net), String(line.quantity), 6),
    0n,
  );
}

export function reviewPurchaseOrderMinimum(
  supplier: SupplierMinimumColumns & { version: number },
  currency: string,
  goodsNetMicros: bigint,
  additionalNetMicros = 0n,
): PurchaseOrderReleasePreview {
  const policy = projectSupplierOrderMinimum(supplier);
  const mismatch = policy !== null && policy.currency !== currency;
  const belowMinimum =
    !mismatch &&
    supplier.minimumOrderNetMicros !== null &&
    goodsNetMicros < supplier.minimumOrderNetMicros;
  const surcharge = belowMinimum ? supplier.smallOrderSurchargeNetMicros : null;
  const state = mismatch
    ? "currency_mismatch"
    : belowMinimum && surcharge === null
      ? "minimum_blocked"
      : "ready";
  return {
    supplierVersion: supplier.version,
    currency,
    state,
    amounts: {
      goodsNet: net(goodsNetMicros),
      totalNet: net(goodsNetMicros + additionalNetMicros + (surcharge ?? 0n)),
      ...(policy && {
        minimumOrder: {
          ...policy,
          supplierVersion: supplier.version,
          appliedSurchargeNet: surcharge === null ? null : net(surcharge),
        },
      }),
    },
  };
}

export function requirePurchaseOrderMinimum(
  review: PurchaseOrderReleasePreview,
  expectedSupplierVersion?: number,
) {
  if (
    (review.amounts.minimumOrder || expectedSupplierVersion !== undefined) &&
    expectedSupplierVersion !== review.supplierVersion
  )
    throw new DomainError("PURCHASE_MINIMUM_VERSION_CONFLICT", 409);
  if (review.state === "currency_mismatch")
    throw new DomainError("PURCHASE_MINIMUM_CURRENCY_MISMATCH", 409);
  if (review.state === "minimum_blocked")
    throw new DomainError("PURCHASE_MINIMUM_ORDER_VALUE", 409);
}
