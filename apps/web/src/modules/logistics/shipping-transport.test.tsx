import { expect, it, vi } from "vitest";
import { parcelTransportFromForm } from "./shipping-transport";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

const german = (de: string, _en: string) => de;
const english = (_de: string, en: string) => en;

it("keeps transport details optional when all fields are blank", () => {
  const form = new FormData();
  expect(parcelTransportFromForm(form, german)).toBeUndefined();
  form.set("transportPackaging", "  ");
  expect(parcelTransportFromForm(form, german)).toBeUndefined();
});

it("names the missing transport mode and condition when only packaging is entered", () => {
  const form = new FormData();
  form.set("transportPackaging", "Cardboard box");
  expect(() => parcelTransportFromForm(form, german)).toThrow(
    "Ergänze Verkehrsträger und Zustand, um die Transportangaben zu vervollständigen.",
  );
  expect(() => parcelTransportFromForm(form, english)).toThrow(
    "Enter Transport mode and Condition to complete the transport details.",
  );
});

it("asks only for packaging when mode and condition are set", () => {
  const form = new FormData();
  form.set("transportMode", "road");
  form.set("transportCondition", "normal");
  expect(() => parcelTransportFromForm(form, german)).toThrow(
    "Ergänze Verpackung, um die Transportangaben zu vervollständigen.",
  );
  form.set("transportPackaging", " Cardboard box ");
  expect(parcelTransportFromForm(form, german)).toEqual({
    mode: "road",
    packaging: "Cardboard box",
    condition: "normal",
  });
});
