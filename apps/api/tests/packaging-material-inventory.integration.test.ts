import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authDb,
  closeDatabase,
  type DbTx,
} from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { createArticle } from "../src/modules/inventory/articles.ts";
import {
  availablePackagingPositions,
  consumePackagingMaterial,
  moveStock,
  returnPackagingMaterial,
  validatePackagingMaterial,
} from "../src/modules/inventory/contract.ts";
import { createStockHold } from "../src/modules/inventory/stock-holds.ts";
import {
  changeTrackingPolicy,
  readTrackingPolicy,
} from "../src/modules/inventory/tracking-policy.ts";
import { postTrackedMovement } from "../src/modules/inventory/tracked-movements.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.08b Inventory packaging material",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_FINANCE: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      fixture = await shippingFixture();
    }, 30_000);

    afterAll(async () => {
      if (fixture)
        await authDb.workspace.delete({ where: { id: fixture.workspaceId } });
      await closeDatabase();
    });

    async function material(tx: DbTx, scope: Scope, trace: "none" | "lot") {
      const article = await createArticle(tx, scope, {
        sku: randomUUID(),
        name: "Synthetic carton",
        baseUnitCode: "piece",
        location: "Test warehouse",
        activate: true,
        master: { articleType: "packaging", stockMode: "tracked" },
      });
      const itemId = article.positions[0]!.id;
      if (trace === "lot") {
        const current = await readTrackingPolicy(tx, scope, article.id);
        await changeTrackingPolicy(tx, scope, article.id, {
          ...current,
          mode: trace,
        });
        const receipt = await postTrackedMovement(tx, scope, itemId, {
          kind: "receipt",
          externalKey: randomUUID(),
          quantity: 10,
          lotCode: "synthetic",
          reason: "Synthetic packaging receipt",
        });
        return { itemId, articleId: article.id, traceId: receipt.traceIds[0] };
      }
      await moveStock(tx, scope, itemId, {
        kind: "receipt",
        externalKey: randomUUID(),
        delta: 10,
        reason: "Synthetic packaging receipt",
      });
      return { itemId, articleId: article.id };
    }

    it("uses free native stock, rejects foreign scopes and serializes repeated consumption and recovery", async () => {
      const input = {
        ...(await fixture.run((tx, scope) => material(tx, scope, "none"))),
        shipmentId: randomUUID(),
        destinationCountry: "DE",
      };
      await fixture.run(async (tx, scope) => {
        await validatePackagingMaterial(tx, scope, input.articleId, true);
        expect(
          (await availablePackagingPositions(tx, scope, [input.articleId])).get(
            input.articleId,
          ),
        ).toEqual([
          {
            itemId: input.itemId,
            available: 10,
            traceRequired: false,
            locationCode: expect.any(String),
            warehouseCode: expect.any(String),
          },
        ]);
      });
      await expect(
        fixture.run(
          (tx, scope) => consumePackagingMaterial(tx, scope, input),
          "viewer",
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        fixture.run(
          (tx, scope) =>
            validatePackagingMaterial(tx, scope, input.articleId, true),
          "owner",
          fixture.otherProjectId,
        ),
      ).rejects.toMatchObject({ code: "PACKAGING_MATERIAL_INVALID" });
      const [first, replay] = await Promise.all([
        fixture.run((tx, scope) => consumePackagingMaterial(tx, scope, input)),
        fixture.run((tx, scope) => consumePackagingMaterial(tx, scope, input)),
      ]);
      expect(first).toEqual(replay);
      await fixture.run(async (tx) => {
        expect(
          (
            await tx.financeStockItem.findUniqueOrThrow({
              where: { id: input.itemId },
            })
          ).onHand,
        ).toBe(9);
      });
      await expect(
        fixture.run((tx, scope) =>
          consumePackagingMaterial(tx, scope, {
            ...input,
            destinationCountry: "FR",
          }),
        ),
      ).rejects.toMatchObject({ code: "RETRY_CONFLICT" });
      const recovery = {
        shipmentId: input.shipmentId,
        articleId: input.articleId,
        itemId: input.itemId,
        ...first,
      };
      const [returned, returnedReplay] = await Promise.all([
        fixture.run((tx, scope) =>
          returnPackagingMaterial(tx, scope, recovery),
        ),
        fixture.run((tx, scope) =>
          returnPackagingMaterial(tx, scope, recovery),
        ),
      ]);
      expect(returned).toEqual(returnedReplay);
      await fixture.run(async (tx) => {
        expect(
          (
            await tx.financeStockItem.findUniqueOrThrow({
              where: { id: input.itemId },
            })
          ).onHand,
        ).toBe(10);
        expect(
          await tx.financeStockMovement.findMany({
            where: { itemId: input.itemId, reason: input.shipmentId },
            orderBy: { delta: "asc" },
            select: { kind: true, delta: true },
          }),
        ).toEqual([
          { kind: "withdrawal", delta: -1 },
          { kind: "return", delta: 1 },
        ]);
      });
    });

    it("excludes held quantities from recommendation and refuses to debit them", async () => {
      const input = {
        ...(await fixture.run((tx, scope) => material(tx, scope, "none"))),
        shipmentId: randomUUID(),
      };
      await fixture.run(async (tx, scope) => {
        await createStockHold(tx, scope, input.itemId, {
          kind: "block",
          externalKey: randomUUID(),
          quantity: 10,
          reference: "Synthetic blocked carton stock",
        });
        expect(
          (await availablePackagingPositions(tx, scope, [input.articleId])).has(
            input.articleId,
          ),
        ).toBe(false);
      });
      await expect(
        fixture.run((tx, scope) => consumePackagingMaterial(tx, scope, input)),
      ).rejects.toMatchObject({ code: "STOCK_UNAVAILABLE" });
    });

    it("keeps the selected lot identity through native inspection and restock and blocks a generic reversal", async () => {
      const input = {
        ...(await fixture.run((tx, scope) => material(tx, scope, "lot"))),
        shipmentId: randomUUID(),
      };
      await expect(
        fixture.run((tx, scope) =>
          consumePackagingMaterial(tx, scope, { ...input, traceId: undefined }),
        ),
      ).rejects.toMatchObject({ code: "PACKAGING_MATERIAL_TRACE_REQUIRED" });
      const consumed = await fixture.run((tx, scope) =>
        consumePackagingMaterial(tx, scope, input),
      );
      await expect(
        fixture.run((tx, scope) =>
          postTrackedMovement(tx, scope, input.itemId, {
            kind: "return",
            externalKey: randomUUID(),
            quantity: 1,
            traceId: input.traceId!,
            originMovementId: consumed.movementId,
            reason: "Synthetic unrelated return",
          }),
        ),
      ).rejects.toMatchObject({ code: "PACKAGING_MATERIAL_ORIGIN_INVALID" });
      const returned = await fixture.run((tx, scope) =>
        returnPackagingMaterial(tx, scope, {
          shipmentId: input.shipmentId,
          itemId: input.itemId,
          articleId: input.articleId,
          ...consumed,
        }),
      );
      expect(returned.movementId).not.toEqual(consumed.movementId);
      await fixture.run(async (tx) => {
        expect(
          await tx.inventoryStockTrace.findUniqueOrThrow({
            where: { id: input.traceId },
          }),
        ).toMatchObject({ onHand: 10, inspectionOnHand: 0 });
        expect(
          await tx.financeStockItem.findUniqueOrThrow({
            where: { id: input.itemId },
          }),
        ).toMatchObject({ onHand: 10, inspectionOnHand: 0 });
      });
    });
  },
);
