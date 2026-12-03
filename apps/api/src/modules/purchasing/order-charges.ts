import { formatMicros } from "../../../../../packages/money/src/index.ts";
import type { PurchaseOrderReleasePreview } from "../../../../../packages/schemas/src/purchasing-order-minimum.ts";
import { DomainError } from "../../shared.ts";
import { projectSupplierFreight, supplierFreightSelect } from "./freight.ts";
import {
  requirePurchaseOrderMinimum,
  reviewPurchaseOrderMinimum,
  supplierOrderMinimumSelect,
} from "./order-minimum.ts";

export const supplierOrderChargesSelect = {
  ...supplierOrderMinimumSelect,
  ...supplierFreightSelect,
} as const;

type SupplierOrderCharges = Parameters<typeof reviewPurchaseOrderMinimum>[0] &
  Parameters<typeof projectSupplierFreight>[0];

export function reviewPurchaseOrderCharges(
  supplier: SupplierOrderCharges,
  currency: string,
  goodsNetMicros: bigint,
  additionalNetMicros = 0n,
): PurchaseOrderReleasePreview {
  const freight = projectSupplierFreight(supplier);
  if (!freight)
    return reviewPurchaseOrderMinimum(
      supplier,
      currency,
      goodsNetMicros,
      additionalNetMicros,
    );

  const mismatch = freight.currency !== currency;
  const waived =
    !mismatch &&
    supplier.freeFreightMinimumNetMicros !== null &&
    goodsNetMicros >= supplier.freeFreightMinimumNetMicros;
  const applied = mismatch ? null : waived ? 0n : supplier.freightNetMicros;
  const review = reviewPurchaseOrderMinimum(
    supplier,
    currency,
    goodsNetMicros,
    additionalNetMicros + (applied ?? 0n),
  );
  return {
    ...review,
    state:
      mismatch && review.state !== "currency_mismatch"
        ? "freight_currency_mismatch"
        : review.state,
    amounts: {
      ...review.amounts,
      freight: {
        ...freight,
        supplierVersion: supplier.version,
        waived,
        appliedFreightNet: applied === null ? null : formatMicros(applied, 6),
      },
    },
  };
}

export function requirePurchaseOrderCharges(
  review: PurchaseOrderReleasePreview,
  expectedSupplierVersion?: number,
) {
  if (
    review.amounts.freight &&
    !review.amounts.minimumOrder &&
    expectedSupplierVersion !== review.supplierVersion
  )
    throw new DomainError("PURCHASE_FREIGHT_VERSION_CONFLICT", 409);
  requirePurchaseOrderMinimum(review, expectedSupplierVersion);
  if (review.state === "freight_currency_mismatch")
    throw new DomainError("PURCHASE_FREIGHT_CURRENCY_MISMATCH", 409);
}
