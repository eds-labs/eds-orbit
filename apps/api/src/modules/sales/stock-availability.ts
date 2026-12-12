import {
  compareSalesQuantities,
  normalizeSalesQuantity,
  salesQuantityDecimal,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import {
  type fulfilmentPositions,
  storedSalesUnitSnapshot,
  storedSetSnapshot,
} from "./set-fulfilment.ts";

type PhysicalStockLine = Parameters<typeof fulfilmentPositions>[0];

export const MAX_STOCK_SALES_QUANTITY = 1_000_000;
const RESOLUTION = 1_000_000n;

export function stockPositionIds(line: PhysicalStockLine) {
  const snapshot = storedSetSnapshot(line);
  return snapshot
    ? snapshot.components.map(({ itemId }) => itemId)
    : line.itemId
      ? [line.itemId]
      : [];
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

/** Find the largest representable additional commercial quantity with enough
 * stock. No conversion quantizes a dispatch quantity into a partial stock unit. */
export function availableWithin(
  line: PhysicalStockLine,
  balances: ReadonlyMap<string, number>,
  remaining: SalesQuantity = MAX_STOCK_SALES_QUANTITY,
): SalesQuantity {
  if (compareSalesQuantities(remaining, 0) <= 0) return 0;
  const set = storedSetSnapshot(line);
  if (set) {
    const required = new Map<string, number>();
    for (const { itemId, quantityPerSet } of set.components)
      required.set(itemId, (required.get(itemId) ?? 0) + quantityPerSet);
    return Math.min(
      Math.floor(Number(remaining)),
      ...[...required].map(([itemId, quantityPerSet]) =>
        Math.floor(Math.max(0, balances.get(itemId) ?? 0) / quantityPerSet),
      ),
    );
  }
  if (!line.itemId) return 0;
  const factor = storedSalesUnitSnapshot(line);
  const numerator = BigInt(factor?.numerator ?? "1");
  const divisor = RESOLUTION * BigInt(factor?.denominator ?? "1");
  const step = divisor / gcd(numerator, divisor);
  const parts = salesQuantityDecimal(remaining).split(".");
  const limit =
    BigInt(parts[0]!) * RESOLUTION + BigInt((parts[1] ?? "").padEnd(6, "0"));
  const available =
    (BigInt(Math.max(0, balances.get(line.itemId) ?? 0)) * divisor) / numerator;
  const units = ((available < limit ? available : limit) / step) * step;
  return normalizeSalesQuantity(
    `${units / RESOLUTION}.${String(units % RESOLUTION).padStart(6, "0")}`,
  );
}
