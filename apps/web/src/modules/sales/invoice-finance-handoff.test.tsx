// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InvoiceFinanceHandoff } from "./invoice-finance-handoff";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  useResource: (path: string | null) => ({
    path,
    loading: false,
    data: {
      items: path?.endsWith("/categories")
        ? [{ id: "income", name: "Revenue", kind: "income", accountId: "bank" }]
        : [{ id: "bank" }],
    },
  }),
}));

afterEach(() => vi.unstubAllGlobals());

describe("invoice Finance handoff labels", () => {
  it.each([
    {
      locale: "en",
      labels: [
        "Income category for Stock (line 2)",
        "Income category for Stock (line 4)",
        "Income category for Service",
      ],
    },
    {
      locale: "de",
      labels: [
        "Ertragskategorie für Stock (Position 2)",
        "Ertragskategorie für Stock (Position 4)",
        "Ertragskategorie für Service",
      ],
    },
  ] as const)(
    "distinguishes repeated descriptions by actual invoice position in $locale",
    async ({ locale, labels }) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      const container = document.body.appendChild(
        document.createElement("div"),
      );
      const root = createRoot(container);
      try {
        await act(() =>
          root.render(
            <InvoiceFinanceHandoff
              base="/projects/p/finance"
              invoiceId="invoice"
              reference="INV-TEST"
              categoryNeeds={[
                { id: "item1", description: "Stock" },
                { id: "item2", description: "Stock" },
                { id: "item3", description: "Service" },
              ]}
              invoiceLines={[
                { id: "alreadyCategorized", position: 1 },
                { id: "item1", position: 2 },
                { id: "alreadyCategorized2", position: 3 },
                { id: "item2", position: 4 },
                { id: "item3", position: 5 },
              ]}
              locale={locale}
              onPosted={() => {}}
            />,
          ),
        );
        await act(() => container.querySelector("button")?.click());
        const selects = [
          ...container.querySelectorAll<HTMLSelectElement>("dialog select"),
        ];
        expect(selects.map((select) => select.name)).toEqual([
          "item1",
          "item2",
          "item3",
        ]);
        expect(
          selects.map((select) => select.labels?.[0]?.firstChild?.textContent),
        ).toEqual(labels);
      } finally {
        await act(() => root.unmount());
        container.remove();
      }
    },
  );
});
