import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { setSnapshot } from "../../../../../packages/schemas/src/inventory-bundles.ts";
import {
  salesQuantityToBaseUnits,
  wholeSalesQuantity,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import { salesQuantitySnapshot } from "../../../../../packages/schemas/src/sales-line.ts";
import { DomainError } from "../../shared.ts";

type PhysicalLine = {
  id: string;
  itemId: string | null;
  setSnapshot: unknown;
  unitSnapshot?: unknown;
};

const MAX_STOCK_QUANTITY = 2_147_483_647;

export function storedSetSnapshot(line: PhysicalLine) {
  return line.setSnapshot == null ? null : setSnapshot.parse(line.setSnapshot);
}

export function physicalLine(line: PhysicalLine): boolean {
  return Boolean(line.itemId || line.setSnapshot);
}

type Quantity = SalesQuantity | { toString(): string };

export function storedSalesUnitSnapshot(
  line: Pick<PhysicalLine, "unitSnapshot">,
) {
  return line.unitSnapshot == null
    ? null
    : salesQuantitySnapshot.parse(line.unitSnapshot);
}

/** Logistics receives the base-unit count for stock and the whole set count for bundles. */
export function shipmentLineQuantity(
  line: PhysicalLine,
  quantity: Quantity,
): number {
  if (line.setSnapshot) {
    const whole = wholeSalesQuantity(quantity);
    if (whole === null)
      throw new DomainError("SET_STOCK_QUANTITY_EXCEEDED", 409);
    return whole;
  }
  const factor = storedSalesUnitSnapshot(line);
  const base = salesQuantityToBaseUnits(
    quantity,
    factor?.numerator ?? "1",
    factor?.denominator ?? "1",
  );
  if (base === null)
    throw new DomainError("NONREPRESENTABLE_INTEGER_BASE_QUANTITY", 422);
  return base;
}

/** Translate commercial quantities into the exact positions committed on the Sales line. */
export function fulfilmentPositions(line: PhysicalLine, quantity: Quantity) {
  const snapshot = storedSetSnapshot(line);
  if (!snapshot) {
    return line.itemId
      ? [
          {
            itemId: line.itemId,
            quantity: shipmentLineQuantity(line, quantity),
            key: line.id,
          },
        ]
      : [];
  }
  const whole = shipmentLineQuantity(line, quantity);
  return snapshot.components
    .map(({ itemId, quantityPerSet }) => {
      const required = quantityPerSet * whole;
      if (
        !Number.isSafeInteger(required) ||
        Math.abs(required) > MAX_STOCK_QUANTITY
      ) {
        throw new DomainError("SET_STOCK_QUANTITY_EXCEEDED", 409);
      }
      return { itemId, quantity: required, key: `${line.id}:${itemId}` };
    })
    .sort((a, b) => a.itemId.localeCompare(b.itemId));
}

/** Identifies bundle-aware writes so an older binary fails closed after rollback. */
export async function enableSetSalesWrites(tx: DbTx) {
  await tx.$executeRaw`SELECT set_config('app.inventory_bundles_v1', 'on', true)`;
}
