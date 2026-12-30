import { describe, expect, it } from "vitest";
import { assignPackParcelPortions } from "../src/modules/sales/pack-parcel-portions.ts";

const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const lineId = id(1);
const itemId = id(2);
const secondItemId = id(3);

function portion(pieceId: number, items: [string, string][]) {
  return {
    id: id(pieceId),
    positions: items.map(([itemId, quantity]) => ({
      lineId,
      itemId,
      quantity,
    })),
  };
}

describe("Sales parcel portions", () => {
  it("uses the frozen sales-to-stock conversion before splitting delivered stock", () => {
    const line = {
      id: lineId,
      itemId,
      setSnapshot: null,
      unitSnapshot: {
        unitCode: "box",
        baseUnitCode: "piece",
        numerator: "8",
        denominator: "1",
        baseQuantity: 12,
      },
    };
    const pieces = [portion(7, [[itemId, "5"]]), portion(8, [[itemId, "7"]])];
    expect(
      assignPackParcelPortions([{ line, quantity: "1.5" }], pieces),
    ).toEqual([
      { pieceId: id(7), lines: [{ lineId, quantity: 5 }] },
      { pieceId: id(8), lines: [{ lineId, quantity: 7 }] },
    ]);
    expect(() =>
      assignPackParcelPortions(
        [{ line, quantity: "1.5" }],
        [portion(7, [[itemId, "5.5"]]), portion(8, [[itemId, "6.5"]])],
      ),
    ).toThrowError(
      expect.objectContaining({ code: "PACKTISCH_DELIVERY_PORTION_MISMATCH" }),
    );
    expect(() =>
      assignPackParcelPortions(
        [{ line, quantity: "1.5" }],
        [portion(7, [[id(9), "5"]]), portion(8, [[itemId, "7"]])],
      ),
    ).toThrowError(
      expect.objectContaining({ code: "PACKTISCH_DELIVERY_PORTION_MISMATCH" }),
    );
  });

  it("counts complete frozen sets per parcel and rejects a globally complete split set", () => {
    const line = {
      id: lineId,
      itemId: null,
      setSnapshot: {
        articleId: id(4),
        versionId: id(5),
        version: 1,
        location: "PACK",
        components: [
          {
            itemId,
            articleId: id(10),
            sku: "A",
            name: "A",
            baseUnitCode: "piece",
            quantityPerSet: 2,
          },
          {
            itemId: secondItemId,
            articleId: id(11),
            sku: "B",
            name: "B",
            baseUnitCode: "piece",
            quantityPerSet: 1,
          },
        ],
      },
    };
    expect(
      assignPackParcelPortions(
        [{ line, quantity: 3 }],
        [
          portion(7, [
            [itemId, "2"],
            [secondItemId, "1"],
          ]),
          portion(8, [
            [itemId, "4"],
            [secondItemId, "2"],
          ]),
        ],
      ),
    ).toEqual([
      { pieceId: id(7), lines: [{ lineId, quantity: 1 }] },
      { pieceId: id(8), lines: [{ lineId, quantity: 2 }] },
    ]);
    expect(() =>
      assignPackParcelPortions(
        [{ line, quantity: 3 }],
        [
          portion(7, [
            [itemId, "3"],
            [secondItemId, "1"],
          ]),
          portion(8, [
            [itemId, "3"],
            [secondItemId, "2"],
          ]),
        ],
      ),
    ).toThrowError(
      expect.objectContaining({ code: "PACKTISCH_DELIVERY_PORTION_MISMATCH" }),
    );
  });
});
