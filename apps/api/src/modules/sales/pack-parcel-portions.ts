import {
  type SalesQuantity,
  wholeSalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import { shipmentInput } from "../../../../../packages/schemas/src/customer-shipping.ts";
import { DomainError } from "../../shared.ts";
import {
  fulfilmentPositions,
  physicalLine,
  shipmentLineQuantity,
} from "./set-fulfilment.ts";

type SaleLine = Parameters<typeof fulfilmentPositions>[0];
type SelectedLine = { line: SaleLine; quantity: SalesQuantity };
type PickPiece = {
  id: string;
  positions: readonly { lineId: string; itemId: string; quantity: string }[];
};

export type PackParcelPortion = { lineId: string; quantity: number };

function parcelMismatch(pieceId?: string, lineId?: string) {
  return Object.assign(
    new DomainError("PACKTISCH_DELIVERY_PORTION_MISMATCH", 409),
    {
      detail: { pieceId, lineId },
    },
  );
}

function sumByPosition(positions: PickPiece["positions"], pieceId: string) {
  const groups = new Map<string, Map<string, number>>();
  for (const { lineId, itemId, quantity } of positions) {
    const whole = wholeSalesQuantity(quantity);
    if (whole === null || whole <= 0) throw parcelMismatch(pieceId, lineId);
    const items = groups.get(lineId) ?? new Map<string, number>();
    items.set(itemId, (items.get(itemId) ?? 0) + whole);
    groups.set(lineId, items);
  }
  return groups;
}

export function assignPackParcelPortions(
  selected: readonly SelectedLine[],
  pieces: readonly PickPiece[],
) {
  const lines = new Map(
    selected
      .filter(({ line }) => physicalLine(line))
      .map(({ line, quantity }) => {
        const capacity = shipmentLineQuantity(line, quantity);
        const perUnit = new Map<string, number>();
        for (const entry of fulfilmentPositions(line, quantity)) {
          const units = entry.quantity / capacity;
          if (!Number.isSafeInteger(units) || units < 1)
            throw parcelMismatch(undefined, line.id);
          perUnit.set(entry.itemId, (perUnit.get(entry.itemId) ?? 0) + units);
        }
        return [line.id, { capacity, perUnit }];
      }),
  );
  const allocated = new Map<string, number>();
  const result = pieces.map((piece) => {
    const portions: PackParcelPortion[] = [];
    for (const [lineId, items] of sumByPosition(piece.positions, piece.id)) {
      const line = lines.get(lineId);
      if (!line || items.size !== line.perUnit.size)
        throw parcelMismatch(piece.id, lineId);

      const [first] = line.perUnit;
      if (!first) throw parcelMismatch(piece.id, lineId);
      const quantity = (items.get(first[0]) ?? 0) / first[1];
      if (
        !Number.isSafeInteger(quantity) ||
        quantity <= 0 ||
        [...line.perUnit].some(
          ([itemId, units]) => items.get(itemId) !== units * quantity,
        )
      )
        throw parcelMismatch(piece.id, lineId);

      allocated.set(lineId, (allocated.get(lineId) ?? 0) + quantity);
      portions.push({ lineId, quantity });
    }

    const parsed = shipmentInput.shape.lines.safeParse(portions);
    if (!parsed.success) throw parcelMismatch(piece.id);
    return { pieceId: piece.id, lines: parsed.data };
  });
  for (const [lineId, line] of lines) {
    if (allocated.get(lineId) !== line.capacity)
      throw parcelMismatch(undefined, lineId);
  }
  return result;
}
