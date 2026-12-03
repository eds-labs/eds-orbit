import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { output } from "zod";
import type { PurchaseOrder as Order } from "../../../packages/schemas/src/purchasing-orders.ts";
import type { purchaseReceipt } from "../../../packages/schemas/src/purchasing-receipts.ts";
import type { SourcePrice } from "../../../packages/schemas/src/purchasing.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

type Actor = "owner" | "editor" | "viewer";
type Article = {
  id: string;
  version: number;
  positions: Array<{ id: string; location: string }>;
};
type IssuedLine = Order["lines"][number];
type Receipt = output<typeof purchaseReceipt>;

const path = "/purchasing/orders";
const drafts = "/purchasing/order-drafts";
const shipTo = {
  name: "Synthetic consignee",
  street: "7 Fixture Road",
  postalCode: "10115",
  city: "Berlin",
  country: "DE",
};
const priceDate = "2026-01-01";
const issueBody = () => ({ requestId: randomUUID(), shipTo });

function receiptLine(
  line: IssuedLine,
  stockPositionId: string,
  quantity: string,
) {
  return { orderLineId: line.id, stockPositionId, quantity };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Purchasing committed order receipts",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let project: string;
    let sibling: string;
    let inventoryLicensed = true;
    const accounts = new Map<Actor, { id: string; cookie: string }>();

    function request(
      method: "GET" | "POST" | "PUT" | "PATCH",
      endpoint: string,
      payload?: object,
      actor: Actor = "owner",
      projectId = project,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}${endpoint}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(actor)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    }
    async function success<T = unknown>(
      result: ReturnType<typeof request>,
    ): Promise<T> {
      const response = await result;
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    }
    async function failure(
      result: ReturnType<typeof request>,
      status: number,
      code?: string,
    ) {
      const response = await result;
      expect(response.statusCode, response.body).toBe(status);
      if (code) expect(response.json()).toMatchObject({ error: { code } });
    }
    const articlePath = (id: string) => `/inventory/articles/${id}`;
    const orderPath = (order: Order) => `${path}/${order.id}`;
    const receipts = (order: Order) => `${orderPath(order)}/receipts`;
    const cancel = (order: Order) => `${orderPath(order)}/cancel`;

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_PURCHASING: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_CRM: "false",
        ORBIT_FINANCE: "false",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      })) {
        vi.stubEnv(key, value);
      }
      const defaults = defaultEntitlements();
      setEntitlementsResolver((id) => {
        if (id !== workspaceId) return defaults;
        const entries = Object.entries(defaults.license!.modules).filter(
          ([id]) => inventoryLicensed || id !== "inventory",
        );
        entries.push(["purchasing", "active"]);
        const modules = Object.fromEntries(entries);
        return {
          ...defaults,
          modulesAllowed: new Set(Object.keys(modules)),
          license: { ...defaults.license!, modules },
        };
      });
      app = await buildServer();
      for (const [index, role] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const email = `ap02-receipts-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic receipt ${role}` },
        });
        const login = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${index + 60}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(login.statusCode).toBe(200);
        const cookies = login.headers["set-cookie"];
        accounts.set(role, {
          id: user.id,
          cookie: (Array.isArray(cookies) ? cookies : [cookies])
            .map((v) => v!.split(";")[0])
            .join("; "),
        });
      }
      workspaceId = (
        await authDb.workspace.create({
          data: {
            name: "Synthetic purchasing receipt organization",
            members: {
              create: [...accounts].map(([actor, { id }]) => ({
                userId: id,
                role: actor === "owner" ? "owner" : "viewer",
              })),
            },
          },
        })
      ).id;
      async function addProject(name: string) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: (["editor", "viewer"] as const).map((role) => ({
                userId: accounts.get(role)!.id,
                role,
              })),
            },
          },
        });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.createMany({
            data: ["purchasing", "inventory"].map((moduleId) => ({
              workspaceId,
              projectId: id,
              moduleId,
              moduleVersion: "1.0.0",
              enabled: true,
            })),
          }),
        );
        return id;
      }
      project = await addProject("Receipt pilot");
      sibling = await addProject("Isolated receipt sibling");
    });

    afterAll(async () => {
      await app?.close();
      try {
        if (workspaceId)
          await authDb.workspace.deleteMany({ where: { id: workspaceId } });
        await authDb.user.deleteMany({
          where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
        });
      } finally {
        setEntitlementsResolver();
        vi.unstubAllEnvs();
      }
    });

    async function createArticle(sku: string, projectId = project) {
      return success<Article>(
        request(
          "POST",
          "/inventory/articles",
          {
            sku,
            name: sku,
            baseUnitCode: "piece",
            location: "Receipt bay",
            activate: true,
            content: [
              {
                locale: "en",
                fields: { purchaseDescription: "Frozen purchase text" },
              },
            ],
          },
          "owner",
          projectId,
        ),
      );
    }

    async function makeDraft(
      name: string,
      items: Array<{ article: Article; quantity: string; unitCode?: string }>,
    ) {
      const partner = await scoped(workspaceId, project, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId: project,
            name,
            normalizedName: name.toLowerCase(),
          },
        }),
      );
      const supplier = await success<{ id: string }>(
        request("POST", "/purchasing/suppliers", { partnerId: partner.id }),
      );
      const references = await Promise.all(
        items.map(async ({ article, quantity, unitCode = "piece" }) => {
          const supplierPath = `/purchasing/suppliers/${supplier.id}/sources`;
          const source = await success<{ id: string; version: number }>(
            request("POST", supplierPath, {
              articleId: article.id,
              supplierSku: `SOURCE-${article.id}`,
            }),
          );
          const pricePath = `${supplierPath}/${source.id}/prices`;
          const price = await success<SourcePrice>(
            request("POST", pricePath, {
              version: source.version,
              currency: "EUR",
              net: "12.345",
              unitCode,
              validFrom: priceDate,
            }),
          );
          return {
            price,
            pricePath,
            line: {
              sourceId: source.id,
              expectedSourceVersion: price.sourceVersion,
              expectedPriceId: price.id,
              unitCode,
              quantity,
            },
          };
        }),
      );
      const draft = await success<{ id: string }>(
        request("POST", drafts, {
          requestId: randomUUID(),
          supplierId: supplier.id,
          currency: "EUR",
          priceOn: "2026-12-01",
          language: "en",
          lines: references.map(({ line }) => line),
        }),
      );
      return { ...draft, supplierId: supplier.id, references };
    }

    function stock(positionIds: string[], projectId = project) {
      return scoped(workspaceId, projectId, async (tx) => ({
        positions: await tx.financeStockItem.findMany({
          where: { projectId, id: { in: positionIds } },
          select: { id: true, onHand: true, reserved: true, version: true },
          orderBy: { id: "asc" },
        }),
        movements: await tx.financeStockMovement.findMany({
          where: { projectId, itemId: { in: positionIds } },
          select: {
            id: true,
            delta: true,
            reservedDelta: true,
            externalKey: true,
          },
          orderBy: { id: "asc" },
        }),
        stockAudits: await tx.auditEvent.count({
          where: { projectId, action: "inventory.purchase.received" },
        }),
        invoices: await tx.financeInvoice.count({ where: { projectId } }),
      }));
    }
    async function issue(draftId: string, input = issueBody()) {
      return success<Order>(
        request("POST", `${drafts}/${draftId}/issue`, input),
      );
    }
    async function read(order: Order) {
      return success<Order>(request("GET", orderPath(order)));
    }

    it("locks commercial facts and books two exact partial deliveries once", async () => {
      const article = await createArticle("AP02-RECEIPT-EXACT");
      await success(
        request("POST", "/inventory/units", {
          code: "receipt-carton",
          label: "Receipt carton",
          dimension: "package",
        }),
      );
      const carton = await success<Article>(
        request("PATCH", articlePath(article.id), {
          version: article.version,
          units: [
            {
              unitCode: "receipt-carton",
              roles: ["purchase"],
              numerator: "4",
              denominator: "1",
            },
          ],
        }),
      );
      await success(
        request("PUT", `${articlePath(article.id)}/restrictions`, {
          version: carton.version,
          rules: [
            {
              mode: "allow",
              countries: ["DE"],
              actions: ["order"],
              startAt: null,
              endAt: null,
              reason: "Synthetic order destination",
              source: null,
            },
          ],
        }),
      );
      const draft = await makeDraft("Exact carton supplier", [
        { article, quantity: "2.5", unitCode: "receipt-carton" },
      ]);
      const approval = issueBody();
      await failure(
        request("POST", `${drafts}/${draft.id}/issue`, {
          ...approval,
          shipTo: { ...shipTo, country: "AT" },
        }),
        409,
        "PRODUCT_OPERATION_BLOCKED",
      );
      const order = await issue(draft.id, approval);
      expect(order).toMatchObject({
        draftId: draft.id,
        status: "open",
        shipTo,
        lines: [
          {
            articleId: article.id,
            description: "Frozen purchase text",
            orderedBaseQuantity: 10,
            remainingBaseQuantity: 10,
          },
        ],
      });
      expect((await issue(draft.id, approval)).id).toBe(order.id);
      await failure(
        request("POST", `${drafts}/${draft.id}/issue`, {
          ...approval,
          shipTo: { ...shipTo, street: "Different fixture address" },
        }),
        409,
        "RETRY_CONFLICT",
      );
      await failure(
        request("POST", `${drafts}/${draft.id}/issue`, issueBody()),
        409,
        "ORDER_DRAFT_ISSUED",
      );
      const line = order.lines[0]!;
      const position = article.positions[0]!;
      const before = await stock([position.id]);
      expect(before.positions).toMatchObject([{ onHand: 0, reserved: 0 }]);
      const [reference] = draft.references;
      const stale = await success<{ id: string }>(
        request("POST", drafts, {
          requestId: randomUUID(),
          supplierId: draft.supplierId,
          currency: "EUR",
          priceOn: "2026-12-01",
          language: "en",
          lines: [reference!.line],
        }),
      );
      await success(
        request("POST", reference!.pricePath, {
          version: reference!.price.sourceVersion,
          currency: "EUR",
          unitCode: "receipt-carton",
          net: "27.10",
          validFrom: priceDate,
        }),
      );
      await failure(
        request("POST", `${drafts}/${stale.id}/issue`, issueBody()),
        409,
        "SOURCE_PRICE_CHANGED",
      );
      const frozen = await read(order);
      expect(frozen.lines[0]).toMatchObject({
        price: reference!.price,
        orderedBaseQuantity: 10,
      });
      const positions = await success<{ items: Array<{ id: string }> }>(
        request("GET", `${orderPath(order)}/lines/${line.id}/positions`),
      );
      expect(positions.items).toMatchObject([
        { id: position.id, location: "Receipt bay", unit: "piece" },
      ]);
      await failure(
        request("POST", receipts(order), {
          requestId: randomUUID(),
          lines: [receiptLine(line, position.id, "0.1")],
        }),
        422,
        "PURCHASE_QUANTITY_INCOMPATIBLE",
      );
      const first = {
        requestId: randomUUID(),
        lines: [receiptLine(line, position.id, "1")],
      };
      const one = await success<Receipt>(
        request("POST", receipts(order), first),
      );
      const partial = await read(order);
      expect(partial).toMatchObject({
        status: "partial",
        lines: [{ receivedBaseQuantity: 4, remainingBaseQuantity: 6 }],
      });
      expect(Number(partial.lines[0]!.remainingQuantity)).toBe(1.5);
      expect((await stock([position.id])).positions).toMatchObject([
        { onHand: 4, reserved: 0 },
      ]);
      const two = await success<Receipt>(
        request("POST", receipts(order), {
          requestId: randomUUID(),
          lines: [receiptLine(line, position.id, "1.5")],
        }),
      );
      const complete = await read(order);
      expect(complete).toMatchObject({
        status: "completed",
        lines: [{ receivedBaseQuantity: 10, remainingBaseQuantity: 0 }],
      });
      expect(Number(complete.lines[0]!.remainingQuantity)).toBe(0);
      await failure(
        request("POST", cancel(order), {
          requestId: randomUUID(),
          reason: "Synthetic cancellation after full delivery",
        }),
        409,
        "PURCHASE_ORDER_NOT_OPEN",
      );
      expect(await success(request("POST", receipts(order), first))).toEqual(
        one,
      );
      expect(
        await success(request("GET", `${receipts(order)}/${first.requestId}`)),
      ).toEqual(one);
      await failure(
        request("POST", receipts(order), {
          ...first,
          lines: [receiptLine(line, position.id, "1.5")],
        }),
        409,
        "RETRY_CONFLICT",
      );
      const final = await stock([position.id]);
      expect(final.positions).toMatchObject([
        { onHand: 10, reserved: 0, version: before.positions[0]!.version + 2 },
      ]);
      expect(
        final.movements.map(({ delta }) => delta).sort((a, b) => a - b),
      ).toEqual([4, 6]);
      expect(
        final.movements.every(({ reservedDelta }) => reservedDelta === 0),
      ).toBe(true);
      expect(new Set(final.movements.map(({ id }) => id))).toEqual(
        new Set([one.lines[0]!.movementId, two.lines[0]!.movementId]),
      );
      const receiptPage = await success<{ total: number; items: Receipt[] }>(
        request("GET", receipts(order)),
      );
      expect(receiptPage.total).toBe(2);
      expect(new Set(receiptPage.items.map(({ id }) => id))).toEqual(
        new Set([one.id, two.id]),
      );
      expect(final.invoices).toBe(0);
      expect(final.stockAudits - before.stockAudits).toBe(2);
      const list = await success<{ items: Order[]; total: number }>(
        request(
          "GET",
          `${path}?${new URLSearchParams({ draftId: draft.id, articleId: article.id, supplierId: draft.supplierId, status: "completed", pageSize: "1" })}`,
        ),
      );
      expect(list.total).toBe(1);
      expect(list.items).toMatchObject([{ id: order.id, status: "completed" }]);
    });

    it("rejects competing over-receipts and rolls back a multi-line failure at the stock boundary", async () => {
      const article = await createArticle("AP02-RECEIPT-RACE");
      const extra = await createArticle("AP02-RECEIPT-CEILING");
      const firstPosition = article.positions[0]!.id;
      const extraPosition = extra.positions[0]!.id;
      const draft = await makeDraft("Race supplier", [
        { article, quantity: "10" },
      ]);
      const order = await issue(draft.id);
      const line = order.lines[0]!;
      const inputs = [0, 1].map(() => ({
        requestId: randomUUID(),
        lines: [receiptLine(line, firstPosition, "6")],
      }));
      const race = await Promise.all(
        inputs.map((data) => request("POST", receipts(order), data)),
      );
      expect(race.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const failed = race.findIndex(({ statusCode }) => statusCode === 409);
      expect(race[failed]!.json()).toMatchObject({
        error: { code: "PURCHASE_OVER_RECEIPT" },
      });
      await failure(
        request("GET", `${receipts(order)}/${inputs[failed]!.requestId}`),
        404,
        "NOT_FOUND",
      );
      expect((await read(order)).lines).toMatchObject([
        { remainingBaseQuantity: 4 },
      ]);
      expect((await stock([firstPosition])).movements).toMatchObject([
        { delta: 6 },
      ]);

      const batch = await makeDraft("Rollback supplier", [
        { article, quantity: "2" },
        { article: extra, quantity: "2" },
      ]);
      const pair = await issue(batch.id);
      await scoped(workspaceId, project, (tx) =>
        tx.financeStockItem.update({
          where: { id: extraPosition },
          data: { onHand: 2_147_483_647 },
        }),
      );
      const before = await stock([firstPosition, extraPosition]);
      const attempt = {
        requestId: randomUUID(),
        lines: [
          receiptLine(pair.lines[0]!, firstPosition, "1"),
          receiptLine(pair.lines[1]!, extraPosition, "1"),
        ],
      };
      await failure(
        request("POST", receipts(pair), attempt),
        409,
        "STOCK_UNAVAILABLE",
      );
      expect(await stock([firstPosition, extraPosition])).toEqual(before);
      expect(await read(pair)).toMatchObject({
        status: "open",
        lines: [{ remainingBaseQuantity: 2 }, { remainingBaseQuantity: 2 }],
      });
      await failure(
        request("GET", `${receipts(pair)}/${attempt.requestId}`),
        404,
        "NOT_FOUND",
      );

      const orphan = { id: randomUUID(), requestId: randomUUID() };
      let reachedCommit = false;
      await expect(
        scoped(workspaceId, project, async (tx) => {
          const tenant = { workspaceId, projectId: project, orderId: pair.id };
          await tx.purchasingReceipt.create({
            data: {
              ...tenant,
              ...orphan,
              requestHash: "a".repeat(64),
              receivedBy: accounts.get("owner")!.id,
            },
          });
          await tx.purchasingReceiptLine.create({
            data: {
              ...tenant,
              id: randomUUID(),
              receiptId: orphan.id,
              orderLineId: pair.lines[0]!.id,
              stockPositionId: firstPosition,
              quantity: "1",
              stockQuantity: 1,
            },
          });
          reachedCommit = true;
        }),
      ).rejects.toThrow(/foreign\s*key\s*constraint/i);
      expect(reachedCommit).toBe(true);
      await failure(
        request("GET", `${receipts(pair)}/${orphan.requestId}`),
        404,
        "NOT_FOUND",
      );
      expect(await stock([firstPosition, extraPosition])).toEqual(before);
    });

    it("cancels the outstanding amount exactly once while retaining received stock and replay", async () => {
      const article = await createArticle("AP02-CANCEL-REST");
      const draft = await makeDraft("Cancellation supplier", [
        { article, quantity: "10" },
      ]);
      const order = await issue(draft.id);
      const position = article.positions[0]!.id;
      const line = order.lines[0]!;
      const firstReceipt = {
        requestId: randomUUID(),
        lines: [receiptLine(line, position, "4")],
      };
      const posted = await success<Receipt>(
        request("POST", receipts(order), firstReceipt),
      );
      const before = await stock([position]);
      expect(before.positions).toMatchObject([{ onHand: 4, reserved: 0 }]);
      const input = {
        requestId: randomUUID(),
        reason: "Supplier confirmed cancellation of the balance",
      };

      await failure(
        request("POST", cancel(order), input, "editor"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", cancel(order), input, "owner", sibling),
        404,
        "NOT_FOUND",
      );
      expect(await read(order)).toMatchObject({
        status: "partial",
        lines: [{ receivedBaseQuantity: 4, remainingBaseQuantity: 6 }],
      });

      let cancelled: Order;
      await success(request("PUT", "/modules/inventory", { enabled: false }));
      try {
        cancelled = await success<Order>(request("POST", cancel(order), input));
      } finally {
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
      expect(cancelled).toMatchObject({
        id: order.id,
        status: "cancelled",
        cancellation: {
          id: expect.any(String),
          requestId: input.requestId,
          reason: input.reason,
          cancelledAt: expect.any(String),
        },
        lines: [
          {
            id: line.id,
            orderedBaseQuantity: 10,
            receivedBaseQuantity: 4,
            cancelledBaseQuantity: 6,
            cancelledQuantity: "6.000000",
            remainingBaseQuantity: 0,
            remainingQuantity: "0.000000",
          },
        ],
      });
      expect(await read(order)).toEqual(cancelled);
      expect(await success(request("POST", cancel(order), input))).toEqual(
        cancelled,
      );
      await failure(
        request("POST", cancel(order), {
          ...input,
          reason: "Different reason",
        }),
        409,
        "RETRY_CONFLICT",
      );
      await failure(
        request("POST", cancel(order), { ...input, requestId: randomUUID() }),
        409,
        "PURCHASE_ORDER_NOT_OPEN",
      );
      await failure(
        request("POST", receipts(order), {
          ...firstReceipt,
          requestId: randomUUID(),
        }),
        409,
        "PURCHASE_ORDER_CANCELLED",
      );
      expect(
        await success(request("POST", receipts(order), firstReceipt)),
      ).toEqual(posted);
      const params = new URLSearchParams({
        status: "cancelled",
        supplierId: draft.supplierId,
        articleId: article.id,
        pageSize: "1",
      });
      expect(await success(request("GET", `${path}?${params}`))).toMatchObject({
        items: [{ id: order.id, status: "cancelled" }],
        page: 1,
        pageSize: 1,
        total: 1,
      });
      params.set("status", "completed");
      expect(await success(request("GET", `${path}?${params}`))).toMatchObject({
        items: [],
        total: 0,
      });
      expect(await stock([position])).toEqual(before);
    });

    it("serializes purchase cancellation against a receipt for the full outstanding quantity", async () => {
      const article = await createArticle("AP02-CANCEL-RACE");
      const draft = await makeDraft("Cancellation race supplier", [
        { article, quantity: "10" },
      ]);
      const order = await issue(draft.id);
      const line = order.lines[0]!;
      const position = article.positions[0]!.id;
      const data = {
        requestId: randomUUID(),
        lines: [receiptLine(line, position, "10")],
      };
      const input = {
        requestId: randomUUID(),
        reason: "Synthetic concurrent cancellation",
      };
      const baseline = await stock([position]);
      const [cancellation, receipt] = await Promise.all([
        request("POST", cancel(order), input),
        request("POST", receipts(order), data),
      ]);
      const after = await read(order);
      if (cancellation.statusCode === 200) {
        expect(receipt.statusCode, receipt.body).toBe(409);
        expect(receipt.json()).toMatchObject({
          error: { code: "PURCHASE_ORDER_CANCELLED" },
        });
        expect(after).toMatchObject({
          status: "cancelled",
          lines: [
            {
              receivedBaseQuantity: 0,
              cancelledBaseQuantity: 10,
              remainingBaseQuantity: 0,
            },
          ],
        });
        expect(await stock([position])).toEqual(baseline);
      } else {
        expect(receipt.statusCode, receipt.body).toBe(200);
        expect(cancellation.statusCode, cancellation.body).toBe(409);
        expect(cancellation.json()).toMatchObject({
          error: { code: "PURCHASE_ORDER_NOT_OPEN" },
        });
        expect(after).toMatchObject({
          status: "completed",
          lines: [
            {
              receivedBaseQuantity: 10,
              cancelledBaseQuantity: 0,
              remainingBaseQuantity: 0,
            },
          ],
        });
        const result = await stock([position]);
        expect(result.positions).toMatchObject([{ onHand: 10, reserved: 0 }]);
        expect(result.movements).toMatchObject([
          { delta: 10, reservedDelta: 0 },
        ]);
      }
    });

    it("enforces issue authority, live Inventory authority, tenant scope and receipt holds", async () => {
      const article = await createArticle("AP02-RECEIPT-ACCESS");
      const wrong = await createArticle("AP02-RECEIPT-WRONG-ITEM");
      const foreign = await createArticle("AP02-RECEIPT-SIBLING", sibling);
      const draft = await makeDraft("Receipt access supplier", [
        { article, quantity: "2" },
      ]);
      await failure(
        request("POST", `${drafts}/${draft.id}/issue`, issueBody(), "editor"),
        403,
        "FORBIDDEN",
      );
      const order = await issue(draft.id);
      const position = article.positions[0]!;
      const line = order.lines[0]!;
      const data = (id = position.id) => ({
        requestId: randomUUID(),
        lines: [receiptLine(line, id, "1")],
      });
      const baseline = await stock([position.id, wrong.positions[0]!.id]);
      const foreignBaseline = await stock([foreign.positions[0]!.id], sibling);
      await failure(
        request("GET", orderPath(order), undefined, "owner", sibling),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("POST", receipts(order), data(), "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", receipts(order), data(wrong.positions[0]!.id)),
        409,
        "PURCHASE_POSITION_INCOMPATIBLE",
      );
      await failure(
        request("POST", receipts(order), data(foreign.positions[0]!.id)),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("POST", `/inventory/items/${position.id}/movements`, {
          externalKey: `purchase-receipt:${randomUUID()}`,
          kind: "receipt",
          delta: 1,
          reason: "Synthetic namespace check",
        }),
        409,
        "STOCK_MOVEMENT_KEY_RESERVED",
      );
      await failure(
        request("GET", orderPath(order), undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("GET", receipts(order), undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      const editor = accounts.get("editor")!;
      await success(
        request("PUT", `/members/${editor.id}/module-roles`, {
          roles: { inventory: "viewer", purchasing: "editor" },
        }),
      );
      try {
        expect(
          await success(request("GET", orderPath(order), undefined, "editor")),
        ).toMatchObject({ status: "open" });
        await failure(
          request(
            "GET",
            `${orderPath(order)}/lines/${line.id}/positions`,
            undefined,
            "editor",
          ),
          403,
          "FORBIDDEN",
        );
        await failure(
          request("POST", receipts(order), data(), "editor"),
          403,
          "FORBIDDEN",
        );
      } finally {
        await success(
          request("PUT", `/members/${editor.id}/module-roles`, {
            roles: { inventory: null, purchasing: null },
          }),
        );
      }
      inventoryLicensed = false;
      try {
        await failure(
          request("POST", receipts(order), data()),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
        expect((await read(order)).status).toBe("open");
      } finally {
        inventoryLicensed = true;
      }
      await success(request("PUT", "/modules/inventory", { enabled: false }));
      try {
        await failure(
          request("POST", receipts(order), data()),
          404,
          "MODULE_DISABLED",
        );
      } finally {
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
      const recall = await success<{ id: string; revision: number }>(
        request("POST", "/inventory/recalls", {
          title: "Synthetic receiving hold",
          reason: "Synthetic receipt restriction",
          source: null,
          effectiveAt: new Date(Date.now() - 1500).toISOString(),
          articleIds: [article.id],
        }),
      );
      await success(
        request("POST", `/inventory/recalls/${recall.id}/activate`, {
          revision: recall.revision,
          reason: "Synthetic active hold",
        }),
      );
      await failure(
        request("POST", receipts(order), data()),
        409,
        "PRODUCT_OPERATION_BLOCKED",
      );
      expect(await stock([position.id, wrong.positions[0]!.id])).toEqual(
        baseline,
      );
      expect(await stock([foreign.positions[0]!.id], sibling)).toEqual(
        foreignBaseline,
      );
    });

    it("rejects receiving against an article archived after issuance", async () => {
      const article = await createArticle("AP02-RECEIPT-ARCHIVE");
      const draft = await makeDraft("Archive test supplier", [
        { article, quantity: "2" },
      ]);
      const order = await issue(draft.id);
      const fresh = await success<Article>(
        request("GET", articlePath(article.id)),
      );
      const position = article.positions[0]!;
      const before = await stock([position.id]);
      await success(
        request("POST", `${articlePath(article.id)}/lifecycle`, {
          version: fresh.version,
          target: "archived",
        }),
      );
      await failure(
        request("POST", receipts(order), {
          requestId: randomUUID(),
          lines: [receiptLine(order.lines[0]!, position.id, "1")],
        }),
        409,
        "ARTICLE_NOT_OPERATIONAL",
      );
      expect(await stock([position.id])).toEqual(before);
      expect((await read(order)).status).toBe("open");
    });
  },
);
