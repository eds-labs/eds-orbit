import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authDb,
  closeDatabase,
  type DbTx,
} from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import {
  activateNewArticle,
  addTaxClass,
} from "../src/modules/inventory/article-master.ts";
import {
  createArticle,
  createPosition,
} from "../src/modules/inventory/articles.ts";
import {
  activateBom,
  readBom,
  saveBomDraft,
} from "../src/modules/inventory/bundles.ts";
import { moveStock } from "../src/modules/inventory/contract.ts";
import { assessProductSafety } from "../src/modules/inventory/product-safety-check.ts";
import {
  createSafetyProfile,
  writeProductSafety,
} from "../src/modules/inventory/product-safety.ts";
import * as sales from "../src/modules/sales/contract.ts";
import * as shipping from "../src/modules/logistics/service.ts";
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
        const partial = await sales.cancelRemainder(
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
          await sales.cancelRemainder(tx, scope, purchase.id, cancellation),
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
          await sales.cancelRemainder(tx, scope, purchase.id, {
            lineId: purchase.lines[0]!.id,
          });
        expect(
          (await sales.orderView(tx, scope, purchase.id)).lines[0],
        ).toMatchObject({ reserved: 0, canceled: 4, outstanding: 0 });
      });
      expect(await balances([part.itemId])).toEqual([[10, 0]]);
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

    it("pins the sold BOM across versions, invoices one line, ships whole sets and returns the original components", async () => {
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
            lines: [...input.snapshot.lines, manual],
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
          total: "23.80",
          lines: [{ lineId, quantity: 1, unitNet: "20.00" }],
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
            where: { kind: "return", reason: returned.id },
          }),
        ).toBe(2);
        expect(
          await tx.financeStockMovement.count({
            where: { kind: "delivery", reason: purchase.id },
          }),
        ).toBe(2);
      });
      expect(await balances(itemIds)).toEqual([
        [10, 0],
        [12, 0],
      ]);
    });

    it("requires a shared location, an eligible matching tax class and authorized physical stock", async () => {
      await fixture.run(async (tx, scope) => {
        const a = await component(tx, scope, 1, 1);
        const b = await component(tx, scope, 1, 1, "Other set warehouse");
        const articleId = await bundle(tx, scope, [a, b]);
        await expect(
          sales.createOffer(tx, scope, offerInput({ articleId })),
        ).rejects.toThrow("SET_LOCATION_REQUIRED");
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
