// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesInvoiceIssueOptions } from "../../../../../packages/schemas/src/sales-invoice-issue";
import { InvoiceIssueDialog } from "./invoice-issue";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

vi.mock("@/components/workspace-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/workspace-context")>()),
  useWorkspace: () => ({
    locale: "en",
    project: { timezone: "Europe/Berlin" },
  }),
}));

const draftId = "20000000-0000-4000-8000-000000000025";
const deliveryId = "20000000-0000-4000-8000-000000000026";
const issuerId = "20000000-0000-4000-8000-000000000027";
const otherIssuerId = "20000000-0000-4000-8000-000000000028";
const base = "/projects/synthetic/finance/sales";
const path = `${base}/invoice-drafts/${draftId}`;

const options: SalesInvoiceIssueOptions = {
  issueDate: "2026-12-20",
  dueDate: null,
  issuers: [
    {
      id: issuerId,
      name: "Synthetic issuer",
      releasedAt: "2026-12-01T10:00:00Z",
    },
    {
      id: otherIssuerId,
      name: "Another issuer",
      releasedAt: "2026-12-01T11:00:00Z",
    },
  ],
  crossBorder: {
    treatment: "intra_community",
    mayRecordEvidence: true,
    onlineVatCheck: true,
    deliveries: [
      {
        id: deliveryId,
        reference: "Synthetic delivery",
        deliveredOn: "2026-12-12",
        invoiceBy: "2027-01-15",
        transportConfirmed: false,
        vatStatus: "missing",
      },
    ],
  },
};

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const button = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  )!;
const input = (selector: string) =>
  container.querySelector<HTMLInputElement>(selector)!;

async function renderDialog() {
  await act(() =>
    root.render(
      <InvoiceIssueDialog
        path={path}
        draftId={draftId}
        version={1}
        attempt={null}
        onAttempt={vi.fn()}
        onBusy={vi.fn()}
        onClose={vi.fn()}
        onReload={vi.fn()}
        onIssued={vi.fn()}
      />,
    ),
  );
}

function typeReference(value: string) {
  const field = input("input[id$='-reference']");
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function chooseFile(name: string) {
  const field = input("input[type='file']");
  Object.defineProperty(field, "files", {
    configurable: true,
    value: [new File(["%PDF-1.7"], name, { type: "application/pdf" })],
  });
  field.dispatchEvent(new Event("change", { bubbles: true }));
  return field;
}

describe("VAT exemption evidence in the invoice issue dialog", () => {
  it("keeps the active form and PDF selected while refreshing a VIES result for a past delivery", async () => {
    const refresh = Promise.withResolvers<Response>();
    let reads = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === `/api${path}/issue-options`)
        return ++reads === 1 ? Response.json(options) : refresh.promise;
      if (url === `/api${base}/deliveries/${deliveryId}/vies-check`) {
        expect(JSON.parse(String(init?.body))).toEqual({
          issuerReleaseId: otherIssuerId,
        });
        // The online service returned a positive current result. The separate
        // delivery status stays pending because it was shipped on another day.
        return Response.json({ status: "valid" });
      }
      throw new Error("Unexpected request");
    });
    vi.stubGlobal("fetch", fetchMock);

    await renderDialog();
    const issuer = container.querySelector<HTMLSelectElement>(
      "select[name='issuerReleaseId']",
    )!;
    const issueDate = input("input[name='issueDate']");
    const dueDate = input("input[name='dueDate']");
    issuer.value = otherIssuerId;
    issueDate.value = "2026-12-24";
    dueDate.value = "2027-01-24";
    await act(() => typeReference("Synthetic reference"));
    let file!: HTMLInputElement;
    await act(() => {
      file = chooseFile("transport.pdf");
    });

    await act(() => button("Check VAT ID with VIES").click());
    expect(button("Preview issuance").disabled).toBe(true);
    expect(input("input[name='issueDate']")).toBe(issueDate);
    expect(input("input[type='file']")).toBe(file);

    await act(() => refresh.resolve(Response.json(options)));

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(issuer.value).toBe(otherIssuerId);
    expect(input("input[name='issueDate']").value).toBe("2026-12-24");
    expect(input("input[name='dueDate']").value).toBe("2027-01-24");
    expect(input("input[id$='-reference']").value).toBe("Synthetic reference");
    expect(input("input[type='file']").files?.[0]?.name).toBe("transport.pdf");
    expect(container.textContent).toContain(
      "The official check was positive on the check date.",
    );
    expect(container.textContent).toContain(
      "For a different delivery date, provide dated official evidence.",
    );
    expect(container.textContent).toContain("VAT ID evidence pending");
    await act(() => button("Preview issuance").click());
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("requires a fresh confirmation after either the file or its reference changes", async () => {
    const fetchMock = vi.fn(async () => Response.json(options));
    vi.stubGlobal("fetch", fetchMock);
    await renderDialog();
    await act(() => typeReference("First transport reference"));
    await act(() => {
      chooseFile("first.pdf");
    });
    const checkbox = input("input[type='checkbox']");
    await act(() => checkbox.click());
    expect(button("Save evidence").disabled).toBe(false);

    await act(() => {
      chooseFile("replacement.pdf");
    });
    expect(checkbox.checked).toBe(false);
    expect(button("Save evidence").disabled).toBe(true);

    await act(() => checkbox.click());
    expect(button("Save evidence").disabled).toBe(false);
    await act(() => typeReference("Replacement transport reference"));
    expect(checkbox.checked).toBe(false);
    expect(button("Save evidence").disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
