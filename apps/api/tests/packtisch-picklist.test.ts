import { expect, it } from "vitest";
import {
  packOrderBarcode,
  packOrderBarcodePrefix,
} from "../../../packages/schemas/src/packtisch.ts";
import type { SalesPickListPreview } from "../../../packages/schemas/src/sales-pick-list.ts";
import { salesPickListPdf } from "../src/modules/sales/pdf.ts";

it("prints the same order identifier on both pick-list states and retains the human reference", () => {
  const orderId = "00000000-0000-4000-8000-000000000042";
  const plan: SalesPickListPreview = {
    orderId,
    previewToken: "0".repeat(64),
    lines: [],
    groups: [],
  };
  const preview = salesPickListPdf(
    "00042",
    plan,
    true,
    "preview",
    orderId,
  ).toString("latin1");
  const confirmed = salesPickListPdf(
    "00042",
    plan,
    false,
    "confirmed",
    orderId,
  ).toString("latin1");
  const code = (pdf: string) => pdf.match(/q 0 g ([\s\S]+?) f Q/)?.[1];
  expect(code(preview)).toMatch(/\d+\.\d+ 774 \d+\.\d+ 28 re/);
  expect(code(preview)).toBe(code(confirmed));
  expect(code(preview)).not.toBe(
    code(
      salesPickListPdf(
        "00042",
        plan,
        true,
        "preview",
        "00000000-0000-4000-8000-000000000043",
      ).toString("latin1"),
    ),
  );
  expect(preview).toContain("00042");
  expect(preview).toContain("Preview");
  expect(confirmed).toContain("Confirmed");
  expect(
    packOrderBarcode.safeParse(`${packOrderBarcodePrefix}${orderId}`).success,
  ).toBe(true);
  expect(packOrderBarcode.safeParse(orderId).success).toBe(false);
});
