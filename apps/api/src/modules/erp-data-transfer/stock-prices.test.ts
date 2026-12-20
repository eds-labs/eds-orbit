import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { createPosition, moveStock } from "../inventory/contract.ts";
import * as approval from "../../platform/price-changes/service.ts";
import { purchasingPriceChangeAdapter } from "../purchasing/contract.ts";
import { salesPriceChangeAdapter } from "../sales/contract.ts";
import { stockPriceAdapters } from "./stock-prices.ts";

vi.mock("../inventory/service.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../inventory/service.ts")>()),
  moveStock: vi.fn(),
}));
vi.mock("../inventory/articles.ts", () => ({ createPosition: vi.fn() }));

const scope = {
  userId: "owner",
  role: "owner",
  workspaceId: "a818eee2-35a2-411e-a43a-2165b173022b",
  projectId: "0bc2a5a9-e31c-46c1-8c8c-797a9fea427b",
} satisfies Scope;
const article = {
  id: "bbb52fc2-38e2-4775-8074-ef3d8dacba5f",
  sku: "001L",
  version: 1,
  articleType: "stock",
  lifecycle: "active",
  stockMode: "tracked",
  salesEnabled: true,
  purchasingEnabled: true,
};
const position = {
  id: "61e039b3-2a3c-4e88-bf8b-b40f6fa223aa",
  articleId: article.id,
  onHand: 12,
  reserved: 2,
  inspectionOnHand: 0,
  version: 7,
};
const correction = stockPriceAdapters.stockCorrections!;
const opening = stockPriceAdapters.openingStock!;
const row = {
  sku: "001l",
  location: "BER",
  quantity: "9",
  reason: "Counted stock",
};

function state(initial: typeof position | null = position) {
  const findPosition = vi.fn().mockResolvedValue(initial);
  const findMovement = vi.fn().mockResolvedValue(null);
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([article]),
    financeStockItem: { findFirst: findPosition },
    financeStockMovement: { findFirst: findMovement },
  } as unknown as DbTx;
  return { tx, findPosition, findMovement };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("ERP CSV stock adapters", () => {
  it("previews the target balance and a signed correction without booking", async () => {
    const { tx } = state();
    const result = await correction.prepare(tx, scope, row);
    expect(result.before).toMatchObject({
      sku: article.sku,
      location: "BER",
      quantity: "12",
    });
    expect(result.after).toMatchObject({
      quantity: "9",
      movementQuantity: "-3",
    });
    expect(moveStock).not.toHaveBeenCalled();

    await result.apply("confirmed-run:2");
    expect(moveStock).toHaveBeenCalledWith(tx, scope, position.id, {
      kind: "adjustment",
      delta: -3,
      reason: row.reason,
      externalKey: expect.stringMatching(/^erp-csv:/),
    });
  });

  it("blocks a stale position or correction below reservations", async () => {
    const { tx, findPosition } = state();
    const result = await correction.prepare(tx, scope, row);
    findPosition.mockResolvedValue({ ...position, onHand: 13, version: 8 });
    await expect(result.apply("confirmed-run:2")).rejects.toMatchObject({
      code: "ERP_TRANSFER_STOCK_STALE",
    });
    await expect(
      correction.prepare(tx, scope, { ...row, quantity: "1" }),
    ).rejects.toMatchObject({ code: "STOCK_UNAVAILABLE" });
    expect(moveStock).not.toHaveBeenCalled();
  });

  it("creates a position for an opening entry and books its positive amount", async () => {
    const { tx, findPosition } = state(null);
    const result = await opening.prepare(tx, scope, row);
    expect(result.before).toBeNull();
    findPosition
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...position, onHand: 0, reserved: 0 });
    await result.apply("confirmed-run:2");
    expect(createPosition).toHaveBeenCalledWith(tx, scope, article.id, {
      location: "BER",
    });
    expect(moveStock).toHaveBeenCalledWith(
      tx,
      scope,
      position.id,
      expect.objectContaining({ kind: "receipt", delta: 9 }),
    );
  });

  it("rejects opening stock when a zero-balance position has prior movements", async () => {
    const { tx, findMovement } = state({ ...position, onHand: 0, reserved: 0 });
    findMovement.mockResolvedValue({ id: "prior-movement" });
    await expect(opening.prepare(tx, scope, row)).rejects.toMatchObject({
      code: "ERP_TRANSFER_OPENING_STOCK_HAS_HISTORY",
    });
  });

  it("leaves an equal target unchanged", async () => {
    const { tx } = state();
    const result = await correction.prepare(tx, scope, {
      ...row,
      quantity: "12",
    });
    expect(result.after).toEqual(result.before);
    await result.apply("confirmed-run:2");
    expect(moveStock).not.toHaveBeenCalled();
  });
});

describe("ERP CSV price adapters", () => {
  const values = {
    sku: article.sku,
    currency: "eur",
    unit: "PCS",
    net: "12,50",
    validFrom: "2026-12-20",
  };
  const reviewed = {
    key: "price",
    status: "ready",
    label: article.sku,
    before: null,
    after: "12.500000",
    currency: "EUR",
    unit: "pcs",
    evidence: {},
  } as const;

  it("uses the Sales review and stages one owner approval for a batch", async () => {
    const list = { id: "ab98ad26-e4ae-4879-8094-087a9a07ce9d", code: "EU" };
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([article])
        .mockResolvedValueOnce([]),
      salesPriceList: { findFirst: vi.fn().mockResolvedValue(list) },
    } as unknown as DbTx;
    vi.spyOn(salesPriceChangeAdapter, "authorizePrepare").mockResolvedValue();
    const review = vi
      .spyOn(salesPriceChangeAdapter, "review")
      .mockResolvedValue(reviewed);
    const apply = vi.spyOn(salesPriceChangeAdapter, "apply");
    const prepareApproval = vi
      .spyOn(approval, "previewPriceChange")
      .mockResolvedValue({
        stageable: true,
        rows: [reviewed],
        errors: [],
        selection: null,
        fingerprint: "a".repeat(64),
      });
    const stage = vi
      .spyOn(approval, "stagePriceChange")
      .mockImplementation(async () => {
        throw new Error("stage probe");
      });

    const adapter = stockPriceAdapters.salePrices!;
    const prepared = await adapter.prepare(tx, scope, {
      ...values,
      listCode: "eu",
    });
    expect(prepared.after).toMatchObject({
      net: "12.500000",
      currency: "EUR",
      listCode: "EU",
    });
    expect(review).toHaveBeenCalledWith(
      tx,
      scope,
      expect.objectContaining({
        kind: "rule",
        change: expect.objectContaining({
          listId: list.id,
          articleId: article.id,
          expectedVersion: null,
        }),
      }),
    );
    expect(stage).not.toHaveBeenCalled();

    await expect(
      adapter.applyBatch!(tx, scope, [prepared], "test-run"),
    ).rejects.toThrow("stage probe");
    expect(prepareApproval).toHaveBeenCalledOnce();
    expect(stage).toHaveBeenCalledOnce();
    expect(stage).toHaveBeenCalledWith(
      tx,
      scope,
      expect.objectContaining({ owner: "sales" }),
      expect.objectContaining({
        fingerprint: "a".repeat(64),
        input: { kind: "erp_csv", runId: "test-run", offset: 0, count: 1 },
      }),
    );
    expect(apply).not.toHaveBeenCalled();
  });

  it("reviews purchase prices against the linked supplier source revision", async () => {
    const supplier = {
      id: "94ade233-564f-4b67-8fbd-817f6f60ddfb",
      formattedNumber: "L-007",
      number: 7,
    };
    const source = {
      id: "deee8418-d7c1-4259-9908-a089c41f1908",
      version: 3,
      supplierSku: "P001",
    };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValueOnce([article]),
      purchasingSupplier: { findMany: vi.fn().mockResolvedValue([supplier]) },
      purchasingSupplierSource: {
        findFirst: vi.fn().mockResolvedValue(source),
      },
      purchasingSourcePrice: { findFirst: vi.fn().mockResolvedValue(null) },
    } as unknown as DbTx;
    vi.spyOn(
      purchasingPriceChangeAdapter,
      "authorizePrepare",
    ).mockResolvedValue();
    const review = vi
      .spyOn(purchasingPriceChangeAdapter, "review")
      .mockResolvedValue({
        ...reviewed,
        status: "blocked",
        reason: "SUPPLIER_SOURCE_INACTIVE",
      });
    const adapter = stockPriceAdapters.purchasePrices!;
    await expect(
      adapter.prepare(tx, scope, { ...values, supplierNumber: "l-007" }),
    ).rejects.toMatchObject({ code: "SUPPLIER_SOURCE_INACTIVE" });
    expect(review).toHaveBeenCalledWith(tx, scope, {
      kind: "source",
      line: expect.objectContaining({
        supplierId: supplier.id,
        sourceId: source.id,
        articleId: article.id,
        price: expect.objectContaining({
          version: source.version,
          net: "12.500000",
        }),
      }),
    });
  });
});
