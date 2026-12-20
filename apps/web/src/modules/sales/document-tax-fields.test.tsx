// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesTaxContext } from "../../../../../packages/schemas/src/sales-tax";
import { DocumentTaxFields } from "./document-tax-fields";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api,
}));
vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules() {},
}));

const id = "a0000000-0000-4000-8000-000000000001";
const reference = { customerId: id };
const apply = vi.fn();

function TaxEditor({ initial }: { initial: SalesTaxContext | null }) {
  const [value, setValue] = useState(initial);
  return (
    <DocumentTaxFields
      base="/projects/p/finance/sales"
      value={value}
      suggestedCountry="AT"
      destination={{ kind: "delivery", country: "AT" }}
      reference={reference}
      lines={[{ id, articleId: id, taxBasisPoints: 1900 }]}
      L={(_de, en) => en}
      onChange={setValue}
      onApply={apply}
    />
  );
}

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.mockReset();
  apply.mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Sales VAT editor", () => {
  it("uses the shipping country as an editable suggestion and applies the server-owned line rate", async () => {
    const taxEvidence = {
      treatment: "taxable",
      countryCode: "AT",
      basisPoints: 2000,
      status: "resolved",
    };
    api.mockResolvedValueOnce({
      lines: [{ id, taxBasisPoints: 2000, taxEvidence }],
    });
    await act(() => root.render(<TaxEditor initial={null} />));
    const mode = container.querySelector("select")!;
    expect(mode.value).toBe("manual");
    await act(() => {
      mode.value = "taxable";
      mode.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const country = container.querySelector<HTMLSelectElement>(
      'select[id$="-country"]',
    )!;
    expect(country.selectedOptions[0]?.textContent).toBe("Austria (AT)");
    await act(() => container.querySelector("button")?.click());
    expect(api.mock.calls[0]?.[0]).toBe(
      "/projects/p/finance/sales/tax-preview",
    );
    expect(JSON.parse(api.mock.calls[0]?.[1].body)).toMatchObject({
      reference,
      taxContext: { countryCode: "AT", treatment: "taxable" },
      lines: [{ id, articleId: id, taxBasisPoints: 1900 }],
    });
    expect(apply).toHaveBeenCalledWith([
      { id, taxBasisPoints: 2000, taxEvidence },
    ]);
  });

  it("requires an explicit dispatch country for exempt tax", async () => {
    await act(() =>
      root.render(
        <TaxEditor
          initial={{
            countryCode: "AT",
            on: "2026-12-20",
            treatment: "intra_community",
          }}
        />,
      ),
    );
    const applyButton = container.querySelector("button")!;
    expect(applyButton.disabled).toBe(true);
    expect(container.textContent).toContain(
      "A tax-exempt invoice requires verified evidence.",
    );
    const dispatch = container.querySelector<HTMLSelectElement>(
      'select[id$="-dispatch"]',
    )!;
    await act(() => {
      dispatch.value = "FR";
      dispatch.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(applyButton.disabled).toBe(false);
    api.mockResolvedValueOnce({ lines: [] });
    await act(() => applyButton.click());
    expect(JSON.parse(api.mock.calls[0]?.[1].body)).toMatchObject({
      taxContext: {
        countryCode: "AT",
        treatment: "intra_community",
        dispatchCountry: "FR",
      },
    });
  });
});
