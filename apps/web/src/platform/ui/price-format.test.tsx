import { formatPriceUnit } from "./unit-label";
import { describe, expect, it } from "vitest";
import {
  formatPrice,
  formatPricePercent,
  formatPriceQuantity,
  priceInputText,
} from "./price-format";

describe("ERP price presentation", () => {
  it("uses localized separators with two digits and can display exact decimal input", () => {
    expect(formatPrice("1234.125", "EUR", "de")).toBe("1.234,12 EUR");
    expect(formatPrice("1234.125", "EUR", "en")).toBe("1,234.12 EUR");
    expect(formatPrice("1234.125", "EUR", "de", true)).toBe("1.234,125 EUR");
    expect(priceInputText("1234.125001", "de", true)).toBe("1234,125001");
    expect(priceInputText("1234.125001", "de")).toBe("1234,13");
  });

  it("localizes built-in units and retains catalog overrides and unknown codes", () => {
    expect(formatPriceUnit("piece", "de")).toBe("Stück");
    expect(formatPriceUnit("piece", "en")).toBe("piece");
    expect(
      formatPriceUnit("piece", "de", {
        label: "Box of widgets",
        builtin: false,
      }),
    ).toBe("Box of widgets");
    expect(formatPriceUnit("pack-12", "de")).toBe("pack-12");
  });

  it("formats negative profit, margins and quantities independently", () => {
    expect(formatPrice("-1.235", "EUR", "de")).toBe("-1,24 EUR");
    expect(formatPricePercent("55.000000", "de")).toBe("55,00 %");
    expect(formatPriceQuantity("1234.50", "de")).toBe("1.234,5");
    expect(formatPrice("unavailable", "EUR", "de")).toBe("–");
  });
});
