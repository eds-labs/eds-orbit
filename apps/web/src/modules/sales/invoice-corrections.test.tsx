// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceContext } from "@/components/workspace-context";
import type { Project } from "@/lib/api";
import { labels } from "@/lib/i18n";
import {
  ShellContext,
  type ShellContextValue,
} from "@/platform/shell/shell-context";
import type {
  SalesInvoiceCorrection,
  SalesInvoiceCorrectionContext,
  SalesInvoiceCorrectionPreview,
} from "../../../../../packages/schemas/src/sales-invoice-correction";
import {
  InvoiceCorrectionAction,
  InvoiceCorrectionsPanel,
} from "./invoice-corrections";
import { InvoiceRefundsPanel } from "./invoice-refunds";
import { SalesWorkProvider } from "./work-tabs";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  post,
}));

const originalInvoiceId = "20000000-0000-4000-8000-000000000025";
const positionId = "20000000-0000-4000-8000-000000000026";
const context: SalesInvoiceCorrectionContext = {
  originalInvoiceId,
  issueDate: "2026-12-01",
  currency: "EUR",
  canBook: true,
  lines: [
    {
      positionId,
      description: "Consulting",
      unitCode: "h",
      availableQuantity: "2",
      availableNetMicros: "1000000000",
    },
  ],
  corrections: [],
};
const correctionAmounts = {
  kind: "value" as const,
  issueDate: "2026-12-12",
  currency: "EUR",
  lines: [
    {
      positionId,
      description: "Consulting",
      netMicros: "200000000",
      taxMicros: "38000000",
    },
  ],
  netMicros: "200000000",
  taxMicros: "38000000",
  totalMicros: "238000000",
};
const preview: SalesInvoiceCorrectionPreview = {
  ...correctionAmounts,
  approvalHash: "a".repeat(64),
};
const correction: SalesInvoiceCorrection = {
  ...correctionAmounts,
  id: "20000000-0000-4000-8000-000000000027",
  originalInvoiceId,
  number: "COR-25",
  reason: "Agreed price adjustment",
  taxTreatment: "original_tax",
  createdAt: "2026-12-12T10:00:00.000Z",
  appliedCreditInvoiceId: null,
  appliedAmountMicros: "0",
  customerCreditInvoiceId: "20000000-0000-4000-8000-000000000028",
  customerCreditAmountMicros: "238000000",
};

const project = {
  id: "p",
  workspaceId: "w",
  name: "Synthetic company",
  timezone: "Europe/Berlin",
} as Project;
const shell = {
  hrefOf: (key: string) => `/p/p/${key}`,
} as ShellContextValue;
const path = `/projects/p/finance/sales/invoices/${originalInvoiceId}/corrections`;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  post.mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(children: ReactNode) {
  await act(() =>
    root.render(
      <WorkspaceContext.Provider
        value={{
          project,
          identity: {
            user: { id: "u", name: "Synthetic", email: "u@example.invalid" },
            projects: [project],
            workspaces: [],
          },
          locale: "en",
          t: (key) => labels.en[key],
          canEdit: true,
          isOwner: true,
          revision: 0,
          refresh: () => {},
          href: (href) => href,
        }}
      >
        <ShellContext.Provider value={shell}>
          <SalesWorkProvider>{children}</SalesWorkProvider>
        </ShellContext.Provider>
      </WorkspaceContext.Provider>,
    ),
  );
}

function button(name: string) {
  return [...container.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === name,
  )!;
}

function typeValue(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Sales invoice correction", () => {
  it("reviews an exact amount and replays the same explicit booking after a lost response", async () => {
    post
      .mockResolvedValueOnce(preview)
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce(correction);
    const onBooked = vi.fn();
    const action = (current: SalesInvoiceCorrectionContext, key?: string) => (
      <InvoiceCorrectionAction
        key={key}
        context={current}
        reference="INV-25"
        path={path}
        onBooked={onBooked}
      />
    );
    await render(action(context));

    await act(() => button("Correct invoice").click());
    await act(() => {
      typeValue('input[type="date"]', preview.issueDate);
      typeValue('input[maxlength="500"]', correction.reason);
      typeValue('[aria-label="Net correction amount: Consulting"]', "200,00");
    });
    const form = container.querySelector("dialog form")!;
    await act(() =>
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ),
    );

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      `${path}/preview`,
      expect.objectContaining({
        taxTreatment: "original_tax",
        lines: [{ positionId, netAmount: "200.00" }],
      }),
    );
    expect(
      container.querySelector(
        '[data-testid="sales-invoice-correction-preview"]',
      )?.textContent,
    ).toContain("238.00 EUR");
    expect(onBooked).not.toHaveBeenCalled();

    await act(() => button("Book correction").click());
    expect(container.textContent).toContain(
      "The booking could not be confirmed",
    );
    await render(action({ ...context, lines: [] }, "fresh-context"));
    await act(() => button("Correct invoice").click());
    await act(() => button("Retry the same booking").click());
    expect(post.mock.calls[2]).toEqual(post.mock.calls[1]);
    expect(post.mock.calls[2]?.[1]).toMatchObject({
      confirmed: true,
      approvalHash: preview.approvalHash,
      requestId: expect.any(String),
    });
    expect(onBooked).toHaveBeenCalledWith(correction);
    expect(container.querySelector("dialog")).toBeNull();
  });

  it("shows a Finance credit link without exposing a booking button to a read-only actor", async () => {
    const readOnly = { ...context, canBook: false, corrections: [correction] };
    await render(
      <>
        <InvoiceCorrectionAction
          context={readOnly}
          reference="INV-25"
          path={path}
          onBooked={() => {}}
        />
        <InvoiceCorrectionsPanel context={readOnly} reference="INV-25" />
      </>,
    );
    expect(button("Correct invoice")).toBeUndefined();
    const credit = container.querySelector(
      '[data-testid="sales-invoice-customer-credit"]',
    );
    expect(credit?.textContent).toContain("238.00 EUR");
    expect(credit?.querySelector("a")?.getAttribute("href")).toBe(
      `/p/p/finance.invoices?invoice=${correction.customerCreditInvoiceId}`,
    );
    expect(post).not.toHaveBeenCalled();
  });
  it("projects authorized refund progress separately from the booked credit", async () => {
    await render(
      <InvoiceRefundsPanel
        context={{
          ...context,
          corrections: [
            {
              ...correction,
              refunds: {
                refundableAmountMicros: "0",
                intents: [
                  {
                    id: "29000000-0000-4000-8000-000000000029",
                    status: "unknown",
                    currency: "EUR",
                    amountMicros: "238000000",
                    createdAt: "2026-12-12T10:00:00.000Z",
                  },
                ],
              },
            },
          ],
        }}
      />,
    );
    const panel = container.querySelector(
      '[data-testid="sales-invoice-refunds"]',
    );
    expect(panel?.textContent).toContain("Outcome unknown");
    expect(panel?.textContent).toContain("238.00 EUR");
    expect(panel?.textContent).toContain("Refundable credit");
    expect(panel?.querySelector("button")).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });
});
