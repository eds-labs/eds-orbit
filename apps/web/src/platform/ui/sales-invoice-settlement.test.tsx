import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SalesInvoiceSettlement } from "../../../../../packages/schemas/src/sales-settlement";
import { SalesInvoiceSettlementPanel } from "./sales-invoice-settlement";

const shell = vi.hoisted(() => ({ financeAccess: "owner" }));

vi.mock("@/components/workspace-context", () => ({
  useWorkspace: () => ({
    locale: "en",
    project: { timezone: "Europe/Berlin" },
  }),
}));

vi.mock("@/platform/shell/shell-context", () => ({
  useShell: () => ({
    modules: [{ id: "finance", enabled: true, access: shell.financeAccess }],
    hrefOf: (key: string) => `/p/current/${key}`,
  }),
}));

vi.mock("./app-link", () => ({
  AppLink: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

const invoiceId = "20000000-0000-4000-8000-000000000022";
const settlement = {
  status: "partially_paid",
  financeInvoiceId: invoiceId,
  currency: "EUR",
  totalMicros: "119000000",
  openAmountMicros: "79000000",
  canRecordPayment: true,
  payments: [
    {
      id: "20000000-0000-4000-8000-000000000023",
      bookedOn: "2026-12-10",
      amountMicros: "40000000",
      voidedAt: null,
    },
  ],
} satisfies SalesInvoiceSettlement;

describe("authorized Sales invoice settlement projection", () => {
  it("uses the invoice currency and opens the selected native Finance record", () => {
    shell.financeAccess = "owner";
    const view = renderToStaticMarkup(
      <SalesInvoiceSettlementPanel settlement={settlement} />,
    );
    expect(view).toContain("Partly settled");
    expect(view).toContain("119.00 EUR");
    expect(view).toContain("79.00 EUR");
    expect(view).toContain("40.00 EUR");
    expect(view).toContain(`/p/current/finance.invoices?invoice=${invoiceId}`);
    expect(view).toContain("Record payment in Finance");
  });

  it("preserves exact micro precision and shows a reversed payment in read-only Finance", () => {
    shell.financeAccess = "editor";
    const view = renderToStaticMarkup(
      <SalesInvoiceSettlementPanel
        settlement={{
          ...settlement,
          status: "corrected",
          currency: "USDC",
          openAmountMicros: "1000000000000000000001",
          canRecordPayment: false,
          payments: [
            {
              ...settlement.payments[0]!,
              voidedAt: "2026-12-11T08:00:00.000Z",
            },
          ],
        }}
      />,
    );
    expect(view).toContain("1,000,000,000,000,000.000001 USDC");
    expect(view).toContain("Allocation reversed");
    expect(view).toContain("Open Finance invoice");
    expect(view).not.toContain("Record payment in Finance");
  });

  it("omits prior detail after the Finance grant is withdrawn", () => {
    shell.financeAccess = "none";
    const view = renderToStaticMarkup(
      <SalesInvoiceSettlementPanel settlement={settlement} />,
    );
    expect(view).toContain("Payment information unavailable");
    expect(view).not.toContain(invoiceId);
    expect(view).not.toContain("79.00");
    expect(view).not.toContain("Payment history");
  });
});
