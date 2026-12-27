// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import type { SalesPriceListRevision, SalesPriceRuleRevision } from "../../../../../packages/schemas/src/sales-pricing";
import { ArticleDirectSalesPrices } from "./article-pricing-direct";
import type { DailyArticlePricing } from "./article-pricing-overview";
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
const groupId = "10000000-0000-4000-8000-000000000006";
const secondGroupId = "10000000-0000-4000-8000-000000000007";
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
  return { items, total: items.length, page: 1, pageSize: 50 };
}

const unresolved = { status: "unresolved", reason: "PRICE_NOT_CONFIGURED" } as const;

function overview(change: Partial<DailyArticlePricing> = {}): DailyArticlePricing {
  return {
    projectCurrency: "EUR", currency: "EUR", unit: "pcs", on: day, taxBasisPoints: null, configuredTaxBasisPoints: null,
    standardList: standard, standardListStatus: "active", standard: unresolved, standardSource: "unavailable",
    groups: page([]),
    lists: page([{ list: alternate, quote: unresolved, source: "unavailable" }]),
    discountGroups: [],
    ...change,
  };
}

function responses(change: Partial<DailyArticlePricing> = {}) {
  api.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.includes("/overview?")) {
      const rate = new URL(path, "https://test.invalid").searchParams.get("manualTaxBasisPoints");
      return overview({ ...change, taxBasisPoints: rate === null ? change.taxBasisPoints ?? null : Number(rate) });
    }
    if (path.includes("/rules?")) return page([priceRule]);
    if (path.includes("/conditions?")) return page([]);
    if (path.endsWith("/amount-preview")) {
      const body = JSON.parse(String(init?.body)) as { manualTaxBasisPoints?: number; basis: string };
      return body.basis === "gross"
        ? { net: "100.000000", gross: "119.00", taxBasisPoints: 1900 }
        : body.manualTaxBasisPoints === 700
          ? { net: "60", gross: "64.20", taxBasisPoints: 700 }
          : { net: "60", gross: "71.40", taxBasisPoints: 1900 };
    }
    return { policy: { costBasis: "preferred" } };
  });
  post.mockImplementation(async (path: string) => {
    if (path.endsWith("/amount-preview")) return { net: "100.000000", gross: "119.00", taxBasisPoints: 1900 };
    if (path.endsWith("/standard-list")) return { list: standard, created: true };
    return {};
  });
}

let container: HTMLDivElement;
let root: Root;
const onChanged = vi.fn();
const onDraftStateChange = vi.fn();
const onPreviewTaxChange = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.mockReset();
  post.mockReset();
  onChanged.mockReset();
  onDraftStateChange.mockReset();
  onPreviewTaxChange.mockReset();
  responses();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function Editor({ approve, revision, prepare }: { approve: boolean; revision: number; prepare: boolean }) {
  const [manualTaxBasisPoints, setManualTaxBasisPoints] = useState<number>();
  return <ArticleDirectSalesPrices {...{ article, projectId, onChanged, onDraftStateChange }}
    locale="en" revision={revision} onCurrencyChanged={vi.fn()}
    context={{ on: "2045-01-01", currency: "EUR", quantity: "100", unit: "box", partnerId: ruleId, manualTaxBasisPoints }}
    capabilities={{ sales: true, prepare, approve, conditions: true, conditionPrepare: true, calculation: true }}
    onPreviewTaxChange={(rate) => { setManualTaxBasisPoints(rate); onPreviewTaxChange(rate); }} />;
}

async function render(approve = true, revision = 0, prepare = true) {
  await act(() => root.render(<Editor {...{ approve, revision, prepare }} />));
}

function field(label: string, scope: Element = container) {
  const match = [...scope.querySelectorAll("label")].find((item) => item.textContent?.trim() === label);
  const input = match?.control;
  if (!(input instanceof HTMLInputElement)) throw new Error(`Missing field ${label}`);
  return input;
}

function form(name: string) {
  return container.querySelector(`form[aria-label="${name}"]`)!;
}

function button(label: string, scope: Element = container) {
  return [...scope.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
}

async function select(label: string, value: string) {
  const match = [...container.querySelectorAll("label")].find((item) =>
    item.querySelector("span")?.textContent?.trim() === label ||
    item.firstChild?.textContent?.trim() === label,
  );
  const input = match?.querySelector("select");
  if (!input) throw new Error(`Missing selector ${label}`);
  await act(() => {
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function manualVat(value: string) {
  await select("VAT calculation", "manual");
  await change("Manual VAT rate for preview (%)", value);
}

async function change(label: string, value: string, scope?: Element) {
  await act(() => {
    const input = field(label, scope);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit(name: string) {
  await act(async () => {
    form(name).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(button("Review price", form(name))?.disabled ?? false).toBe(false);
    }, { timeout: 500, interval: 15 });
  });
}

describe("direct article sales price editing", () => {
  it("uses explicit VAT and publishes the reviewed fixed rule while preserving its existing terms", async () => {
    await render();
    expect(field("Standard selling price (net)").value).toBe("60.00");
    expect(field("Standard selling price (gross)").readOnly).toBe(true);
    await manualVat("19");
    await vi.waitFor(() => expect(field("Standard selling price (gross)").value).toBe("71.40"));
    await change("Standard selling price (gross)", "119.00");
    await submit("Standard selling price");
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith(endpoint + "/preview", expect.objectContaining({
      articleId, ruleId, listId: standardId, expectedVersion: 3, validFrom: day,
      unitCode: "pcs", customerId: null, priority: 3,
      value: { ...priceRule.value, net: "100.000000" },
    })));
    const reviewed = post.mock.calls.find(([path]) => path === endpoint + "/preview")?.[1];
    expect(onDraftStateChange).toHaveBeenLastCalledWith({ dirty: true, saving: false });
    expect(onPreviewTaxChange).toHaveBeenLastCalledWith(1900);
    await act(() => button("Publish price revision", form("Standard selling price"))!.click());
    expect(post).toHaveBeenCalledWith(endpoint + "/publish", reviewed);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onPreviewTaxChange.mock.calls.filter(([rate]) => rate !== undefined)).toEqual([[1900]]);
    expect(onDraftStateChange).toHaveBeenLastCalledWith({ dirty: false, saving: false });
  });

  it("offers the standard rule once, even when a distinct list has the same name", async () => {
    responses({
      lists: page([
        { list: standard, quote: unresolved, source: "unavailable" },
        { list: { ...alternate, name: standard.name }, quote: unresolved, source: "unavailable" },
      ]),
    });
    await render();
    expect(container.querySelectorAll('form[aria-label="Standard selling price"]')).toHaveLength(1);
    expect(container.querySelectorAll('form[aria-label="Default"]')).toHaveLength(1);
    expect(container.querySelector('section[aria-label="Additional price lists"]')?.contains(form("Default"))).toBe(true);
    await change("Selling price (net)", "42", form("Default"));
    await submit("Default");
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith(endpoint + "/preview", expect.objectContaining({ listId: retailListId })));
  });

  it("refreshes gross from the native preview when VAT changes without saving the net price", async () => {
    await render();
    const gross = () => field("Standard selling price (gross)");
    await manualVat("19");
    await vi.waitFor(() => expect(gross().value).toBe("71.40"));
    await change("Manual VAT rate for preview (%)", "7");
    expect(gross().value).not.toBe("71.40");
    await vi.waitFor(() => expect(gross().value).toBe("64.20"));
    expect(field("Standard selling price (net)").value).toBe("60.00");
    expect(onPreviewTaxChange.mock.calls.filter(([rate]) => rate !== undefined)).toEqual([[1900], [700]]);
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps a gross entry while recalculating it against the explicitly selected country", async () => {
    const gross = () => field("Standard selling price (gross)");
    const net = () => field("Standard selling price (net)");
    const read = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.includes("/overview?")) {
        const query = new URL(path, "https://test.invalid").searchParams;
        const countryCode = query.get("taxCountryCode") ?? "DE";
        return overview({
          configuredTaxBasisPoints: 900,
          taxBasisPoints: countryCode === "AT" ? 2000 : 1900,
          taxPreview: { mode: "automatic", countryCode, defaultCountryCode: "DE", on: day, status: "resolved" },
        });
      }
      if (path.endsWith("/amount-preview")) {
        const value = JSON.parse(String(init?.body)) as {
          basis: string;
          taxMode: string;
          taxCountryCode?: string;
          taxOn?: string;
        };
        expect(value.taxMode).toBe("automatic");
        if (value.taxCountryCode === "AT") expect(value.taxOn).toBe("2026-12-01");
        return value.taxCountryCode === "AT"
          ? { net: value.basis === "gross" ? "99.166667" : "60", gross: "119.00", taxBasisPoints: 2000 }
          : { net: value.basis === "gross" ? "100" : "60", gross: "71.40", taxBasisPoints: 1900 };
      }
      return read(path, init);
    });

    await render();
    await vi.waitFor(() => expect(gross().value).toBe("71.40"));
    await change("Standard selling price (gross)", "119.00");
    await vi.waitFor(() => expect(net().value).toBe("100.00"));
    await change("VAT date", "2026-12-01");
    await select("Tax country", "AT");
    expect(gross().value).toBe("119.00");
    await vi.waitFor(() => expect(net().value).toBe("99.17"));
    expect(container.textContent).toContain("Resolved country rate · 20 %");
    expect(post).not.toHaveBeenCalled();
  });

  it("shows ambiguous and missing country rates without using the legacy preview percentage", async () => {
    const read = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.includes("/overview?")) {
        const countryCode = new URL(path, "https://test.invalid").searchParams.get("taxCountryCode") ?? "AT";
        return overview({
          configuredTaxBasisPoints: 1900,
          taxBasisPoints: null,
          taxPreview: {
            mode: "automatic", countryCode, defaultCountryCode: "AT", on: day,
            status: countryCode === "AT" ? "ambiguous" : "missing_rate",
          },
        });
      }
      return read(path, init);
    });
    await render();
    expect(field("Standard selling price (net)").value).toBe("60.00");
    expect(field("Standard selling price (gross)").readOnly).toBe(true);
    expect(container.textContent).toContain("Several rates apply in this country");
    await select("Tax country", "CH");
    await vi.waitFor(() => expect(container.textContent).toContain("No valid rate exists for this tax class, country and date"));
    expect(field("Standard selling price (gross)").value).toBe("");
    expect(api.mock.calls.every(([path]) => !path.endsWith("/amount-preview"))).toBe(true);
  });

  it("shows two decimals and exposes stored precision with a dedicated view control", async () => {
    const read = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.includes("/rules?")) return page([{ ...priceRule, value: { ...priceRule.value, net: "60.125005" } }]);
      return read(path, init);
    });
    await render();
    const net = field("Standard selling price (net)");
    expect(net.value).toBe("60.13");
    await act(() => net.focus());
    expect(net.value).toBe("60.13");
    await act(() => button("More decimal places")!.click());
    expect(net.value).toBe("60.125005");
    await act(() => button("More decimal places")!.click());
    expect(net.value).toBe("60.13");
    expect(post).not.toHaveBeenCalled();
  });

  it("prepares additional, retail and minimum prices with their existing scopes", async () => {
    await render(false);
    await change("Selling price (net)", "42,05");
    await submit("Secondary");
    await change("Recommended retail price (net)", "100");
    await submit("Recommended retail price");
    await change("Minimum selling price (net)", "30");
    await submit("Minimum selling price");
    expect(post).toHaveBeenCalledWith(endpoint + "/preview", expect.objectContaining({
      scope: "list", listId: retailListId, expectedVersion: null, value: expect.objectContaining({ kind: "price", net: "42.05" }),
    }));
    expect(post).toHaveBeenCalledWith(endpoint + "/preview", expect.objectContaining({
      scope: "standard", listId: null, value: expect.objectContaining({ kind: "retail", net: "100" }),
    }));
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith(endpoint + "/preview", expect.objectContaining({
      scope: "standard", listId: null, value: expect.objectContaining({ kind: "floor", net: "30" }),
    })));
    expect(button("Publish price revision")).toBeUndefined();
  });

  it("protects a scheduled head while displaying its effective revision", async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes("/overview?")) return overview({ lists: page([]) });
      if (path.includes("/conditions?")) return page([]);
      if (new URL(path, "https://test.invalid").searchParams.has("on")) return page([priceRule]);
      return page([{ ...priceRule, version: 4, validFrom: "2099-01-01" }]);
    });
    await render();
    expect(field("Standard selling price (net)").value).toBe("60.00");
    expect(field("Standard selling price (net)").readOnly).toBe(true);
    expect(form("Standard selling price").textContent).toContain("A revision is scheduled");
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps a draft discardable when its price list is retired", async () => {
    await render();
    await change("Standard selling price (net)", "72");
    await change("Selling price (net)", "29");
    responses({ standardList: null, standardListStatus: "scheduled", lists: page([]) });
    await render(true, 1);
    expect(field("Standard selling price (net)").value).toBe("72");
    expect(field("Selling price (net)").value).toBe("29");
    expect(button("Review change", form("Standard selling price"))?.disabled).toBe(true);
    expect(button("Review change", form("Secondary"))?.disabled).toBe(true);
    await act(() => button("Discard change", form("Standard selling price"))!.click());
    await act(() => button("Discard change", form("Secondary"))!.click());
    expect(onDraftStateChange).toHaveBeenLastCalledWith({ dirty: false, saving: false });
    expect(form("Standard selling price")).toBeNull();
    expect(form("Secondary")).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation before creating the first standard list", async () => {
    responses({ standardList: null, standardListStatus: "missing", lists: page([]) });
    await render();
    await change("Standard selling price (net)", "75");
    await submit("Standard selling price");
    expect(post).not.toHaveBeenCalled();
    expect(container.textContent).toContain("EUR / pcs");
    await act(() => button("Confirm default price list and review price")!.click());
    expect(post).toHaveBeenCalledWith(expect.stringMatching(/standard-list$/), { currency: "EUR", confirmed: true });
    expect(post).toHaveBeenCalledWith(endpoint + "/preview", expect.objectContaining({ listId: standardId, value: expect.objectContaining({ net: "75" }) }));
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("explains the missing setup permission and keeps regular condition editing permission separate", async () => {
    responses({ standardList: null, standardListStatus: "missing", lists: page([]) });
    await render(false);
    expect(field("Standard selling price (net)").readOnly).toBe(true);
    expect(container.textContent).toContain("An authorized user must set up a central default price list");
    expect(post).not.toHaveBeenCalled();
  });

  it("edits two configured customer groups independently and shows native price evidence", async () => {
    const quote = { status: "resolved", unit: "pcs", unitNet: "58.00", unitGross: "69.02", source: "price_book", fingerprint: "native",
      evidence: { rule: null, list: null, discount: { id: ruleId, version: 2 }, floor: null, tier: null } } as const;
    responses({
      groups: page([
        { id: groupId, name: "Resellers", quote, source: "calculated" },
        { id: secondGroupId, name: "Wholesale", quote: unresolved, source: "unavailable" },
      ]),
      discountGroups: [{ id: groupId, name: "Product discount" }],
    });
    await render();
    expect(container.textContent).toContain("Product discount");
    expect(form("Resellers").textContent).toContain("Discount revision");
    await change("Selling price (net)", "50", form("Resellers"));
    await change("Selling price (net)", "45", form("Wholesale"));
    await submit("Resellers");
    await submit("Wholesale");
    const conditions = endpoint.replace(/rules$/, "conditions") + "/preview";
    await act(async () => {
      await vi.waitFor(() => {
        expect(post).toHaveBeenCalledWith(conditions, expect.objectContaining({ scope: "group", groupId, listId: null, value: expect.objectContaining({ net: "50" }) }));
        expect(post).toHaveBeenCalledWith(conditions, expect.objectContaining({ scope: "group", groupId: secondGroupId, listId: null, value: expect.objectContaining({ net: "45" }) }));
      });
    });
    await act(() => button("Discard change", form("Resellers"))!.click());
    expect(onDraftStateChange).toHaveBeenLastCalledWith({ dirty: true, saving: false });
    await act(() => button("Discard change", form("Wholesale"))!.click());
    expect(onDraftStateChange).toHaveBeenLastCalledWith({ dirty: false, saving: false });
  });

  it("keeps the existing exact-target review mounted during a governed publication", async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes("/overview?")) return overview({ lists: page([]) });
      if (path.includes("/rules?")) return page([priceRule]);
      if (path.includes("/conditions?")) return page([]);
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
