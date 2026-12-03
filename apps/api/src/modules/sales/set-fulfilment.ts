import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { setSnapshot } from "../../../../../packages/schemas/src/inventory-bundles.ts";
import { DomainError } from "../../shared.ts";

type PhysicalLine = {
  id: string;
  itemId: string | null;
  setSnapshot: unknown;
};

const MAX_STOCK_QUANTITY = 2_147_483_647;

export function storedSetSnapshot(line: PhysicalLine) {
  return line.setSnapshot == null ? null : setSnapshot.parse(line.setSnapshot);
}

export function physicalLine(line: PhysicalLine): boolean {
  return Boolean(line.itemId || line.setSnapshot);
}

/** Translate whole sets into the exact positions committed on the Sales line. */
export function fulfilmentPositions(line: PhysicalLine, quantity: number) {
  const snapshot = storedSetSnapshot(line);
  if (!snapshot) {
    return line.itemId ? [{ itemId: line.itemId, quantity, key: line.id }] : [];
  }
  return snapshot.components
    .map(({ itemId, quantityPerSet }) => {
      const required = quantityPerSet * quantity;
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
