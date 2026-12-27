import { describe, expect, it } from "vitest";
import type { DispatchTransport } from "../logistics/contract.ts";
import { hasCompleteHandover } from "./handover-coverage.ts";

const handedOverAt = "2026-12-26T14:00:00.000Z";
const items = [
  {
    id: "first",
    cancellationState: "active" as const,
    handedOverAt,
    method: null,
  },
  {
    id: "second",
    cancellationState: "active" as const,
    handedOverAt: null,
    method: null,
  },
];
const delivery = {
  parcelLines: [{ lineId: "widget", deliveredQuantity: 3 }],
  items,
};
const shipped: DispatchTransport = {
  complete: true,
  shipments: [
    {
      id: "first",
      status: "label_created",
      lines: [{ lineId: "widget", quantity: 1 }],
      validLines: true,
    },
    {
      id: "second",
      status: "in_transit",
      lines: [{ lineId: "widget", quantity: 2 }],
      validLines: true,
    },
  ],
};

describe("shipment evidence for workflow invoices", () => {
  it("combines manual handover and proven tracking for the exact delivery quantities", () => {
    expect(hasCompleteHandover(delivery, shipped)).toBe(true);
    expect(
      hasCompleteHandover(
        {
          ...delivery,
          parcelLines: [{ lineId: "widget", deliveredQuantity: 2 }],
        },
        shipped,
      ),
    ).toBe(false);
  });

  it("holds invoices for missing, test, unproven, cancelled and unrelated package coverage", () => {
    const [first, second] = shipped.shipments;
    for (const candidate of [
      { ...shipped, complete: false },
      { ...shipped, shipments: [first!] },
      {
        ...shipped,
        shipments: [first!, { ...second!, status: "label_created" as const }],
      },
      { ...shipped, shipments: [first!, { ...second!, validLines: false }] },
      { ...shipped, shipments: [first!, { ...second!, id: "other-delivery" }] },
    ]) {
      expect(hasCompleteHandover(delivery, candidate)).toBe(false);
    }
    expect(
      hasCompleteHandover(
        {
          ...delivery,
          items: [
            items[0]!,
            {
              ...items[1]!,
              method: { environment: "test" },
            },
          ],
        },
        shipped,
      ),
    ).toBe(false);
    expect(
      hasCompleteHandover(
        {
          ...delivery,
          items: [
            items[0]!,
            {
              ...items[1]!,
              cancellationState: "void_pending",
            },
          ],
        },
        shipped,
      ),
    ).toBe(false);
  });
});
