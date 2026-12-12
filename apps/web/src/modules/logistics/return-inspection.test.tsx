// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceContext } from "@/components/workspace-context";
import type { Project } from "@/lib/api";
import { labels } from "@/lib/i18n";
import type {
  LogisticsReturnDetail,
  LogisticsReturnDisposition,
  LogisticsReturnDispositionInput,
} from "../../../../../packages/schemas/src/logistics-return";
import { ReturnDispositionAction, ReturnInspection } from "./return-inspection";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  post,
}));

const id = "20000000-0000-4000-8000-000000000027";
const lineId = "20000000-0000-4000-8000-000000000028";
const receiptId = "20000000-0000-4000-8000-000000000029";
const arrivedAt = "2026-12-12T12:00:00.000Z";
const path = `/projects/p/finance/returns/${id}`;
const record: LogisticsReturnDetail = {
  id,
  originShipmentId: "20000000-0000-4000-8000-000000000030",
  shipmentId: "20000000-0000-4000-8000-000000000031",
  reference: "RET-27",
  shipmentReference: "SHIP-27",
  state: "received",
  mode: "position",
  createdAt: "2026-12-11T12:00:00.000Z",
  receivedAt: arrivedAt,
  reason: "Synthetic return",
  customerMessage: "",
  lines: [
    {
      lineId,
      description: "Synthetic goods",
      unitCode: "pcs",
      shippedQuantity: 6,
      requestedQuantity: 2,
      receivedQuantity: 2,
      reason: "Check condition on arrival",
      handling: "inspect",
    },
  ],
  receipts: [
    {
      id: receiptId,
      returnCaseId: id,
      receivedAt: arrivedAt,
      lines: [{ lineId, quantity: 2 }],
    },
  ],
  inspection: {
    canBook: true,
    lines: [
      {
        receiptId,
        lineId,
        quantity: 2,
        decidedQuantity: 0,
        availableQuantity: 2,
      },
    ],
    dispositions: [],
  },
};
const project = {
  id: "p",
  workspaceId: "w",
  timezone: "Europe/Berlin",
} as Project;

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

function button(name: string) {
  return [...container.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === name,
  )!;
}

function input(name: string, value: string) {
  const field = container.querySelector<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >(`[aria-label="${name}"]`)!;
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field),
    "value",
  )?.set;
  setter?.call(field, value);
  field.dispatchEvent(
    new Event(field instanceof HTMLSelectElement ? "change" : "input", {
      bubbles: true,
    }),
  );
}

function submit() {
  container
    .querySelector("dialog form")!
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

async function render(next: LogisticsReturnDetail, onBooked = vi.fn()) {
  await act(() =>
    root.render(
      <WorkspaceContext.Provider
        value={{
          project,
          identity: {
            user: { id: "u", name: "Synthetic", email: "u@example.invalid" },
            workspaces: [],
            projects: [project],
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
        <ReturnInspection record={next} />
        <ReturnDispositionAction
          record={next}
          path={path}
          onBooked={onBooked}
          refresh={() => {}}
        />
      </WorkspaceContext.Provider>,
    ),
  );
}

describe("native return inspection", () => {
  it("reviews a split decision, rejects an excessive total, and replays the same confirmed booking", async () => {
    const booked = vi.fn();
    post
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockImplementationOnce(
        async (_path, request: LogisticsReturnDispositionInput) =>
          ({
            id: "20000000-0000-4000-8000-000000000032",
            returnCaseId: id,
            decidedAt: arrivedAt,
            lines: request.lines,
          }) satisfies LogisticsReturnDisposition,
      );
    await render(record, booked);
    await act(() => button("Inspect and decide").click());
    await act(() => button("Add another decision").click());
    await act(() => {
      input("Inspection quantity 1", "2");
      input("Inspection result 1", "good");
      input("Disposition 1", "restock");
      input("Disposition reason 1", "Intact");
      input("Inspection quantity 2", "1");
      input("Inspection result 2", "defective");
      input("Disposition 2", "keep_blocked");
      input("Disposition reason 2", "Housing cracked");
    });
    await act(submit);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "exceed the outstanding amount",
    );
    expect(post).not.toHaveBeenCalled();

    await act(() => input("Inspection quantity 1", "1"));
    await act(submit);
    expect(container.textContent).toContain("Review booking");
    expect(post).not.toHaveBeenCalled();
    await act(submit);
    expect(post).not.toHaveBeenCalled();
    await act(() =>
      container.querySelector<HTMLInputElement>('[name="confirmed"]')!.click(),
    );
    await act(submit);
    expect(post).toHaveBeenCalledExactlyOnceWith(path + "/dispositions", {
      requestId: expect.any(String),
      confirmed: true,
      lines: [
        {
          receiptId,
          lineId,
          quantity: 1,
          result: "good",
          decision: "restock",
          reason: "Intact",
        },
        {
          receiptId,
          lineId,
          quantity: 1,
          result: "defective",
          decision: "keep_blocked",
          reason: "Housing cracked",
        },
      ],
    });
    expect(booked).not.toHaveBeenCalled();
    await act(submit);
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    expect(booked).toHaveBeenCalledOnce();
  });

  it("keeps historical receipts and current inspection records readable without booking access", async () => {
    const current = {
      ...record,
      inspection: { ...record.inspection!, canBook: false },
    };
    await render(current);
    expect(container.textContent).toContain("Synthetic goods · 2 pcs");
    expect(button("Inspect and decide")).toBeUndefined();
    await render({ ...record, inspection: undefined });
    expect(container.textContent).toContain(
      "historical receipt remains available",
    );
    expect(button("Inspect and decide")).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
  });
});
