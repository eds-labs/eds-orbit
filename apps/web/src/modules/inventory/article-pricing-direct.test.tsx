// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import type { SalesPriceListRevision, SalesPriceRuleRevision } from "../../../../../packages/schemas/src/sales-pricing";
import { ArticleDirectSalesPrices } from "./article-pricing-direct";
import type { ArticleDetail } from "./api";

vi.mock("../../../../api/src/modules/registry.ts", () => ({
  registerModules: () => {},
}));

const { api, post } = vi.hoisted(() => ({ api: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api,
  post,
}));

const projectId = "10000000-0000-4000-8000-000000000001";
const articleId = "10000000-0000-4000-8000-000000000002";
const standardId = "10000000-0000-4000-8000-000000000003";
const retailListId = "10000000-0000-4000-8000-000000000004";
const ruleId = "10000000-0000-4000-8000-000000000005";
const endpoint = `/projects/${projectId}/sales/pricing/rules`;
const day = new Date().toISOString().slice(0, 10);
const meta = { recordedAt: "2020-01-01T10:00:00Z", recordedBy: "tester", version: 3, validFrom: "2020-01-01", validUntil: null, archived: false } as const;

const standard: SalesPriceListRevision = {
  ...meta, id: standardId, listId: standardId, code: "DEFAULT", name: "Default", standard: true, currency: "EUR",
};
const alternate: SalesPriceListRevision = {
  ...standard, id: retailListId, listId: retailListId, code: "SECONDARY", name: "Secondary", standard: false,
};
const priceRule: SalesPriceRuleRevision = {
  ...meta, id: ruleId, ruleId, currency: "EUR", articleId, kind: "price", listId: standardId,
  unitCode: "pcs", scope: "list", customerId: null, groupId: null, unit: null, priority: 3,
  value: { kind: "price", net: "60", tiers: [{ minimum: "10", net: "55" }], campaign: false, combinable: false, convert: false },
};
const article = {
  id: articleId, unit: "pcs", baseUnitCode: "pcs", units: [], master: { lifecycle: "active" },
} as unknown as ArticleDetail;

function page<T>(items: T[]) {
  return { items, total: items.length, pageSize: 50 };
}

let container: HTMLDivElement;
let root: Root;
const onChanged = vi.fn();
const onDraftStateChange = vi.fn();
const onTaxConfirmed = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.mockReset();
  post.mockReset();
  onChanged.mockReset();
  onDraftStateChange.mockReset();
  onTaxConfirmed.mockReset();
  api.mockImplementation(async (path: string) => {
    if (path.includes("/lists?")) return page([standard, alternate]);
    if (path.includes("/rules?")) return page([priceRule]);
    throw new Error(`Unexpected request ${path}`);
  });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(approve = true, revision = 0) {
  await act(() => root.render(
    <ArticleDirectSalesPrices {...{ article, projectId, onChanged, onDraftStateChange, onTaxConfirmed }}
      locale="en" revision={revision}
      context={{ on: "2045-01-01", currency: "EUR", quantity: "100", unit: "box", partnerId: ruleId }}
      capabilities={{ sales: true, prepare: true, approve, conditions: true, calculation: true }} />,
  ));
}

function field(label: string) {
  const match = [...container.querySelectorAll("label")].find((item) => item.textContent?.trim() === label);
  const input = match?.querySelector("input");
  if (!input) throw new Error(`Missing field ${label}`);
  return input;
}

function form(name: string) {
  return container.querySelector(`form[aria-label="${name}"]`)!;
}

function button(label: string, scope: Element = container) {
  return [...scope.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
}

async function change(label: string, value: string) {
  await act(() => {
    const input = field(label);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit(name: string) {
  await act(() => {
    form(name).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("direct article sales price editing", () => {
  it("uses explicit VAT and publishes the reviewed fixed rule while preserving its existing terms", async () => {
    post.mockResolvedValue({});
    await render();
    expect(field("Standard selling price (net)").value).toBe("60");
    expect(field("Standard selling price (gross)").readOnly).toBe(true);
    await change("VAT rate (%)", "19");
    expect(field("Standard selling price (gross)").value).toBe("71.40");
    await change("Standard selling price (gross)", "119.00");
    await submit("Standard selling price");
    const reviewed = post.mock.calls[0]?.[1];
    expect(post).toHaveBeenNthCalledWith(1, endpoint + "/preview", expect.objectContaining({
      articleId, ruleId, listId: standardId, expectedVersion: 3, validFrom: day,
      unitCode: "pcs", customerId: null, priority: 3,
      value: { ...priceRule.value, net: "100.000000" },
    }));
    expect(onDraftStateChange).toHaveBeenLastCalledWith({ dirty: true, saving: false });
    expect(onTaxConfirmed).not.toHaveBeenCalled();
    await act(() => button("Publish price revision", form("Standard selling price"))!.click());
    expect(post).toHaveBeenNthCalledWith(2, endpoint + "/publish", reviewed);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onTaxConfirmed).toHaveBeenCalledWith(1900);
    expect(onDraftStateChange).toHaveBeenLastCalledWith({ dirty: false, saving: false });
  });

  it("prepares additional, retail and minimum prices with their existing scopes", async () => {
    post.mockResolvedValue({});
    await render(false);
    await change("Additional list price (net)", "42,05");
    await submit("Additional selling price");
    await change("Recommended retail price (net)", "100");
    await submit("Recommended retail price");
    await change("Minimum selling price (net)", "30");
    await submit("Minimum selling price");
    expect(post).toHaveBeenNthCalledWith(1, endpoint + "/preview", expect.objectContaining({
      scope: "list", listId: retailListId, expectedVersion: null, value: expect.objectContaining({ kind: "price", net: "42.05" }),
    }));
    expect(post).toHaveBeenNthCalledWith(2, endpoint + "/preview", expect.objectContaining({
      scope: "standard", listId: null, value: expect.objectContaining({ kind: "retail", net: "100" }),
    }));
    expect(post).toHaveBeenNthCalledWith(3, endpoint + "/preview", expect.objectContaining({
      scope: "standard", listId: null, value: expect.objectContaining({ kind: "floor", net: "30" }),
    }));
    expect(button("Publish price revision")).toBeUndefined();
  });

  it("protects a scheduled head while displaying its effective revision", async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes("/lists?")) return page([standard]);
      if (new URL(path, "https://test.invalid").searchParams.has("on")) return page([priceRule]);
      return page([{ ...priceRule, version: 4, validFrom: "2099-01-01" }]);
    });
    await render();
    expect(field("Standard selling price (net)").value).toBe("60");
    expect(field("Standard selling price (net)").readOnly).toBe(true);
    expect(form("Standard selling price").textContent).toContain("A revision is scheduled");
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps a draft discardable when its price list is retired", async () => {
    await render();
    await change("Standard selling price (net)", "72");
    await change("Additional list price (net)", "29");
    api.mockResolvedValue(page([]));
    await render(true, 1);
    expect(field("Standard selling price (net)").value).toBe("72");
    expect(field("Additional list price (net)").value).toBe("29");
    expect(button("Review change", form("Standard selling price"))?.disabled).toBe(true);
    expect(button("Review change", form("Additional selling price"))?.disabled).toBe(true);
    await act(() => button("Discard change", form("Standard selling price"))!.click());
    await act(() => button("Discard change", form("Additional selling price"))!.click());
    expect(onDraftStateChange).toHaveBeenLastCalledWith({ dirty: false, saving: false });
    expect(form("Standard selling price")).toBeNull();
    expect(form("Additional selling price")).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps the existing exact-target review mounted during a governed publication", async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes("/lists?")) return page([standard]);
      if (path.includes("/rules?")) return page([priceRule]);
      return { policy: { costBasis: "preferred" } };
    });
    let finishReview!: (value: object) => void;
    post.mockImplementation(async (path: string) => {
      if (path === endpoint + "/publish") throw new ApiError("SALES_MARGIN_REVIEW_REQUIRED", 409);
      if (path.endsWith("/publication/preview")) {
        return new Promise((resolve) => { finishReview = resolve; });
      }
      return {};
    });
    await render();
    await change("Standard selling price (net)", "70");
    await submit("Standard selling price");
    await act(() => button("Publish price revision")!.click());
    await act(() => button("Review target revision")!.click());
    expect(button("Review target revision")?.disabled).toBe(true);
    expect(onDraftStateChange).toHaveBeenLastCalledWith({ dirty: true, saving: true });
    await act(() => finishReview({ fingerprint: "native-preview", outcome: "ready", terms: [] }));
    await change("Reason for publication", "Approved test");
    await act(() => button("Publish reviewed revision")!.click());
    expect(post).toHaveBeenLastCalledWith(expect.stringContaining("/calculation/publish"), expect.objectContaining({
      fingerprint: "native-preview", reason: "Approved test", rule: expect.objectContaining({ ruleId }),
    }));
    expect(onDraftStateChange).toHaveBeenLastCalledWith({ dirty: false, saving: false });
  });
});
