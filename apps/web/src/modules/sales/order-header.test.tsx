import { describe, expect, it } from "vitest";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { orderHeaderPlan, orderProgress } from "./order-header";

const open: SalesRecord = {
  kind: "order",
  id: "order",
  reference: "SO",
  createdAt: "2026-12-01T00:00:00Z",
  state: "open",
  orderVersion: 2,
  orderChangeAvailable: true,
  reservationAvailable: true,
  availability: "reserved",
  lines: [
    {
      description: "Goods",
      quantity: 10,
      reserved: 4,
      delivered: 6,
      outstanding: 4,
    },
  ],
};
const draft: SalesRecord = { ...open, state: "draft", revision: 1 };
const options: Parameters<typeof orderHeaderPlan>[1] = {
  write: true,
  dirty: false,
  canReserve: true,
  canRecord: false,
  canBillService: false,
  singleDelivery: false,
  reviewDocuments: false,
  singleInvoice: false,
  billing: null,
};
const advance: NonNullable<SalesRecord["orderAdvance"]> = {
  status: "unavailable",
  request: null,
  effective: null,
  available: null,
  canRequest: true,
  canReadFinance: false,
  canWriteFinance: false,
};
const discount: NonNullable<SalesRecord["discountApproval"]> = {
  status: "required",
  selector: { kind: "draft_release", id: draft.id, version: 1 },
  thresholdBasisPoints: 100,
  ruleVersion: 1,
  lines: [{ description: "Goods", position: 0, discountBasisPoints: 120 }],
  canRequest: true,
  request: null,
};

describe("AP08-UX.03 order header", () => {
  it("selects normal and immediate sale workflows separately and never enables a write without permission", () => {
    expect(orderHeaderPlan(draft, { ...options, dirty: true })).toEqual({
      primary: "edit",
      blocker: "dirty",
    });
    expect(orderHeaderPlan(draft, options).primary).toBe("confirmation");
    expect(
      orderHeaderPlan({ ...draft, immediateSale: true }, options).primary,
    ).toBe("direct");
    for (const record of [
      draft,
      open,
      { ...draft, immediateSale: true as const },
    ])
      expect(orderHeaderPlan(record, { ...options, write: false })).toEqual({
        primary: null,
        blocker: "readOnly",
      });
  });
  it("prioritizes the current discount decision over either release command", () => {
    for (const record of [draft, { ...draft, immediateSale: true as const }]) {
      expect(
        orderHeaderPlan({ ...record, discountApproval: discount }, options)
          .primary,
      ).toBe("discount");
      expect(
        orderHeaderPlan(
          {
            ...record,
            discountApproval: {
              ...discount,
              status: "pending",
              canRequest: false,
            },
          },
          options,
        ),
      ).toEqual({ primary: null, blocker: "pending" });
      expect(
        orderHeaderPlan(
          {
            ...record,
            discountApproval: {
              ...discount,
              status: "approved",
              canRequest: false,
            },
          },
          options,
        ).blocker,
      ).toBeUndefined();
    }
  });
  it("distinguishes a missing request, Finance hold, unavailable clearance and satisfied advance", () => {
    const request = {
      id: "a",
      orderVersion: 2,
      required: "100",
      currency: "EUR" as const,
      profileVersion: "1",
    };
    expect(
      orderHeaderPlan({ ...open, orderAdvance: advance }, options),
    ).toEqual({ primary: "advance", blocker: "advance" });
    const held = {
      ...advance,
      request,
      status: "held" as const,
      canRequest: false,
    };
    expect(orderHeaderPlan({ ...open, orderAdvance: held }, options)).toEqual({
      primary: null,
      blocker: "held",
    });
    expect(
      orderHeaderPlan(
        { ...open, orderAdvance: { ...held, canReadFinance: true } },
        options,
      ).primary,
    ).toBe("advance");
    expect(
      orderHeaderPlan(
        { ...open, orderAdvance: { ...advance, canRequest: false } },
        options,
      ).primary,
    ).toBeNull();
    expect(
      orderHeaderPlan(
        { ...open, orderAdvance: { ...held, status: "satisfied" } },
        options,
      ).primary,
    ).toBe("delivery");
  });
  it("checks remaining goods without summing service hours or claiming shipment", () => {
    const mixed = [
      ...open.lines,
      {
        description: "Service",
        quantity: 1,
        outstanding: 1,
        requiresServiceProof: true,
      },
    ];
    expect(orderProgress(mixed)).toEqual({
      pending: true,
      delivered: true,
      progress: { done: 6, total: 10 },
    });
    expect(orderProgress([...mixed, ...open.lines]).progress).toBeUndefined();
    expect(
      orderHeaderPlan(
        { ...open, lines: mixed },
        { ...options, canRecord: true },
      ).primary,
    ).toBe("delivery");
    const service = { ...open, lines: mixed.slice(1), serviceOnly: true };
    expect(
      orderHeaderPlan(service, { ...options, canRecord: true }).primary,
    ).toBe("service");
    expect(
      orderHeaderPlan(service, { ...options, canBillService: true }).primary,
    ).toBe("serviceInvoice");
    expect(orderHeaderPlan(service, options).primary).toBeNull();
  });
  it("directs shortages to authorized controls, keeping the native preview for review", () => {
    const short = { ...open, availability: "missing_stock" as const };
    expect(orderHeaderPlan(short, options).primary).toBe("reservation");
    expect(
      orderHeaderPlan(short, { ...options, canReserve: false }).primary,
    ).toBeNull();
    expect(
      orderHeaderPlan({ ...open, stockReviewRequired: true }, options).blocker,
    ).toBe("review");
  });
  it("requires a verified billable balance and never bills a free replacement", () => {
    const done: SalesRecord = {
      ...open,
      state: "closed",
      lines: [
        { description: "Goods", quantity: 10, delivered: 10, outstanding: 0 },
      ],
    };
    const one = { ...options, singleDelivery: true };
    expect(orderHeaderPlan(done, one).primary).toBeNull();
    const group = { ...options, selectBillingSources: true };
    expect(orderHeaderPlan(done, group).primary).toBe("createInvoice");
    expect(orderHeaderPlan(open, group).primary).toBe("delivery");
    expect(orderHeaderPlan(draft, group).primary).toBe("confirmation");
    expect(orderHeaderPlan(done, { ...group, write: false }).primary).toBeNull();
    expect(
      orderHeaderPlan(done, { ...options, reviewDocuments: true }).primary,
    ).toBe("documents");
    expect(orderHeaderPlan(done, { ...one, billing: "historical" })).toEqual({
      primary: "deliveryLink",
      blocker: "history",
    });
    expect(orderHeaderPlan(done, { ...one, billing: "partial" }).primary).toBe(
      "createInvoice",
    );
    expect(
      orderHeaderPlan(done, {
        ...one,
        billing: "invoiced",
        singleInvoice: true,
      }).primary,
    ).toBe("invoice");
    expect(
      orderHeaderPlan(
        { ...done, noChargeReplacement: true },
        { ...one, billing: "open" },
      ).primary,
    ).toBe("deliveryLink");
  });
});
