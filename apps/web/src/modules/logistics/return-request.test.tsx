// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceContext } from "@/components/workspace-context";
import type { Project } from "@/lib/api";
import { labels } from "@/lib/i18n";
import type {
  LogisticsReturnContext,
  LogisticsReturnDetail,
} from "../../../../../packages/schemas/src/logistics-return";
import { ReturnRequestAction } from "./return-request";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  post,
  useResource: (path: string | null) => ({
    path,
    data: path ? context : null,
    loading: false,
    error: null,
    errorPath: null,
    refresh: () => {},
  }),
}));

const shipmentId = "20000000-0000-4000-8000-000000000026";
const lineId = "20000000-0000-4000-8000-000000000027";
const context: LogisticsReturnContext = {
  originShipmentId: shipmentId,
  shipmentReference: "SHIP-26",
  lines: [
    {
      lineId,
      description: "Synthetic goods",
      unitCode: "pcs",
      shippedQuantity: 6,
      claimedQuantity: 2,
      availableQuantity: 4,
    },
  ],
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

describe("native shipment return request", () => {
  it("keeps the original line and exact request when the result is uncertain", async () => {
    const onCreated = vi.fn();
    post
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockImplementationOnce(
        async (_path, request) =>
          ({
            id: "20000000-0000-4000-8000-000000000028",
            originShipmentId: shipmentId,
            shipmentId: "20000000-0000-4000-8000-000000000029",
            reference: request.externalKey,
            shipmentReference: context.shipmentReference,
            state: "requested",
            mode: "position",
            createdAt: "2026-12-10T12:00:00.000Z",
            receivedAt: null,
            reason: request.reason,
            customerMessage: request.customerMessage,
            lines: [
              {
                lineId,
                description: "Synthetic goods",
                unitCode: "pcs",
                shippedQuantity: 6,
                requestedQuantity: 1,
                receivedQuantity: 0,
                reason: "Wrong size",
                handling: "replacement_requested",
              },
            ],
            receipts: [],
          }) satisfies LogisticsReturnDetail,
      );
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
          <ReturnRequestAction
            shipmentId={shipmentId}
            reference={context.shipmentReference}
            carriers={[]}
            onCreated={onCreated}
          />
        </WorkspaceContext.Provider>,
      ),
    );
    await act(() => button("Create return").click());

    const form = container.querySelector<HTMLFormElement>("dialog form")!;
    expect(
      form.querySelector('[data-testid="logistics-return-available"]')
        ?.textContent,
    ).toContain("4 pcs");
    await act(() => {
      for (const [name, value] of Object.entries({
        reason: "Customer request",
        customerMessage: "Return selected goods",
        [`quantity-${lineId}`]: "1",
        [`reason-${lineId}`]: "Wrong size",
        [`handling-${lineId}`]: "replacement_requested",
      })) {
        const input = form.elements.namedItem(name) as
          HTMLInputElement | HTMLSelectElement;
        input.value = value;
      }
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]).toEqual([
      "/projects/p/finance/returns",
      expect.objectContaining({
        originShipmentId: shipmentId,
        lines: [
          {
            lineId,
            quantity: 1,
            reason: "Wrong size",
            handling: "replacement_requested",
          },
        ],
      }),
    ]);
    expect(onCreated).not.toHaveBeenCalled();
    await act(() =>
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        state: "requested",
        receivedAt: null,
        receipts: [],
      }),
    );
  });
});
