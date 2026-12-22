import { readInventoryPlanningInbound, readSelectedPurchaseCosts } from "../src/modules/purchasing/contract.ts";
import { randomBytes, randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { output } from "zod";
import type {
  IssuePurchaseOrder,
  PurchaseOrder as Order,
  PurchaseOrderPage,
} from "../../../packages/schemas/src/purchasing-orders.ts";
import type {
  PurchaseOrderReleasePreview,
  SupplierOrderMinimumView,
} from "../../../packages/schemas/src/purchasing-order-minimum.ts";
import type {
  StockPurchaseOrderReleasePreview,
  SupplierDeliveryDaysView,
} from "../../../packages/schemas/src/purchasing-delivery-days.ts";
import type { SupplierFreightView } from "../../../packages/schemas/src/purchasing-freight.ts";
import {
  purchaseCostBasis,
  purchaseManualCostRevision,
} from "../../../packages/schemas/src/purchasing-cost-basis.ts";
import type { purchaseReceipt } from "../../../packages/schemas/src/purchasing-receipts.ts";
import type {
  PurchaseReplacement,
  PurchaseReplacementReceipt,
} from "../../../packages/schemas/src/purchasing-replacements.ts";
import type {
  SupplierReturn,
  SupplierReturnPage,
} from "../../../packages/schemas/src/purchasing-returns.ts";
import type {
  SourcePrice,
  SupplierSource,
} from "../../../packages/schemas/src/purchasing.ts";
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
    let requestAddress = 0;
    const accounts = new Map<Actor, { id: string; cookie: string }>();

    beforeEach(() => {
      requestAddress += 1;
    });

    function request(
      method: "GET" | "POST" | "PUT" | "PATCH",
      endpoint: string,
      payload?: object,
      actor: Actor = "owner",
      projectId = project,
    ) {
      return app.inject({
        method,
        remoteAddress: `198.18.96.${requestAddress}`,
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
    const costPath = (id: string) => `/purchasing/articles/${id}/cost-basis`;
    const today = () => new Date().toISOString().slice(0, 10);
    async function costBasis(
      articleId: string,
      currency = "EUR",
      unitCode = "piece",
      asOf = today(),
      quantity?: string,
    ) {
      return purchaseCostBasis.parse(
        await success(
          request(
            "GET",
            `${costPath(articleId)}?currency=${currency}&unitCode=${unitCode}&asOf=${asOf}${quantity ? `&quantity=${quantity}` : ""}`,
          ),
        ),
      );
    }

    const orderPath = (order: Order) => `${path}/${order.id}`;
    const receipts = (order: Order) => `${orderPath(order)}/receipts`;
    const cancel = (order: Order) => `${orderPath(order)}/cancel`;

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_PURCHASING: "true",
        ORBIT_SALES: "true",
        ORBIT_SALES_AUTO_RESERVE_RECEIPTS: "false",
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
      items: Array<{
        article: Article;
        quantity: string;
        unitCode?: string;
        net?: string;
      }>,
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
        items.map(
          async ({ article, quantity, unitCode = "piece", net = "12.345" }) => {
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
                net,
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
          },
        ),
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
    async function issue(
      draftId: string,
      input: IssuePurchaseOrder = issueBody(),
    ) {
      return success<Order>(
        request("POST", `${drafts}/${draftId}/issue`, input),
      );
    }
    async function read(order: Order) {
      return success<Order>(request("GET", orderPath(order)));
    }

    it("holds the minimum, calculates the surcharge once and freezes the issued amounts", async () => {
      const first = await createArticle("AP02-MINIMUM-ONE");
      const second = await createArticle("AP02-MINIMUM-TWO");
      const draft = await makeDraft("Threshold vendor", [
        { article: first, quantity: "2" },
        { article: second, quantity: "3" },
      ]);
      const endpoint = `/purchasing/suppliers/${draft.supplierId}/order-minimum`;
      const previewPath = `${drafts}/${draft.id}/issue-amounts`;
      const readTerms = () =>
        success<SupplierOrderMinimumView>(request("GET", endpoint));
      const change = async (
        minimumOrder: SupplierOrderMinimumView["minimumOrder"],
      ) => {
        const { version } = await readTerms();
        return success<SupplierOrderMinimumView>(
          request("PUT", endpoint, { version, minimumOrder }),
        );
      };
      const minimum = await change({
        currency: "EUR",
        minimumNet: "65",
        surchargeNet: null,
      });
      await failure(
        request("GET", endpoint, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request(
          "PUT",
          endpoint,
          { version: minimum.version, minimumOrder: null },
          "editor",
        ),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("GET", endpoint, undefined, "owner", sibling),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("GET", previewPath, undefined, "editor"),
        403,
        "FORBIDDEN",
      );
      expect(
        await success<PurchaseOrderReleasePreview>(request("GET", previewPath)),
      ).toMatchObject({
        state: "minimum_blocked",
        amounts: {
          goodsNet: "61.725000",
          totalNet: "61.725000",
          minimumOrder: { minimumNet: "65.000000", appliedSurchargeNet: null },
        },
      });
      const base = issueBody();
      const approve = (version: number) =>
        request("POST", `${drafts}/${draft.id}/issue`, {
          ...base,
          expectedSupplierVersion: version,
        });
      await failure(
        approve(minimum.version),
        409,
        "PURCHASE_MINIMUM_ORDER_VALUE",
      );
      expect(
        (
          await success<PurchaseOrderPage>(
            request("GET", `${path}?draftId=${draft.id}`),
          )
        ).items,
      ).toHaveLength(0);

      const otherCurrency = await change({
        currency: "USD",
        minimumNet: "65",
        surchargeNet: "1.234567",
      });
      await failure(
        approve(otherCurrency.version),
        409,
        "PURCHASE_MINIMUM_CURRENCY_MISMATCH",
      );
      const atFloor = await change({
        currency: "EUR",
        minimumNet: "61.725",
        surchargeNet: "1.234567",
      });
      expect(
        await success<PurchaseOrderReleasePreview>(request("GET", previewPath)),
      ).toMatchObject({
        supplierVersion: atFloor.version,
        state: "ready",
        amounts: {
          totalNet: "61.725000",
          minimumOrder: { appliedSurchargeNet: null },
        },
      });

      const justBelow = await change({
        currency: "EUR",
        minimumNet: "61.725001",
        surchargeNet: "1.234567",
      });
      await failure(
        approve(atFloor.version),
        409,
        "PURCHASE_MINIMUM_VERSION_CONFLICT",
      );
      const [issued, replay] = await Promise.all([
        success<Order>(approve(justBelow.version)),
        success<Order>(approve(justBelow.version)),
      ]);
      expect(replay).toEqual(issued);
      expect(issued.commercialAmounts).toEqual({
        goodsNet: "61.725000",
        totalNet: "62.959567",
        minimumOrder: {
          supplierVersion: justBelow.version,
          currency: "EUR",
          minimumNet: "61.725001",
          surchargeNet: "1.234567",
          appliedSurchargeNet: "1.234567",
        },
      });
      expect(
        issued.lines.map(({ orderedBaseQuantity }) => orderedBaseQuantity),
      ).toEqual([2, 3]);

      const waiver = await change({
        currency: "EUR",
        minimumNet: "65",
        surchargeNet: "0",
      });
      expect(waiver.minimumOrder?.surchargeNet).toBe("0.000000");
      expect((await read(issued)).commercialAmounts).toEqual(
        issued.commercialAmounts,
      );
      expect(
        (await success<Order>(approve(justBelow.version))).commercialAmounts,
      ).toEqual(issued.commercialAmounts);

      const above = await success<{ id: string }>(
        request("POST", drafts, {
          requestId: randomUUID(),
          supplierId: draft.supplierId,
          currency: "EUR",
          priceOn: "2026-12-01",
          language: "en",
          lines: draft.references.map(({ line }) => ({
            ...line,
            quantity: "3",
          })),
        }),
      );
      const larger = await issue(above.id, {
        ...issueBody(),
        expectedSupplierVersion: waiver.version,
      });
      expect(larger.commercialAmounts).toMatchObject({
        goodsNet: "74.070000",
        totalNet: "74.070000",
        minimumOrder: { appliedSurchargeNet: null },
      });
    });

    it("freezes a warehouse freight charge and waives it at the exact goods threshold", async () => {
      const first = await createArticle("AP02-FREIGHT-ONE");
      const second = await createArticle("AP02-FREIGHT-TWO");
      const draft = await makeDraft("Freight vendor", [
        { article: first, quantity: "2" },
        { article: second, quantity: "3" },
      ]);
      const endpoint = `/purchasing/suppliers/${draft.supplierId}/freight`;
      const previewPath = `${drafts}/${draft.id}/issue-amounts`;
      const get = () => success<SupplierFreightView>(request("GET", endpoint));
      const change = async (freight: SupplierFreightView["freight"]) => {
        const { version } = await get();
        return success<SupplierFreightView>(
          request("PUT", endpoint, { version, freight }),
        );
      };
      const inactive = await get();
      expect(inactive.freight).toBeNull();
      const fees = {
        currency: "EUR",
        net: "7.000009",
        freeFromNet: "61.725001",
      };
      await failure(
        request("GET", endpoint, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request(
          "PUT",
          endpoint,
          { version: inactive.version, freight: fees },
          "editor",
        ),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("GET", endpoint, undefined, "owner", sibling),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("PUT", endpoint, {
          version: inactive.version,
          freight: { ...fees, currency: "ZZZ" },
        }),
        422,
        "CURRENCY_UNSUPPORTED",
      );
      const wrong = await change({ ...fees, currency: "USD" });
      await failure(
        request("PUT", endpoint, { version: inactive.version, freight: fees }),
        409,
        "VERSION_CONFLICT",
      );
      const issuePath = `${drafts}/${draft.id}/issue`;
      const attempt = issueBody();
      await failure(
        request("POST", issuePath, {
          ...attempt,
          expectedSupplierVersion: wrong.version,
        }),
        409,
        "PURCHASE_FREIGHT_CURRENCY_MISMATCH",
      );
      const rated = await change(fees);
      await failure(
        request("POST", issuePath, {
          ...attempt,
          expectedSupplierVersion: wrong.version,
        }),
        409,
        "PURCHASE_FREIGHT_VERSION_CONFLICT",
      );
      const preview = await success<PurchaseOrderReleasePreview>(
        request("GET", previewPath),
      );
      expect(preview).toMatchObject({
        state: "ready",
        amounts: {
          goodsNet: "61.725000",
          totalNet: "68.725009",
          freight: {
            supplierVersion: rated.version,
            freeFromNet: "61.725001",
            appliedFreightNet: "7.000009",
            waived: false,
          },
        },
      });
      const confirmed = { ...attempt, expectedSupplierVersion: rated.version };
      const [issued, duplicate] = await Promise.all([
        success<Order>(request("POST", issuePath, confirmed)),
        success<Order>(request("POST", issuePath, confirmed)),
      ]);
      expect(duplicate).toEqual(issued);
      expect(issued.commercialAmounts).toEqual(preview.amounts);
      expect(
        issued.lines.map(({ orderedBaseQuantity }) => orderedBaseQuantity),
      ).toEqual([2, 3]);
      const received = await success<Receipt>(
        request("POST", receipts(issued), {
          requestId: randomUUID(),
          lines: [
            receiptLine(issued.lines[0]!, first.positions[0]!.id, "2"),
            receiptLine(issued.lines[1]!, second.positions[0]!.id, "3"),
          ],
        }),
      );
      expect((await costBasis(first.id)).lastActual).toMatchObject({
        status: "available",
        net: "12.345000",
        provenance: { orderId: issued.id, receiptId: received.id },
        landed: {
          status: "available",
          net: "13.745002",
          freightNet: "1.400002",
          orderLineFreightNet: "2.800004",
          minimumNet: "0.000000",
        },
      });
      expect((await costBasis(second.id)).lastActual).toMatchObject({
        landed: {
          status: "available",
          net: "13.745002",
          freightNet: "1.400002",
          orderLineFreightNet: "4.200005",
        },
      });
      const waiver = await change({ ...fees, freeFromNet: "61.725" });
      const secondDraft = await success<{ id: string }>(
        request("POST", drafts, {
          requestId: randomUUID(),
          supplierId: draft.supplierId,
          currency: "EUR",
          priceOn: "2026-12-01",
          language: "en",
          lines: draft.references.map(({ line }) => line),
        }),
      );
      const free = await issue(secondDraft.id, {
        ...issueBody(),
        expectedSupplierVersion: waiver.version,
      });
      expect(free.commercialAmounts).toMatchObject({
        goodsNet: "61.725000",
        totalNet: "61.725000",
        freight: {
          freeFromNet: "61.725000",
          appliedFreightNet: "0.000000",
          waived: true,
        },
      });
      expect((await read(issued)).commercialAmounts).toEqual(preview.amounts);
      expect(
        (await success<Order>(request("POST", issuePath, confirmed)))
          .commercialAmounts,
      ).toEqual(preview.amounts);
    });

    it("keeps accepted actual cost separate from newer prices and projects the weighted receipt window", async () => {
      const article = await createArticle("PR02-ACTUAL-COST");
      const firstDraft = await makeDraft("First cost vendor", [
        { article, quantity: "2", net: "30" },
      ]);
      const first = await issue(firstDraft.id);
      expect((await costBasis(article.id)).lastActual).toEqual({
        status: "unavailable",
        reason: "no_history",
      });
      await success(
        request("POST", receipts(first), {
          requestId: randomUUID(),
          lines: [receiptLine(first.lines[0]!, article.positions[0]!.id, "2")],
        }),
      );
      const price = firstDraft.references[0]!;
      const latestPrice = await success<SourcePrice>(
        request("POST", price.pricePath, {
          version: price.price.sourceVersion,
          currency: "EUR",
          net: "99.00",
          unitCode: "piece",
          validFrom: "2026-03-01",
        }),
      );
      expect((await costBasis(article.id)).lastActual).toMatchObject({
        net: "30.000000",
        provenance: { priceId: price.price.id },
      });
      const secondDraft = await makeDraft("Second cost vendor", [
        { article, quantity: "3", net: "40" },
      ]);
      const second = await issue(secondDraft.id);
      const receipt = await success<Receipt>(
        request("POST", receipts(second), {
          requestId: randomUUID(),
          lines: [receiptLine(second.lines[0]!, article.positions[0]!.id, "3")],
        }),
      );
      const costs = await costBasis(article.id);
      expect(costs.preferred).toBeUndefined();
      expect(costs.cheapest).toBeUndefined();
      const preferredPath = `/purchasing/suppliers/${firstDraft.supplierId}/sources/${price.line.sourceId}`;
      await success(
        request("PATCH", preferredPath, {
          version: latestPrice.sourceVersion,
          preference: { preferred: true, expectedPreferredId: null },
        }),
      );
      const joined = await costBasis(
        article.id,
        "EUR",
        "piece",
        "2026-12-01",
        "2",
      );
      expect(joined).toMatchObject({
        quantity: "2",
        preferred: {
          status: "available",
          net: "99.000000",
          provenance: {
            sourceId: price.line.sourceId,
            quote: { priceId: latestPrice.id, totalNet: "198" },
          },
        },
        cheapest: {
          status: "available",
          net: "40.000000",
          provenance: {
            sourceId: secondDraft.references[0]!.line.sourceId,
            quote: {
              priceId: secondDraft.references[0]!.price.id,
              totalNet: "80",
            },
          },
        },
      });
      const owner = accounts.get("owner")!;
      const purchasingScope = {
        workspaceId,
        projectId: project,
        userId: owner.id,
        role: "owner" as const,
      };
      await scoped(workspaceId, project, async (tx) => {
        const requested = [
          { articleId: article.id, baseUnitCode: "piece", quantity: "2" },
        ];
        const selected = (
          basis: "preferred" | "cheapest" | "lastActual" | "weightedAverage",
          on: string,
        ) =>
          readSelectedPurchaseCosts(tx, purchasingScope, requested, {
            currency: "EUR",
            on,
            basis,
          }).then((view) => view.get(article.id));
        expect(await selected("preferred", joined.asOf)).toMatchObject(
          joined.preferred!,
        );
        expect(await selected("cheapest", joined.asOf)).toMatchObject(
          joined.cheapest!,
        );
        expect(await selected("lastActual", costs.asOf)).toMatchObject({
          net: "40.000000",
          provenance:
            costs.lastActual.status === "available"
              ? costs.lastActual.provenance
              : null,
        });
        expect(await selected("weightedAverage", costs.asOf)).toMatchObject(
          costs.weightedAverage,
        );
      });
      expect(costs.lastActual).toMatchObject({
        net: "40.000000",
        provenance: { receiptId: receipt.id, retainedBaseQuantity: "3" },
      });
      expect(costs.weightedAverage).toMatchObject({
        net: "36.000000",
        provenance: { baseQuantity: "5", eventCount: 2 },
      });
      expect((await costBasis(article.id, "CHF")).lastActual).toMatchObject({
        status: "unavailable",
        reason: "currency_mismatch",
      });
      expect(
        (await costBasis(article.id, "EUR", "piece", "2025-01-01"))
          .weightedAverage,
      ).toMatchObject({ status: "unavailable", reason: "no_history" });
      await success(
        request("POST", `${orderPath(second)}/returns`, {
          requestId: randomUUID(),
          reason: "Synthetic full receipt correction",
          destinationCountry: "AT",
          lines: [{ sourceReceiptLineId: receipt.lines[0]!.id, quantity: "3" }],
        }),
      );
      const corrected = await costBasis(article.id);
      expect(corrected.lastActual).toMatchObject({
        net: "30.000000",
        provenance: { orderId: first.id },
      });
      expect(corrected.weightedAverage).toMatchObject({
        net: "30.000000",
        provenance: { baseQuantity: "2", eventCount: 1 },
      });
      expect((await read(second)).lines[0]!.price.net).toBe("40.000000");
    });

    it("authorizes and versions optional manual cost, including concurrent writes, retirement and replay", async () => {
      const article = await createArticle("PR02-MANUAL-COST");
      const base = costPath(article.id);
      const endpoint = `${base}/manual`;
      const query = "?currency=EUR";
      const body = {
        requestId: randomUUID(),
        expectedVersion: 0,
        currency: "EUR",
        unitCode: "piece",
        effectiveOn: today(),
        net: "0",
        reason: "Confirmed manual cost",
      };
      const editor = await success(
        request("GET", `${base}${query}&asOf=${today()}`, undefined, "editor"),
      );
      expect(editor).toMatchObject({
        canWriteManual: false,
        manualVersion: 0,
        manual: { status: "unavailable", reason: "no_manual_cost" },
      });
      await failure(
        request("GET", `${base}${query}&asOf=${today()}`, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", endpoint, body, "editor"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", endpoint, body, "owner", sibling),
        404,
        "NOT_FOUND",
      );
      const [created, replay] = await Promise.all([
        success(request("POST", endpoint, body)),
        success(request("POST", endpoint, body)),
      ]);
      const saved = purchaseManualCostRevision.parse(created);
      expect(replay).toEqual(saved);
      expect((await costBasis(article.id)).manual).toMatchObject({
        status: "available",
        net: "0.000000",
        provenance: {
          revisionId: saved.revisionId,
          recordedBy: accounts.get("owner")!.id,
        },
      });
      await failure(
        request("POST", endpoint, { ...body, net: "2.10" }),
        409,
        "RETRY_CONFLICT",
      );
      const retire = {
        ...body,
        requestId: randomUUID(),
        expectedVersion: 1,
        net: null,
        reason: "Retired manual assumption",
      };
      const [retired, stale] = await Promise.all([
        request("POST", endpoint, retire),
        request("POST", endpoint, { ...retire, requestId: randomUUID() }),
      ]);
      expect([retired.statusCode, stale.statusCode].sort()).toEqual([200, 409]);
      expect(await costBasis(article.id)).toMatchObject({
        manualVersion: 2,
        manual: { status: "unavailable", reason: "no_manual_cost" },
      });
      expect(
        await success(request("GET", `${endpoint}/history${query}&pageSize=1`)),
      ).toMatchObject({
        pageSize: 1,
        total: 2,
        items: [{ version: 2, net: null }],
      });
      expect(
        await success(
          request("GET", `${endpoint}/history${query}&pageSize=1&page=2`),
        ),
      ).toMatchObject({ items: [saved] });
    });

    it("restricts recurring supplier delivery days to scoped owners and clears archived schedules", async () => {
      const article = await createArticle("AP02-DELIVERY-CONFIG");
      const draft = await makeDraft("Delivery schedule configuration", [
        { article, quantity: "1" },
      ]);
      const supplier = `/purchasing/suppliers/${draft.supplierId}`;
      const endpoint = `${supplier}/delivery-days`;
      const readDays = () =>
        success<SupplierDeliveryDaysView>(request("GET", endpoint));

      const empty = await readDays();
      expect(empty.deliveryWeekdays).toBeNull();
      const update = { version: empty.version, deliveryWeekdays: [7, 1] };
      await failure(
        request("GET", endpoint, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("PUT", endpoint, update, "editor"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("GET", endpoint, undefined, "owner", sibling),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("PUT", endpoint, update, "owner", sibling),
        404,
        "NOT_FOUND",
      );
      for (const deliveryWeekdays of [[], [0], [8], [1, 1], ["1"]]) {
        await failure(
          request("PUT", endpoint, { ...update, deliveryWeekdays }),
          400,
          "VALIDATION_FAILED",
        );
      }

      const configured = await success<SupplierDeliveryDaysView>(
        request("PUT", endpoint, update),
      );
      expect(configured).toEqual({
        version: empty.version + 1,
        deliveryWeekdays: [1, 7],
      });
      expect(
        await success(
          request("PUT", endpoint, { ...update, version: configured.version }),
        ),
      ).toEqual(configured);
      await failure(request("PUT", endpoint, update), 409, "VERSION_CONFLICT");
      const profile = await success<{ version: number }>(
        request("PATCH", supplier, {
          version: configured.version,
          active: false,
        }),
      );
      expect(await readDays()).toEqual({
        version: profile.version,
        deliveryWeekdays: [1, 7],
      });
      await failure(
        request("PUT", endpoint, {
          version: profile.version,
          deliveryWeekdays: [2],
        }),
        409,
        "SUPPLIER_ARCHIVED",
      );
      expect(
        await success(
          request("PUT", endpoint, {
            version: profile.version,
            deliveryWeekdays: null,
          }),
        ),
      ).toEqual({
        version: profile.version + 1,
        deliveryWeekdays: null,
      });
    });

    it("checks ISO delivery weekdays at warehouse issue and pins explicitly accepted exceptions", async () => {
      const article = await createArticle("AP02-DELIVERY-RELEASE");
      const legacyDraft = await makeDraft("Delivery schedule vendor", [
        { article, quantity: "1" },
      ]);
      const draftAgain = () =>
        success<{ id: string }>(
          request("POST", drafts, {
            requestId: randomUUID(),
            supplierId: legacyDraft.supplierId,
            currency: "EUR",
            priceOn: "2026-12-01",
            language: "en",
            lines: legacyDraft.references.map(({ line }) => line),
          }),
        );
      const schedulePath = `/purchasing/suppliers/${legacyDraft.supplierId}/delivery-days`;
      const preview = (id: string) =>
        success<StockPurchaseOrderReleasePreview>(
          request("GET", `${drafts}/${id}/issue-amounts`),
        );
      const legacy = { ...issueBody(), promisedDeliveryOn: "2027-03-30" };
      expect((await preview(legacyDraft.id)).deliveryWeekdays).toBeNull();
      const historical = await issue(legacyDraft.id, legacy);
      expect(historical.deliverySchedule).toBeUndefined();

      const empty = await success<SupplierDeliveryDaysView>(
        request("GET", schedulePath),
      );
      const configured = await success<SupplierDeliveryDaysView>(
        request("PUT", schedulePath, {
          version: empty.version,
          deliveryWeekdays: [1, 7],
        }),
      );
      expect(await issue(legacyDraft.id, legacy)).toEqual(historical);
      const draft = await draftAgain();
      const endpoint = `${drafts}/${draft.id}/issue`;
      const terms = await preview(draft.id);
      expect(terms).toMatchObject({
        supplierVersion: configured.version,
        deliveryWeekdays: [1, 7],
      });
      const base = {
        ...issueBody(),
        expectedSupplierVersion: terms.supplierVersion,
      };
      const outside = { ...base, promisedDeliveryOn: "2027-03-30" };
      const accepted = { ...outside, confirmOffSchedule: true as const };
      await failure(
        request("POST", endpoint, {
          ...accepted,
          expectedSupplierVersion: empty.version,
        }),
        409,
        "PURCHASE_DELIVERY_DAYS_VERSION_CONFLICT",
      );
      await failure(
        request("POST", endpoint, outside, "editor"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", endpoint, outside),
        409,
        "PURCHASE_DELIVERY_OUTSIDE_SCHEDULE",
      );
      await failure(
        request("POST", endpoint, { ...base, confirmOffSchedule: true }),
        409,
        "PURCHASE_DELIVERY_EXCEPTION_NOT_APPLICABLE",
      );
      const [issued, duplicate] = await Promise.all([
        issue(draft.id, accepted),
        issue(draft.id, accepted),
      ]);
      expect(duplicate).toEqual(issued);
      expect(issued).toMatchObject({
        promisedDeliveryOn: outside.promisedDeliveryOn,
        deliverySchedule: {
          supplierVersion: configured.version,
          deliveryWeekdays: [1, 7],
          exceptionAccepted: true,
        },
      });
      await failure(request("POST", endpoint, outside), 409, "RETRY_CONFLICT");

      const sundayDraft = await draftAgain();
      const sunday = await issue(sundayDraft.id, {
        ...issueBody(),
        expectedSupplierVersion: configured.version,
        promisedDeliveryOn: "2027-03-28",
      });
      expect(sunday).toMatchObject({
        promisedDeliveryOn: "2027-03-28",
        deliverySchedule: { exceptionAccepted: false },
      });
      const undatedDraft = await draftAgain();
      const undated = await issue(undatedDraft.id, {
        ...issueBody(),
        expectedSupplierVersion: configured.version,
      });
      expect(undated).toMatchObject({
        promisedDeliveryOn: null,
        deliverySchedule: { exceptionAccepted: false },
      });

      await success(
        request("PUT", schedulePath, {
          version: configured.version,
          deliveryWeekdays: [2],
        }),
      );
      expect(await read(issued)).toEqual(issued);
      expect(await issue(draft.id, accepted)).toEqual(issued);
      expect(await read(historical)).toEqual(historical);
    });

    it("validates the supplier package and receives exact whole units from the frozen conversion", async () => {
      const article = await createArticle("AP02-SUPPLIER-PACKAGE");
      const foreign = await createArticle("AP02-FOREIGN-PACKAGE", sibling);
      const unitCode = "exact-supplier-carton";
      const otherPackage = "unused-supplier-carton";
      const saleOnlyPackage = "sale-only-supplier-carton";
      for (const code of [unitCode, otherPackage, saleOnlyPackage]) {
        await success(
          request("POST", "/inventory/units", {
            code,
            label: code,
            dimension: "package",
          }),
        );
      }
      const configured = await success<Article>(
        request("PATCH", articlePath(article.id), {
          version: article.version,
          units: [
            { unitCode, roles: ["purchase"], numerator: "5", denominator: "2" },
          ],
        }),
      );
      const packageOptions = (id: string) =>
        `/purchasing/articles/${id}/packaging-options`;
      const packageUnit = {
        unitCode,
        baseUnitCode: "piece",
        numerator: "5",
        denominator: "2",
        label: unitCode,
      };
      expect(await success(request("GET", packageOptions(article.id)))).toEqual(
        { items: [packageUnit] },
      );
      await failure(
        request("GET", packageOptions(article.id), undefined, "viewer"),
        403,
      );
      await failure(request("GET", packageOptions(foreign.id)), 404);

      const partner = await scoped(workspaceId, project, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId: project,
            name: "Synthetic package supplier",
            normalizedName: "synthetic package supplier",
          },
        }),
      );
      const supplier = await success<{ id: string }>(
        request("POST", "/purchasing/suppliers", { partnerId: partner.id }),
      );
      const sourceBase = `/purchasing/suppliers/${supplier.id}/sources`;
      const payload = { articleId: article.id, supplierSku: "PACKAGE-5-2" };
      for (const invalid of ["piece", otherPackage, saleOnlyPackage]) {
        await failure(
          request("POST", sourceBase, {
            ...payload,
            packagingUnitCode: invalid,
          }),
          422,
          "SUPPLIER_PACKAGING_UNIT_UNAVAILABLE",
        );
      }
      const source = await success<SupplierSource>(
        request("POST", sourceBase, {
          ...payload,
          packagingUnitCode: unitCode,
        }),
      );
      expect(source).toMatchObject({
        packagingUnitCode: unitCode,
        packagingUnit: packageUnit,
      });
      const sourcePath = `${sourceBase}/${source.id}`;
      const articleSources = `/purchasing/articles/${article.id}/sources`;
      expect(await success(request("GET", articleSources))).toMatchObject({
        items: [{ id: source.id, packagingUnit: packageUnit }],
      });
      await failure(
        request(
          "PATCH",
          sourcePath,
          { version: source.version, packagingUnitCode: null },
          "viewer",
        ),
        403,
      );
      await failure(
        request("PATCH", sourcePath, {
          version: source.version + 1,
          packagingUnitCode: null,
        }),
        409,
        "VERSION_CONFLICT",
      );

      // Packaging is a preferred choice; legitimate base-unit prices remain possible.
      const piece = await success<SourcePrice>(
        request("POST", `${sourcePath}/prices`, {
          version: source.version,
          currency: "EUR",
          unitCode: "piece",
          net: "6",
          validFrom: priceDate,
        }),
      );
      const price = await success<SourcePrice>(
        request("POST", `${sourcePath}/prices`, {
          version: piece.sourceVersion,
          currency: "EUR",
          unitCode,
          net: "12.5",
          validFrom: priceDate,
        }),
      );
      expect(price).toMatchObject({
        unitCode,
        numerator: "5",
        denominator: "2",
      });
      const draft = await success<{ id: string }>(
        request("POST", drafts, {
          requestId: randomUUID(),
          supplierId: supplier.id,
          currency: "EUR",
          priceOn: priceDate,
          lines: [
            {
              sourceId: source.id,
              expectedSourceVersion: price.sourceVersion,
              expectedPriceId: price.id,
              unitCode,
              quantity: "2",
            },
          ],
        }),
      );
      const order = await issue(draft.id);
      expect(order.lines).toMatchObject([
        { orderedBaseQuantity: 5, quantity: "2.000000" },
      ]);

      await success(
        request("PATCH", articlePath(article.id), {
          version: configured.version,
          units: [],
        }),
      );
      expect(await success(request("GET", articleSources))).toMatchObject({
        items: [
          { id: source.id, packagingUnitCode: unitCode, packagingUnit: null },
        ],
      });
      await failure(
        request("PATCH", sourcePath, {
          version: price.sourceVersion,
          packagingUnitCode: unitCode,
        }),
        422,
        "SUPPLIER_PACKAGING_UNIT_UNAVAILABLE",
      );
      const cleared = await success<SupplierSource>(
        request("PATCH", sourcePath, {
          version: price.sourceVersion,
          packagingUnitCode: null,
        }),
      );
      expect(cleared).not.toHaveProperty("packagingUnitCode");

      const line = order.lines[0]!;
      const position = article.positions[0]!;
      await failure(
        request("POST", receipts(order), {
          requestId: randomUUID(),
          lines: [receiptLine(line, position.id, "0.2")],
        }),
        422,
        "PURCHASE_QUANTITY_INCOMPATIBLE",
      );
      const exact = {
        requestId: randomUUID(),
        lines: [receiptLine(line, position.id, "0.4")],
      };
      const receipt = await success<Receipt>(
        request("POST", receipts(order), exact),
      );
      expect(await success(request("POST", receipts(order), exact))).toEqual(
        receipt,
      );
      expect(await read(order)).toMatchObject({
        status: "partial",
        lines: [{ receivedBaseQuantity: 1, remainingBaseQuantity: 4 }],
      });
      await success(
        request("POST", receipts(order), {
          requestId: randomUUID(),
          lines: [receiptLine(line, position.id, "1.6")],
        }),
      );
      expect(await read(order)).toMatchObject({
        status: "completed",
        lines: [{ receivedBaseQuantity: 5, remainingBaseQuantity: 0 }],
      });
      expect((await stock([position.id])).positions).toMatchObject([
        { onHand: 5 },
      ]);
    });

    it("requires the warehouse Purchasing owner to close untracked intake commitments before activating tracking", async () => {
      const committedArticle = await createArticle("AP04-TRACE-OPEN-PO");
      const committedDraft = await makeDraft("Synthetic open PO supplier", [
        { article: committedArticle, quantity: "1" },
      ]);
      const committed = await issue(committedDraft.id);
      const configureTracking = (article: Article) =>
        request("PATCH", `${articlePath(article.id)}/tracking`, {
          mode: "lot", rotation: "fifo", expiryRequired: false, version: article.version,
        });
      await failure(configureTracking(committedArticle), 409, "TRACKING_PURCHASE_COMMITMENT_OPEN");
      expect((await read(committed)).lines[0]?.remainingBaseQuantity).toBe(1);

      const trackedArticle = await createArticle("AP04-TRACE-FUTURE-PO");
      await success(configureTracking(trackedArticle));
      const trackedDraft = await makeDraft("Synthetic blocked trace supplier", [
        { article: trackedArticle, quantity: "1" },
      ]);
      await failure(request("POST", `${drafts}/${trackedDraft.id}/issue`, issueBody()),
        409, "TRACKED_PURCHASE_RECEIPT_UNSUPPORTED");
    });

    it("credits only assigned native inbound and keeps authorized replacements separate", async () => {
      const article = await createArticle("AP04-PLANNING-INBOUND");
      const readiness = `${articlePath(article.id)}/valuation-readiness`;
      const unvalued = {
        status: "unvalued", value: null, method: null, currency: null,
        reason: "valuation_policy_approval_required", fxEvidence: "not_evaluated",
      };
      expect(await success(request("GET", readiness))).toEqual({
        ...unvalued, receiptCostEvidence: "missing",
      });
      await failure(request("GET", readiness, undefined, "viewer"), 403, "FORBIDDEN");
      await failure(request("GET", readiness, undefined, "owner", sibling), 404, "NOT_FOUND");
      const position = article.positions[0]!.id;
      const owner = { workspaceId, projectId: project, userId: accounts.get("owner")!.id, role: "owner" as const };
      const warehouseId = await scoped(workspaceId, project, async (tx) => {
        const stock = await tx.financeStockItem.findUniqueOrThrow({ where: { id: position } });
        const bin = await tx.inventoryStockLocation.findUniqueOrThrow({ where: { id: stock.stockLocationId! } });
        return bin.warehouseId;
      });
      const inbound = () => scoped(workspaceId, project, (tx) =>
        readInventoryPlanningInbound(tx, owner, { articleId: article.id, warehouseId }),
      );
      const unassigned = await makeDraft("Unassigned inbound supplier", [{ article, quantity: "3" }]);
      await issue(unassigned.id);
      expect(await inbound()).toEqual({ normal: 0, replacement: 0, undated: 0, unassigned: 3 });

      const draft = await makeDraft("Assigned inbound supplier", [{ article, quantity: "10" }]);
      const order = await issue(draft.id, { ...issueBody(), planningWarehouseId: warehouseId });
      expect(order.planningWarehouseId).toBe(warehouseId);
      expect(await inbound()).toEqual({ normal: 10, replacement: 0, undated: 10, unassigned: 3 });

      const wrongWarehouse = randomUUID();
      const wrongLocation = randomUUID();
      await success(request("POST", "/inventory/warehouses", { id: wrongWarehouse, code: "PLAN-ALT", name: "Separate destination" }));
      await success(request("POST", `/inventory/warehouses/${wrongWarehouse}/locations`, {
        id: wrongLocation, code: "BIN-ALT", name: "Separate bin", zone: "storage",
      }));
      const extra = await success<Article & { positions: Array<{ id: string; locationId: string }> }>(
        request("POST", `${articlePath(article.id)}/positions`, { locationId: wrongLocation }),
      );
      const wrongPosition = extra.positions.find((value) => "locationId" in value && value.locationId === wrongLocation)!.id;
      const destinations = await success<{ items: { id: string }[] }>(
        request("GET", `${orderPath(order)}/lines/${order.lines[0]!.id}/positions`),
      );
      expect(destinations.items.map(({ id }) => id)).toEqual([position]);
      await failure(request("POST", receipts(order), {
        requestId: randomUUID(), lines: [receiptLine(order.lines[0]!, wrongPosition, "4")],
      }), 409, "PURCHASING_RECEIPT_WAREHOUSE_MISMATCH");
      const received = await success<Receipt>(request("POST", receipts(order), {
        requestId: randomUUID(), lines: [receiptLine(order.lines[0]!, position, "4")],
      }));
      expect(await inbound()).toEqual({ normal: 6, replacement: 0, undated: 6, unassigned: 3 });
      expect(await success(request("GET", readiness))).toEqual({
        ...unvalued, receiptCostEvidence: "available",
      });
      const purchasingRole = { projectId: project, userId: accounts.get("editor")!.id, moduleId: "purchasing" };
      await authDb.projectMemberModuleRole.upsert({
        where: { projectId_userId_moduleId: purchasingRole },
        update: { role: "viewer" },
        create: { ...purchasingRole, workspaceId, role: "viewer" },
      });
      try {
        expect(await success(request("GET", readiness, undefined, "editor"))).toEqual({
          ...unvalued, receiptCostEvidence: "unavailable",
        });
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({ where: purchasingRole });
      }
      await success(request("POST", cancel(order), { requestId: randomUUID(), reason: "Cancel the remaining six" }));
      expect(await inbound()).toEqual({ normal: 0, replacement: 0, undated: 0, unassigned: 3 });

      const returned = await success<SupplierReturn>(request("POST", `${orderPath(order)}/returns`, {
        requestId: randomUUID(), reason: "Return two of the genuinely received items",
        destinationCountry: "DE",
        lines: [{ sourceReceiptLineId: received.lines[0]!.id, quantity: "2" }],
      }));
      const replacements = `${orderPath(order)}/replacements`;
      const replacement = await success<PurchaseReplacement>(request("POST", replacements, {
        requestId: randomUUID(), returnLineId: returned.lines[0]!.id, quantity: "2",
      }));
      expect(await inbound()).toEqual({ normal: 0, replacement: 2, undated: 2, unassigned: 3 });
      await success(request("POST", `${replacements}/${replacement.id}/receipts`, {
        requestId: randomUUID(), stockPositionId: position, quantity: "1",
      }));
      expect(await inbound()).toEqual({ normal: 0, replacement: 1, undated: 1, unassigned: 3 });
    });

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

    it("withdraws exact supplier returns from original stock after cancellation without reopening the order", async () => {
      const cartons = await createArticle("AP02-SUPPLIER-RETURN-CARTONS");
      const pieces = await createArticle("AP02-SUPPLIER-RETURN-PIECES");
      await success(
        request("POST", "/inventory/units", {
          code: "return-carton",
          label: "Return carton",
          dimension: "package",
        }),
      );
      await success(
        request("PATCH", articlePath(cartons.id), {
          version: cartons.version,
          units: [
            {
              unitCode: "return-carton",
              roles: ["purchase"],
              numerator: "4",
              denominator: "1",
            },
          ],
        }),
      );
      const draft = await makeDraft("Returns supplier", [
        { article: cartons, quantity: "3", unitCode: "return-carton" },
        { article: pieces, quantity: "2" },
      ]);
      const order = await issue(draft.id);
      const positions = [cartons.positions[0]!.id, pieces.positions[0]!.id];
      const [cartonLine, pieceLine] = order.lines;
      const receipt = await success<Receipt>(
        request("POST", receipts(order), {
          requestId: randomUUID(),
          lines: [
            receiptLine(cartonLine!, positions[0]!, "2.5"),
            receiptLine(pieceLine!, positions[1]!, "2"),
          ],
        }),
      );
      const cancelled = await success<Order>(
        request("POST", cancel(order), {
          requestId: randomUUID(),
          reason: "Synthetic cancellation of one remaining partial carton",
        }),
      );
      expect(cancelled.status).toBe("cancelled");
      const originalCartons = receipt.lines.find(
        (line) => line.orderLineId === cartonLine!.id,
      )!;
      const originalPieces = receipt.lines.find(
        (line) => line.orderLineId === pieceLine!.id,
      )!;
      const returns = `${orderPath(order)}/returns`;
      const returnable = (sourceReceiptLineId: string) =>
        `${orderPath(order)}/receipt-lines/${sourceReceiptLineId}/returnable`;
      function returnBody(
        quantity: string,
        sourceReceiptLineId = originalCartons.id,
      ) {
        return {
          requestId: randomUUID(),
          reason: "Synthetic supplier correction",
          destinationCountry: "AT",
          lines: [{ sourceReceiptLineId, quantity }],
        };
      }
      const unrelatedDraft = await makeDraft("Separate supplier order", [
        { article: pieces, quantity: "1" },
      ]);
      const unrelatedOrder = await issue(unrelatedDraft.id);
      const first = returnBody("0.50");
      await failure(
        request("POST", `${orderPath(unrelatedOrder)}/returns`, first),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("POST", returns, first, "editor"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", returns, first, "owner", sibling),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("GET", returnable(originalCartons.id), undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request(
          "GET",
          returnable(originalCartons.id),
          undefined,
          "owner",
          sibling,
        ),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("POST", returns, { ...first, destinationCountry: "XX" }),
        422,
        "SUPPLIER_RETURN_COUNTRY_INVALID",
      );
      await failure(
        request("POST", returns, returnBody("0.1")),
        422,
        "PURCHASE_QUANTITY_INCOMPATIBLE",
      );
      await failure(
        request("POST", `/inventory/items/${positions[0]}/movements`, {
          externalKey: `purchase-return:${randomUUID()}`,
          kind: "withdrawal",
          delta: -1,
          reason: "Synthetic reserved namespace check",
        }),
        409,
        "STOCK_MOVEMENT_KEY_RESERVED",
      );
      inventoryLicensed = false;
      try {
        await failure(
          request("POST", returns, first),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
      } finally {
        inventoryLicensed = true;
      }

      // IDs determine posting order. Reserve the second position so the first
      // withdrawal takes place inside the transaction before the failure.
      const last = [originalCartons, originalPieces].sort((a, b) =>
        a.id.localeCompare(b.id),
      )[1]!;
      const reserveAt = last.stockPositionId;
      await scoped(workspaceId, project, (tx) =>
        tx.financeStockItem.update({
          where: { id: reserveAt },
          data: { reserved: last.stockQuantity },
        }),
      );
      const before = await stock(positions);
      const batch = {
        ...returnBody("0.5"),
        lines: [
          { sourceReceiptLineId: originalCartons.id, quantity: "0.5" },
          { sourceReceiptLineId: originalPieces.id, quantity: "1" },
        ],
      };
      await failure(request("POST", returns, batch), 409, "STOCK_UNAVAILABLE");
      await failure(
        request("GET", `${returns}/${batch.requestId}`),
        404,
        "NOT_FOUND",
      );
      expect(await stock(positions)).toEqual(before);
      expect(
        await success(request("GET", returnable(originalCartons.id))),
      ).toEqual({
        quantity: "2.500000",
        stockQuantity: 10,
      });
      await scoped(workspaceId, project, (tx) =>
        tx.financeStockItem.update({
          where: { id: reserveAt },
          data: { reserved: 0 },
        }),
      );

      const posted = await success<SupplierReturn>(
        request("POST", returns, first),
      );
      expect(posted).toMatchObject({
        orderId: order.id,
        requestId: first.requestId,
        destinationCountry: "AT",
        lines: [
          {
            sourceReceiptLineId: originalCartons.id,
            orderLineId: cartonLine!.id,
            stockPositionId: positions[0],
            quantity: "0.500000",
            stockQuantity: 2,
          },
        ],
      });
      expect(posted.lines[0]!.movementId).toBe(posted.lines[0]!.id);
      expect(
        await success(
          request("POST", returns, {
            ...first,
            lines: [{ ...first.lines[0], quantity: "0.500000" }],
          }),
        ),
      ).toEqual(posted);
      expect(
        await success(
          request("GET", `${returns}/${first.requestId}`, undefined, "editor"),
        ),
      ).toEqual(posted);
      await failure(
        request("POST", returns, { ...first, reason: "Changed retry" }),
        409,
        "RETRY_CONFLICT",
      );
      await failure(
        request("POST", returns, returnBody("2.25")),
        409,
        "SUPPLIER_RETURN_EXCEEDS_RECEIPT",
      );

      const competing = [returnBody("1.5"), returnBody("1.5")];
      const race = await Promise.all(
        competing.map((body) => request("POST", returns, body)),
      );
      expect(race.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const rejected = race.findIndex(({ statusCode }) => statusCode === 409);
      expect(race[rejected]!.json()).toMatchObject({
        error: { code: "SUPPLIER_RETURN_EXCEEDS_RECEIPT" },
      });
      await failure(
        request("GET", `${returns}/${competing[rejected]!.requestId}`),
        404,
        "NOT_FOUND",
      );

      expect(
        await success<SupplierReturnPage>(request("GET", returns)),
      ).toMatchObject({ total: 2 });
      expect(
        await success(request("GET", returnable(originalCartons.id))),
      ).toEqual({
        quantity: "0.500000",
        stockQuantity: 2,
      });
      expect(await read(order)).toMatchObject({
        status: cancelled.status,
        lines: cancelled.lines,
      });
      const final = await stock(positions);
      expect(final.positions).toEqual(
        expect.arrayContaining(
          positions.map((id) =>
            expect.objectContaining({ id, onHand: 2, reserved: 0 }),
          ),
        ),
      );
      expect(
        final.movements.map(({ delta }) => delta).sort((a, b) => a - b),
      ).toEqual([-6, -2, 2, 10]);
      expect(final.movements).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: posted.lines[0]!.id,
            delta: -2,
            reservedDelta: 0,
            externalKey: `purchase-return:${posted.lines[0]!.id}`,
          }),
        ]),
      );
      expect(final.invoices).toBe(before.invoices);
    });

    it("authorizes replacements against a posted return and receives parts without changing the order balance", async () => {
      const cartons = await createArticle("AP02-REPLACEMENT-CARTONS");
      const other = await createArticle("AP02-REPLACEMENT-WRONG-ITEM");
      const position = cartons.positions[0]!.id;
      await success(
        request("POST", "/inventory/units", {
          code: "replacement-carton",
          label: "Replacement carton",
          dimension: "package",
        }),
      );
      await success(
        request("PATCH", articlePath(cartons.id), {
          version: cartons.version,
          units: [
            {
              unitCode: "replacement-carton",
              roles: ["purchase"],
              numerator: "4",
              denominator: "1",
            },
          ],
        }),
      );
      const draft = await makeDraft("Replacement supplier", [
        { article: cartons, quantity: "3", unitCode: "replacement-carton" },
      ]);
      const order = await issue(draft.id);
      const orderLine = order.lines[0]!;
      const original = await success<Receipt>(
        request("POST", receipts(order), {
          requestId: randomUUID(),
          lines: [receiptLine(orderLine, position, "2.5")],
        }),
      );
      const cancelled = await success<Order>(
        request("POST", cancel(order), {
          requestId: randomUUID(),
          reason: "Synthetic cancellation before approved replacement",
        }),
      );
      const returned = await success<SupplierReturn>(
        request("POST", `${orderPath(order)}/returns`, {
          requestId: randomUUID(),
          reason: "Synthetic supplier correction",
          destinationCountry: "AT",
          lines: [
            { sourceReceiptLineId: original.lines[0]!.id, quantity: "2.5" },
          ],
        }),
      );
      expect((await costBasis(cartons.id)).lastActual).toMatchObject({
        status: "unavailable",
        reason: "no_history",
      });
      const returnLineId = returned.lines[0]!.id;
      const replacements = `${orderPath(order)}/replacements`;
      const availability = `${orderPath(order)}/replacement-availability/${returnLineId}`;
      const approval = {
        requestId: randomUUID(),
        returnLineId,
        quantity: "2.50",
        supplierReference: "Synthetic vendor approval 81",
      };
      const rejectedStock = await stock([position]);
      expect(rejectedStock.positions).toMatchObject([
        { onHand: 0, reserved: 0 },
      ]);
      expect(await success(request("GET", availability))).toEqual({
        quantity: "2.500000",
        stockQuantity: 10,
      });
      await failure(
        request("POST", replacements, approval, "editor"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", replacements, approval, "owner", sibling),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("GET", availability, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", replacements, {
          ...approval,
          returnLineId: original.lines[0]!.id,
        }),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("POST", replacements, { ...approval, quantity: "0.1" }),
        422,
        "PURCHASE_QUANTITY_INCOMPATIBLE",
      );

      const competing = [approval, { ...approval, requestId: randomUUID() }];
      const approvals = await Promise.all(
        competing.map((input) => request("POST", replacements, input)),
      );
      expect(approvals.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const winner = approvals.findIndex(
        ({ statusCode }) => statusCode === 200,
      );
      const applied = competing[winner]!;
      const approved = approvals[winner]!.json<PurchaseReplacement>();
      expect(approvals[1 - winner]!.json()).toMatchObject({
        error: { code: "PURCHASE_REPLACEMENT_LIMIT" },
      });
      expect(approved).toMatchObject({
        orderId: order.id,
        orderLineId: orderLine.id,
        articleId: cartons.id,
        requestId: applied.requestId,
        returnLineId,
        unitCode: "replacement-carton",
        supplierReference: approval.supplierReference,
        status: "open",
        approvedQuantity: "2.500000",
        approvedBaseQuantity: 10,
        remainingQuantity: "2.500000",
        remainingBaseQuantity: 10,
      });
      expect(
        await success(
          request("GET", `${replacements}/by-request/${applied.requestId}`),
        ),
      ).toEqual(approved);
      await failure(
        request(
          "GET",
          `${replacements}/by-request/${competing[1 - winner]!.requestId}`,
        ),
        404,
        "NOT_FOUND",
      );
      expect(
        await success(
          request("POST", replacements, { ...applied, quantity: "2.5000" }),
        ),
      ).toEqual(approved);
      await failure(
        request("POST", replacements, {
          ...applied,
          supplierReference: "Changed approval",
        }),
        409,
        "RETRY_CONFLICT",
      );
      expect(await success(request("GET", availability))).toEqual({
        quantity: "0.000000",
        stockQuantity: 0,
      });
      expect(
        await success(
          request("GET", `${replacements}?returnLineId=${returnLineId}`),
        ),
      ).toMatchObject({
        items: [approved],
        total: 1,
        page: 1,
        pageSize: 10,
      });
      expect(await stock([position])).toEqual(rejectedStock);

      const detail = `${replacements}/${approved.id}`;
      const incoming = `${detail}/receipts`;
      const first = {
        requestId: randomUUID(),
        stockPositionId: position,
        quantity: "1",
      };
      const wrongPosition = {
        ...first,
        requestId: randomUUID(),
        stockPositionId: other.positions[0]!.id,
      };
      await failure(
        request("POST", incoming, first, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", incoming, wrongPosition),
        409,
        "PURCHASE_POSITION_INCOMPATIBLE",
      );
      await failure(
        request("GET", `${incoming}/${wrongPosition.requestId}`),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("POST", `/inventory/items/${position}/movements`, {
          externalKey: `purchase-replacement:${randomUUID()}`,
          kind: "receipt",
          delta: 1,
          reason: "Synthetic reserved namespace check",
        }),
        409,
        "STOCK_MOVEMENT_KEY_RESERVED",
      );
      inventoryLicensed = false;
      try {
        await failure(
          request("POST", incoming, first),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
      } finally {
        inventoryLicensed = true;
      }
      expect(await stock([position])).toEqual(rejectedStock);
      const one = await success<PurchaseReplacementReceipt>(
        request("POST", incoming, first, "editor"),
      );
      expect(one).toMatchObject({
        replacementId: approved.id,
        stockQuantity: 4,
        quantity: "1.000000",
        movementId: one.id,
      });
      expect(await success(request("GET", detail))).toMatchObject({
        status: "partial",
        remainingQuantity: "1.500000",
        remainingBaseQuantity: 6,
      });
      const reconciled = await costBasis(cartons.id);
      expect(reconciled.lastActual).toMatchObject({
        net: "3.086250",
        provenance: { receiptId: original.id, retainedBaseQuantity: "4" },
      });
      expect(reconciled.weightedAverage).toMatchObject({
        net: "3.086250",
        provenance: { baseQuantity: "4" },
      });
      expect(
        (await costBasis(cartons.id, "EUR", "replacement-carton")).lastActual,
      ).toMatchObject({ net: "12.345000" });
      const second = { ...first, requestId: randomUUID(), quantity: "1.5" };
      const racedReceipts = [second, { ...second, requestId: randomUUID() }];
      const incomingRace = await Promise.all(
        racedReceipts.map((input) => request("POST", incoming, input)),
      );
      expect(incomingRace.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const twoResult = incomingRace.find(
        ({ statusCode }) => statusCode === 200,
      )!;
      const two = twoResult.json<PurchaseReplacementReceipt>();
      expect(
        incomingRace.find(({ statusCode }) => statusCode === 409)!.json(),
      ).toMatchObject({
        error: { code: "PURCHASE_REPLACEMENT_OVER_RECEIPT" },
      });
      expect(two).toMatchObject({
        stockQuantity: 6,
        quantity: "1.500000",
        movementId: two.id,
      });
      expect(
        await success(
          request("POST", incoming, { ...first, quantity: "1.000000" }),
        ),
      ).toEqual(one);
      expect(
        await success(request("GET", `${incoming}/${first.requestId}`)),
      ).toEqual(one);
      await failure(
        request("POST", incoming, { ...first, quantity: "1.25" }),
        409,
        "RETRY_CONFLICT",
      );
      expect(await success(request("GET", detail))).toMatchObject({
        status: "completed",
        receivedQuantity: "2.500000",
        receivedBaseQuantity: 10,
        remainingQuantity: "0.000000",
        remainingBaseQuantity: 0,
      });
      expect(await success(request("GET", incoming))).toMatchObject({
        total: 2,
      });
      expect(await read(order)).toEqual(cancelled);
      const after = await stock([position]);
      expect(after.positions).toMatchObject([{ onHand: 10, reserved: 0 }]);
      expect(
        after.movements.map(({ delta }) => delta).sort((a, b) => a - b),
      ).toEqual([-10, 4, 6, 10]);
      expect(after.movements).toEqual(
        expect.arrayContaining(
          [one, two].map(({ id, stockQuantity }) =>
            expect.objectContaining({
              id,
              delta: stockQuantity,
              externalKey: `purchase-replacement:${id}`,
            }),
          ),
        ),
      );
      expect(after.invoices).toBe(rejectedStock.invoices);
    });

    it("filters and pages the scoped order overview using frozen names and normal outstanding stock", async () => {
      const alpha = await createArticle("AP02-OVERVIEW-ALPHA");
      const beta = await createArticle("AP02-OVERVIEW-BETA");
      const partialDraft = await makeDraft("Overview fixture Zulu %", [
        { article: alpha, quantity: "2" },
        { article: beta, quantity: "1" },
      ]);
      const partial = await issue(partialDraft.id);
      await success(
        request("POST", receipts(partial), {
          requestId: randomUUID(),
          lines: [receiptLine(partial.lines[0]!, alpha.positions[0]!.id, "1")],
        }),
      );

      const promisedDeliveryOn = "2028-08-03";
      const cancelledDraft = await makeDraft("Overview fixture Alpha", [
        { article: beta, quantity: "1" },
      ]);
      const cancelled = await issue(cancelledDraft.id, {
        ...issueBody(),
        promisedDeliveryOn,
      });
      await success(
        request("POST", cancel(cancelled), {
          requestId: randomUUID(),
          reason: "Synthetic overview cancellation",
        }),
      );
      const completedDraft = await makeDraft("Overview fixture Mid", [
        { article: alpha, quantity: "1" },
      ]);
      const completed = await issue(completedDraft.id, {
        ...issueBody(),
        promisedDeliveryOn,
      });
      await success(
        request("POST", receipts(completed), {
          requestId: randomUUID(),
          lines: [
            receiptLine(completed.lines[0]!, alpha.positions[0]!.id, "1"),
          ],
        }),
      );

      const overview = (filters: Record<string, string> = {}) =>
        `${path}?${new URLSearchParams({ supplierQuery: "overview fixture", ...filters })}`;
      const list = (filters: Record<string, string> = {}) =>
        success<PurchaseOrderPage>(request("GET", overview(filters)));
      expect((await list()).items.map(({ id }) => id)).toEqual([
        completed.id,
        cancelled.id,
        partial.id,
      ]);
      expect(
        (await list({ sort: "supplierName", direction: "asc" })).items.map(
          ({ id }) => id,
        ),
      ).toEqual([cancelled.id, completed.id, partial.id]);
      expect(
        await list({
          sort: "promisedDeliveryOn",
          direction: "asc",
          pageSize: "1",
          page: "2",
        }),
      ).toMatchObject({
        items: [{ id: completed.id }],
        page: 2,
        pageSize: 1,
        total: 3,
      });
      expect(await list({ hasOutstanding: "yes" })).toMatchObject({
        items: [{ id: partial.id, status: "partial" }],
        total: 1,
      });
      expect(
        (await list({ hasOutstanding: "no" })).items.map(
          ({ status }) => status,
        ),
      ).toEqual(["completed", "cancelled"]);
      expect(
        await list({ hasOutstanding: "yes", status: "cancelled" }),
      ).toMatchObject({ items: [], total: 0 });
      expect(
        await list({ articleId: alpha.id, articleQuery: "BeTa" }),
      ).toMatchObject({ items: [], total: 0 });
      expect(
        (await list({ articleId: alpha.id, articleQuery: "AlPhA" })).items.map(
          ({ id }) => id,
        ),
      ).toEqual([completed.id, partial.id]);
      expect(
        await list({ supplierQuery: "%", articleId: alpha.id }),
      ).toMatchObject({
        items: [{ id: partial.id }],
        total: 1,
      });
      const day = partial.issuedAt.slice(0, 10);
      const previousDay = new Date(Date.parse(day) - 86_400_000)
        .toISOString()
        .slice(0, 10);
      expect(
        await list({
          issuedFrom: day,
          issuedTo: day,
          supplierId: partialDraft.supplierId,
        }),
      ).toMatchObject({ items: [{ id: partial.id }], total: 1 });
      expect(
        await list({
          issuedTo: previousDay,
          supplierId: partialDraft.supplierId,
        }),
      ).toMatchObject({ items: [], total: 0 });
      await failure(
        request("GET", overview({ issuedFrom: day, issuedTo: previousDay })),
        400,
      );
      await failure(
        request("GET", overview({ sort: "unexpectedColumn" })),
        400,
      );
      await failure(
        request("GET", overview(), undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      expect(
        await success(
          request(
            "GET",
            overview({ articleId: alpha.id }),
            undefined,
            "owner",
            sibling,
          ),
        ),
      ).toMatchObject({
        items: [],
        total: 0,
      });
    });

    it("scopes the overview preference to the authorized user and project", async () => {
      const preferencePath = "/purchasing/order-list-preference";
      const first = {
        preference: {
          columns: [
            { id: "status", visible: true, width: 120 },
            { id: "supplierName", visible: false, width: 200 },
          ],
          sort: { id: "status", direction: "asc" },
        },
      };
      const second = {
        preference: {
          columns: [{ id: "number", visible: true, width: 110 }],
          sort: { id: "number", direction: "desc" },
        },
      };
      expect(await success(request("GET", preferencePath))).toEqual({
        preference: null,
      });
      expect(await success(request("PUT", preferencePath, first))).toEqual(
        first,
      );
      expect(await success(request("GET", preferencePath))).toEqual(first);
      expect(
        await success(request("GET", preferencePath, undefined, "editor")),
      ).toEqual({ preference: null });
      expect(
        await success(request("PUT", preferencePath, second, "editor")),
      ).toEqual(second);
      expect(
        await success(request("GET", preferencePath, undefined, "editor")),
      ).toEqual(second);
      expect(await success(request("GET", preferencePath))).toEqual(first);
      expect(
        await success(
          request("GET", preferencePath, undefined, "owner", sibling),
        ),
      ).toEqual({ preference: null });
      await failure(
        request("GET", preferencePath, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("PUT", preferencePath, first, "viewer"),
        403,
        "FORBIDDEN",
      );
      expect(
        await success(request("PUT", preferencePath, { preference: null })),
      ).toEqual({ preference: null });
      expect(await success(request("GET", preferencePath))).toEqual({
        preference: null,
      });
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

    async function releaseSalesStockOrder(
      source: { itemId: string } | { articleId: string; setLocation: string },
      quantity: number,
      promisedDeliveryOn?: string,
    ) {
      await scoped(workspaceId, project, (tx) =>
        tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId,
              projectId: project,
              moduleId: "sales",
            },
          },
          create: {
            workspaceId,
            projectId: project,
            moduleId: "sales",
            moduleVersion: "1.0.0",
            enabled: true,
          },
          update: {},
        }),
      );
      const { id: customerId } = await success<{ id: string }>(
        request("POST", "/sales/customers", {
          partnerName: `Synthetic receipt allocation customer ${randomUUID()}`,
        }),
      );
      const sales = await success<{ id: string }>(
        request("POST", "/finance/sales/order-drafts/save-and-release", {
          requestId: randomUUID(),
          draft: {
            id: randomUUID(),
            customerId,
            currency: "EUR",
            promisedDeliveryOn,
            address: {
              street: shipTo.street,
              postalCode: shipTo.postalCode,
              city: shipTo.city,
              countryCode: shipTo.country,
            },
            lines: [
              {
                id: randomUUID(),
                ...source,
                description: "Synthetic stock order",
                unit: "piece",
                quantity,
                unitNet: "30.00",
                taxBasisPoints: 1900,
              },
            ],
          },
        }),
      );
      return () =>
        success<{
          status: string;
          lines: { id: string; outstanding: number; reserved: number }[];
        }>(request("GET", `/finance/sales/orders/${sales.id}`));
    }

    it("automatically reserves committed purchase receipts for a released Sales order exactly once", async () => {
      const article = await createArticle("AP02-RECEIPT-AUTO-RESERVATION");
      const position = article.positions[0]!;
      const purchasing = await makeDraft("Automatic reservation vendor", [
        { article, quantity: "5" },
      ]);
      const purchase = await issue(purchasing.id);
      const readSales = await releaseSalesStockOrder({ itemId: position.id }, 5);
      expect(await readSales()).toMatchObject({
        status: "open",
        lines: [{ outstanding: 5, reserved: 0 }],
      });

      const editorId = accounts.get("editor")!.id;
      await success(
        request("PUT", `/members/${editorId}/module-roles`, {
          roles: { sales: "none", inventory: "editor", purchasing: "editor" },
        }),
      );
      vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "true");
      try {
        await success(
          request("POST", `/inventory/items/${position.id}/movements`, {
            externalKey: randomUUID(),
            kind: "adjustment",
            delta: 1,
            reason: "Synthetic stock-count difference",
          }),
        );
        expect((await stock([position.id])).positions).toMatchObject([
          { onHand: 1, reserved: 0 },
        ]);
        const data = {
          requestId: randomUUID(),
          lines: [receiptLine(purchase.lines[0]!, position.id, "3")],
        };
        const before = await stock([position.id]);
        const recorded = await success<Receipt>(
          request("POST", receipts(purchase), data, "editor"),
        );
        const received = await stock([position.id]);
        expect(received.positions).toMatchObject([{ onHand: 4, reserved: 3 }]);
        expect(received.stockAudits).toBe(before.stockAudits + 1);
        expect(received.movements).toHaveLength(before.movements.length + 2);
        expect(received.movements).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ delta: 3, reservedDelta: 0 }),
            expect.objectContaining({ delta: 0, reservedDelta: 3 }),
          ]),
        );
        expect(await readSales()).toMatchObject({
          status: "open",
          lines: [{ outstanding: 5, reserved: 3 }],
        });

        expect(
          await success(request("POST", receipts(purchase), data, "editor")),
        ).toEqual(recorded);
        expect(await stock([position.id])).toEqual(received);
        expect(await readSales()).toMatchObject({ lines: [{ reserved: 3 }] });
      } finally {
        vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "false");
        await success(
          request("PUT", `/members/${editorId}/module-roles`, {
            roles: { sales: null, inventory: null, purchasing: null },
          }),
        );
      }
    });

    it.each([
      { priority: "earlier set", key: "SET", setFirst: true },
      {
        priority: "earlier second-component order",
        key: "SINGLE",
        setFirst: false,
      },
    ])(
      "reserves the $priority when both components arrive together",
      async ({ key, setFirst }) => {
        const { id: taxClassId } = await success<{ id: string }>(
          request("POST", "/inventory/tax-classes", {
            code: `RECEIPT-SET-TAX-${key}`,
            name: "Synthetic receipt set tax class",
          }),
        );
        const location = `Receipt set bay ${key}`;
        const components: Article[] = [];
        for (const sku of [
          `RECEIPT-SET-FIRST-${key}`,
          `RECEIPT-SET-SECOND-${key}`,
        ]) {
          components.push(
            await success<Article>(
              request("POST", "/inventory/articles", {
                sku,
                name: sku,
                baseUnitCode: "piece",
                location,
                activate: true,
                master: { taxClassId },
              }),
            ),
          );
        }
        const set = await success<Article>(
          request("POST", "/inventory/articles", {
            sku: `RECEIPT-PRIORITY-SET-${key}`,
            name: "Synthetic receipt priority set",
            baseUnitCode: "piece",
            master: { articleType: "bundle", taxClassId },
          }),
        );
        const bomPath = `${articlePath(set.id)}/bom`;
        const bom = await success<{
          versions: { status: string; revision: number }[];
        }>(
          request("PUT", bomPath, {
            description: null,
            validUntil: null,
            components: components.map(({ id }) => ({
              articleId: id,
              quantity: "1",
              unitCode: "piece",
              note: null,
            })),
          }),
        );
        await success(
          request("POST", `${bomPath}/activate`, {
            version: bom.versions.find(({ status }) => status === "draft")!
              .revision,
          }),
        );
        const available = await success<Article>(
          request("GET", articlePath(set.id)),
        );
        await success(
          request("POST", `${articlePath(set.id)}/lifecycle`, {
            version: available.version,
            target: "active",
          }),
        );
        const itemIds = components.map(({ positions }) => positions[0]!.id);
        const releaseSet = (date: string) =>
          releaseSalesStockOrder(
            { articleId: set.id, setLocation: location },
            1,
            date,
          );
        const releaseSingle = (date: string) =>
          releaseSalesStockOrder({ itemId: itemIds[setFirst ? 0 : 1]! }, 1, date);
        const later = await (setFirst ? releaseSingle : releaseSet)("2027-01-21");
        const earlier = await (setFirst ? releaseSet : releaseSingle)("2027-01-20");
        const draft = await makeDraft(
          `Synthetic receipt set supplier ${key}`,
          components.map((article) => ({ article, quantity: "1" })),
        );
        const purchase = await issue(draft.id);
        const data = {
          requestId: randomUUID(),
          lines: components.map(({ id }, index) =>
            receiptLine(
              purchase.lines.find(({ articleId }) => articleId === id)!,
              itemIds[index]!,
              "1",
            ),
          ),
        };
        vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "true");
        try {
          expect(await earlier()).toMatchObject({ lines: [{ reserved: 0 }] });
          expect(await later()).toMatchObject({ lines: [{ reserved: 0 }] });
          await success(request("POST", receipts(purchase), data));
          expect(await earlier()).toMatchObject({
            lines: [{ outstanding: 1, reserved: 1 }],
          });
          expect(await later()).toMatchObject({
            lines: [{ outstanding: 1, reserved: 0 }],
          });
          expect((await stock(itemIds)).positions).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                id: itemIds[0],
                onHand: 1,
                reserved: setFirst ? 1 : 0,
              }),
              expect.objectContaining({ id: itemIds[1], onHand: 1, reserved: 1 }),
            ]),
          );
        } finally {
          vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "false");
        }
      },
    );

    it("reserves against a newly posted tracked receipt and its trace exactly once", async () => {
      const article = await createArticle("AP02-RECEIPT-TRACKED-RESERVATION");
      const positionId = article.positions[0]!.id;
      await success(
        request("PATCH", `${articlePath(article.id)}/tracking`, {
          version: article.version,
          mode: "lot",
          rotation: "fifo",
          expiryRequired: false,
        }),
      );
      const readSales = await releaseSalesStockOrder({ itemId: positionId }, 5);
      const sales = await readSales();
      expect(sales).toMatchObject({
        status: "open",
        lines: [{ outstanding: 5, reserved: 0 }],
      });
      const endpoint = `/inventory/stock-items/${positionId}/tracked-movements`;
      const data = {
        kind: "receipt",
        externalKey: randomUUID(),
        reason: "Synthetic tracked inbound stock",
        lotCode: "AP02-AUTO-RESERVE-LOT",
        quantity: 2,
      };
      vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "true");
      try {
        const { movementId, traceIds } = await success<{
          movementId: string;
          traceIds: string[];
        }>(request("POST", endpoint, data));
        expect(traceIds).toHaveLength(1);
        const traceId = traceIds[0]!;
        const readTrace = () =>
          scoped(workspaceId, project, async (tx) => ({
            balance: await tx.inventoryStockTrace.findUniqueOrThrow({
              where: { id: traceId },
              select: { onHand: true, reserved: true, receiptMovementId: true },
            }),
            reservations: await tx.inventoryStockTraceReservation.findMany({
              where: { workspaceId, projectId: project, traceId },
              select: { ownerLineId: true, quantity: true },
            }),
            movements: await tx.inventoryStockTraceMovement.findMany({
              where: { workspaceId, projectId: project, traceId },
              select: { movementId: true, delta: true, reservedDelta: true },
              orderBy: { movementId: "asc" },
            }),
          }));
        const posted = await readTrace();
        expect(posted.balance).toEqual({
          onHand: 2,
          reserved: 2,
          receiptMovementId: movementId,
        });
        expect(posted.reservations).toEqual([
          { ownerLineId: sales.lines[0]!.id, quantity: 2 },
        ]);
        expect(posted.movements).toHaveLength(2);
        expect(posted.movements).toEqual(
          expect.arrayContaining([
            { movementId, delta: 2, reservedDelta: 0 },
            expect.objectContaining({ delta: 0, reservedDelta: 2 }),
          ]),
        );
        expect(await readSales()).toMatchObject({
          lines: [{ outstanding: 5, reserved: 2 }],
        });

        expect(await success(request("POST", endpoint, data))).toEqual({
          movementId,
          traceIds,
        });
        expect(await readTrace()).toEqual(posted);
        expect((await stock([positionId])).positions).toMatchObject([
          { onHand: 2, reserved: 2 },
        ]);
      } finally {
        vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "false");
      }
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
