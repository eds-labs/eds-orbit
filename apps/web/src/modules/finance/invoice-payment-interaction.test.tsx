// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceContext } from "@/components/workspace-context";
import { labels } from "@/lib/i18n";
import type { Project } from "@/lib/api";
import {
  ShellContext,
  type ShellContextValue,
} from "@/platform/shell/shell-context";
import type { InvoiceDetail } from "./api";
import { FinanceInvoices } from "./invoices";

// This DOM test drives the client against transport fixtures, without the API bootstrap.
vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

const router = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/p/test/finance/invoices",
  useSearchParams: () => new URLSearchParams("invoice=invoice-1"),
}));

const project = {
  id: "test",
  workspaceId: "test-org",
  name: "Synthetic project",
  timezone: "Europe/Berlin",
  role: "owner",
} as Project;
const shell = {
  modules: [],
  hrefOf: (key: string) => `/p/test/${key}`,
} as unknown as ShellContextValue;

const invoice: InvoiceDetail = {
  id: "invoice-1",
  kind: "invoice",
  direction: "receivable",
  counterpartyId: null,
  creditsInvoiceId: null,
  number: "INV-1",
  issueDate: "2026-09-01",
  dueDate: "2026-09-30",
  currency: "EUR",
  netMicros: "100000000",
  taxMicros: "19000000",
  totalMicros: "119000000",
  status: "open",
  displayStatus: "open",
  openAmountMicros: "119000000",
  documentId: null,
  version: 1,
  lines: [],
  allocations: [],
};
const nextInvoice: InvoiceDetail = {
  ...invoice,
  id: "invoice-2",
  number: "INV-2",
};
const partial: InvoiceDetail = {
  ...invoice,
  status: "partially_paid",
  displayStatus: "partially_paid",
  openAmountMicros: "79000000",
  allocations: [
    {
      id: "allocation-1",
      paymentId: "payment-1",
      amountMicros: "40000000",
      baseMicros: "40000000",
      voidedAt: null,
    },
  ],
};

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  router.replace.mockClear();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function readResponses(payment: Promise<Response>) {
  const refreshedList = Promise.withResolvers<Response>();
  const refreshedDetail = Promise.withResolvers<Response>();
  let listRequests = 0;
  let detailRequests = 0;
  const fetchMock = vi.fn(async (path: string) => {
    if (path.endsWith("/payments")) return payment;
    if (path.endsWith("/invoices/invoice-1")) {
      return ++detailRequests === 1
        ? Response.json(invoice)
        : refreshedDetail.promise;
    }
    if (path.includes("/invoices?")) {
      return ++listRequests === 1
        ? Response.json({ items: [invoice, nextInvoice] })
        : refreshedList.promise;
    }
    if (path.includes("/accounts?")) {
      return Response.json({
        items: [
          { id: "bank", code: "1200", name: "Bank", paymentAccount: true },
        ],
      });
    }
    if (path.endsWith("/settings"))
      return Response.json({ settings: { baseCurrency: "EUR" }, version: 1 });
    return Response.json({ items: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, refreshedList, refreshedDetail };
}

async function startPayment() {
  await act(() => {
    root.render(
      <ShellContext.Provider value={shell}>
        <WorkspaceContext.Provider
          value={{
            project,
            identity: {
              user: {
                id: "user",
                name: "Bookkeeper",
                email: "bookkeeper@example.invalid",
              },
              projects: [project],
              workspaces: [],
            },
            locale: "en",
            t: (key) => labels.en[key],
            canEdit: true,
            isOwner: true,
            revision: 0,
            refresh: () => {},
            href: (path) => path,
          }}
        >
          <FinanceInvoices />
        </WorkspaceContext.Provider>
      </ShellContext.Provider>,
    );
  });
  await act(() => button("Record payment", detail()).click());
  await act(() => {
    const account = container.querySelector<HTMLSelectElement>(
      "#finance-payment-account",
    )!;
    account.value = "bank";
    account.dispatchEvent(new Event("change", { bubbles: true }));
  });
  return container.querySelector<HTMLFormElement>("form.finance-booking")!;
}

function button(name: string, scope: ParentNode = container) {
  const found = [...scope.querySelectorAll("button")].find(
    (node) =>
      (node.getAttribute("aria-label") ?? node.textContent?.trim()) === name,
  );
  expect(found, name).toBeDefined();
  return found!;
}

function detail() {
  return container.querySelector<HTMLElement>(
    '[data-testid="finance-invoice-detail"]',
  )!;
}

function submit(form: HTMLFormElement) {
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

describe("Finance invoice payment submission", () => {
  it("locks both payment entry points and refreshes the list and the selected balance before reopening", async () => {
    const post = Promise.withResolvers<Response>();
    const { fetchMock, refreshedList, refreshedDetail } = readResponses(
      post.promise,
    );
    const form = await startPayment();
    await act(() => {
      submit(form);
      submit(form);
    });

    expect(
      fetchMock.mock.calls.filter(([path]) => path.endsWith("/payments")),
    ).toHaveLength(1);
    expect(form.getAttribute("aria-busy")).toBe("true");
    expect(button("Cancel", form).disabled).toBe(true);
    expect(button("Close", detail()).disabled).toBe(true);
    expect(
      button("Back to the list", detail()).closest("fieldset")?.disabled,
    ).toBe(true);
    expect(button("INV-2").disabled).toBe(true);
    expect(
      button("Record payment", container.querySelector(".finance-queue")!)
        .disabled,
    ).toBe(true);

    await act(() => {
      button("Cancel", form).click();
      button("Close", detail()).click();
      button("INV-2").click();
    });
    expect(router.replace).not.toHaveBeenCalled();
    expect(container.querySelector("form.finance-booking")).toBe(form);

    await act(() => post.resolve(Response.json({})));
    expect(container.querySelector("form.finance-booking")).toBeNull();
    expect(
      fetchMock.mock.calls.filter(([path]) => path.includes("/invoices?")),
    ).toHaveLength(2);
    expect(
      fetchMock.mock.calls.filter(([path]) =>
        path.endsWith("/invoices/invoice-1"),
      ),
    ).toHaveLength(2);

    await act(() => refreshedDetail.resolve(Response.json(partial)));
    expect(button("Record payment", detail()).disabled).toBe(true);
    await act(() =>
      refreshedList.resolve(Response.json({ items: [partial, nextInvoice] })),
    );
    expect(container.textContent).toContain("Payment recorded.");
    expect(detail().textContent).toContain("€79.00");
    await act(() => button("Record payment", detail()).click());
    expect(
      container.querySelector<HTMLInputElement>("#finance-payment-amount")
        ?.value,
    ).toBe("79.00");
  });

  it("restores cancellation and preserves the current form after a rejected payment", async () => {
    const post = Promise.withResolvers<Response>();
    const { fetchMock } = readResponses(post.promise);
    const form = await startPayment();
    await act(() => submit(form));
    await act(() =>
      post.resolve(
        Response.json(
          { error: { code: "PAYMENT_NOT_RECORDED" } },
          { status: 409 },
        ),
      ),
    );

    expect(form.textContent).toContain("PAYMENT NOT RECORDED");
    expect(form.getAttribute("aria-busy")).toBe("false");
    expect(form.querySelector<HTMLSelectElement>("select")?.value).toBe("bank");
    expect(button("Cancel", form).disabled).toBe(false);
    expect(button("Close", detail()).disabled).toBe(false);
    await act(() => button("Cancel", form).click());
    expect(container.querySelector("form.finance-booking")).toBeNull();
    expect(
      fetchMock.mock.calls.filter(([path]) =>
        path.endsWith("/invoices/invoice-1"),
      ),
    ).toHaveLength(1);
  });
});
