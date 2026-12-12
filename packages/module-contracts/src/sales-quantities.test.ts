import { describe, expect, it } from "vitest";
import {
  addSalesQuantities,
  compareSalesQuantities,
  normalizeSalesQuantity,
  salesQuantityDecimal,
  salesQuantityToBaseUnits,
  subtractSalesQuantities,
  wholeSalesQuantity,
} from "./sales-quantities.ts";

describe("Commercial Sales quantities", () => {
  it("preserves whole JSON numbers and exact fractions at six-place precision", () => {
    expect(normalizeSalesQuantity("03.000000")).toBe(3);
    expect(normalizeSalesQuantity({ toString: () => "1.500000" })).toBe("1.5");
    expect(salesQuantityDecimal("0.000001")).toBe("0.000001");
    expect(addSalesQuantities("0.999999", "0.000001")).toBe(1);
    expect(subtractSalesQuantities(1, "0.000001")).toBe("0.999999");
    expect(compareSalesQuantities("0.150000", "0.15")).toBe(0);
    expect(wholeSalesQuantity("1.500000")).toBeNull();
  });

  it("applies exact rational factors within the signed Inventory Int range", () => {
    expect(salesQuantityToBaseUnits("1.5", "10", "1")).toBe(15);
    expect(salesQuantityToBaseUnits("0.15", "10", "1")).toBeNull();
    expect(salesQuantityToBaseUnits("1.5", "2", "3")).toBe(1);
    expect(salesQuantityToBaseUnits("0.000001", "1000000", "1")).toBe(1);
    expect(salesQuantityToBaseUnits(-1, "2147483648", "1")).toBe(
      -2_147_483_648,
    );
    expect(salesQuantityToBaseUnits(1, "2147483648", "1")).toBeNull();
  });
});
