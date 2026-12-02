import { describe, expect, it } from "vitest";
import {
  attributeNameTranslations,
  hasAttributeValue,
  localizedAttributeText,
  validateAttributeValue,
} from "./item-attributes.ts";

const first = "019f0100-0000-7000-8000-000000000001";
const second = "019f0100-0000-7000-8000-000000000002";

describe("shared typed article value contract", () => {
  it("converts compatible physical units exactly and never rounds inexact inputs", () => {
    const voltage = { kind: "measurement", number: "1", unitCode: "v" };
    const limits = {
      kind: "measurement",
      unitCode: "cm",
      precision: 3,
    } as const;
    expect(
      validateAttributeValue(
        { kind: "measurement", number: "-12.50", unitCode: "mm" },
        limits,
      ),
    ).toEqual({
      value: { kind: "measurement", number: "-1.25", unitCode: "cm" },
      issue: null,
    });
    expect(validateAttributeValue(voltage, limits).issue).toBe("unit");
    expect(
      validateAttributeValue(
        { kind: "measurement", number: "1", unitCode: "min" },
        { kind: "measurement", unitCode: "h" },
      ).issue,
    ).toBe("inexact-unit");
    expect(
      validateAttributeValue(
        { kind: "measurement", number: "20", unitCode: "fahrenheit" },
        { kind: "measurement", unitCode: "celsius" },
      ).issue,
    ).toBe("unit");
    expect(
      validateAttributeValue(
        { kind: "decimal", number: "99999999999999999999999999.987654321" },
        { kind: "decimal", maxNumeric: "99999999999999999999999999.987654320" },
      ).issue,
    ).toBe("range");
  });

  it("keeps explicitly stored empty values separate from absence and requires meaningful values", () => {
    expect(
      validateAttributeValue(
        { kind: "multi", optionIds: [] },
        { kind: "multi" },
      ),
    ).toEqual({ value: { kind: "multi", optionIds: [] }, issue: null });
    expect(
      validateAttributeValue({ kind: "text", text: "" }, { kind: "text" }),
    ).toEqual({ value: { kind: "text", text: "" }, issue: null });
    expect(hasAttributeValue(null)).toBe(false);
    expect(hasAttributeValue({ kind: "text", text: "" })).toBe(false);
    expect(hasAttributeValue({ kind: "multi", optionIds: [] })).toBe(false);
    expect(hasAttributeValue({ kind: "integer", number: "0" })).toBe(true);
    expect(hasAttributeValue({ kind: "boolean", boolean: false })).toBe(true);
  });

  it("enforces permitted selections and allows an archived option only on a retained value", () => {
    const options = [
      { id: first, active: false },
      { id: second, active: true },
    ];
    const rules = {
      kind: "multi",
      options,
      minOptions: 1,
      maxOptions: 2,
    } as const;
    const value = { kind: "multi", optionIds: [first, second] };
    expect(validateAttributeValue(value, rules).issue).toBe("inactive-option");
    expect(validateAttributeValue(value, rules, [first]).value).toEqual(value);
    expect(
      validateAttributeValue({ kind: "multi", optionIds: [] }, rules).issue,
    ).toBe("options");
    expect(
      validateAttributeValue(
        { kind: "multi", optionIds: [second, second] },
        rules,
      ).issue,
    ).toBe("format");
    expect(
      validateAttributeValue(
        { kind: "single", optionIds: [first, second] },
        { kind: "single", options },
      ).issue,
    ).toBe("options");
  });

  it("validates language tags and falls back from requested locale to project language and source", () => {
    const translations = { "en-gb": "Colour", de: "Farbe", en: "Color" };
    expect(localizedAttributeText("Base", translations, "en-GB", "de")).toBe(
      "Colour",
    );
    expect(localizedAttributeText("Base", translations, "en-US", "de")).toBe(
      "Color",
    );
    expect(localizedAttributeText("Base", translations, "fr", "de-CH")).toBe(
      "Farbe",
    );
    expect(localizedAttributeText("Base", translations, "fr", "es")).toBe(
      "Base",
    );
    expect(
      attributeNameTranslations.safeParse({
        "invalid language": { name: "Bad" },
      }).success,
    ).toBe(false);
    expect(
      validateAttributeValue(
        { kind: "text", text: "Model", translations: { de: "Modell" } },
        { kind: "text", translatable: false },
      ).issue,
    ).toBe("translation");
  });
});
