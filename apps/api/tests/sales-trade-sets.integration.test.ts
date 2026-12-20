import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  authDb,
  closeDatabase,
  type DbTx,
} from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { recallImpact } from "../../../packages/schemas/src/inventory-regulatory.ts";
import { setComposition } from "../../../packages/schemas/src/inventory-bundles.ts";
import { emptyTechnicalData } from "../../../packages/schemas/src/inventory-regulatory-technical.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import {
  activateNewArticle,
  addTaxClass,
  articleImpact,
  projectDay,
} from "../src/modules/inventory/article-master.ts";
import {
  createArticle,
  createPosition,
  patchArticle,
} from "../src/modules/inventory/articles.ts";
import {
  activateBom,
  readBom,
  saveBomDraft,
} from "../src/modules/inventory/bundles.ts";
import { moveStock } from "../src/modules/inventory/contract.ts";
import { createStockHold, releaseStockHold } from "../src/modules/inventory/stock-holds.ts";
import { changeTrackingPolicy, readTrackingPolicy } from "../src/modules/inventory/tracking-policy.ts";
import { postTrackedMovement } from "../src/modules/inventory/tracked-movements.ts";
import { assessProductSafety } from "../src/modules/inventory/product-safety-check.ts";
import { saveTechnicalSafety } from "../src/modules/inventory/regulatory-technical-data.ts";
import {
  createSafetyProfile,
  writeProductSafety,
} from "../src/modules/inventory/product-safety.ts";
import {
  createProductRecall,
  saveCountryRestrictions,
  transitionProductRecall,
  traceProductRecall,
  readProductRecall,
} from "../src/modules/inventory/regulatory-rules.ts";
import {
  changeOrderDestination,
  offerLineCatalog,
} from "../src/modules/sales/service.ts";
import {
  approveOrderRevision,
  cancelOrderWithHistory,
  listOrderRevisions,
  previewOrderRevision,
} from "../src/modules/sales/order-revisions.ts";
import {
  createOrderDraft,
  patchOrderDraft,
  readOrderDraft,
} from "../src/modules/sales/order-drafts.ts";
import { salesOrderDraftSnapshot } from "../../../packages/schemas/src/sales-order-draft.ts";
import * as sales from "../src/modules/sales/contract.ts";
import {
  confirmSalesPickList,
  previewSalesPickList,
} from "../src/modules/sales/pick-list.ts";
import { productRecallTrace } from "../src/modules/sales/regulatory-recall-trace.ts";
import * as shipping from "../src/modules/logistics/contract.ts";
import { recordReturnDisposition } from "../src/modules/logistics/return-inspection.ts";
import { readReturnDetail } from "../src/modules/logistics/returns.ts";
import {
  approveReturnReplacement,
  previewReturnReplacement,
  readReturnReplacementContext,
} from "../src/modules/logistics/return-replacements.ts";
import { setShippingCarrierForTests } from "../src/modules/logistics/carrier.ts";
import {
  FixtureCarrier,
  shippingFixture,
} from "./fixtures/customer-shipping.ts";

type Component = {
  articleId: string;
  itemId: string;
  sku: string;
  quantity: number;
};
type Order = Awaited<ReturnType<typeof sales.createOrder>>;

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.6a Sales and Logistics using PostgreSQL",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let taxClassId: string;
    let issuerReleaseId: string;
    const warehouse = "Set warehouse";
    const folder = mkdtempSync(join(tmpdir(), "orbit-set-shipping-"));
    const carrier = new FixtureCarrier(join(folder, "carrier.json"));

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_FINANCE: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      fixture = await shippingFixture();
      setShippingCarrierForTests(carrier);
      await fixture.run(async (tx, scope) => {
        taxClassId = (
          await addTaxClass(tx, scope, {
            code: "SET-STD",
            name: "Set tax class",
          })
        ).id;
        await saveCompanyData(tx, scope, {
          version: 0,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Synthetic Seller",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Test Lane",
              city: "Test",
              country: "DE",
            },
          },
        });
        issuerReleaseId = (
          await sales.releaseIssuer(tx, scope, {
            profileVersion: 1,
            confirmed: true,
            fields: ["legalName", "address"],
          })
        ).id;
      });
    }, 30_000);

    afterAll(async () => {
      setShippingCarrierForTests(null);
      if (fixture)
        await authDb.workspace.delete({ where: { id: fixture.workspaceId } });
      await closeDatabase();
      rmSync(folder, { force: true, recursive: true });
    });

    async function component(
      tx: DbTx,
      scope: Scope,
      quantity: number,
      stock: number,
      location = warehouse,
    ) {
      const sku = randomUUID();
      const article = await createArticle(tx, scope, {
        sku,
        name: `Component ${sku.slice(0, 6)}`,
        baseUnitCode: "piece",
        location,
        activate: true,
        master: { taxClassId },
      });
      const itemId = article.positions[0]!.id;
      if (stock) await receipt(tx, scope, itemId, stock);
      return { articleId: article.id, itemId, sku, quantity };
    }

    async function receipt(
      tx: DbTx,
      scope: Scope,
      itemId: string,
      delta: number,
    ) {
      return moveStock(tx, scope, itemId, {
        externalKey: randomUUID(),
        kind: "receipt",
        delta,
        reason: "Synthetic fixtures",
      });
    }

    async function publishBom(
      tx: DbTx,
      scope: Scope,
      articleId: string,
      components: Component[],
    ) {
      const drafted = await saveBomDraft(tx, scope, articleId, {
        description: null,
        validUntil: null,
        components: components.map(({ articleId, quantity }) => ({
          articleId,
          quantity: String(quantity),
          unitCode: "piece",
          note: null,
        })),
      });
      const draft = drafted.versions.find(({ status }) => status === "draft")!;
      return activateBom(tx, scope, articleId, draft.revision);
    }

    async function bundle(tx: DbTx, scope: Scope, components: Component[]) {
      const sku = randomUUID();
      const article = await createArticle(tx, scope, {
        sku,
        name: "Synthetic trade set",
        baseUnitCode: "piece",
        master: { articleType: "bundle", taxClassId },
      });
      await publishBom(tx, scope, article.id, components);
      await activateNewArticle(tx, scope, article.id);
      return article.id;
    }

    function offerInput(
      source: { articleId: string; setLocation?: string } | { itemId: string },
      quantity = 1,
    ) {
      return {
        ...fixture.offerInput,
        externalKey: randomUUID(),
        snapshot: {
          ...fixture.offerInput.snapshot,
          lines: [
            {
              ...source,
              quantity,
              unitNet: "20.00",
              taxBasisPoints: 1900,
              categoryId: fixture.categoryId,
              description: "Synthetic sale",
            },
          ],
        },
      };
    }

    async function order(
      tx: DbTx,
      scope: Scope,
      source: Parameters<typeof offerInput>[0],
      quantity = 1,
    ) {
      const offer = await sales.createOffer(
        tx,
        scope,
        offerInput(source, quantity),
      );
      await sales.acceptOffer(tx, scope, offer.id);
      return sales.createOrder(tx, scope, offer.id);
    }

    function book(order: Order, quantity = 1, externalKey = randomUUID()) {
      return fixture.run((tx, scope) =>
        sales.reserve(tx, scope, order.id, {
          externalKey,
          lines: [{ lineId: order.lines[0]!.id, quantity }],
        }),
      );
    }

    function target(
      order: Order,
      quantity: number,
      expectedReserved: number,
      externalKey = randomUUID(),
    ) {
      return fixture.run((tx, scope) =>
        sales.reserve(tx, scope, order.id, {
          externalKey,
          mode: "target",
          lines: [{ lineId: order.lines[0]!.id, quantity, expectedReserved }],
        }),
      );
    }

    async function balances(ids: string[]) {
      return fixture.run(async (tx) =>
        Promise.all(
          ids.map(async (id) => {
            const row = await tx.financeStockItem.findUniqueOrThrow({
              where: { id },
            });
            return [row.onHand, row.reserved];
          }),
        ),
      );
    }

    it("pins catalog variants and set versions in drafts, preserving hidden fields across sparse updates", async () => {
      const fixtureDraft = await fixture.run(async (tx, scope) => {
        const partner = await tx.financeCounterparty.create({
          data: {
            ...sales.ids(scope),
            name: "Synthetic draft customer",
            normalizedName: "synthetic draft customer",
          },
        });
        const customer = await tx.salesCustomerProfile.create({
          data: { ...sales.ids(scope), number: 88101, partnerId: partner.id },
        });
        const components = [
          await component(tx, scope, 1, 0),
          await component(tx, scope, 2, 0),
        ];
        const articleId = await bundle(tx, scope, components);
        const initial = await readBom(tx, scope, articleId);
        const saved = await createOrderDraft(tx, scope, {
          id: randomUUID(),
          customerId: customer.id,
          currency: "EUR",
          address: {
            street: "1 Test Lane",
            city: "Test",
            postalCode: "12345",
            countryCode: "DE",
          },
          lines: [
            {
              id: randomUUID(),
              articleId,
              setLocation: warehouse,
              description: "Draft set",
              unit: "piece",
              quantity: 1,
              unitNet: "30.00",
              taxBasisPoints: 1900,
              salesDescription: "Pinned set text",
              localizedTexts: { de: { articleName: "Fester Satz" } },
            },
            {
              id: randomUUID(),
              itemId: components[0]!.itemId,
              description: "Concrete stock variant",
              unit: "piece",
              quantity: 1,
              unitNet: "4.00",
              taxBasisPoints: 1900,
            },
          ],
        });
        expect(saved.lines[0]).not.toHaveProperty("setSnapshot");
        expect(saved.lines[1]).toMatchObject({
          itemId: components[0]!.itemId,
          unit: "piece",
        });
        expect(initial.activeVersionId).toBeTruthy();
        return {
          saved,
          articleId,
          components,
          originalVersion: initial.activeVersionId,
        };
      });

      await fixture.run(async (tx, scope) => {
        const { saved, articleId, components, originalVersion } = fixtureDraft;
        await publishBom(tx, scope, articleId, [
          { ...components[0]!, quantity: 3 },
          components[1]!,
        ]);
        expect((await readBom(tx, scope, articleId)).activeVersionId).not.toBe(
          originalVersion,
        );
        await tx.inventoryArticle.update({
          where: { id: components[0]!.articleId },
          data: { lifecycle: "inactive" },
        });
        expect(
          (await sales.salesOverview(tx, scope)).items.map(({ id }) => id),
        ).not.toContain(components[0]!.itemId);
        const lines = saved.lines.map(
          ({
            localizedTexts: _texts,
            salesDescription: _description,
            ...line
          }) => ({
            ...line,
            quantity: 2,
          }),
        );
        const revised = await patchOrderDraft(tx, scope, saved.id, {
          expectedVersion: saved.version,
          lines,
        });
        expect(revised.lines[0]).toMatchObject({
          quantity: 2,
          salesDescription: "Pinned set text",
          localizedTexts: { de: { articleName: "Fester Satz" } },
        });
        expect(await readOrderDraft(tx, scope, saved.id)).toEqual(revised);
        const order = await tx.financeSaleOrder.findUniqueOrThrow({
          where: { id: saved.id },
        });
        expect(
          salesOrderDraftSnapshot.parse(order.draftSnapshot).lines[0]
            ?.setSnapshot,
        ).toMatchObject({
          versionId: originalVersion,
          components: expect.arrayContaining([
            expect.objectContaining({ quantityPerSet: 1 }),
          ]),
        });
        expect(
          await tx.financeSaleLine.count({ where: { orderId: saved.id } }),
        ).toBe(0);
        const balances = await tx.financeStockItem.findMany({
          where: { id: { in: components.map(({ itemId }) => itemId) } },
          select: { reserved: true, onHand: true },
        });
        expect(balances).toEqual([
          { reserved: 0, onHand: 0 },
          { reserved: 0, onHand: 0 },
        ]);
      });

      const foreign = await fixture.run(
        (tx, scope) =>
          tx.inventoryArticle.create({
            data: {
              ...sales.ids(scope),
              sku: randomUUID(),
              name: "Foreign project service",
              unit: "hour",
              stockMode: "none",
              articleType: "service",
            },
          }),
        "owner",
        fixture.otherProjectId,
      );
      await expect(
        fixture.run((tx, scope) =>
          patchOrderDraft(tx, scope, fixtureDraft.saved.id, {
            expectedVersion: fixtureDraft.saved.version + 1,
            lines: [
              {
                ...fixtureDraft.saved.lines[0]!,
                articleId: foreign.id,
                setLocation: undefined,
                unit: "hour",
              },
            ],
          }),
        ),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("rolls back earlier components when stock for a later component is insufficient", async () => {
      const pair = await fixture.run(async (tx, scope) => {
        const parts = [
          await component(tx, scope, 1, 0),
          await component(tx, scope, 1, 0),
        ].sort((a, b) => a.itemId.localeCompare(b.itemId));
        await receipt(tx, scope, parts[0]!.itemId, 2);
        const articleId = await bundle(tx, scope, parts);
        const purchase = await order(tx, scope, {
          articleId,
          setLocation: warehouse,
        });
        return { purchase, parts, articleId };
      });
      await expect(book(pair.purchase)).rejects.toThrow("STOCK_UNAVAILABLE");
      expect(await balances(pair.parts.map((part) => part.itemId))).toEqual([
        [2, 0],
        [0, 0],
      ]);
      await fixture.run(async (tx, scope) => {
        expect(
          await tx.financeStockMovement.count({
            where: { reason: pair.purchase.id },
          }),
        ).toBe(0);
        expect(
          (await sales.orderView(tx, scope, pair.purchase.id)).lines[0]!
            .reserved,
        ).toBe(0);
        expect(
          await tx.financeStockItem.count({
            where: { articleId: pair.articleId },
          }),
        ).toBe(0);
      });
    });

    for (const opponent of [
      "same set",
      "different set",
      "individual article",
    ] as const) {
      it(`serializes competing reservations for ${opponent} on real stock`, async () => {
        const state = await fixture.run(async (tx, scope) => {
          const shared = await component(tx, scope, 1, 1);
          const firstOnly = await component(tx, scope, 2, 8);
          const secondOnly = await component(tx, scope, 1, 3);
          const articleId = await bundle(tx, scope, [shared, firstOnly]);
          const second =
            opponent === "same set"
              ? articleId
              : opponent === "different set"
                ? await bundle(tx, scope, [shared, secondOnly])
                : null;
          const preview = await readBom(tx, scope, articleId, warehouse);
          expect(preview.availability?.quantity).toBe(1);
          return {
            orders: [
              await order(tx, scope, { articleId, setLocation: warehouse }),
              await order(
                tx,
                scope,
                second
                  ? { articleId: second, setLocation: warehouse }
                  : { itemId: shared.itemId },
              ),
            ],
            shared,
            articleId,
          };
        });
        const outcomes = await Promise.allSettled(
          state.orders.map((purchase) => book(purchase)),
        );
        expect(
          outcomes.filter(({ status }) => status === "fulfilled"),
        ).toHaveLength(1);
        const invalid = outcomes.find(({ status }) => status === "rejected");
        expect(invalid).toMatchObject({
          reason: { message: "STOCK_UNAVAILABLE" },
        });
        expect(await balances([state.shared.itemId])).toEqual([[1, 1]]);
        await fixture.run(async (tx, scope) => {
          const preview = await readBom(tx, scope, state.articleId, warehouse);
          expect(preview.availability).toMatchObject({
            quantity: 0,
            limitingArticleIds: [state.shared.articleId],
          });
        });
      });
    }

    it("reflects blocked component stock without losing the frozen set position", async () => {
      const state = await fixture.run(async (tx, scope) => {
        const part = await component(tx, scope, 1, 1);
        const articleId = await bundle(tx, scope, [part]);
        const purchase = await order(tx, scope, { articleId, setLocation: warehouse });
        const { hold } = await createStockHold(tx, scope, part.itemId, {
          externalKey: randomUUID(),
          kind: "block",
          quantity: 1,
          reference: "Synthetic blocked component",
        });
        const before = await readBom(tx, scope, articleId, warehouse);
        expect(before.availability).toMatchObject({
          quantity: 0,
          components: [expect.objectContaining({ itemId: part.itemId, available: 0 })],
        });
        return { purchase, part, articleId, holdId: hold.id };
      });
      await expect(book(state.purchase)).rejects.toMatchObject({ code: "STOCK_UNAVAILABLE" });
      await fixture.run(async (tx, scope) => {
        await releaseStockHold(tx, scope, state.part.itemId, state.holdId, { externalKey: randomUUID() });
        expect((await readBom(tx, scope, state.articleId, warehouse)).availability?.quantity).toBe(1);
      });
      await expect(book(state.purchase)).resolves.toMatchObject({ id: state.purchase.id });
    });

    it("reserves and ships a set component by FEFO and returns it against the exact tracked delivery", async () => {
      const state = await fixture.run(async (tx, scope) => {
        const part = await component(tx, scope, 1, 0);
        const policy = await readTrackingPolicy(tx, scope, part.articleId);
        await changeTrackingPolicy(tx, scope, part.articleId, {
          ...policy, mode: "lot", rotation: "fefo", expiryRequired: true,
        });
        async function put(lotCode: string, expiresOn: string, quantity: number) {
          const result = await postTrackedMovement(tx, scope, part.itemId, {
            externalKey: randomUUID(), reason: "Synthetic dated intake",
            kind: "receipt", lotCode, expiresOn, quantity,
          });
          return result.traceIds[0]!;
        }
        const expired = await put("EXPIRED", "1970-01-01", 2);
        const later = await put("LATER", "2099-12-01", 1);
        const sooner = await put("SOONER", "2099-01-01", 1);
        const articleId = await bundle(tx, scope, [part]);
        const preview = await readBom(tx, scope, articleId, warehouse);
        expect(preview.availability).toMatchObject({
          quantity: 2,
          components: [expect.objectContaining({ itemId: part.itemId, onHand: 4, available: 2 })],
        });
        const purchase = await order(tx, scope, { articleId, setLocation: warehouse }, 2);
        return { purchase, part, expired, later, sooner };
      });
      const { purchase, part, expired, later, sooner } = state;
      const lineId = purchase.lines[0]!.id;
      await book(purchase, 1);
      await fixture.run(async (tx) => {
        const held = await tx.inventoryStockTraceReservation.findMany({ where: { ownerLineId: lineId } });
        expect(held).toEqual([expect.objectContaining({ traceId: sooner, quantity: 1 })]);
      });
      await book(purchase, 1);
      const pick = await fixture.run((tx, scope) =>
        previewSalesPickList(tx, scope, purchase.id, {
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      expect(pick.groups.flatMap(({ positions }) => positions)).toEqual([
        expect.objectContaining({
          lineId,
          itemId: part.itemId,
          articleId: part.articleId,
          traceId: sooner,
          lotNumber: "SOONER",
          expiryDate: "2099-01-01",
          quantity: "1",
          unitCode: "piece",
        }),
      ]);
      const dispatched = await fixture.run((tx, scope) =>
        sales.deliver(tx, scope, purchase.id, {
          externalKey: randomUUID(), deliveredOn: "2026-11-30",
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      expect(dispatched).toMatchObject({ orderId: purchase.id });
      await target(purchase, 0, 1);
      await fixture.run(async (tx, scope) => {
        const source = await tx.inventoryStockTraceMovement.findFirstOrThrow({
          where: { traceId: sooner, delta: -1, reservedDelta: -1 },
        });
        expect(await tx.inventoryStockTraceReservation.findMany({ where: { ownerLineId: lineId } })).toEqual([]);
        expect(await tx.inventoryStockTrace.findUniqueOrThrow({ where: { id: expired } })).toMatchObject({ onHand: 2, reserved: 0 });
        expect(await tx.inventoryStockTrace.findUniqueOrThrow({ where: { id: later } })).toMatchObject({ onHand: 1, reserved: 0 });
        const returned = {
          externalKey: randomUUID(), kind: "return" as const, reason: "Synthetic inspected return",
          quantity: 1, traceId: sooner, originMovementId: source.movementId,
        };
        const receipt = await postTrackedMovement(tx, scope, part.itemId, returned);
        expect(await postTrackedMovement(tx, scope, part.itemId, returned)).toEqual(receipt);
        await expect(postTrackedMovement(tx, scope, part.itemId, {
          ...returned, externalKey: randomUUID(),
        })).rejects.toMatchObject({ code: "TRACKING_RETURN_QUANTITY_INVALID" });
        expect(await tx.financeStockItem.findUniqueOrThrow({ where: { id: part.itemId } }))
          .toMatchObject({ onHand: 3, inspectionOnHand: 1, reserved: 0 });
        await postTrackedMovement(tx, scope, part.itemId, {
          ...returned, originMovementId: receipt.movementId, externalKey: randomUUID(),
          kind: "inspection_restock",
        });
        expect(await tx.financeStockItem.findUniqueOrThrow({ where: { id: part.itemId } }))
          .toMatchObject({ onHand: 4, inspectionOnHand: 0, reserved: 0 });
      });
    });

    it("keeps FIFO ordered by receipt and uses the project day for the expiry boundary", async () => {
      const part = await fixture.run(async (tx, scope) => {
        const part = await component(tx, scope, 1, 0);
        const policy = await readTrackingPolicy(tx, scope, part.articleId);
        await changeTrackingPolicy(tx, scope, part.articleId, { ...policy, mode: "lot" });
        return part;
      });
      async function receive(lotCode: string, expiresOn: "later" | "today") {
        return fixture.run(async (tx, scope) => {
          const result = await postTrackedMovement(tx, scope, part.itemId, {
            externalKey: randomUUID(), reason: "Synthetic FIFO intake",
            kind: "receipt", lotCode, quantity: 1,
            expiresOn: expiresOn === "today" ? await projectDay(tx, scope) : "2099-12-01",
          });
          return result.traceIds[0]!;
        });
      }
      const earlier = await receive("FIRST-RECEIPT", "later");
      const today = await receive("SECOND-RECEIPT", "today");
      await fixture.run(async (tx, scope) => {
        const fifo = await postTrackedMovement(tx, scope, part.itemId, {
          externalKey: randomUUID(), reason: "Synthetic FIFO picking", kind: "withdrawal", quantity: 1,
        });
        expect(fifo.traceIds).toEqual([earlier]);
        const sameLocalDay = await postTrackedMovement(tx, scope, part.itemId, {
          externalKey: randomUUID(), reason: "Synthetic same-day expiry", kind: "withdrawal", quantity: 1,
        });
        expect(sameLocalDay.traceIds).toEqual([today]);
      });
    });

    it("allows only one concurrent Sales order to reserve the last tracked serial", async () => {
      const serial = randomUUID();
      const { purchases, traceId } = await fixture.run(async (tx, scope) => {
        const part = await component(tx, scope, 1, 0);
        const policy = await readTrackingPolicy(tx, scope, part.articleId);
        await changeTrackingPolicy(tx, scope, part.articleId, { ...policy, mode: "serial" });
        const { traceIds } = await postTrackedMovement(tx, scope, part.itemId, {
          externalKey: randomUUID(), reason: "Synthetic one-off unit",
          kind: "receipt", serial, quantity: 1,
        });
        const source = { itemId: part.itemId };
        return {
          traceId: traceIds[0]!,
          purchases: [await order(tx, scope, source), await order(tx, scope, source)],
        };
      });
      const outcomes = await Promise.allSettled(purchases.map((purchase) => book(purchase)));
      expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      expect(outcomes.find(({ status }) => status === "rejected")).toMatchObject({
        reason: { code: "STOCK_UNAVAILABLE" },
      });
      const winner = purchases[outcomes.findIndex(({ status }) => status === "fulfilled")]!;
      await fixture.run(async (tx, scope) => {
        expect(await tx.inventoryStockTraceReservation.findMany({ where: { traceId } }))
          .toEqual([expect.objectContaining({ quantity: 1 })]);
        const pick = await previewSalesPickList(tx, scope, winner.id, {});
        expect(pick.groups.flatMap(({ positions }) => positions)).toEqual([
          expect.objectContaining({ traceId, serialNumber: serial, lotNumber: null, quantity: "1" }),
        ]);
      });
    });

    it("observes the contender waiting on the same project advisory lock", async () => {
      const purchases = await fixture.run(async (tx, scope) => {
        const part = await component(tx, scope, 1, 1);
        const articleId = await bundle(tx, scope, [part]);
        return [
          await order(tx, scope, { articleId, setLocation: warehouse }),
          await order(tx, scope, { itemId: part.itemId }),
        ] as const;
      });
      let onHeld!: () => void;
      const held = new Promise<void>((resolve) => {
        onHeld = resolve;
      });
      const first = fixture.run(async (tx, scope) => {
        onHeld();
        let waiting = false;
        for (let attempt = 0; attempt < 75 && !waiting; attempt++) {
          const [locks] = await tx.$queryRaw<[{ waiting: boolean }]>`
            SELECT EXISTS (
              SELECT FROM pg_locks holder
              JOIN pg_locks contender USING (locktype, database, classid, objid, objsubid)
              WHERE holder.locktype = 'advisory'
                AND holder.pid = pg_backend_pid()
                AND holder.granted
                AND NOT contender.granted
            ) AS waiting
          `;
          waiting = locks.waiting;
          if (!waiting) await delay(10);
        }
        expect(waiting).toBe(true);
        return sales.reserve(tx, scope, purchases[0].id, {
          externalKey: randomUUID(),
          lines: [{ lineId: purchases[0].lines[0]!.id, quantity: 1 }],
        });
      });
      const contender = held.then(() => book(purchases[1]));
      const results = await Promise.allSettled([first, contender]);
      expect(results).toMatchObject([
        { status: "fulfilled", value: { lines: [{ reserved: 1 }] } },
        { status: "rejected", reason: { message: "STOCK_UNAVAILABLE" } },
      ]);
    });

    it("releases amended quantities and prevents replay from reopening or double-booking reservations", async () => {
      const state = await fixture.run(async (tx, scope) => {
        const part = await component(tx, scope, 2, 10);
        const articleId = await bundle(tx, scope, [part]);
        return {
          part,
          purchase: await order(
            tx,
            scope,
            { articleId, setLocation: warehouse },
            4,
          ),
        };
      });
      const { purchase, part } = state;
      const reserveKey = randomUUID();
      await Promise.all([
        book(purchase, 1, reserveKey),
        book(purchase, 1, reserveKey),
      ]);
      expect(await balances([part.itemId])).toEqual([[10, 2]]);
      await expect(book(purchase, 2, reserveKey)).rejects.toThrow(
        "RETRY_CONFLICT",
      );

      await target(purchase, 3, 1);
      expect(await balances([part.itemId])).toEqual([[10, 6]]);
      const releaseKey = randomUUID();
      await target(purchase, 1, 3, releaseKey);
      await target(purchase, 1, 3, releaseKey);
      await expect(target(purchase, 0, 3)).rejects.toThrow(
        "SET_RESERVATION_CHANGED",
      );
      expect(await balances([part.itemId])).toEqual([[10, 2]]);
      const noopKey = randomUUID();
      await target(purchase, 1, 1, noopKey);
      await target(purchase, 2, 1);
      await target(purchase, 1, 1, noopKey);
      expect(await balances([part.itemId])).toEqual([[10, 4]]);

      await fixture.run(async (tx, scope) => {
        const cancellation = {
          lineId: purchase.lines[0]!.id,
          quantity: 1,
          expectedCanceled: 0,
          externalKey: randomUUID(),
        };
        const partial = await cancelOrderWithHistory(
          tx,
          scope,
          purchase.id,
          cancellation,
        );
        expect(partial.lines[0]).toMatchObject({
          reserved: 2,
          canceled: 1,
          outstanding: 3,
        });
        expect(
          await cancelOrderWithHistory(tx, scope, purchase.id, cancellation),
        ).toEqual(partial);
        expect(
          await tx.financeStockMovement.count({
            where: {
              reason: purchase.id,
              kind: "cancellation",
              reservedDelta: 0,
            },
          }),
        ).toBe(2);

        for (let attempt = 0; attempt < 2; attempt++)
          await cancelOrderWithHistory(tx, scope, purchase.id, {
            lineId: purchase.lines[0]!.id,
          });
        const completed = await sales.orderView(tx, scope, purchase.id);
        expect(completed.lines[0]).toMatchObject({
          reserved: 0,
          canceled: 4,
          outstanding: 0,
        });
        expect(completed.orderRevision).toBe(3);
        expect(
          await cancelOrderWithHistory(tx, scope, purchase.id, cancellation),
        ).toEqual(completed);
        await expect(
          cancelOrderWithHistory(tx, scope, purchase.id, {
            ...cancellation,
            quantity: 2,
          }),
        ).rejects.toMatchObject({ code: "RETRY_CONFLICT" });
        expect(
          await listOrderRevisions(tx, scope, purchase.id, {}),
        ).toMatchObject({
          total: 2,
          items: [
            {
              revision: 3,
              kind: "cancellation",
              lines: [
                {
                  before: { canceled: 1, open: 3, reserved: 2 },
                  after: { canceled: 4, open: 0, reserved: 0 },
                  reservationReleased: 2,
                },
              ],
            },
            {
              revision: 2,
              kind: "cancellation",
              lines: [
                {
                  before: { canceled: 0, open: 4, reserved: 2 },
                  after: { canceled: 1, open: 3, reserved: 2 },
                  reservationReleased: 0,
                },
              ],
            },
          ],
        });
      });
      expect(await balances([part.itemId])).toEqual([[10, 0]]);
    });

    it("rechecks the pinned set on increases while still allowing commitments to be canceled", async () => {
      const { purchase, pinned, replacement } = await fixture.run(
        async (tx, scope) => {
          const pinned = await component(tx, scope, 2, 10);
          const replacement = await component(tx, scope, 1, 10);
          const articleId = await bundle(tx, scope, [pinned]);
          const purchase = await order(
            tx,
            scope,
            { articleId, setLocation: warehouse },
            2,
          );
          await publishBom(tx, scope, articleId, [replacement]);
          return { purchase, pinned, replacement };
        },
      );
      const line = purchase.lines[0]!;
      const stocks = [pinned.itemId, replacement.itemId];
      await book(purchase, 2);
      const increase = {
        kind: "amendment",
        expectedVersion: purchase.version,
        reason: "Synthetic increase against the sold set",
        lines: [{ lineId: line.id, openQuantity: 3 }],
      };
      const approve = async (change: object) =>
        fixture.run(async (tx, scope) => {
          const { approvalHash } = await previewOrderRevision(
            tx,
            scope,
            purchase.id,
            change,
          );
          return approveOrderRevision(tx, scope, purchase.id, {
            ...change,
            approvalHash,
            externalKey: randomUUID(),
            confirmed: true,
          });
        });
      expect(await approve(increase)).toMatchObject({
        revision: 2,
        lines: [
          {
            before: { ordered: 2, reserved: 2 },
            after: { ordered: 3, open: 3, reserved: 2 },
            reservationReleased: 0,
          },
        ],
      });
      expect(await balances(stocks)).toEqual([
        [10, 4],
        [10, 0],
      ]);

      const next = {
        ...increase,
        expectedVersion: purchase.version + 1,
        lines: [{ lineId: line.id, openQuantity: 4 }],
      };
      const reviewed = await fixture.run((tx, scope) =>
        previewOrderRevision(tx, scope, purchase.id, next),
      );
      await fixture.run((tx) =>
        tx.inventoryArticle.update({
          where: { id: pinned.articleId },
          data: { taxClassId: null },
        }),
      );
      await expect(
        fixture.run((tx, scope) =>
          approveOrderRevision(tx, scope, purchase.id, {
            ...next,
            externalKey: randomUUID(),
            approvalHash: reviewed.approvalHash,
            confirmed: true,
          }),
        ),
      ).rejects.toMatchObject({ code: "SALE_BUNDLE_TAX_CLASS_UNSUPPORTED" });
      expect(
        await fixture.run((tx, scope) =>
          listOrderRevisions(tx, scope, purchase.id, {}),
        ),
      ).toMatchObject({ total: 1 });
      expect(await balances(stocks)).toEqual([
        [10, 4],
        [10, 0],
      ]);

      expect(
        await approve({
          kind: "cancellation",
          expectedVersion: next.expectedVersion,
          reason: "Synthetic cancellation on the pinned set",
          lines: [{ lineId: line.id, quantity: 2 }],
        }),
      ).toMatchObject({
        revision: 3,
        lines: [
          {
            before: { open: 3, reserved: 2 },
            after: { open: 1, reserved: 1, canceled: 2 },
            reservationReleased: 1,
          },
        ],
      });
      expect(await balances(stocks)).toEqual([
        [10, 2],
        [10, 0],
      ]);
      const saved = await fixture.run((tx, scope) =>
        sales.orderView(tx, scope, purchase.id),
      );
      expect(saved.lines[0]!.setSnapshot).toEqual(line.setSnapshot);
    });

    it("assesses a historical order against frozen component identities without deriving CE applicability for the set", async () => {
      await fixture.run(async (tx, scope) => {
        const original = await component(tx, scope, 1, 10);
        const replacement = await component(tx, scope, 2, 10);
        const articleId = await bundle(tx, scope, [original]);
        const purchase = await order(tx, scope, {
          articleId,
          setLocation: warehouse,
        });
        const line = purchase.lines[0]!;
        await publishBom(tx, scope, articleId, [replacement]);

        const project = await tx.project.findUniqueOrThrow({
          where: { id: scope.projectId },
          select: { language: true },
        });
        const profile = await createSafetyProfile(tx, scope, {
          key: "historical-set-check",
          label: "Historical set check",
          baseVersion: null,
          channel: "internal",
          market: "DE",
          language: project.language,
          rules: ["identity", "ce"],
          warningLanguages: [],
          requireModel: false,
          requireGtin: false,
          includeComponents: true,
        });
        for (const part of [original, replacement]) {
          const article = await tx.inventoryArticle.findUniqueOrThrow({
            where: { id: part.articleId },
            select: { version: true },
          });
          await writeProductSafety(tx, scope, part.articleId, {
            version: article.version,
            model: null,
            responsible: null,
            warningApplicability: { state: "unknown", reason: null },
            ce: {
              state: "not_applicable",
              reason: "Synthetic fixture scope",
              marking: null,
            },
          });
        }
        const context = {
          channel: profile.channel,
          market: profile.market,
          language: profile.language,
          profileId: profile.id,
        };
        const historical = await assessProductSafety(tx, scope, articleId, {
          ...context,
          orderLineId: line.id,
        });
        const current = await assessProductSafety(
          tx,
          scope,
          articleId,
          context,
        );
        expect(historical).toMatchObject({
          history: "current_assessment_of_order",
          status: "incomplete",
          set: {
            version: 1,
            orderLineId: line.id,
            componentIds: [original.articleId],
          },
          product: { identity: { articleId }, ce: { state: "unknown" } },
          issues: [{ code: "CE_APPLICABILITY_UNKNOWN", articleId }],
          items: [
            {
              identity: { articleId: original.articleId },
              ce: { state: "not_applicable" },
            },
          ],
        });
        expect(current).toMatchObject({
          history: "current_article",
          set: {
            version: 2,
            orderLineId: null,
            componentIds: [replacement.articleId],
          },
          items: [{ identity: { articleId: replacement.articleId } }],
        });
        expect(
          (await sales.orderView(tx, scope, purchase.id)).lines[0],
        ).toEqual(line);
        await expect(
          assessProductSafety(tx, scope, replacement.articleId, {
            ...context,
            orderLineId: line.id,
          }),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
      });
    });

    it("pins the sold BOM across versions, invoices one discounted line, ships whole sets and returns the original components", async () => {
      const state = await fixture.run(async (tx, scope) => {
        const device = await component(tx, scope, 1, 10);
        const filter = await component(tx, scope, 2, 12);
        const articleId = await bundle(tx, scope, [device, filter]);
        const input = offerInput({ articleId, setLocation: warehouse }, 3);
        const manual = {
          description: "Manual service",
          quantity: 1,
          unitNet: "1.00",
          taxBasisPoints: 1900,
        };
        const previous = await sales.createOffer(tx, scope, {
          ...input,
          snapshot: {
            ...input.snapshot,
            lines: [manual, ...input.snapshot.lines],
          },
        });
        expect(previous).not.toHaveProperty("setSnapshots");
        await publishBom(tx, scope, articleId, [
          device,
          { ...filter, quantity: 3 },
        ]);
        const revised = await sales.createOffer(tx, scope, {
          ...input,
          revision: 2,
          snapshot: {
            ...input.snapshot,
            lines: [
              {
                ...input.snapshot.lines[0]!,
                priceSource: "manual",
                discountBasisPoints: 2500,
              },
              manual,
            ],
          },
        });
        expect(
          await sales.acceptOffer(tx, scope, revised.id),
        ).not.toHaveProperty("setSnapshots");
        const purchase = await sales.createOrder(tx, scope, revised.id);

        const next = await order(tx, scope, {
          articleId,
          setLocation: warehouse,
        });
        expect(next.lines[0]).toMatchObject({ setSnapshot: { version: 2 } });
        expect(purchase.lines[0]).toMatchObject({
          itemId: null,
          unitNet: "15.00",
          setSnapshot: { version: 1 },
        });
        await expect(
          sales.deliver(tx, scope, purchase.id, {
            externalKey: randomUUID(),
            deliveredOn: "2026-12-03",
            lines: [{ lineId: purchase.lines[0]!.id, quantity: 1 }],
          }),
        ).rejects.toThrow("QUANTITY_NOT_RESERVED");
        return { purchase, device, filter };
      });
      const { purchase, device, filter } = state;
      const lineId = purchase.lines[0]!.id;
      const itemIds = [device.itemId, filter.itemId];
      await book(purchase, 2);
      await fixture.run(async (tx, scope) => {
        const overview = await shipping.shippingOverview(tx, scope);
        expect(overview.pendingBundlePicks).toContainEqual(
          expect.objectContaining({
            lineId,
            version: 1,
            quantity: 2,
            location: warehouse,
            components: [
              expect.objectContaining({ sku: device.sku, quantity: 2 }),
              expect.objectContaining({ sku: filter.sku, quantity: 4 }),
            ],
          }),
        );
      });
      expect(await balances(itemIds)).toEqual([
        [10, 2],
        [12, 4],
      ]);
      const delivery = await fixture.run(async (tx, scope) => {
        const request = {
          externalKey: randomUUID(),
          deliveredOn: "2026-12-03",
          lines: [{ lineId, quantity: 1 }],
        };
        const delivered = await sales.deliver(tx, scope, purchase.id, request);
        expect((await sales.deliver(tx, scope, purchase.id, request)).id).toBe(
          delivered.id,
        );
        const issued = await sales.issueDelivery(tx, scope, delivered.id, {
          issuerReleaseId,
          issueDate: "2026-12-03",
          dueDate: "2026-12-03",
          confirmed: true,
        });
        expect(issued.snapshot).toMatchObject({
          total: "17.85",
          lines: [
            {
              lineId,
              quantity: 1,
              unitNet: "15.00",
              amount: "15.00",
              tax: "2.85",
            },
          ],
        });
        const shippingLines = await sales.fulfilmentReference(
          tx,
          scope,
          delivered.id,
        );
        expect(shippingLines.setPicking).toMatchObject([
          {
            lineId,
            version: 1,
            location: warehouse,
            components: [
              { sku: device.sku, quantity: 1 },
              { sku: filter.sku, quantity: 2 },
            ],
          },
        ]);
        return delivered;
      });
      expect(await balances(itemIds)).toEqual([
        [9, 1],
        [10, 2],
      ]);
      await target(purchase, 2, 1);
      expect(await balances(itemIds)).toEqual([
        [9, 2],
        [10, 4],
      ]);
      const cancellation = {
        lineId,
        quantity: 1,
        expectedCanceled: 0,
        externalKey: randomUUID(),
      };
      await fixture.run(async (tx, scope) => {
        const partial = await sales.cancelRemainder(
          tx,
          scope,
          purchase.id,
          cancellation,
        );
        expect(partial.status).toBe("open");
        expect(partial.lines[0]).toMatchObject({
          delivered: 1,
          canceled: 1,
          reserved: 1,
          outstanding: 1,
          quantity: 3,
        });
        expect(
          await sales.cancelRemainder(tx, scope, purchase.id, cancellation),
        ).toEqual(partial);
        await expect(
          sales.cancelRemainder(tx, scope, purchase.id, {
            ...cancellation,
            externalKey: randomUUID(),
          }),
        ).rejects.toThrow("SET_CANCELLATION_CHANGED");
      });
      expect(await balances(itemIds)).toEqual([
        [9, 1],
        [10, 2],
      ]);
      await fixture.run((tx, scope) =>
        sales.cancelRemainder(tx, scope, purchase.id),
      );
      expect(await balances(itemIds)).toEqual([
        [9, 0],
        [10, 0],
      ]);

      const outbound = await fixture.run((tx, scope) =>
        shipping.createShipment(tx, scope, {
          externalKey: randomUUID(),
          deliveryId: delivery.id,
          carrier: carrier.id,
          service: "test-parcel",
          parcel: fixture.parcel,
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      expect(
        (await shipping.bookShipment(fixture.scope(), outbound.id))
          .bookingState,
      ).toBe("booked");
      await fixture.run(async (tx, scope) => {
        const returned = await shipping.createReturn(tx, scope, outbound.id, {
          externalKey: randomUUID(),
          reason: "Test return",
          customerMessage: "Synthetic return",
        });
        await shipping.receiveReturn(tx, scope, returned.id);
        await shipping.receiveReturn(tx, scope, returned.id);
        expect(
          await tx.financeStockMovement.count({
            where: {
              kind: "return_inspection_receipt",
              itemId: { in: itemIds },
            },
          }),
        ).toBe(2);
        const positions = await Promise.all(
          itemIds.map((id) =>
            tx.financeStockItem.findUniqueOrThrow({
              where: { id },
              select: { onHand: true, inspectionOnHand: true },
            }),
          ),
        );
        expect(positions).toEqual([
          { onHand: 9, inspectionOnHand: 1 },
          { onHand: 10, inspectionOnHand: 2 },
        ]);
        const toInspect = await readReturnDetail(tx, scope, returned.id);
        await recordReturnDisposition(tx, scope, returned.id, {
          requestId: randomUUID(),
          confirmed: true,
          lines: [
            {
              receiptId: toInspect.receipts[0]!.id,
              lineId,
              quantity: 1,
              result: "good",
              decision: "restock",
              reason: "Matched all original set components",
            },
          ],
        });
        expect(
          await tx.financeStockMovement.count({
            where: {
              kind: "return_inspection_restock",
              itemId: { in: itemIds },
            },
          }),
        ).toBe(2);
        expect(
          await tx.financeStockMovement.count({
            where: { kind: "delivery", reason: purchase.id },
          }),
        ).toBe(2);

        const context = await readReturnReplacementContext(
          tx,
          scope,
          returned.id,
        );
        const proposal = {
          dispositionLineId: context.eligible[0]!.dispositionLineId,
          quantity: 1,
          resolution: "replacement_only",
          reason: "Replace the confirmed original set",
        };
        const preview = await previewReturnReplacement(
          tx,
          scope,
          returned.id,
          proposal,
        );
        const approved = await approveReturnReplacement(
          tx,
          scope,
          returned.id,
          {
            ...proposal,
            requestId: randomUUID(),
            approvalHash: preview.approvalHash,
            confirmed: true,
          },
        );
        const { replacementOrderId, replacementOrderLineId } = approved;
        const replacement = await sales.orderView(
          tx,
          scope,
          replacementOrderId,
        );
        expect(replacement.lines[0]).toMatchObject({
          id: replacementOrderLineId,
          quantity: 1,
          unitNet: "0.00",
          setSnapshot: { version: 1 },
        });
        expect(replacement.lines[0]?.setSnapshot).toEqual(
          purchase.lines[0]?.setSnapshot,
        );
        await sales.reserve(tx, scope, replacementOrderId, {
          externalKey: randomUUID(),
          lines: [{ lineId: replacementOrderLineId, quantity: 1 }],
        });
        const replacementDelivery = await sales.deliver(
          tx,
          scope,
          replacementOrderId,
          {
            externalKey: randomUUID(),
            deliveredOn: "2026-12-12",
            lines: [{ lineId: replacementOrderLineId, quantity: 1 }],
          },
        );
        await expect(
          sales.issueDelivery(tx, scope, replacementDelivery.id, {
            issuerReleaseId,
            issueDate: "2026-12-12",
            dueDate: "2026-12-12",
            confirmed: true,
          }),
        ).rejects.toMatchObject({ code: "SALES_REPLACEMENT_NOT_INVOICEABLE" });
        expect(await sales.orderView(tx, scope, purchase.id)).toMatchObject({
          deliveries: [{ id: delivery.id }],
          lines: [{ delivered: 1, unitNet: "15.00" }, { delivered: 0 }],
          invoices: [{ deliveryId: delivery.id }],
        });
      });
      expect(await balances(itemIds)).toEqual([
        [9, 0],
        [10, 0],
      ]);
    });

    it("uses the distinct actual destination and checks address amendments and each dispatch", async () => {
      const fixtureState = await fixture.run(async (tx, scope) => {
        const part = await component(tx, scope, 1, 6);
        const first = offerInput({ itemId: part.itemId }, 2);
        const approved = await sales.createOffer(tx, scope, {
          ...first,
          snapshot: {
            ...first.snapshot,
            destination: { kind: "delivery", country: "NL" },
          },
        });
        await sales.acceptOffer(tx, scope, approved.id);
        const purchase = await sales.createOrder(tx, scope, approved.id);
        const current = await tx.inventoryArticle.findUniqueOrThrow({
          where: { id: part.articleId },
        });
        await saveCountryRestrictions(tx, scope, part.articleId, {
          version: current.version,
          rules: [
            {
              mode: "deny",
              countries: ["FR"],
              actions: ["accept", "reserve", "dispatch"],
              startAt: null,
              endAt: null,
              reason: "Synthetic French market restriction",
              source: null,
            },
          ],
        });
        const different = offerInput({ itemId: part.itemId });
        const refused = await sales.createOffer(tx, scope, {
          ...different,
          snapshot: {
            ...different.snapshot,
            destination: { kind: "delivery", country: "FR" },
          },
        });
        const unknown = await sales.createOffer(
          tx,
          scope,
          offerInput({ itemId: part.itemId }),
        );
        return { part, purchase, approved, refused, unknown };
      });
      const { part, purchase, approved, refused, unknown } = fixtureState;
      expect(
        (approved.snapshot as { recipient: { country: string } }).recipient
          .country,
      ).toBe("DE");
      await expect(
        fixture.run((tx, scope) => sales.acceptOffer(tx, scope, refused.id)),
      ).rejects.toThrow("PRODUCT_OPERATION_BLOCKED");
      await expect(
        fixture.run((tx, scope) => sales.acceptOffer(tx, scope, unknown.id)),
      ).rejects.toThrow("PRODUCT_OPERATION_INCOMPLETE");
      const amended = await fixture.run((tx, scope) =>
        changeOrderDestination(tx, scope, purchase.id, {
          expectedVersion: purchase.version,
          destination: { kind: "delivery", country: "FR" },
        }),
      );
      await expect(book(purchase, 1)).rejects.toThrow(
        "PRODUCT_OPERATION_BLOCKED",
      );
      expect(await balances([part.itemId])).toEqual([[6, 0]]);
      await expect(
        fixture.run((tx, scope) =>
          changeOrderDestination(tx, scope, purchase.id, {
            expectedVersion: purchase.version,
            destination: { kind: "delivery", country: "NL" },
          }),
        ),
      ).rejects.toThrow("ORDER_VERSION_CONFLICT");
      await fixture.run((tx, scope) =>
        changeOrderDestination(tx, scope, purchase.id, {
          expectedVersion: amended.version,
          destination: { kind: "delivery", country: "NL" },
        }),
      );
      const reservationKey = randomUUID();
      await book(purchase, 2, reservationKey);
      await book(purchase, 2, reservationKey);
      const positions = [{ lineId: purchase.lines[0]!.id, quantity: 1 }];
      const delivery = {
        externalKey: randomUUID(),
        deliveredOn: "2026-11-29",
        lines: positions,
      };
      await expect(
        fixture.run((tx, scope) =>
          sales.deliver(tx, scope, purchase.id, {
            ...delivery,
            destination: { kind: "delivery", country: "FR" },
          }),
        ),
      ).rejects.toThrow("PRODUCT_OPERATION_BLOCKED");
      expect(await balances([part.itemId])).toEqual([[6, 2]]);
      const recorded = await fixture.run((tx, scope) =>
        sales.deliver(tx, scope, purchase.id, {
          ...delivery,
          destination: { kind: "delivery", country: "NL" },
        }),
      );
      expect(recorded.destination).toEqual({ kind: "delivery", country: "NL" });
      expect(await balances([part.itemId])).toEqual([[5, 1]]);
      expect(
        await fixture.run((tx) =>
          tx.financeSaleOffer.findUniqueOrThrow({
            where: { id: approved.id },
            select: { snapshot: true },
          }),
        ),
      ).toEqual({ snapshot: approved.snapshot });
    });

    it("orders recall activation before a competing reservation against the frozen set", async () => {
      const { oldPart, newPart, purchase, recall } = await fixture.run(
        async (tx, scope) => {
          const oldPart = await component(tx, scope, 2, 10);
          const newPart = await component(tx, scope, 1, 10);
          const articleId = await bundle(tx, scope, [oldPart]);
          const purchase = await order(
            tx,
            scope,
            { articleId, setLocation: warehouse },
            2,
          );
          await sales.reserve(tx, scope, purchase.id, {
            externalKey: randomUUID(),
            lines: [{ lineId: purchase.lines[0]!.id, quantity: 1 }],
          });
          await publishBom(tx, scope, articleId, [newPart]);
          const recall = await createProductRecall(tx, scope, {
            title: "Synthetic old component hold",
            reason: "Fixture facts",
            source: null,
            effectiveAt: new Date(Date.now() - 1000).toISOString(),
            articleIds: [oldPart.articleId],
          });
          return { oldPart, newPart, purchase, recall };
        },
      );
      const pick = await fixture.run((tx, scope) =>
        previewSalesPickList(tx, scope, purchase.id, {}),
      );
      expect(pick.groups.flatMap(({ positions }) => positions)).toEqual([
        expect.objectContaining({ itemId: oldPart.itemId, quantity: "2" }),
      ]);
      let onHeld!: () => void;
      const held = new Promise<void>((resolve) => {
        onHeld = resolve;
      });
      const activation = fixture.run(async (tx, scope) => {
        await transitionProductRecall(tx, scope, recall.id, "activate", {
          revision: recall.revision,
          reason: "Fixture inspection",
        });
        onHeld();
        let waiting = false;
        for (let attempt = 0; attempt < 75 && !waiting; attempt++) {
          const [locks] = await tx.$queryRaw<[{ waiting: boolean }]>`
            SELECT EXISTS (
              SELECT FROM pg_locks holder
              JOIN pg_locks contender USING (locktype, database, classid, objid, objsubid)
              WHERE holder.locktype = 'advisory'
                AND holder.pid = pg_backend_pid()
                AND holder.granted
                AND NOT contender.granted
            ) AS waiting
          `;
          waiting = locks.waiting;
          if (!waiting) await delay(10);
        }
        expect(waiting).toBe(true);
      });
      const reservation = held.then(() => book(purchase));
      expect(await Promise.allSettled([activation, reservation])).toMatchObject(
        [
          { status: "fulfilled" },
          { status: "rejected", reason: { code: "PRODUCT_OPERATION_BLOCKED" } },
        ],
      );
      await expect(
        fixture.run((tx, scope) =>
          confirmSalesPickList(tx, scope, purchase.id, {
            requestId: randomUUID(),
            previewToken: pick.previewToken,
          }),
        ),
      ).rejects.toMatchObject({ code: "PICK_LIST_STALE" });

      await expect(
        fixture.run((tx, scope) =>
          sales.deliver(tx, scope, purchase.id, {
            externalKey: randomUUID(),
            deliveredOn: "2026-11-29",
            lines: [{ lineId: purchase.lines[0]!.id, quantity: 1 }],
          }),
        ),
      ).rejects.toMatchObject({
        code: "PRODUCT_OPERATION_BLOCKED",
        detail: {
          assessment: {
            issues: [
              {
                code: "PRODUCT_RECALL_HOLD",
                articleId: oldPart.articleId,
                sourceId: recall.id,
              },
            ],
          },
        },
      });
      expect(await balances([oldPart.itemId, newPart.itemId])).toEqual([
        [10, 2],
        [10, 0],
      ]);
      const impact = recallImpact.parse(
        await fixture.run(async (tx, scope) =>
          traceProductRecall(
            tx,
            scope,
            await readProductRecall(tx, scope, recall.id),
          ),
        ),
      );
      const salesImpact = impact.providers.find(
        ({ module }) => module === "sales",
      );
      expect(salesImpact).toMatchObject({
        status: "available",
        items: expect.arrayContaining([
          expect.objectContaining({
            kind: "offer",
            affected: expect.arrayContaining([
              expect.objectContaining({
                articleId: oldPart.articleId,
                source: "set_component",
                quantity: "4",
              }),
            ]),
          }),
          expect.objectContaining({
            id: purchase.id,
            kind: "reservation",
            affected: [
              {
                articleId: oldPart.articleId,
                source: "set_component",
                lineId: purchase.lines[0]!.id,
                position: 1,
                quantity: "2",
              },
            ],
          }),
        ]),
      });
      const logisticsImpact = impact.providers.find(
        ({ module }) => module === "logistics",
      );
      expect(logisticsImpact?.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "pick",
            relatedId: purchase.id,
            affected: expect.arrayContaining([
              expect.objectContaining({
                articleId: oldPart.articleId,
                source: "set_component",
                quantity: "2",
              }),
            ]),
          }),
        ]),
      );
      await target(purchase, 0, 1);
      const closed = await fixture.run((tx, scope) =>
        sales.cancelRemainder(tx, scope, purchase.id),
      );
      expect(closed.status).toBe("closed");
      expect(closed.lines[0]!.setSnapshot).toEqual(
        purchase.lines[0]!.setSnapshot,
      );
      expect(await balances([oldPart.itemId, newPart.itemId])).toEqual([
        [10, 0],
        [10, 0],
      ]);
    });

    it("rechecks the carrier handoff after lookup and blocks a previously produced outbound label", async () => {
      const { part, outbound, alreadyBooked, recall } = await fixture.run(
        async (tx, scope) => {
          const part = await component(tx, scope, 1, 6);
          const purchase = await order(tx, scope, { itemId: part.itemId }, 2);
          const lines = [{ lineId: purchase.lines[0]!.id, quantity: 2 }];
          await sales.reserve(tx, scope, purchase.id, {
            externalKey: randomUUID(),
            lines,
          });
          const recorded = await sales.deliver(tx, scope, purchase.id, {
            externalKey: randomUUID(),
            deliveredOn: "2026-11-29",
            lines,
          });
          const parcel = {
            deliveryId: recorded.id,
            carrier: carrier.id,
            service: "test-parcel",
            parcel: fixture.parcel,
            lines: [{ lineId: purchase.lines[0]!.id, quantity: 1 }],
          };
          const outbound = await shipping.createShipment(tx, scope, {
            ...parcel,
            externalKey: randomUUID(),
          });
          const alreadyBooked = await shipping.createShipment(tx, scope, {
            ...parcel,
            externalKey: randomUUID(),
          });
          const recall = await createProductRecall(tx, scope, {
            title: "Synthetic hold during provider lookup",
            reason: "Fixture transport hold",
            source: null,
            effectiveAt: new Date(Date.now() - 1000).toISOString(),
            articleIds: [part.articleId],
          });
          return { part, outbound, alreadyBooked, recall };
        },
      );
      const ready = await shipping.bookShipment(
        fixture.scope(),
        alreadyBooked.id,
      );
      expect(ready).toMatchObject({
        bookingState: "booked",
        status: "label_created",
      });
      const attemptsBefore = carrier.data().attempts;
      const lookup = carrier.lookup.bind(carrier);
      const simulatedGap = vi
        .spyOn(carrier, "lookup")
        .mockImplementationOnce(async (reference) => {
          await fixture.run((tx, scope) =>
            transitionProductRecall(tx, scope, recall.id, "activate", {
              revision: recall.revision,
              reason: "Activate before provider write",
            }),
          );
          return lookup(reference);
        });
      try {
        await expect(
          shipping.bookShipment(fixture.scope(), outbound.id),
        ).rejects.toThrow("PRODUCT_OPERATION_BLOCKED");
      } finally {
        simulatedGap.mockRestore();
      }
      expect(carrier.data().attempts).toBe(attemptsBefore);
      expect(
        await fixture.run((tx, scope) =>
          shipping.shipment(tx, scope, outbound.id),
        ),
      ).toMatchObject({ bookingState: "pending", bookingId: null });
      await expect(
        fixture.run((tx, scope) => shipping.shipmentLabel(tx, scope, ready.id)),
      ).rejects.toThrow("PRODUCT_OPERATION_BLOCKED");
      expect(
        await fixture.run((tx, scope) =>
          shipping.shipment(tx, scope, ready.id),
        ),
      ).toMatchObject({ labelFileId: ready.labelFileId });
      const returned = await fixture.run((tx, scope) =>
        shipping.createReturn(tx, scope, ready.id, {
          externalKey: randomUUID(),
          reason: "Fixture recall",
          customerMessage: "Synthetic return",
          returnTransport: {
            carrier: carrier.id,
            service: "separate-return",
            mode: "road",
            packaging: "Return crate",
            condition: "damaged",
            weightGrams: 720,
            lengthMm: 210,
            widthMm: 110,
            heightMm: 110,
          },
        }),
      );
      const returnReview = await fixture.run((tx, scope) =>
        shipping.previewShipmentOperation(tx, scope, returned.shipmentId),
      );
      expect(returnReview).toMatchObject({
        action: "return_transport",
        decision: "allowed",
        shipment: {
          service: "separate-return",
          condition: "damaged",
          weightGrams: 720,
        },
      });
      await fixture.run((tx, scope) =>
        shipping.receiveReturn(tx, scope, returned.id),
      );
      await fixture.run((tx, scope) =>
        shipping.receiveReturn(tx, scope, returned.id),
      );
      const impact = recallImpact.parse(
        await fixture.run(async (tx, scope) =>
          traceProductRecall(
            tx,
            scope,
            await readProductRecall(tx, scope, recall.id),
          ),
        ),
      );
      expect(
        impact.providers.find(({ module }) => module === "sales")?.items,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "delivery",
            id: ready.deliveryId,
            affected: expect.arrayContaining([
              expect.objectContaining({
                articleId: part.articleId,
                quantity: "2",
                source: "article",
              }),
            ]),
          }),
        ]),
      );
      expect(
        impact.providers.find(({ module }) => module === "logistics")?.items,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: "shipment", id: ready.id }),
          expect.objectContaining({
            kind: "return",
            id: returned.id,
            state: "received",
            affected: expect.arrayContaining([
              expect.objectContaining({
                articleId: part.articleId,
                quantity: "1",
                source: "article",
              }),
            ]),
          }),
        ]),
      );
      expect(await balances([part.itemId])).toEqual([[4, 0]]);
      expect(
        await fixture.run((tx) =>
          tx.financeStockItem.findUniqueOrThrow({ where: { id: part.itemId } }),
        ),
      ).toMatchObject({ inspectionOnHand: 1 });
      const recipient = await fixture.run((tx, scope) =>
        sales.createOffer(tx, scope, offerInput({ itemId: part.itemId })),
      );
      await expect(
        fixture.run((tx, scope) => sales.acceptOffer(tx, scope, recipient.id)),
      ).rejects.toThrow("PRODUCT_OPERATION_BLOCKED");
    });

    it("refuses a delivery without actual transport details and an air label with only a road declaration", async () => {
      const state = await fixture.run(async (tx, scope) => {
        const part = await component(tx, scope, 1, 6);
        const first = offerInput({ itemId: part.itemId }, 2);
        const offer = await sales.createOffer(tx, scope, {
          ...first,
          snapshot: {
            ...first.snapshot,
            destination: { kind: "delivery", country: "DE" },
          },
        });
        await sales.acceptOffer(tx, scope, offer.id);
        const purchase = await sales.createOrder(tx, scope, offer.id);
        const lineId = purchase.lines[0]!.id;
        await sales.reserve(tx, scope, purchase.id, {
          externalKey: randomUUID(),
          lines: [{ lineId, quantity: 2 }],
        });
        const delivered = await sales.deliver(tx, scope, purchase.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId, quantity: 1 }],
        });
        const article = await tx.inventoryArticle.findUniqueOrThrow({
          where: { id: part.articleId },
        });
        await saveTechnicalSafety(tx, scope, part.articleId, {
          version: article.version,
          data: {
            ...emptyTechnicalData,
            transport: {
              state: "applicable",
              reason: "Synthetic review",
              requireForDispatch: true,
              declarations: [
                {
                  mode: "road",
                  rulebook: "Synthetic declared rulebook",
                  ruleVersion: "Fixture 1",
                  status: "ready",
                  unNumber: "UN3481",
                  shippingName: "Synthetic battery-containing item",
                  hazardClass: "9",
                  subsidiaryRisk: null,
                  packingGroup: "not_applicable",
                  packingGroupReason:
                    "No packing group on the declared fixture entry",
                  basis: { value: "500", unit: "g" },
                  source: "Synthetic classification entry",
                  evidence: null,
                },
              ],
            },
          },
        });
        const shipment = await shipping.createShipment(tx, scope, {
          externalKey: randomUUID(),
          deliveryId: delivered.id,
          carrier: carrier.id,
          service: "test air",
          parcel: {
            ...fixture.parcel,
            transport: {
              mode: "air",
              packaging: "Declared carton",
              condition: "normal",
            },
          },
          lines: [{ lineId, quantity: 1 }],
        });
        return { part, purchase, lineId, shipment };
      });
      const { part, purchase, lineId, shipment } = state;
      await expect(
        fixture.run((tx, scope) =>
          sales.deliver(tx, scope, purchase.id, {
            externalKey: randomUUID(),
            deliveredOn: "2026-11-29",
            lines: [{ lineId, quantity: 1 }],
          }),
        ),
      ).rejects.toMatchObject({
        code: "PRODUCT_OPERATION_INCOMPLETE",
        detail: {
          assessment: {
            issues: [
              { code: "TRANSPORT_CONTEXT_REQUIRED", articleId: part.articleId },
            ],
          },
        },
      });
      const preview = await fixture.run((tx, scope) =>
        shipping.previewShipmentOperation(tx, scope, shipment.id),
      );
      expect(preview).toMatchObject({
        action: "label",
        decision: "incomplete",
        items: [{ articleId: part.articleId, quantity: "1" }],
        shipment: {
          mode: "air",
          service: "test air",
          weightGrams: 500,
          lengthMm: 200,
        },
        issues: [
          {
            code: "TRANSPORT_MODE_DECLARATION_REQUIRED",
            articleId: part.articleId,
          },
        ],
      });
      const attemptsBefore = carrier.data().attempts;
      await expect(
        shipping.bookShipment(fixture.scope(), shipment.id),
      ).rejects.toThrow("PRODUCT_OPERATION_INCOMPLETE");
      expect(carrier.data().attempts).toBe(attemptsBefore);
      expect(await balances([part.itemId])).toEqual([[5, 1]]);
    });

    it("uses frozen set components for shipment estimates and blocks special classes before carrier booking", async () => {
      const arranged = await fixture.run(async (tx, scope) => {
        const frozen = await component(tx, scope, 2, 10);
        const replacement = await component(tx, scope, 1, 10);
        const bundleId = await bundle(tx, scope, [frozen]);
        const purchase = await order(
          tx,
          scope,
          { articleId: bundleId, setLocation: warehouse },
          1,
        );
        const lineId = purchase.lines[0]!.id;
        await sales.reserve(tx, scope, purchase.id, {
          externalKey: randomUUID(),
          lines: [{ lineId, quantity: 1 }],
        });
        await publishBom(tx, scope, bundleId, [replacement]);
        const delivery = await sales.deliver(tx, scope, purchase.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId, quantity: 1 }],
        });
        const tenant = {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
        };
        const special = await tx.logisticsShippingClass.create({
          data: {
            id: randomUUID(),
            ...tenant,
            code: "SYNTHETIC-SPECIAL",
            name: "Synthetic special",
            kind: "bulky",
          },
        });
        await tx.inventoryArticleLogistics.create({
          data: {
            id: randomUUID(),
            ...tenant,
            articleId: frozen.articleId,
            updatedBy: scope.userId,
            netWeightGrams: 110,
            shippingWeightGrams: 140,
            lengthMm: 200,
            widthMm: 100,
            heightMm: 50,
            shippingClassId: special.id,
            separatelyShipped: true,
          },
        });
        await tx.inventoryArticleLogistics.create({
          data: {
            id: randomUUID(),
            ...tenant,
            articleId: bundleId,
            updatedBy: scope.userId,
            netWeightGrams: 999,
          },
        });
        const shipment = await shipping.createShipment(tx, scope, {
          externalKey: randomUUID(),
          deliveryId: delivery.id,
          carrier: carrier.id,
          service: "test-parcel",
          parcel: fixture.parcel,
          lines: [{ lineId, quantity: 1 }],
        });
        return { frozen, special, shipment };
      });

      const { frozen, shipment, special } = arranged;
      const preview = (tx: DbTx, scope: Scope) =>
        shipping.previewShipmentOperation(tx, scope, shipment.id);
      expect(await fixture.run(preview)).toMatchObject({
        decision: "blocked",
        articleLogistics: {
          measurementBasis: "article_base_unit",
          netWeightGrams: 220,
          shippingWeightGrams: 280,
          articles: expect.arrayContaining([
            {
              articleId: frozen.articleId,
              shippingClassId: special.id,
              classKind: "bulky",
              separatelyShipped: true,
              lengthMm: 200,
              widthMm: 100,
              heightMm: 50,
              volumeMm3: 1_000_000,
            },
          ]),
        },
      });
      const calls = carrier.data().attempts;
      for (const [changes, code] of [
        [{}, "SHIPMENT_CLASS_CAPABILITY_REQUIRED"],
        [{ kind: "dangerous" }, "SHIPMENT_CLASS_CAPABILITY_REQUIRED"],
        [{ active: false }, "SHIPMENT_CLASS_UNAVAILABLE"],
      ] as const) {
        if (Object.keys(changes).length) {
          await fixture.run((tx) =>
            tx.logisticsShippingClass.update({
              where: { id: special.id },
              data: changes,
            }),
          );
        }
        await expect(
          shipping.bookShipment(fixture.scope(), shipment.id),
        ).rejects.toMatchObject({
          code: "PRODUCT_OPERATION_BLOCKED",
          detail: {
            assessment: {
              issues: [
                { code, articleId: frozen.articleId, sourceId: special.id },
              ],
            },
          },
        });
        expect(carrier.data().attempts).toBe(calls);
      }

      await fixture.run((tx) =>
        tx.logisticsShippingClass.update({
          where: { id: special.id },
          data: { active: true, kind: "standard" },
        }),
      );
      expect(await fixture.run(preview)).toMatchObject({ decision: "allowed" });
      expect(
        await shipping.bookShipment(fixture.scope(), shipment.id),
      ).toMatchObject({
        bookingState: "booked",
        parcel: fixture.parcel,
      });
      expect(carrier.data().attempts).toBe(calls + 1);
    });

    it("pins a commercial set without a location and requires scoped component positions when creating the order", async () => {
      const arranged = await fixture.run(async (tx, scope) => {
        const a = await component(tx, scope, 1, 1);
        const b = await component(tx, scope, 1, 1, "Other set warehouse");
        const articleId = await bundle(tx, scope, [a, b]);
        const originalVersion = (await readBom(tx, scope, articleId))
          .activeVersionId;

        expect((await offerLineCatalog(tx, scope)).setArticles).toContainEqual(
          expect.objectContaining({ id: articleId, locations: [] }),
        );
        const offer = await sales.createOffer(
          tx,
          scope,
          offerInput({ articleId }),
        );
        expect(offer.snapshot).not.toHaveProperty("lines.0.setComposition");
        expect(offer).not.toHaveProperty("setSnapshots");
        const { setSnapshots } = await tx.financeSaleOffer.findUniqueOrThrow({
          where: { id: offer.id },
          select: { setSnapshots: true },
        });
        expect(
          setComposition.parse(
            Array.isArray(setSnapshots) ? setSnapshots[0] : null,
          ),
        ).toMatchObject({
          articleId,
          versionId: originalVersion,
          components: [
            { articleId: a.articleId, quantityPerSet: 1 },
            { articleId: b.articleId, quantityPerSet: 1 },
          ],
        });
        await sales.acceptOffer(tx, scope, offer.id);
        expect(await articleImpact(tx, scope, b.articleId)).toMatchObject({
          documentReferences: 1,
          pendingAcceptedOffers: 1,
        });
        expect(
          await productRecallTrace(tx, scope, [b.articleId]),
        ).toMatchObject({
          items: [
            {
              id: offer.id,
              kind: "offer",
              state: "accepted",
              affected: [
                {
                  articleId: b.articleId,
                  source: "set_component",
                  quantity: "1",
                },
              ],
            },
          ],
        });
        return { a, b, articleId, offerId: offer.id, originalVersion };
      });

      await expect(
        fixture.run((tx, scope) =>
          sales.createOrder(tx, scope, arranged.offerId),
        ),
      ).rejects.toThrow("SET_LOCATION_REQUIRED");

      const { released, originalPosition, newPosition } = await fixture.run(
        async (tx, scope) => {
          const { a, b, articleId, offerId, originalVersion } = arranged;
          const located = await createPosition(tx, scope, b.articleId, {
            location: warehouse,
          });
          const position = located.positions.find(
            ({ location }) => location === warehouse,
          )!;
          const revised = await publishBom(tx, scope, articleId, [
            a,
            { ...b, quantity: 2 },
          ]);
          expect(revised.activeVersionId).not.toBe(originalVersion);

          const released = await sales.createOrder(tx, scope, offerId);
          expect(released.lines[0]).toMatchObject({
            articleId,
            itemId: null,
            setVersionId: originalVersion,
            setSnapshot: {
              location: warehouse,
              components: [
                { itemId: a.itemId, quantityPerSet: 1 },
                { itemId: position.id, quantityPerSet: 1 },
              ],
            },
            reserved: 0,
          });
          return {
            released,
            originalPosition: a.itemId,
            newPosition: position.id,
          };
        },
      );
      await expect(book(released)).rejects.toThrow("STOCK_UNAVAILABLE");
      expect(await balances([originalPosition, newPosition])).toEqual([
        [1, 0],
        [0, 0],
      ]);
      await fixture.run((tx, scope) => receipt(tx, scope, newPosition, 1));
      await expect(book(released)).resolves.toMatchObject({
        lines: [expect.objectContaining({ reserved: 1 })],
      });
    });

    it("traces an unallocated stock article using the frozen base quantity", async () => {
      await fixture.run(async (tx, scope) => {
        const article = await createArticle(tx, scope, {
          sku: randomUUID(),
          name: "Synthetic carton article without a stock position",
          baseUnitCode: "piece",
          activate: true,
          master: { taxClassId },
        });
        const edited = await patchArticle(tx, scope, article.id, {
          version: article.version,
          units: [
            {
              unitCode: "carton",
              roles: ["sale", "packaging"],
              numerator: "6",
              denominator: "1",
            },
          ],
        });
        const input = offerInput({ articleId: article.id }, 2);
        const offer = await sales.createOffer(tx, scope, {
          ...input,
          snapshot: {
            ...input.snapshot,
            lines: [{ ...input.snapshot.lines[0]!, unitCode: "carton" }],
          },
        });
        await patchArticle(tx, scope, article.id, {
          version: edited.version,
          units: [
            {
              unitCode: "carton",
              roles: ["sale", "packaging"],
              numerator: "10",
              denominator: "1",
            },
          ],
        });

        expect(await productRecallTrace(tx, scope, [article.id])).toMatchObject(
          {
            items: [
              {
                id: offer.id,
                kind: "offer",
                affected: [
                  { articleId: article.id, source: "article", quantity: "12" },
                ],
              },
            ],
          },
        );
      });
    });

    it("requires a shared location, an eligible matching tax class and authorized physical stock for explicit location selection", async () => {
      await fixture.run(async (tx, scope) => {
        const a = await component(tx, scope, 1, 1);
        const b = await component(tx, scope, 1, 1, "Other set warehouse");
        const articleId = await bundle(tx, scope, [a, b]);
        await expect(
          sales.createOffer(
            tx,
            scope,
            offerInput({ articleId, setLocation: warehouse }),
          ),
        ).rejects.toThrow("SALE_BUNDLE_COMPONENT_POSITION_REQUIRED");
        await createPosition(tx, scope, b.articleId, { location: warehouse });
        const input = offerInput({ articleId, setLocation: warehouse });
        const previous = await sales.createOffer(tx, scope, input);
        await tx.inventoryArticle.update({
          where: { id: b.articleId },
          data: { taxClassId: null },
        });
        await expect(
          sales.createOffer(
            tx,
            scope,
            offerInput({ articleId, setLocation: warehouse }),
          ),
        ).rejects.toThrow("SALE_BUNDLE_TAX_CLASS_UNSUPPORTED");
        await expect(
          sales.createOffer(tx, scope, {
            ...input,
            revision: 2,
          }),
        ).rejects.toThrow("SALE_BUNDLE_TAX_CLASS_UNSUPPORTED");
        await expect(
          sales.acceptOffer(tx, scope, previous.id),
        ).resolves.toMatchObject({
          id: previous.id,
          acceptedAt: expect.any(Date),
        });
        await expect(
          createPosition(tx, scope, articleId, { location: warehouse }),
        ).rejects.toThrow("ARTICLE_STOCK_DISABLED");
      });
    });
  },
);
