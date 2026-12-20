// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import type { SupplierSource } from "../../../../../packages/schemas/src/purchasing";
import {
  ArticleSupplierPrices,
  ArticleSupplierSourceForm,
} from "./article-purchase-editor";
import { ArticleSources } from "./article-sources";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));
const { api, post } = vi.hoisted(() => ({ api: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api,
  post,
  useResource: (path: string | null) => ({
    data: path?.includes("/partner-choices")
      ? {
          items: [
            {
              id: supplierId,
              name: "Synthetic supplier",
              exactMatch: true,
              profile: { id: supplierId, number: 23, active: true },
            },
          ],
        }
      : path?.includes("/suppliers?")
        ? page([{ ...supplier, number: 23 }])
        : null,
    error: null,
    path,
    refresh: vi.fn(),
  }),
}));

const projectId = "10000000-0000-4000-8000-000000000001";
const articleId = "10000000-0000-4000-8000-000000000002";
const supplierId = "10000000-0000-4000-8000-000000000003";
const sourceId = "10000000-0000-4000-8000-000000000004";
const priceId = "10000000-0000-4000-8000-000000000005";
const base = `/projects/${projectId}/purchasing`;
const path = `${base}/suppliers/${supplierId}/sources/${sourceId}`;
const supplier = { id: supplierId, name: "Synthetic supplier" };
const article = {
  id: articleId,
  sku: "A1",
  name: "Article",
  baseUnitCode: "piece",
};
const piece = {
  unitCode: "piece",
  baseUnitCode: "piece",
  numerator: "1",
  denominator: "1",
};
const source: SupplierSource = {
  id: sourceId,
  article,
  supplierId,
  supplierSku: "SUPPLIER-SKU",
  supplierLabel: null,
  active: true,
  preferred: false,
  productUrl: null,
  leadTimeDays: null,
  version: 2,
};
const price = {
  ...piece,
  id: priceId,
  sourceVersion: 2,
  validFrom: "2026-01-02",
  net: "12.754321",
  currency: "EUR",
  conditions: {
    minOrderQuantity: "4.000000",
    tiers: [{ minQuantity: "10.000000", net: "10.750000" }],
  },
};
const page = (items: unknown[]) => ({
  items,
  page: 1,
  pageSize: 10,
  total: items.length,
});

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.mockReset();
  post.mockReset();
  api.mockImplementation(async (url: string) => {
    if (url.endsWith("/price-options"))
      return {
        defaultPurchaseCurrency: "EUR",
        currencies: ["EUR"],
        units: [piece],
      };
    if (url.startsWith(path + "/prices?"))
      return { ...page([price]), sourceVersion: source.version };
    if (url.startsWith(`${base}/articles/${articleId}/sources?`))
      return {
        ...page([
          { ...source, supplierName: supplier.name, supplierActive: true },
        ]),
        preferredSourceId: null,
      };
    throw new Error(`Unexpected request ${url}`);
  });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function field(label: string) {
  const match = [...document.querySelectorAll("label")].find(
    (item) => item.textContent?.trim() === label,
  );
  const input = match?.querySelector("input");
  if (!input) throw new Error(`Missing field ${label}`);
  return input;
}

async function change(label: string, value: string) {
  await act(() => {
    const input = field(label);
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(() => {
    document
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

it("retries a combined preferred source and purchase price with the same publication request", async () => {
  const onCreated = vi.fn();
  const onDraftStateChange = vi.fn();
  post
    .mockRejectedValueOnce(new ApiError("UNAVAILABLE", 503))
    .mockResolvedValueOnce(source);
  await act(() =>
    root.render(
      <ArticleSupplierSourceForm
        {...{ base, articleId, supplier, onCreated, onDraftStateChange }}
        canPublishPrice
        canWrite
        locale="en"
        preferredSourceId={null}
        onClose={() => {}}
        onExistingSource={() => {}}
      />,
    ),
  );
  await change("Supplier item number", "SUPPLIER-SKU");
  await act(() => field("Net price").focus());
  await act(() => field("Net price").focus());
  await change("Net price", "12,75");
  await act(() => field("Net price").blur());
  await act(() => field("Net price").blur());
  await change("Minimum order quantity", "4");
  await change("Reason for change", "Initial purchase quote");
  await act(() => field("Set as preferred source").click());
  await submit();
  expect(field("Net price").value).toBe("12.75");
  expect(onDraftStateChange).toHaveBeenLastCalledWith({
    dirty: true,
    saving: false,
  });
  await submit();

  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  expect(post).toHaveBeenCalledWith(`${base}/suppliers/${supplierId}/sources`, {
    articleId,
    supplierSku: "SUPPLIER-SKU",
    preferred: { expectedPreferredId: null },
    initialPrice: {
      net: "12.75",
      currency: "EUR",
      unitCode: "piece",
      validFrom: expect.any(String),
      reason: "Initial purchase quote",
      requestId: expect.any(String),
      conditions: { minOrderQuantity: "4" },
    },
  });
  expect(onCreated).toHaveBeenCalledWith(source);
});

it("opens a current purchase price inline with its saved terms and preserves the price tiers", async () => {
  post.mockResolvedValue(price);
  const onPublished = vi.fn();
  await act(() =>
    root.render(
      <ArticleSupplierPrices
        {...{ path, source, onPublished }}
        supplierName={supplier.name}
        supplierHref="/purchasing"
        locale="de"
        canWrite
        editing
        openingPriceId={priceId}
        allowOpen
        onEdit={() => {}}
        onClose={() => {}}
        onDraftStateChange={() => {}}
      />,
    ),
  );
  const net = field("Nettopreis");
  expect(net.value).toBe("12,75");
  await act(() => net.focus());
  expect(net.value).toBe("12,75");
  const precision = [...container.querySelectorAll("button")].find((button) => button.textContent === "Mehr Nachkommastellen")!;
  await act(() => precision.click());
  expect(net.value).toBe("12,754321");
  await act(() => precision.click());
  expect(net.value).toBe("12,75");
  expect(document.querySelector('option[value="piece"]')?.textContent).toBe(
    "Stück",
  );
  expect(field("Mindestbestellmenge").value).toBe("4,000000");
  await change("Nettopreis", "14,75");
  await change("Änderungsgrund", "Geänderter EK");
  await submit();
  expect(post).toHaveBeenCalledWith(
    `${path}/prices`,
    expect.objectContaining({
      net: "14.75",
      conditions: {
        minOrderQuantity: "4.000000",
        tiers: [{ minQuantity: "10.000000", net: "10.75" }],
      },
      version: 2,
    }),
  );
  expect(onPublished).toHaveBeenCalledTimes(1);
});

it("shows source identities without querying cost data for users without price access", async () => {
  await act(() =>
    root.render(
      <ArticleSources
        {...{ projectId, articleId }}
        locale="en"
        compact
        quick
        canWrite={false}
        canReadPrices={false}
        allowManualEdit={false}
        baseUnitCode="piece"
        articleUnits={[]}
      />,
    ),
  );
  expect(container.textContent).toContain(supplier.name);
  expect(container.textContent).not.toContain("12.75");
  expect(api).toHaveBeenCalledTimes(1);
  expect(api.mock.calls[0]?.[0]).toContain(`/articles/${articleId}/sources?`);
});

it("reuses a matching supplier and keeps price entry in the same modal", async () => {
  await act(() =>
    root.render(
      <ArticleSources
        {...{ projectId, articleId }}
        locale="en"
        compact
        quick
        canWrite
        canReadPrices
        allowManualEdit={false}
        baseUnitCode="piece"
        articleUnits={[]}
      />,
    ),
  );
  const button = (text: string, scope: ParentNode = document) =>
    [...scope.querySelectorAll("button")].find(
      (item) => item.textContent?.trim() === text,
    );
  await act(() => button("Add supplier")!.click());
  const dialog = document.querySelector("dialog")!;
  expect(dialog.textContent).toContain("Existing suppliers");
  await change("Name", supplier.name);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 240));
  });
  expect(button("Create supplier", dialog)?.disabled).toBe(true);
  expect(dialog.textContent).toContain("Select the existing supplier");
  await act(() => button("Select supplier", dialog)!.click());
  expect(document.querySelector("dialog")).toBe(dialog);
  expect(dialog.textContent).toContain("Add supplier source");
  expect(field("Supplier item number")).toBeDefined();
  expect(field("Net price")).toBeDefined();
  expect(field("Minimum order quantity")).toBeDefined();
  expect(post).not.toHaveBeenCalled();
});
