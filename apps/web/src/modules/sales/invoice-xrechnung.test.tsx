// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesXRechnungArtifact } from "../../../../../packages/schemas/src/sales-xrechnung";
import { SalesXRechnungAction } from "./invoice-xrechnung";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

vi.mock("@/components/workspace-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/workspace-context")>()),
  useWorkspace: () => ({ locale: "en" }),
}));

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  post,
}));

const documentId = "20000000-0000-4000-8000-000000000025";
const path = `/projects/p/finance/sales/invoices/${documentId}/xrechnung`;
const actionPath = `${path}/invoice/${documentId}`;
const unvalidated: SalesXRechnungArtifact = {
  kind: "invoice",
  documentId,
  status: "not_exported",
  issues: [],
};

function NativeAction({
  write,
  initial,
}: {
  write: boolean;
  initial: SalesXRechnungArtifact;
}) {
  const [artifact, setArtifact] = useState(initial);
  return (
    <SalesXRechnungAction
      path={path}
      profile="XRechnung UBL 3.0.2"
      artifact={artifact}
      reference="INV-25"
      write={write}
      onExported={setArtifact}
      refresh={() => {}}
    />
  );
}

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

const control = (id: string) =>
  container.querySelector<HTMLElement>(`[data-testid="${id}"]`);

async function open(write: boolean, initial = unvalidated) {
  await act(() =>
    root.render(<NativeAction write={write} initial={initial} />),
  );
  await act(() => control("sales-xrechnung-open-invoice")?.click());
}

describe("native XRechnung action", () => {
  it("retries the same resource after a lost response and links to the stored XML", async () => {
    post
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce({
        ...unvalidated,
        status: "valid",
        sha256: "a".repeat(64),
      });
    await open(true);
    await act(() => control("sales-xrechnung-export")?.click());
    expect(container.querySelector("dialog")?.textContent).toContain(
      "Retry validation to retrieve the stored result.",
    );
    expect(control("sales-xrechnung-xml")).toBeNull();

    await act(() => control("sales-xrechnung-export")?.click());
    expect(post.mock.calls).toEqual([
      [actionPath, {}],
      [actionPath, {}],
    ]);
    expect(
      control("sales-xrechnung-document-status")?.dataset.xrechnungStatus,
    ).toBe("valid");
    expect(control("sales-xrechnung-xml")?.getAttribute("href")).toBe(
      `/api${actionPath}/xml`,
    );
  });

  it("shows a stable validation finding to readers without granting export or exposing invalid XML", async () => {
    await open(false, {
      ...unvalidated,
      status: "invalid",
      sha256: "b".repeat(64),
      issues: [
        {
          code: "BR-CO-16",
          severity: "error",
          message: "Invalid payable amount",
        },
      ],
    });
    expect(control("sales-xrechnung-export")).toBeNull();
    expect(control("sales-xrechnung-xml")).toBeNull();
    expect(
      container.querySelector('[data-rule-code="BR-CO-16"]')?.textContent,
    ).toContain("Invalid payable amount");
    expect(post).not.toHaveBeenCalled();
  });
});
