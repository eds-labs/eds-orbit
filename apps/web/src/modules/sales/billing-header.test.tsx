import { describe, expect, it } from "vitest";
import {
  deliveryBillingState,
  invoiceHeaderAmount,
  invoiceHeaderPlan,
} from "./billing-header";

describe("AP08-UX.03 delivery billing", () => {
  const record = { id: "delivery" };
  const context = {
    deliveryId: record.id,
    sourceStatus: "ready" as const,
    lines: [{ available: "0.000001", invoiced: 0 }],
  };

  it("uses the current delivery's verified balance, including fractional quantities", () => {
    expect(deliveryBillingState(record, true, context)).toBe("open");
    expect(
      deliveryBillingState(record, true, {
        ...context,
        lines: [...context.lines, { available: 0, invoiced: 2 }],
      }),
    ).toBe("partial");
    expect(
      deliveryBillingState(record, true, {
        ...context,
        lines: [{ available: 0, invoiced: 2 }],
      }),
    ).toBe("invoiced");
  });

  it("does not turn a missing, stale or uncertain balance into a billing action", () => {
    expect(deliveryBillingState(record, true, null)).toBeNull();
    expect(
      deliveryBillingState(record, true, { ...context, deliveryId: "other" }),
    ).toBeNull();
    expect(
      deliveryBillingState(record, true, { ...context, lines: [] }),
    ).toBeNull();
    expect(
      deliveryBillingState(record, true, {
        ...context,
        sourceStatus: "historical_source_uncertain",
      }),
    ).toBe("historical");
    expect(deliveryBillingState(record, false, context)).toBe("readOnly");
    expect(
      deliveryBillingState(
        { ...record, noChargeReplacement: true },
        true,
        context,
      ),
    ).toBe("noCharge");
  });
});

describe("AP08-UX.03 invoice actions", () => {
  it("formats the original total without rounding or inferring missing currency", () => {
    expect(invoiceHeaderAmount("1190.00", "EUR", "de")).toBe("1.190,00 EUR");
    expect(invoiceHeaderAmount("1190.000001", "USDC", "en")).toBe(
      "1,190.000001 USDC",
    );
    expect(invoiceHeaderAmount("0", "EUR", "en")).toBe("0.00 EUR");
    expect(invoiceHeaderAmount("1190.00", undefined, "en")).toBeNull();
    expect(invoiceHeaderAmount("0.0000001", "EUR", "en")).toBeNull();
  });

  const invoice = {
    invoiceSourceState: "verified" as const,
    pdfAvailable: true,
    financeHandoffAvailable: true,
    invoiceFinanceCategoryNeeds: [],
    settlement: {
      status: "unpaid" as const,
      canRecordPayment: true,
      financeInvoiceId: "posted",
      currency: "EUR",
      openAmountMicros: "2000000",
      totalMicros: "2000000",
      payments: [],
    },
  };
  it("prioritizes only a permitted native handoff or payment over PDF", () => {
    expect(invoiceHeaderPlan(invoice, "pending", true).primary).toBe("handoff");
    expect(
      invoiceHeaderPlan(
        { ...invoice, financeHandoffAvailable: false },
        "pending",
        true,
      ).primary,
    ).toBe("pdf");
    expect(invoiceHeaderPlan(invoice, "posted", true).primary).toBe("payment");
    expect(invoiceHeaderPlan(invoice, "posted", false)).toMatchObject({
      primary: "pdf",
      settlement: null,
      paymentId: undefined,
    });
    expect(
      invoiceHeaderPlan(
        {
          ...invoice,
          settlement: { ...invoice.settlement, canRecordPayment: false },
        },
        "posted",
        true,
      ).primary,
    ).toBe("pdf");
  });
  it("keeps historical records read only and never fabricates a PDF", () => {
    const historical = {
      ...invoice,
      invoiceSourceState: "legacy_unverified" as const,
    };
    for (const status of ["pending", "posted"] as const) {
      expect(invoiceHeaderPlan(historical, status, true).primary).toBe("pdf");
      expect(
        invoiceHeaderPlan({ ...historical, pdfAvailable: false }, status, true)
          .primary,
      ).toBeNull();
    }
  });
});
