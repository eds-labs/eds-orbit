// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceContext } from "@/components/workspace-context";
import type { Project } from "@/lib/api";
import { labels } from "@/lib/i18n";
import { CustomerReplacementList } from "@/platform/ui/customer-replacement-list";
import type {
  CustomerReplacement,
  CustomerReplacementContext,
  CustomerReplacementPreview,
} from "../../../../../packages/schemas/src/customer-return-replacement";
import { ReturnReplacementAction } from "./return-replacement";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  post,
}));

const caseId = "20000000-0000-4000-8000-000000000028";
const lineId = "20000000-0000-4000-8000-000000000029";
const dispositionLineId = "20000000-0000-4000-8000-000000000030";
const originalOrderId = "20000000-0000-4000-8000-000000000031";
const replacementOrderId = "20000000-0000-4000-8000-000000000032";
const path = `/projects/p/finance/returns/${caseId}/replacements`;
const returned: CustomerReplacementContext = {
  canApprove: true,
  canCombine: true,
  eligible: [
    {
      dispositionLineId,
      lineId,
      description: "Synthetic goods",
      unitCode: "pcs",
      inspectedQuantity: 2,
      availableQuantity: 1,
      inspectionResult: "defective",
      inspectedAt: "2026-12-11T12:00:00.000Z",
    },
  ],
  approvals: [],
};
const proposal = {
  dispositionLineId,
  quantity: 1,
  resolution: "replacement_only",
  reason: "Replace inspected unit",
} as const;
const preview: CustomerReplacementPreview = {
  ...proposal,
  approvalHash: "a".repeat(64),
  financialConflict: false,
  originalOrderId,
  originalOrderReference: "SO-ORIGINAL",
};
const receipt: CustomerReplacement = {
  id: "20000000-0000-4000-8000-000000000033",
  returnCaseId: caseId,
  returnReference: "RET-28",
  dispositionLineId,
  originalOrderId,
  originalOrderReference: "SO-ORIGINAL",
  originalOrderLineId: lineId,
  originalOrderRevision: 1,
  originalDeliveryId: "20000000-0000-4000-8000-000000000034",
  replacementOrderId,
  replacementOrderLineId: "20000000-0000-4000-8000-000000000035",
  quantity: 1,
  unitCode: "pcs",
  resolution: "replacement_only",
  approvedAt: "2026-12-12T12:00:00.000Z",
  reason: proposal.reason,
  fulfillment: null,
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
  );
}

function field(name: string) {
  return container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `dialog [name="${name}"]`,
  )!;
}

function fill(name: string, value: string) {
  const input = field(name);
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(input),
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function submit() {
  container
    .querySelector("dialog form")!
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

async function render(next: CustomerReplacementContext, onApproved = vi.fn()) {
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
        <ReturnReplacementAction
          replacement={next}
          caseId={caseId}
          reference="RET-28"
          path={path}
          onApproved={onApproved}
        />
      </WorkspaceContext.Provider>,
    ),
  );
}

describe("AP08.28 protected replacement approval", () => {
  it("uses the owner permission and requires explicit confirmation after preview", async () => {
    await render({ ...returned, canApprove: false });
    expect(button("Approve replacement")).toBeUndefined();
    await render(returned);
    await act(() => button("Approve replacement")?.click());
    await act(() => {
      fill("quantity", "2");
      fill("reason", proposal.reason);
      submit();
    });
    expect(post).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      "exceeds the available inspected quantity",
    );

    post.mockResolvedValueOnce(preview);
    await act(() => {
      fill("quantity", "1");
      submit();
    });
    expect(post.mock.calls[0]).toEqual([`${path}/preview`, proposal]);
    expect(button("Confirm replacement")).toBeDefined();
    await act(submit);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("retries the exact approved request after an uncertain booking", async () => {
    const onApproved = vi.fn();
    post
      .mockResolvedValueOnce(preview)
      .mockRejectedValueOnce(new Error("network interrupted"))
      .mockResolvedValueOnce(receipt);
    await render(returned, onApproved);
    await act(() => button("Approve replacement")?.click());
    await act(() => {
      fill("quantity", "1");
      fill("reason", proposal.reason);
      submit();
    });
    const checkbox = field("confirmed") as HTMLInputElement;
    await act(() => {
      checkbox.checked = true;
      submit();
    });
    expect(button("Retry the same replacement approval")).toBeDefined();
    expect(post.mock.calls[1]).toEqual([
      path,
      expect.objectContaining({
        ...proposal,
        requestId: expect.any(String),
        approvalHash: preview.approvalHash,
        confirmed: true,
      }),
    ]);
    await act(submit);
    expect(post.mock.calls[2]).toEqual(post.mock.calls[1]);
    expect(onApproved).toHaveBeenCalledOnce();
  });

  it("blocks confirmation of a conflicting resolution and retains edits", async () => {
    post.mockResolvedValueOnce({ ...preview, financialConflict: true });
    await render(returned);
    await act(() => button("Approve replacement")?.click());
    await act(() => {
      fill("quantity", "1");
      fill("reason", proposal.reason);
      submit();
    });
    expect(button("Confirm replacement")?.disabled).toBe(true);
    expect(container.textContent).toContain(
      "combined resolution needs explicit approval",
    );
    await act(() => button("Edit details")?.click());
    expect(field("quantity").value).toBe("1");
    expect(field("reason").value).toBe(proposal.reason);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("renders a shortage and linked order and delivery references without a booking action", async () => {
    const deliveryId = "20000000-0000-4000-8000-000000000036";
    await act(() =>
      root.render(
        <CustomerReplacementList
          approvals={[
            {
              ...receipt,
              fulfillment: {
                orderReference: "SO-REPLACEMENT",
                unitCode: "pcs",
                orderedQuantity: 1,
                reservedQuantity: 0,
                deliveredQuantity: 0,
                openQuantity: 1,
                shortageQuantity: 1,
                deliveries: [{ id: deliveryId, reference: "DEL-1" }],
              },
            },
          ]}
          locale="en"
          salesRecordHref="/sales/record"
          currentOrderId={originalOrderId}
        />,
      ),
    );
    expect(container.textContent).toContain("Stock shortage1 pcs");
    expect(container.querySelectorAll("button")).toHaveLength(0);
    expect(
      [...container.querySelectorAll("a")].map((link) =>
        link.getAttribute("href"),
      ),
    ).toEqual([
      `/sales/record?kind=order&id=${replacementOrderId}`,
      `/sales/record?kind=delivery&id=${deliveryId}`,
    ]);
  });
});
