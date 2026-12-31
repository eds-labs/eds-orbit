import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  packOrderBarcode,
  packOrderBarcodePrefix,
} from "../../../packages/schemas/src/packtisch.ts";
import type { SalesPickListPreview } from "../../../packages/schemas/src/sales-pick-list.ts";
import { packPieceMeasures } from "../src/modules/packtisch/packaging.ts";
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

it("preserves absent weight for an optional unbound parcel and requires weight for packaging", () => {
  const piece = {
    id: randomUUID(),
    dimensionsMm: [200, 150, 100] as [number, number, number],
    weightG: null,
    packagingId: null,
    positions: [{ lineId: randomUUID(), itemId: randomUUID(), quantity: "1" }],
  };
  expect(packPieceMeasures(piece, false)).toEqual({
    lengthMm: 200,
    widthMm: 150,
    heightMm: 100,
    weightGrams: null,
  });
  const required = expect.objectContaining({
    code: "SHIPPING_WEIGHT_REQUIRED",
  });
  expect(() => packPieceMeasures(piece)).toThrow(required);
  expect(() =>
    packPieceMeasures({ ...piece, packagingId: randomUUID() }, false),
  ).toThrow(required);
  expect(packPieceMeasures({ ...piece, weightG: 200 }).weightGrams).toBe(200);
});
