import { describe, expect, it } from "vitest";
import { positionPriceStatus } from "./sales-position-values";

describe("order line price source", () => {
  it.each(["", "0.00", "-1.00", "1.001"])(
    "requires a valid manual price when the item amount is %j",
    (amount) => {
      expect(positionPriceStatus(amount, "manual", true, 2)).toBe("missing");
    },
  );

  it("leaves an untouched free line without an item pricing hint", () => {
    expect(positionPriceStatus("", undefined, false, 2)).toBeUndefined();
  });

  it("distinguishes explicit manual prices from saved legacy prices", () => {
    expect(positionPriceStatus("12.50", "manual", true, 2)).toBe("manual");
    expect(positionPriceStatus("12.50", undefined, true, 2)).toBe("recorded");
    expect(positionPriceStatus("12.50", "manual", false, 2)).toBe("manual");
  });
});
