import { describe, expect, it } from "vitest";
import { purchaseStockQuantity } from "../src/modules/inventory/purchase-receipts.ts";

const pieces = { numerator: "1", denominator: "1" };
const carton = { numerator: "12", denominator: "1" };

describe("purchase receipt conversion to whole stock units", () => {
  it("uses the frozen exact decimal and ratio", () => {
    expect(purchaseStockQuantity("0.250000", carton)).toBe(3);
    expect(
      purchaseStockQuantity("000003.000000", {
        numerator: "2",
        denominator: "3",
      }),
    ).toBe(2);
    expect(
      purchaseStockQuantity("0.000001", {
        numerator: "1000000",
        denominator: "1",
      }),
    ).toBe(1);
    expect(
      purchaseStockQuantity("2147483647", {
        numerator: "999999999999999999",
        denominator: "999999999999999999",
      }),
    ).toBe(2147483647);
  });

  it.each(["0", "-1", "1e0", "1.0000001", "0.1", "2147483648"])(
    "rejects quantity %s for whole stock",
    (value) => {
      expect(() => purchaseStockQuantity(value, pieces)).toThrow(
        "PURCHASE_QUANTITY_INCOMPATIBLE",
      );
    },
  );

  it("fails closed on a fractional frozen conversion or invalid ratio", () => {
    expect(() => purchaseStockQuantity("0.1", carton)).toThrow(
      "PURCHASE_QUANTITY_INCOMPATIBLE",
    );
    expect(() =>
      purchaseStockQuantity("1", { numerator: "0", denominator: "1" }),
    ).toThrow("PURCHASE_QUANTITY_INCOMPATIBLE");
    expect(() =>
      purchaseStockQuantity("1", { numerator: "1", denominator: "0" }),
    ).toThrow("PURCHASE_QUANTITY_INCOMPATIBLE");
  });
});
