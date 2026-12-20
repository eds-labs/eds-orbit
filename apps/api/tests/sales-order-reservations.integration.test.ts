import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, type DbTx } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { manualMovementPreviewView } from "../../../packages/schemas/src/inventory-manual-movements.ts";
import {
  salesOrderReservationReceiptView,
  salesOrderReservationRequestView,
  salesOrderReservationsView,
  type SalesOrderReservationInput,
  type SalesOrderReservationLine,
} from "../../../packages/schemas/src/sales-order-reservation.ts";
import {
  activateNewArticle,
  addTaxClass,
} from "../src/modules/inventory/article-master.ts";
import {
  createArticle,
  patchArticle,
} from "../src/modules/inventory/articles.ts";
import { activateBom, saveBomDraft } from "../src/modules/inventory/bundles.ts";
import {
  createStockItem,
  moveStock,
  reservationReceiptKeys,
} from "../src/modules/inventory/contract.ts";
import { appendPhysicalStockMovement } from "../src/modules/inventory/service.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
} from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import { hash } from "../src/shared.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "editor" | "viewer" | "outsider";
type OrderInput = {
  itemId?: string;
  articleId?: string;
  setLocation?: string;
  unitCode?: string;
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.11 versioned Sales reservation targets using the Inventory ledger",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      })) {
        vi.stubEnv(key, value);
      }
      app = await buildServer();
      fixture = await shippingFixture();
      for (const [index, actor] of (
        ["owner", "editor", "viewer", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${120 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(headers) ? headers : [headers])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
    });

    afterAll(async () => {
      await app?.close();
      if (fixture) {
        await authDb.workspace.deleteMany({
          where: { id: fixture.workspaceId },
        });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      vi.unstubAllEnvs();
    });

    function request(
      method: "GET" | "POST",
      path: string,
      payload?: object,
      {
        actor = "owner",
        projectId = fixture.projectId,
        apiArea = "/finance/sales",
      }: {
        actor?: Actor;
        projectId?: string;
        apiArea?: "/finance/sales" | "/inventory";
      } = {},
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}${apiArea}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload,
      });
    }

    async function okay(response: ReturnType<typeof request>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result;
    }

    async function denied(
      response: ReturnType<typeof request>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    async function newOrder(
      source: OrderInput,
      quantity: number | string = 10,
      projectId = fixture.projectId,
    ) {
      const order = await fixture.run(
        async (tx, s) => {
          const initial = fixture.offerInput;
          const company =
            projectId === fixture.projectId
              ? fixture.companies.customerA!
              : await createForeignCompany(tx, s);
          const offer = await createOffer(tx, s, {
            ...initial,
            companyId: company.id,
            externalKey: randomUUID(),
            snapshot: {
              ...initial.snapshot,
              lines: [
                {
                  ...source,
                  quantity,
                  description: "Synthetic reservation line",
                  unitNet: "20.00",
                  taxBasisPoints: 1900,
                },
              ],
            },
          });
          await acceptOffer(tx, s, offer.id);
          return createOrder(tx, s, offer.id);
        },
        "owner",
        projectId,
      );
      return {
        id: order.id,
        lineId: order.lines[0]!.id,
        path: `/orders/${order.id}`,
      };
    }

    async function createForeignCompany(tx: DbTx, s: Scope) {
      const id = randomUUID();
      const partner = await tx.financeCounterparty.create({
        data: {
          id,
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          name: "Synthetic sibling customer",
          normalizedName: id,
        },
      });
      return tx.crmCompany.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          name: partner.name,
          externalKey: id,
          counterpartyId: partner.id,
        },
      });
    }

    async function receive(tx: DbTx, s: Scope, itemId: string, delta: number) {
      return moveStock(tx, s, itemId, {
        externalKey: randomUUID(),
        kind: "receipt",
        delta,
        reason: "Synthetic AP08.11 test receipt",
      });
    }

    async function item(
      onHand: number,
      location = "AP08.11 goods bay",
      projectId = fixture.projectId,
    ) {
      return fixture.run(
        async (tx, s) => {
          const result = await createStockItem(tx, s, {
            sku: randomUUID(),
            variant: "Synthetic stock",
            unit: "piece",
            location,
          });
          if (onHand) await receive(tx, s, result.id, onHand);
          return result;
        },
        "owner",
        projectId,
      );
    }

    function stock(itemId: string, projectId = fixture.projectId) {
      return fixture.run(
        (tx) =>
          tx.financeStockItem.findUniqueOrThrow({
            where: { id: itemId },
            select: { onHand: true, reserved: true, version: true },
          }),
        "owner",
        projectId,
      );
    }

    function ledger(orderId: string, projectId = fixture.projectId) {
      return fixture.run(
        (tx) =>
          tx.financeStockMovement.findMany({
            where: { projectId, reason: orderId },
            select: {
              kind: true,
              itemId: true,
              reservedDelta: true,
              delta: true,
              reservationReceipt: true,
            },
          }),
        "owner",
        projectId,
      );
    }

    async function reservations(
      path: string,
      options?: { actor?: Actor; projectId?: string },
    ) {
      const response = await okay(
        request("GET", path + "/reservations", undefined, options),
      );
      expect(response.headers["cache-control"]).toContain("no-store");
      return salesOrderReservationsView.parse(response.json());
    }

    async function line(path: string) {
      const state = await reservations(path);
      expect(state.lines).toHaveLength(1);
      return state.lines[0]!;
    }

    function target(
      current: SalesOrderReservationLine,
      quantity: number | string,
    ): SalesOrderReservationInput {
      return {
        externalKey: randomUUID(),
        lineId: current.lineId,
        version: current.version,
        quantity,
      };
    }

    function book(
      path: string,
      payload: SalesOrderReservationInput,
      options?: { actor?: Actor; projectId?: string },
    ) {
      return request("POST", path + "/reservations", payload, options);
    }

    async function receipt(response: ReturnType<typeof request>) {
      const result = await okay(response);
      expect(result.headers["cache-control"]).toContain("no-store");
      return salesOrderReservationReceiptView.parse(result.json());
    }

    async function recover(
      path: string,
      key: string,
      options?: { actor?: Actor; projectId?: string },
    ) {
      const response = await okay(
        request(
          "GET",
          `${path}/reservations/requests/${key}`,
          undefined,
          options,
        ),
      );
      expect(response.headers["cache-control"]).toContain("no-store");
      return salesOrderReservationRequestView.parse(response.json()).receipt;
    }

    function deliver(path: string, lineId: string, quantity: number | string) {
      return request("POST", path + "/deliver", {
        externalKey: randomUUID(),
        deliveredOn: "2026-12-12",
        lines: [{ lineId, quantity }],
      });
    }

    function legacyTarget(
      path: string,
      lineId: string,
      expectedReserved: number | string,
      quantity: number | string,
    ) {
      return request("POST", path + "/reserve", {
        externalKey: randomUUID(),
        mode: "target",
        lines: [{ lineId, expectedReserved, quantity }],
      });
    }

    it("books six to four exactly once and recovers the original immutable receipt after further changes", async () => {
      const position = await item(10);
      const order = await newOrder({ itemId: position.id });
      const starting = await line(order.path);
      expect(starting).toMatchObject({
        lineId: order.lineId,
        unit: "piece",
        open: 10,
        bound: 0,
        consumed: 0,
        positions: [
          {
            itemId: position.id,
            location: position.location,
            unit: "piece",
            onHand: 10,
            reserved: 0,
            available: 10,
          },
        ],
      });
      expect(await ledger(order.id)).toEqual([]);

      await receipt(book(order.path, target(starting, 6)));
      const held = await line(order.path);
      expect(held).toMatchObject({
        bound: 6,
        positions: [{ reserved: 6, available: 4 }],
      });
      const release = target(held, 4);
      expect(await recover(order.path, release.externalKey)).toBeNull();

      const applied = await receipt(book(order.path, release));
      expect(applied).toMatchObject({
        orderId: order.id,
        lineId: order.lineId,
        externalKey: release.externalKey,
        before: 6,
        target: 4,
        consumed: 0,
        positions: [{ itemId: position.id, reservedDelta: -2 }],
      });
      expect(await recover(order.path, release.externalKey)).toEqual(applied);
      expect(await receipt(book(order.path, release))).toEqual(applied);
      expect(await stock(position.id)).toMatchObject({
        onHand: 10,
        reserved: 4,
      });

      await receipt(book(order.path, target(await line(order.path), 7)));
      expect(await receipt(book(order.path, release))).toEqual(applied);
      expect(await recover(order.path, release.externalKey)).toEqual(applied);
      await denied(
        book(order.path, { ...release, quantity: 3 }),
        409,
        "RETRY_CONFLICT",
      );

      expect(await stock(position.id)).toMatchObject({
        onHand: 10,
        reserved: 7,
      });
      const moves = await ledger(order.id);
      expect(moves).toHaveLength(3);
      expect(moves.filter(({ reservedDelta }) => reservedDelta === -2)).toEqual(
        [
          {
            kind: "cancellation",
            itemId: position.id,
            reservedDelta: -2,
            delta: 0,
            reservationReceipt: applied,
          },
        ],
      );

      const beforeNoop = await stock(position.id);
      const noop = target(await line(order.path), 7);
      const noChange = await receipt(book(order.path, noop));
      expect(noChange).toMatchObject({ before: 7, target: 7 });
      expect(await receipt(book(order.path, noop))).toEqual(noChange);
      expect(await stock(position.id)).toEqual(beforeNoop);
      expect(await ledger(order.id)).toHaveLength(4);
    });

    it("invalidates old versions through an ABA change and separates delivered consumption from current binding", async () => {
      const position = await item(12);
      const order = await newOrder({ itemId: position.id });
      const initial = await line(order.path);
      await receipt(book(order.path, target(initial, 6)));
      await receipt(book(order.path, target(await line(order.path), 0)));

      const restored = await line(order.path);
      expect(restored).toMatchObject({
        bound: 0,
        consumed: 0,
        positions: [{ onHand: 12, reserved: 0, available: 12 }],
      });
      expect(restored.version).not.toBe(initial.version);
      const outdated = target(initial, 6);
      await denied(
        book(order.path, outdated),
        409,
        "ORDER_RESERVATION_CHANGED",
      );
      expect(await recover(order.path, outdated.externalKey)).toBeNull();

      await receipt(book(order.path, target(restored, 7)));
      const reviewed = await line(order.path);
      const manualPath = `/stock-items/${position.id}/manual-movements`;
      const inventory = { apiArea: "/inventory" } as const;
      const withdrawal = {
        kind: "withdrawal",
        expectedQuantity: 2,
        actualQuantity: 2,
        reason: "Synthetic withdrawal after Sales delivery",
      };
      const manualPreview = await okay(
        request("POST", manualPath + "/preview", withdrawal, inventory),
      );
      const { previewToken } = manualMovementPreviewView.parse(manualPreview.json());
      await okay(deliver(order.path, order.lineId, 3));
      await denied(
        request("POST", manualPath, {
          ...withdrawal, previewToken, externalKey: randomUUID(),
        }, inventory),
        409,
        "MANUAL_MOVEMENT_PREVIEW_STALE",
      );
      await denied(
        book(order.path, target(reviewed, 0)),
        409,
        "ORDER_RESERVATION_CHANGED",
      );
      expect(await line(order.path)).toMatchObject({
        open: 7,
        bound: 4,
        consumed: 3,
        positions: [{ onHand: 9, reserved: 4, available: 5 }],
      });
      const release = await receipt(
        book(order.path, target(await line(order.path), 0)),
      );
      expect(release).toMatchObject({
        before: 4,
        target: 0,
        consumed: 3,
        positions: [{ reservedDelta: -4 }],
      });
      expect(await line(order.path)).toMatchObject({
        open: 7,
        bound: 0,
        consumed: 3,
        positions: [{ onHand: 9, reserved: 0, available: 9 }],
      });
      const moves = await ledger(order.id);
      expect(moves.filter(({ kind }) => kind === "delivery")).toEqual([
        {
          kind: "delivery",
          itemId: position.id,
          delta: -3,
          reservedDelta: -3,
          reservationReceipt: null,
        },
      ]);
    });

    it("serializes two orders competing for the last warehouse unit", async () => {
      const position = await item(1);
      const first = await newOrder({ itemId: position.id }, 1);
      const second = await newOrder({ itemId: position.id }, 1);
      const orders = [first, second];
      const commands = await Promise.all(
        orders.map(async ({ path }) => target(await line(path), 1)),
      );
      const results = await Promise.all(
        orders.map(({ path }, index) => book(path, commands[index]!)),
      );
      expect(results.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);

      const winnerIndex = results.findIndex(
        ({ statusCode }) => statusCode === 200,
      );
      const loserIndex = 1 - winnerIndex;
      const winner = orders[winnerIndex]!;
      const loser = orders[loserIndex]!;
      expect(results[loserIndex]!.json()).toMatchObject({
        error: { code: "ORDER_RESERVATION_CHANGED" },
      });
      expect(
        await recover(winner.path, commands[winnerIndex]!.externalKey),
      ).toMatchObject({ target: 1 });
      expect(
        await recover(loser.path, commands[loserIndex]!.externalKey),
      ).toBeNull();
      await denied(
        book(loser.path, target(await line(loser.path), 1)),
        409,
        "STOCK_UNAVAILABLE",
      );
      expect(await stock(position.id)).toMatchObject({
        onHand: 1,
        reserved: 1,
      });
      expect(await ledger(winner.id)).toHaveLength(1);
      expect(await ledger(loser.id)).toEqual([]);
    });

    it("accepts only exact stock fractions and keeps the ordinary legacy target API available", async () => {
      const position = await fixture.run(async (tx, s) => {
        const article = await createArticle(tx, s, {
          sku: randomUUID(),
          name: "Synthetic packable article",
          baseUnitCode: "piece",
          location: "AP08.11 packs",
          activate: true,
        });
        await patchArticle(tx, s, article.id, {
          version: article.version,
          units: [
            {
              unitCode: "carton",
              roles: ["sale", "packaging"],
              numerator: "10",
              denominator: "1",
            },
          ],
        });
        const itemId = article.positions[0]!.id;
        await receive(tx, s, itemId, 25);
        return itemId;
      });
      const order = await newOrder(
        { itemId: position, unitCode: "carton" },
        "1.5",
      );
      const starting = await line(order.path);
      expect(starting).toMatchObject({
        unit: "carton",
        open: "1.5",
        bound: 0,
        positions: [{ unit: "piece" }],
      });
      await denied(
        book(order.path, target(starting, "0.15")),
        422,
        "NONREPRESENTABLE_INTEGER_BASE_QUANTITY",
      );
      expect(await ledger(order.id)).toEqual([]);

      expect(
        await receipt(book(order.path, target(starting, "0.6"))),
      ).toMatchObject({
        target: "0.6",
        positions: [{ itemId: position, reservedDelta: 6 }],
      });
      await okay(legacyTarget(order.path, order.lineId, "0.6", "0.4"));
      expect(await line(order.path)).toMatchObject({
        bound: "0.4",
        consumed: 0,
      });
      expect(await stock(position)).toMatchObject({ onHand: 25, reserved: 4 });
    });

    async function publishRecipe(
      tx: DbTx,
      s: Scope,
      articleId: string,
      components: { articleId: string; quantity: number }[],
    ) {
      const drafted = await saveBomDraft(tx, s, articleId, {
        description: null,
        validUntil: null,
        components: components.map((component) => ({
          ...component,
          quantity: String(component.quantity),
          unitCode: "piece",
          note: null,
        })),
      });
      const draft = drafted.versions.find(({ status }) => status === "draft")!;
      return activateBom(tx, s, articleId, draft.revision);
    }

    it("books a Set against its frozen components and rejects fractional Sets", async () => {
      const place = "AP08.11 production kit bay";
      const recipe = await fixture.run(async (tx, s) => {
        const taxClass = await addTaxClass(tx, s, {
          code: "AP08-11-STD",
          name: "Reservation Set class",
        });
        async function createPart(quantity: number) {
          const article = await createArticle(tx, s, {
            sku: randomUUID(),
            name: "Synthetic Set component",
            baseUnitCode: "piece",
            location: place,
            activate: true,
            master: { taxClassId: taxClass.id },
          });
          const itemId = article.positions[0]!.id;
          await receive(tx, s, itemId, 12);
          return { articleId: article.id, itemId, quantity };
        }
        const original = [await createPart(2), await createPart(3)];
        const replacement = await createPart(1);
        const bundle = await createArticle(tx, s, {
          sku: randomUUID(),
          name: "Synthetic Set",
          baseUnitCode: "piece",
          master: { articleType: "bundle", taxClassId: taxClass.id },
        });
        await publishRecipe(tx, s, bundle.id, original);
        await activateNewArticle(tx, s, bundle.id);
        return { articleId: bundle.id, original, replacement };
      });
      const order = await newOrder(
        { articleId: recipe.articleId, setLocation: place },
        4,
      );
      await fixture.run((tx, s) =>
        publishRecipe(tx, s, recipe.articleId, [recipe.replacement]),
      );

      const selected = await line(order.path);
      const frozen = recipe.original.map(({ itemId, quantity }) =>
        expect.objectContaining({
          itemId,
          location: place,
          unit: "piece",
          quantityPerSet: quantity,
          available: 12,
        }),
      );
      expect(selected.positions).toHaveLength(2);
      expect(selected.positions).toEqual(expect.arrayContaining(frozen));
      await denied(
        book(order.path, target(selected, "1.5")),
        409,
        "SET_STOCK_QUANTITY_EXCEEDED",
      );
      expect(await ledger(order.id)).toEqual([]);

      await receipt(book(order.path, target(selected, 2)));
      const changed = await receipt(
        book(order.path, target(await line(order.path), 1)),
      );
      expect(changed).toMatchObject({ before: 2, target: 1, consumed: 0 });
      expect(changed.positions).toEqual(
        expect.arrayContaining(
          recipe.original.map(({ itemId, quantity }) => ({
            itemId,
            reservedDelta: -quantity,
          })),
        ),
      );
      expect(await ledger(order.id)).toHaveLength(4);
      for (const { itemId, quantity } of recipe.original) {
        expect(await stock(itemId)).toMatchObject({
          onHand: 12,
          reserved: quantity,
        });
      }
      expect(await stock(recipe.replacement.itemId)).toMatchObject({
        onHand: 12,
        reserved: 0,
      });
    });

    it("retains generic recovery of manual legacy keys and keeps the new reservation marker private", async () => {
      const position = await item(6);
      const oldMovement = {
        externalKey: reservationReceiptKeys(randomUUID()).key,
        kind: "receipt" as const,
        delta: 2,
        reason: "Synthetic receipt from before the reservation namespace",
      };
      const old = await fixture.run(async (tx, s) => {
        const source = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: position.id },
        });
        return appendPhysicalStockMovement(tx, s, source, {
          ...oldMovement,
          requestHash: hash({ itemId: position.id, ...oldMovement }),
        });
      });
      const area = { apiArea: "/inventory" } as const;
      const movements = `/items/${position.id}/movements`;
      const status = (externalKey: string) =>
        request(
          "GET",
          `${movements}/${encodeURIComponent(externalKey)}`,
          undefined,
          area,
        );
      expect(
        (await okay(status(oldMovement.externalKey))).json(),
      ).toMatchObject({
        movement: { id: old.id, delta: 2 },
      });
      const replay = await okay(request("POST", movements, oldMovement, area));
      expect(replay.json()).toMatchObject({ id: old.id });
      expect(replay.json()).not.toHaveProperty("reservationReceipt");
      expect(await stock(position.id)).toMatchObject({
        onHand: 8,
        reserved: 0,
      });

      const order = await newOrder({ itemId: position.id });
      const proposed = target(await line(order.path), 2);
      const markerKey = reservationReceiptKeys(proposed.externalKey).key;
      const manualAttempt = () =>
        request(
          "POST",
          movements,
          {
            ...oldMovement,
            externalKey: markerKey,
          },
          area,
        );
      await denied(manualAttempt(), 409, "STOCK_MOVEMENT_KEY_RESERVED");
      expect((await okay(status(markerKey))).json()).toEqual({
        movement: null,
      });
      expect(await recover(order.path, proposed.externalKey)).toBeNull();
      const booked = await receipt(book(order.path, proposed));
      expect((await okay(status(markerKey))).json()).toEqual({
        movement: null,
      });
      await denied(manualAttempt(), 409, "STOCK_MOVEMENT_KEY_RESERVED");
      expect(await recover(order.path, proposed.externalKey)).toEqual(booked);
      expect(await stock(position.id)).toMatchObject({
        onHand: 8,
        reserved: 2,
      });
    });

    it("protects the projection and booking across scopes and leaves service fulfillment available when Inventory is disabled", async () => {
      const local = await item(8);
      const sibling = await item(
        20,
        "Sibling warehouse",
        fixture.otherProjectId,
      );
      const order = await newOrder({ itemId: local.id });
      const siblingOrder = await newOrder(
        { itemId: sibling.id },
        2,
        fixture.otherProjectId,
      );
      const current = await line(order.path);
      const proposed = target(current, 2);
      const changes = () => ledger(order.id);

      await denied(
        request("GET", order.path + "/reservations", undefined, {
          actor: "viewer",
        }),
        403,
        "FORBIDDEN",
      );
      await denied(
        book(order.path, proposed, { actor: "viewer" }),
        403,
        "FORBIDDEN",
      );
      await denied(
        request("GET", order.path + "/reservations", undefined, {
          actor: "outsider",
        }),
        404,
        "NOT_FOUND",
      );
      await denied(
        request("GET", siblingOrder.path + "/reservations"),
        404,
        "NOT_FOUND",
      );
      const siblingView = await reservations(siblingOrder.path, {
        projectId: fixture.otherProjectId,
      });
      expect(siblingView.lines[0]!.positions).toMatchObject([
        { itemId: sibling.id, location: "Sibling warehouse" },
      ]);
      const siblingAttempt = target(siblingView.lines[0]!, 1);
      await denied(book(order.path, siblingAttempt), 404, "NOT_FOUND");

      const role = {
        workspaceId: fixture.workspaceId,
        projectId: fixture.projectId,
        userId: fixture.people.editor!.id,
        moduleId: "inventory",
        role: "none",
      };
      await authDb.projectMemberModuleRole.upsert({
        where: {
          projectId_userId_moduleId: {
            projectId: role.projectId,
            userId: role.userId,
            moduleId: role.moduleId,
          },
        },
        create: role,
        update: { role: role.role },
      });
      await denied(
        request("GET", order.path + "/reservations", undefined, {
          actor: "editor",
        }),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      await denied(
        book(order.path, proposed, { actor: "editor" }),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      await okay(
        request("GET", `/records/order/${order.id}`, undefined, {
          actor: "editor",
        }),
      );

      const successful = await receipt(book(order.path, proposed));
      expect(successful).toMatchObject({ target: 2 });
      expect(
        await recover(siblingOrder.path, proposed.externalKey, {
          projectId: fixture.otherProjectId,
        }),
      ).toBeNull();

      const inventory = {
        workspaceId: fixture.workspaceId,
        projectId: fixture.projectId,
        moduleId: "inventory",
      };
      await fixture.run((tx) =>
        tx.projectModule.upsert({
          where: { workspaceId_projectId_moduleId: inventory },
          create: { ...inventory, enabled: false, moduleVersion: "2.0.0" },
          update: { enabled: false },
        }),
      );
      try {
        await denied(
          request("GET", order.path + "/reservations"),
          404,
          "MODULE_DISABLED",
        );
        await denied(book(order.path, proposed), 404, "MODULE_DISABLED");
        await denied(
          request(
            "GET",
            `${order.path}/reservations/requests/${proposed.externalKey}`,
          ),
          404,
          "MODULE_DISABLED",
        );
        const serviceOrder = await newOrder({}, 3);
        await okay(deliver(serviceOrder.path, serviceOrder.lineId, 2));
        const activeOrder = await okay(
          request("GET", `/records/order/${order.id}`),
        );
        expect(activeOrder.json()).toMatchObject({
          lines: [{ id: order.lineId, reserved: 2 }],
        });
      } finally {
        await fixture.run((tx) =>
          tx.projectModule.update({
            where: { workspaceId_projectId_moduleId: inventory },
            data: { enabled: true },
          }),
        );
      }
      expect(await changes()).toHaveLength(1);
      expect(await stock(local.id)).toMatchObject({ onHand: 8, reserved: 2 });
      expect(await stock(sibling.id, fixture.otherProjectId)).toMatchObject({
        onHand: 20,
        reserved: 0,
      });
      expect(await ledger(siblingOrder.id, fixture.otherProjectId)).toEqual([]);
    });
  },
);
