// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceContext } from "@/components/workspace-context";
import type { Project } from "@/lib/api";
import { labels } from "@/lib/i18n";
import type {
  FinanceRefundActionReceipt,
  FinanceRefundContext,
  FinanceRefundIntent,
} from "../../../../../packages/schemas/src/finance-refunds";
import type { Account } from "./api";
import { FinanceRefundPanel } from "./refunds";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

const api = vi.hoisted(() => ({ post: vi.fn(), useResource: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));

const creditInvoiceId = "29000000-0000-4000-8000-000000000001";
const refundIntentId = "29000000-0000-4000-8000-000000000002";
const accountId = "29000000-0000-4000-8000-000000000003";
const paymentId = "29000000-0000-4000-8000-000000000004";
const occurredAt = "2026-12-12T10:00:00.000Z";
const path = `/projects/test/finance/invoices/${creditInvoiceId}/refunds`;
const amountMicros = "238000000";
const project = {
  id: "test",
  workspaceId: "test-org",
  name: "Synthetic company",
  timezone: "Europe/Berlin",
} as Project;
const accounts: Account[] = [
  {
    id: accountId,
    code: "1200",
    name: "Test bank",
    type: "asset",
    role: null,
    paymentAccount: true,
    currency: "EUR",
    externalCode: null,
    version: 1,
    archivedAt: null,
  },
];
const initial: FinanceRefundContext = {
  creditInvoiceId,
  currency: "EUR",
  openMicros: amountMicros,
  reservedMicros: "0",
  availableMicros: amountMicros,
  canManage: true,
  intents: [],
};

let current: FinanceRefundContext;
let root: Root;
let container: HTMLDivElement;
const refresh = vi.fn();
const onChanged = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.post.mockReset();
  api.useResource.mockReset();
  refresh.mockReset();
  onChanged.mockReset();
  current = initial;
  api.useResource.mockImplementation(() => ({
    data: current,
    path,
    loading: false,
    error: null,
    errorPath: null,
    refresh,
  }));
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(canWrite = true) {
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
          canEdit: canWrite,
          isOwner: canWrite,
          revision: 0,
          refresh: () => {},
          href: (href) => href,
        }}
      >
        <FinanceRefundPanel
          invoiceId={creditInvoiceId}
          reference="COR-29"
          canWrite={canWrite}
          accounts={accounts}
          baseCurrency="EUR"
          disabled={false}
          onChanged={onChanged}
        />
      </WorkspaceContext.Provider>,
    ),
  );
}

function button(name: string) {
  return [...container.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === name,
  )!;
}

function form() {
  return container.querySelector<HTMLFormElement>(
    '[data-testid="finance-refund-form"]',
  )!;
}

function fill(name: string, value: string) {
  const field = form().elements.namedItem(name) as HTMLInputElement;
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submit(confirmed = true) {
  await act(() => {
    const checkbox = form().elements.namedItem(
      "confirmed",
    ) as HTMLInputElement | null;
    if (checkbox) checkbox.checked = confirmed;
    form().dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
}

function update(
  status: FinanceRefundIntent["status"],
): FinanceRefundActionReceipt {
  const settled = status === "executed";
  const active = !settled && status !== "failed";
  current = {
    ...initial,
    openMicros: settled ? "0" : amountMicros,
    reservedMicros: active ? amountMicros : "0",
    availableMicros: active || settled ? "0" : amountMicros,
    intents: [
      {
        creditInvoiceId,
        id: refundIntentId,
        amountMicros,
        currency: "EUR",
        status,
        reason: "Synthetic correction",
        paymentId: settled ? paymentId : null,
        externalReference: settled ? "BANK-29" : null,
        createdAt: occurredAt,
        updatedAt: occurredAt,
        events: [],
      },
    ],
  };
  return {
    creditInvoiceId,
    refundIntentId,
    status,
    paymentId: settled ? paymentId : null,
    occurredAt,
  };
}

describe("Finance credit refunds", () => {
  it("uses explicit lifecycle actions and retries the same external confirmation after a lost response", async () => {
    await render();
    await act(() => button("Prepare refund").click());
    fill("reason", "Synthetic correction");
    api.post.mockImplementationOnce(async () => update("prepared"));
    await submit();
    expect(api.post).toHaveBeenLastCalledWith(path, {
      requestId: expect.any(String),
      amountMicros,
      reason: "Synthetic correction",
    });
    expect(container.textContent).toContain("Prepared");

    await act(() => button("Approve refund").click());
    await submit(false);
    expect(api.post).toHaveBeenCalledTimes(1);
    api.post.mockImplementationOnce(async () => update("approved"));
    await submit();
    expect(api.post).toHaveBeenLastCalledWith(
      `${path}/${refundIntentId}/approve`,
      {
        requestId: expect.any(String),
        confirmed: true,
      },
    );

    await act(() => button("Report unknown outcome").click());
    fill("reason", "Waiting for final proof");
    fill("evidenceReference", "CASE-29");
    api.post.mockImplementationOnce(async () => update("unknown"));
    await submit();
    expect(api.post).toHaveBeenLastCalledWith(
      `${path}/${refundIntentId}/outcome`,
      {
        requestId: expect.any(String),
        confirmed: true,
        outcome: "unknown",
        reason: "Waiting for final proof",
        evidenceReference: "CASE-29",
      },
    );
    expect(container.querySelector("[data-status=unknown]")).not.toBeNull();
    expect(button("Prepare refund")).toBeUndefined();

    await act(() => button("Confirm refund").click());
    fill("externalReference", "BANK-29");
    fill("accountId", accountId);
    fill("paidOn", "2026-12-12");
    api.post.mockRejectedValueOnce(new Error("Response lost"));
    await submit();
    expect(api.post).toHaveBeenLastCalledWith(
      `${path}/${refundIntentId}/outcome`,
      {
        requestId: expect.any(String),
        confirmed: true,
        outcome: "executed",
        externalReference: "BANK-29",
        accountId,
        paidOn: "2026-12-12",
      },
    );
    api.post.mockImplementationOnce(async () => update("executed"));
    await submit();
    expect(api.post.mock.calls[4]).toEqual(api.post.mock.calls[3]);
    expect(container.querySelector("[data-status=executed]")).not.toBeNull();
    expect(container.textContent).toContain("BANK-29");
    expect(form()).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it("requires evidence to close an unexecuted refund and shows the released credit", async () => {
    update("prepared");
    await render();
    await act(() => button("Report failed refund").click());
    fill("reason", "Bank confirmed cancellation");
    await submit();
    expect(api.post).not.toHaveBeenCalled();

    fill("evidenceReference", "CASE-NO-PAYOUT");
    api.post.mockImplementationOnce(async () => update("failed"));
    await submit();
    expect(api.post).toHaveBeenLastCalledWith(
      `${path}/${refundIntentId}/outcome`,
      {
        requestId: expect.any(String),
        confirmed: true,
        outcome: "failed",
        reason: "Bank confirmed cancellation",
        evidenceReference: "CASE-NO-PAYOUT",
      },
    );
    expect(container.querySelector("[data-status=failed]")).not.toBeNull();
    expect(button("Prepare refund")).toBeDefined();
  });

  it("defaults the execution date to the current project day across UTC midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T23:30:00Z"));
    try {
      update("approved");
      await render();
      await act(() => button("Confirm refund").click());
      const paidOn = form().elements.namedItem("paidOn") as HTMLInputElement;
      expect(paidOn.value).toBe("2026-12-13");
      expect(paidOn.max).toBe("2026-12-13");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows outcomes to a Finance reader without native mutation controls", async () => {
    update("unknown");
    await render(false);
    expect(container.querySelector("[data-status=unknown]")).not.toBeNull();
    expect(button("Confirm refund")).toBeUndefined();
    expect(button("Report failed refund")).toBeUndefined();
    expect(api.post).not.toHaveBeenCalled();
  });
});
